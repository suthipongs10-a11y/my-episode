import Anthropic from "@anthropic-ai/sdk";
import { effectiveMonthlyCapMicro, getSettings, monthStart, stopForBudget } from "../core/budget";
import { ForgeError } from "../core/errors";
import { costMicro, inputTokenBound, maxRequestCostMicro, resolveModel, SEARCH_TOKEN_ALLOWANCE, searchPriceMicro, type Pricing, type Usage } from "../core/estimator";
import type { Settings } from "../core/budget";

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

export const MAX_TOKENS_LIMIT = 64_000;
/** Most web searches one request may make. Each one is reserved in advance. */
export const MAX_SEARCHES_PER_REQUEST = 10;
const WEB_SEARCH_TYPES = new Set(["web_search_20250305", "web_search_20260209", "web_search_20260318"]);
const WEB_SEARCH_FIELDS = new Set(["type", "name", "max_uses", "allowed_domains", "blocked_domains", "user_location", "allowed_callers"]);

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
  /** Web searches one request may make. Omitted or 0 = web search refused. */
  maxSearches?: number;
}

export class BudgetError extends ForgeError {
  constructor(code: "budget_exceeded" | "monthly_budget_exceeded" | "budget_busy" | "kill_switch" | "job_not_running", message: string) {
    super(code, message, code === "budget_busy" ? 429 : 402);
  }
}

export function validateParams(params: Record<string, unknown>, limits: CallLimits): { model: string; maxTokens: number; searches: number } {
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
  let searches = 0;
  if (tools !== undefined) {
    if (!Array.isArray(tools)) throw new ForgeError("invalid", "tools must be an array", 400);
    for (const t of tools) {
      const tool = (t ?? {}) as Record<string, unknown>;
      const type = tool.type;
      if (typeof type === "string" && WEB_SEARCH_TYPES.has(type)) {
        // Web search is billed per use, so every request must cap its own searches.
        const allowed = limits.maxSearches ?? 0;
        if (allowed <= 0) throw new ForgeError("invalid", "web search is not allowed for this caller", 400);
        if (searches > 0) throw new ForgeError("invalid", "only one web search tool per request", 400);
        for (const k of Object.keys(tool)) if (!WEB_SEARCH_FIELDS.has(k)) throw new ForgeError("invalid", `web search field "${k}" is not supported by Forge`, 400);
        const uses = tool.max_uses;
        if (tool.name !== "web_search" || typeof uses !== "number" || !Number.isInteger(uses) || uses < 1 || uses > allowed) {
          throw new ForgeError("invalid", `web search needs name "web_search" and max_uses from 1 to ${allowed}`, 400);
        }
        // Searches run as direct tool calls only, so each one is a counted, priced use.
        if (tool.allowed_callers !== undefined && JSON.stringify(tool.allowed_callers) !== '["direct"]') {
          throw new ForgeError("invalid", 'web search allowed_callers must be ["direct"]', 400);
        }
        searches = uses;
        continue;
      }
      // Other server tools are billed outside the price table Forge knows.
      if (type !== undefined && type !== "custom") throw new ForgeError("invalid", "this server tool is not supported by Forge", 400);
    }
  }
  return { model, maxTokens, searches };
}

/** The text of a reply, without thinking or tool blocks. */
export function messageText(message: Anthropic.Message): string {
  return message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
}

export function usageOf(message: Anthropic.Message): Usage {
  const u = message.usage;
  return {
    input_tokens: u.input_tokens ?? 0,
    output_tokens: u.output_tokens ?? 0,
    cache_write_tokens: u.cache_creation_input_tokens ?? 0,
    cache_read_tokens: u.cache_read_input_tokens ?? 0,
    web_searches: u.server_tool_use?.web_search_requests ?? 0,
  };
}

export function makeClient(deps: GatewayDeps): Anthropic {
  if (!deps.apiKey) throw new ForgeError("not_configured", "ANTHROPIC_API_KEY is not set on the Worker", 503);
  return new Anthropic({
    apiKey: deps.apiKey,
    maxRetries: 1,
    ...(deps.baseURL ? { baseURL: deps.baseURL } : {}),
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
  });
}

/** Refuses when the stop-all switch is on; returns the settings otherwise. */
export async function guardKillSwitch(db: D1Database): Promise<Settings> {
  const settings = await getSettings(db);
  if (settings.kill_switch) throw new BudgetError("kill_switch", "the owner's stop-all switch is on; no Claude API calls are made");
  return settings;
}

/**
 * Takes a reservation of `amount` against both the job's ceiling and the
 * monthly ceiling across all jobs, in one statement so concurrent callers
 * cannot together overshoot. Throws (and stops the job when it can never
 * fit) if the reservation is refused.
 */
