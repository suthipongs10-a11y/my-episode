import Anthropic from "@anthropic-ai/sdk";
import { effectiveMonthlyCapMicro, getSettings, monthStart, stopForBudget } from "../core/budget";
import { ForgeError } from "../core/errors";
import { costMicro, maxRequestCostMicro, resolveModel, type Pricing, type Usage } from "../core/estimator";

/**
 * The only module that talks to the Claude API (CLAUDE.md rule 2).
 *
 * Every request names a job. Before it leaves the Worker its worst-case cost is
 * reserved against the job's ceiling in one conditional UPDATE, so concurrent
 * requests cannot together overshoot. After the response, the ledger records
 * the real usage and the reservation is released.
 */

/** Request fields we know how to price. Anything else is refused. */
const ALLOWED_FIELDS = new Set([
  "model", "max_tokens", "messages", "system", "tools", "tool_choice", "metadata",
  "stop_sequences", "output_config", "thinking", "cache_control",
]);

/** Slack on top of the byte count for message framing and tool-use preamble tokens. */
const INPUT_TOKEN_MARGIN = 1_000;
export const MAX_TOKENS_LIMIT = 64_000;

export interface GatewayDeps {
  db: D1Database;
  pricing: Pricing;
  /** Deploy-time hard monthly ceiling across all jobs, in micro-USD. */
  monthlyHardCapMicro: number;
  apiKey: string | undefined;
  baseURL?: string;
  fetch?: typeof fetch;
  now: () => number;
}

export interface CallLimits {
  /** Short model keys this caller may use. Omitted = any priced model. */
  models?: string[];
  maxTokens?: number;
}

export class BudgetError extends ForgeError {
  constructor(code: "budget_exceeded" | "monthly_budget_exceeded" | "budget_busy" | "kill_switch" | "job_not_running", message: string) {
    super(code, message, code === "budget_busy" ? 429 : 402);
  }
}

function validateParams(params: Record<string, unknown>, limits: CallLimits): { model: string; maxTokens: number } {
  for (const k of Object.keys(params)) {
    if (!ALLOWED_FIELDS.has(k)) throw new ForgeError("invalid", `request field "${k}" is not supported by Forge`, 400);
  }
  const { model, max_tokens: maxTokens, messages, tools } = params;
  if (typeof model !== "string") throw new ForgeError("invalid", "model is required", 400);
  if (typeof maxTokens !== "number" || !Number.isSafeInteger(maxTokens) || maxTokens < 1) {
    throw new ForgeError("invalid", "max_tokens must be a positive integer", 400);
  }
  if (maxTokens > Math.min(limits.maxTokens ?? MAX_TOKENS_LIMIT, MAX_TOKENS_LIMIT)) {
    throw new ForgeError("invalid", `max_tokens exceeds the limit of ${Math.min(limits.maxTokens ?? MAX_TOKENS_LIMIT, MAX_TOKENS_LIMIT)}`, 400);
  }
  if (!Array.isArray(messages) || messages.length === 0) throw new ForgeError("invalid", "messages is required", 400);
  if (tools !== undefined) {
    if (!Array.isArray(tools)) throw new ForgeError("invalid", "tools must be an array", 400);
    for (const t of tools) {
      const type = (t as { type?: unknown } | null)?.type;
      // Server tools are billed per use, outside the token price table.
      if (type !== undefined && type !== "custom") throw new ForgeError("invalid", "server tools are not supported by Forge", 400);
    }
  }
  return { model, maxTokens };
}

function usageOf(message: Anthropic.Message): Usage {
  const u = message.usage;
  return {
    input_tokens: u.input_tokens ?? 0,
    output_tokens: u.output_tokens ?? 0,
    cache_write_tokens: u.cache_creation_input_tokens ?? 0,
    cache_read_tokens: u.cache_read_input_tokens ?? 0,
  };
}

export class ClaudeGateway {
  constructor(private readonly deps: GatewayDeps) {}

