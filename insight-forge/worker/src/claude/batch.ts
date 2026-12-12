import type Anthropic from "@anthropic-ai/sdk";
import { ForgeError } from "../core/errors";
import { costMicro } from "../core/estimator";
import type { BatchItemResult, BatchRequest } from "../core/registry";
import { guardKillSwitch, makeClient, priceRequest, release, reserve, usageOf, type CallLimits, type GatewayDeps } from "./client";

/**
 * Message Batches on behalf of a job (CLAUDE.md rule 2: lives in claude/).
 *
 * A batch cannot be stopped midway, so it is checked before it is sent: the
 * worst case of every request is summed and reserved against the job's ceiling
 * and the monthly ceiling. If it does not fit, nothing is submitted. The
 * reservation is held until the results are settled into the ledger.
 */

export const MAX_BATCH_REQUESTS = 200;

interface BatchRow {
  id: number;
  job_id: string;
  batch_id: string;
  stage: string;
  status: string;
  reserved_micro: number;
  request_models: string;
}

function textOf(message: Anthropic.Message): string {
  return message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
}

const URL_IN_TEXT = /https?:\/\/[^\s<>"'`)\]]+/g;

/**
 * Pages the answer relies on, in order, without repeats: structured citations
 * first, then links written into the text (models often cite inline instead).
 */
function sourcesOf(message: Anthropic.Message): string[] {
  const urls = new Set<string>();
  for (const b of message.content) {
    if (b.type !== "text" || !b.citations) continue;
    for (const c of b.citations) if (c.type === "web_search_result_location" && /^https?:\/\//.test(c.url)) urls.add(c.url);
  }
  for (const b of message.content) {
    if (b.type !== "text") continue;
    for (const m of b.text.matchAll(URL_IN_TEXT)) urls.add(m[0].replace(/[.,;:!?]+$/, ""));
  }
  return [...urls].filter((u) => u.length <= 500).slice(0, 50);
}

/** Error codes from web search results, so a failing search is visible rather than silent. */
function searchErrorsOf(message: Anthropic.Message): string[] {
  const codes: string[] = [];
  for (const b of message.content as unknown as { type: string; content?: unknown }[]) {
    if (b.type !== "web_search_tool_result") continue;
    const c = b.content as { error_code?: unknown } | unknown[] | undefined;
    if (c && !Array.isArray(c) && typeof c.error_code === "string") codes.push(c.error_code.slice(0, 60));
  }
  return codes.slice(0, 20);
}

export class BatchManager {
  constructor(private readonly deps: GatewayDeps) {}

  async submit(jobId: string, stage: string, requests: BatchRequest[], limits: CallLimits = {}): Promise<{ batchId: string }> {
    const { db, pricing } = this.deps;
    if (requests.length === 0 || requests.length > MAX_BATCH_REQUESTS) {
      throw new ForgeError("invalid", `a batch must contain 1 to ${MAX_BATCH_REQUESTS} requests`, 400);
    }
    const ids = new Set<string>();
    let total = 0;
    const prepared = requests.map((r) => {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(r.custom_id) || ids.has(r.custom_id)) {
        throw new ForgeError("invalid", `custom_id "${r.custom_id}" is malformed or repeated`, 400);
      }
      ids.add(r.custom_id);
      const { key, body, maxCost } = priceRequest(pricing, r.params, limits, true);
      total += maxCost;
      return { custom_id: r.custom_id, key, params: body };
    });

    const settings = await guardKillSwitch(db);
    await reserve(this.deps, settings, jobId, total);

    let batch: Anthropic.Messages.MessageBatch;
    try {
      batch = await makeClient(this.deps).messages.batches.create({
        requests: prepared.map((p) => ({
          custom_id: p.custom_id,
          params: p.params as unknown as Anthropic.MessageCreateParamsNonStreaming,
        })),
      });
    } catch (e) {
      await release(db, jobId, total);
      throw e;
    }
    const now = this.deps.now();
    await db
      .prepare(
        "INSERT INTO batches (job_id, batch_id, stage, status, reserved_micro, request_models, created_at, updated_at) VALUES (?, ?, ?, 'in_progress', ?, ?, ?, ?)",
      )
      .bind(jobId, batch.id, stage, total, JSON.stringify(Object.fromEntries(prepared.map((p) => [p.custom_id, p.key]))), now, now)
      .run();
    return { batchId: batch.id };
  }

  private async row(jobId: string | null, batchId: string): Promise<BatchRow> {
    const row = await this.deps.db.prepare("SELECT * FROM batches WHERE batch_id = ?").bind(batchId).first<BatchRow>();
    if (!row || (jobId !== null && row.job_id !== jobId)) throw new ForgeError("not_found", "batch not found for this job", 404);
    return row;
  }

  async poll(jobId: string, batchId: string): Promise<{ ended: boolean; done: number; total: number }> {
    await this.row(jobId, batchId);
    const batch = await makeClient(this.deps).messages.batches.retrieve(batchId);
    const c = batch.request_counts;
    const done = c.succeeded + c.errored + c.canceled + c.expired;
    return { ended: batch.processing_status === "ended", done, total: done + c.processing };
  }

  /** Settles an ended batch: ledger rows for real usage, reservation released. Runs once per batch. */
  async collect(jobId: string | null, batchId: string): Promise<BatchItemResult[]> {
    const { db, pricing } = this.deps;
    const row = await this.row(jobId, batchId);
    const client = makeClient(this.deps);
    const out: BatchItemResult[] = [];
    const ledger: D1PreparedStatement[] = [];
    let spent = 0;
    const now = this.deps.now();
    const models = JSON.parse(row.request_models) as Record<string, string>;
    for await (const item of await client.messages.batches.results(batchId)) {
      const r = item.result;
      if (r.type === "succeeded") {
        const usage = usageOf(r.message);
        // Priced as the model that was requested for this custom_id.
        const key = models[item.custom_id] ?? r.message.model;
        const cost = costMicro(pricing, key, usage, true);
        spent += cost;
        ledger.push(
          db
            .prepare(
              `INSERT INTO ledger (job_id, at, model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, web_searches, is_batch, cost_micro)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
            )
            .bind(row.job_id, now, key, usage.input_tokens, usage.output_tokens, usage.cache_write_tokens, usage.cache_read_tokens, usage.web_searches ?? 0, cost),
        );
        out.push({ custom_id: item.custom_id, status: "succeeded", text: textOf(r.message), sources: sourcesOf(r.message), search_errors: searchErrorsOf(r.message), stop_reason: r.message.stop_reason, error: null });
      } else {
        out.push({
          custom_id: item.custom_id,
          status: r.type,
          text: "",
          sources: [],
          search_errors: [],
          stop_reason: null,
          error: r.type === "errored" ? "the API rejected this request" : `request ${r.type}`,
        });
      }
    }
    if (row.status === "in_progress") {
      await db.batch([
        ...ledger,
        db.prepare("UPDATE jobs SET spent_micro = spent_micro + ?, reserved_micro = MAX(0, reserved_micro - ?) WHERE id = ?").bind(spent, row.reserved_micro, row.job_id),
        db.prepare("UPDATE batches SET status = 'settled', updated_at = ? WHERE id = ?").bind(now, row.id),
      ]);
    }
    return out;
  }

  /**
   * Batches whose job ended early (cancelled, failed, budget-stopped) still
   * cost whatever they processed. Ask the API to cancel them and, once they
   * have ended, settle the real cost into the ledger.
   */
  async settleOrphans(): Promise<number> {
    const rows = await this.deps.db
      .prepare(
        `SELECT b.batch_id FROM batches b JOIN jobs j ON j.id = b.job_id
         WHERE b.status = 'in_progress' AND j.status != 'running' LIMIT 10`,
      )
      .all<{ batch_id: string }>();
    let settled = 0;
    for (const { batch_id } of rows.results) {
      try {
        const client = makeClient(this.deps);
        const batch = await client.messages.batches.retrieve(batch_id);
        if (batch.processing_status === "in_progress") await client.messages.batches.cancel(batch_id);
        else if (batch.processing_status === "ended") {
          await this.collect(null, batch_id);
          settled++;
        }
      } catch (e) {
        console.error("batch settle failed", e instanceof Error ? e.name : "error");
      }
    }
    return settled;
  }
}