export async function reserve(deps: GatewayDeps, settings: Settings, jobId: string, amount: number): Promise<void> {
  const monthlyCap = effectiveMonthlyCapMicro(settings, deps.monthlyHardCapMicro);
  const since = monthStart(deps.now());
  const res = await deps.db
    .prepare(
      // Reservations are summed over every job: a batch's reservation outlives
      // a cancelled job until its real cost has been settled into the ledger.
      `UPDATE jobs SET reserved_micro = reserved_micro + ?1
       WHERE id = ?2 AND status = 'running' AND spent_micro + reserved_micro + ?1 <= cap_micro
         AND (SELECT COALESCE(SUM(cost_micro), 0) FROM ledger WHERE at >= ?3)
           + (SELECT COALESCE(SUM(reserved_micro), 0) FROM jobs)
           + ?1 <= ?4`,
    )
    .bind(amount, jobId, since, monthlyCap)
    .run();
  if (res.meta.changes === 1) return;

  const job = await deps.db
    .prepare("SELECT status, spent_micro, reserved_micro, cap_micro FROM jobs WHERE id = ?")
    .bind(jobId)
    .first<{ status: string; spent_micro: number; reserved_micro: number; cap_micro: number }>();
  if (!job || job.status !== "running") throw new BudgetError("job_not_running", `job ${jobId} is not running`);
  if (job.spent_micro + amount > job.cap_micro) {
    await stopForBudget(deps.db, jobId, "ceiling reached: the next request could exceed the job's budget", deps.now());
    throw new BudgetError("budget_exceeded", `job ${jobId} reached its budget ceiling and was stopped`);
  }
  const month = await deps.db.prepare("SELECT COALESCE(SUM(cost_micro), 0) AS spent FROM ledger WHERE at >= ?").bind(since).first<{ spent: number }>();
  if ((month?.spent ?? 0) + amount > monthlyCap) {
    await stopForBudget(deps.db, jobId, "monthly ceiling reached: the next request could exceed this month's budget", deps.now());
    throw new BudgetError("monthly_budget_exceeded", "Forge reached its monthly budget ceiling; the job was stopped");
  }
  // Only in-flight reservations are in the way; the caller may retry.
  throw new BudgetError("budget_busy", `job ${jobId} has requests in flight that reserve the rest of its budget; retry shortly`);
}

export async function release(db: D1Database, jobId: string, amount: number): Promise<void> {
  await db.prepare("UPDATE jobs SET reserved_micro = MAX(0, reserved_micro - ?) WHERE id = ?").bind(amount, jobId).run();
}

/** Checks one request and returns its model, API body and worst-case cost. */
export function priceRequest(pricing: Pricing, params: Record<string, unknown>, limits: CallLimits, batch: boolean) {
  const { model, maxTokens, searches } = validateParams(params, limits);
  const rates = resolveModel(pricing, model);
  if (limits.models && !limits.models.includes(rates.key)) {
    throw new ForgeError("forbidden", `model "${rates.key}" is not allowed for this job`, 403);
  }
  const body = { ...params, model: rates.apiId };
  // Search results come back as input tokens: allow for them in the bound.
  const bound = inputTokenBound(body) + searches * SEARCH_TOKEN_ALLOWANCE;
  if (rates.maxPromptTokens !== null && bound > rates.maxPromptTokens) {
    throw new ForgeError(
      "invalid",
      searches > 0
        ? `request with ${searches} web searches could pass ${rates.maxPromptTokens} prompt tokens on model "${rates.key}", where the price rises; use fewer searches or another model`
        : `request is too long for model "${rates.key}" (limit ${rates.maxPromptTokens} prompt tokens)`,
      400,
    );
  }
  const searchCost = searches > 0 ? searches * searchPriceMicro(pricing) : 0;
  return { key: rates.key, body, maxCost: maxRequestCostMicro(pricing, rates.key, bound, maxTokens, batch) + searchCost };
}

export class ClaudeGateway {
  constructor(private readonly deps: GatewayDeps) {}

  /** Sends one Messages request on behalf of a job. */
  async messages(jobId: string, params: Record<string, unknown>, limits: CallLimits = {}): Promise<Anthropic.Message> {
    const { db, pricing } = this.deps;
    const { key, body, maxCost } = priceRequest(pricing, params, limits, false);
    const settings = await guardKillSwitch(db);
    await reserve(this.deps, settings, jobId, maxCost);

    let message: Anthropic.Message;
    try {
      message = await makeClient(this.deps).messages.create(body as unknown as Anthropic.MessageCreateParamsNonStreaming);
    } catch (e) {
      await release(db, jobId, maxCost);
      throw e;
    }

    // The ledger follows the usage the API reports.
    const usage = usageOf(message);
    const cost = costMicro(pricing, key, usage);
    await db.batch([
      db
        .prepare(
          `INSERT INTO ledger (job_id, at, model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, web_searches, is_batch, cost_micro)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        )
        .bind(jobId, this.deps.now(), key, usage.input_tokens, usage.output_tokens, usage.cache_write_tokens, usage.cache_read_tokens, usage.web_searches ?? 0, cost),
      db.prepare("UPDATE jobs SET spent_micro = spent_micro + ?, reserved_micro = MAX(0, reserved_micro - ?) WHERE id = ?").bind(cost, maxCost, jobId),
    ]);
    return message;
  }
}