  /** Sends one Messages request on behalf of a job. */
  async messages(jobId: string, params: Record<string, unknown>, limits: CallLimits = {}): Promise<Anthropic.Message> {
    const { db, pricing } = this.deps;
    const { model, maxTokens } = validateParams(params, limits);
    const rates = resolveModel(pricing, model);
    if (limits.models && !limits.models.includes(rates.key)) {
      throw new ForgeError("forbidden", `model "${rates.key}" is not allowed for this job`, 403);
    }
    const settings = await getSettings(db);
    if (settings.kill_switch) throw new BudgetError("kill_switch", "the owner's stop-all switch is on; no Claude API calls are made");
    const monthlyCap = effectiveMonthlyCapMicro(settings, this.deps.monthlyHardCapMicro);
    const since = monthStart(this.deps.now());

    const body = { ...params, model: rates.apiId };
    // A token is at least one byte of the serialised request, so the byte
    // length bounds the input token count from above.
    const inputBound = new TextEncoder().encode(JSON.stringify(body)).byteLength + INPUT_TOKEN_MARGIN;
    const reserve = maxRequestCostMicro(pricing, rates.key, inputBound, maxTokens);

    const reserved = await db
      .prepare(
        // One statement, so the job ceiling and the monthly ceiling across all
        // jobs are checked and the reservation taken atomically.
        `UPDATE jobs SET reserved_micro = reserved_micro + ?1
         WHERE id = ?2 AND status = 'running' AND spent_micro + reserved_micro + ?1 <= cap_micro
           AND (SELECT COALESCE(SUM(cost_micro), 0) FROM ledger WHERE at >= ?3)
             + (SELECT COALESCE(SUM(reserved_micro), 0) FROM jobs WHERE status = 'running')
             + ?1 <= ?4`,
      )
      .bind(reserve, jobId, since, monthlyCap)
      .run();
    if (reserved.meta.changes !== 1) await this.refuse(jobId, reserve, since, monthlyCap);

    let message: Anthropic.Message;
    try {
      const apiKey = this.deps.apiKey;
      if (!apiKey) throw new ForgeError("not_configured", "ANTHROPIC_API_KEY is not set on the Worker", 503);
      const client = new Anthropic({
        apiKey,
        maxRetries: 1,
        ...(this.deps.baseURL ? { baseURL: this.deps.baseURL } : {}),
        ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}),
      });
      message = await client.messages.create(body as unknown as Anthropic.MessageCreateParamsNonStreaming);
    } catch (e) {
      await db.prepare("UPDATE jobs SET reserved_micro = MAX(0, reserved_micro - ?) WHERE id = ?").bind(reserve, jobId).run();
      throw e;
    }

    const usage = usageOf(message);
    // Never record less than was actually used, and never more than was reserved
    // unless the API really reports it: the ledger follows the response.
    const cost = costMicro(pricing, rates.key, usage);
    await db.batch([
      db
        .prepare(
          `INSERT INTO ledger (job_id, at, model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, is_batch, cost_micro)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        )
        .bind(jobId, this.deps.now(), rates.key, usage.input_tokens, usage.output_tokens, usage.cache_write_tokens, usage.cache_read_tokens, cost),
      db
        .prepare("UPDATE jobs SET spent_micro = spent_micro + ?, reserved_micro = MAX(0, reserved_micro - ?) WHERE id = ?")
        .bind(cost, reserve, jobId),
    ]);
    return message;
  }

  /** Works out why a reservation failed and raises the matching error. */
  private async refuse(jobId: string, reserve: number, since: number, monthlyCap: number): Promise<never> {
    const job = await this.deps.db
      .prepare("SELECT status, spent_micro, reserved_micro, cap_micro FROM jobs WHERE id = ?")
      .bind(jobId)
      .first<{ status: string; spent_micro: number; reserved_micro: number; cap_micro: number }>();
    if (!job || job.status !== "running") {
      throw new BudgetError("job_not_running", `job ${jobId} is not running`);
    }
    if (job.spent_micro + reserve > job.cap_micro) {
      await stopForBudget(this.deps.db, jobId, "ceiling reached: the next request could exceed the job's budget", this.deps.now());
      throw new BudgetError("budget_exceeded", `job ${jobId} reached its budget ceiling and was stopped`);
    }
    const month = await this.deps.db
      .prepare("SELECT COALESCE(SUM(cost_micro), 0) AS spent FROM ledger WHERE at >= ?")
      .bind(since)
      .first<{ spent: number }>();
    if ((month?.spent ?? 0) + reserve > monthlyCap) {
      await stopForBudget(this.deps.db, jobId, "monthly ceiling reached: the next request could exceed this month's budget", this.deps.now());
      throw new BudgetError("monthly_budget_exceeded", "Forge reached its monthly budget ceiling; the job was stopped");
    }
    // Only in-flight reservations are in the way; the caller may retry.
    throw new BudgetError("budget_busy", `job ${jobId} has requests in flight that reserve the rest of its budget; retry shortly`);
  }
}
