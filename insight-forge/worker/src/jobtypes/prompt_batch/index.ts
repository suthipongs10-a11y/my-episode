import { ceilMicro } from "../../core/money";
import { costMicro, inputTokenBound, maxRequestCostMicro, resolveModel } from "../../core/estimator";
import type { JobRow } from "../../core/jobs";
import {
  outputsKey, type BatchRequest, type FieldError, type JobContext, type JobOrder, type JobOutputs, type JobResult, type JobStep, type JobType,
} from "../../core/registry";

/**
 * General-purpose job type: run one prompt per item through the Batch API,
 * all sharing an optional system prompt, and keep every answer as an output
 * the requester can read back. Optionally commits the answers to the repo.
 */

interface Item {
  id: string;
  prompt: string;
}

interface Params {
  model: string;
  max_tokens: number;
  system?: string;
  items: Item[];
  save_to_repo?: boolean;
}

const MODELS = ["haiku", "sonnet", "opus", "fable"];
const MAX_ITEMS = 100;
const MAX_PROMPT_CHARS = 30_000;
const MAX_SYSTEM_CHARS = 30_000;
const MAX_OUTPUT_TOKENS = 16_000;
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;

const paramsOf = (job: JobRow) => (JSON.parse(job.order_json) as JobOrder).params as unknown as Params;

function requestsOf(p: Params): BatchRequest[] {
  return p.items.map((item) => ({
    custom_id: item.id,
    params: {
      model: p.model,
      max_tokens: p.max_tokens,
      ...(p.system ? { system: p.system } : {}),
      messages: [{ role: "user", content: item.prompt }],
    },
  }));
}

export const promptBatchJobType: JobType = {
  id: "prompt.batch",

  describe() {
    return {
      summary:
        "Run many independent prompts through the Batch API (half price, usually done within an hour). Each item gets its own answer; read answers back with forge_read_output. Best for bulk drafting, rewriting, translating, classifying or checking many pieces against one shared instruction.",
      params_schema: {
        type: "object",
        additionalProperties: false,
        required: ["model", "max_tokens", "items"],
        properties: {
          model: { type: "string", enum: MODELS, description: "haiku for volume, sonnet for quality prose, opus/fable only when the task needs it." },
          max_tokens: { type: "integer", minimum: 1, maximum: MAX_OUTPUT_TOKENS, description: "Upper limit per answer, including the model's thinking. Drives the worst-case price." },
          system: { type: "string", maxLength: MAX_SYSTEM_CHARS, description: "Shared instructions, context and output format for every item." },
          items: {
            type: "array",
            minItems: 1,
            maxItems: MAX_ITEMS,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "prompt"],
              properties: {
                id: { type: "string", pattern: ID_RE.source, description: "Short unique slug; becomes the output file name." },
                prompt: { type: "string", minLength: 1, maxLength: MAX_PROMPT_CHARS },
              },
            },
          },
          save_to_repo: { type: "boolean", description: "Also commit answers to forge/outputs/<job_id>/<id>.md on branch forge/<job_id> and open a PR." },
        },
      },
    };
  },

  validate(order) {
    const errors: FieldError[] = [];
    const p = order.params as Partial<Params> & Record<string, unknown>;
    const known = new Set(["model", "max_tokens", "system", "items", "save_to_repo"]);
    for (const k of Object.keys(p)) if (!known.has(k)) errors.push({ field: `params.${k}`, message: "unknown field" });
    if (typeof p.model !== "string" || !MODELS.includes(p.model)) errors.push({ field: "params.model", message: `must be one of: ${MODELS.join(", ")}` });
    if (typeof p.max_tokens !== "number" || !Number.isInteger(p.max_tokens) || p.max_tokens < 1 || p.max_tokens > MAX_OUTPUT_TOKENS) {
      errors.push({ field: "params.max_tokens", message: `must be an integer from 1 to ${MAX_OUTPUT_TOKENS}` });
    }
    if (p.system !== undefined && (typeof p.system !== "string" || p.system.length > MAX_SYSTEM_CHARS)) {
      errors.push({ field: "params.system", message: `must be a string of at most ${MAX_SYSTEM_CHARS} characters` });
    }
    if (p.save_to_repo !== undefined && typeof p.save_to_repo !== "boolean") errors.push({ field: "params.save_to_repo", message: "must be true or false" });
    if (!Array.isArray(p.items) || p.items.length === 0 || p.items.length > MAX_ITEMS) {
      errors.push({ field: "params.items", message: `must be a list of 1 to ${MAX_ITEMS} items` });
      return errors;
    }
    const seen = new Set<string>();
    p.items.forEach((item: unknown, i) => {
      const it = item as Partial<Item> | null;
      if (typeof it !== "object" || it === null) return void errors.push({ field: `params.items[${i}]`, message: "must be an object with id and prompt" });
      if (typeof it.id !== "string" || !ID_RE.test(it.id)) errors.push({ field: `params.items[${i}].id`, message: "lowercase letters, digits, - and _, at most 40 characters" });
      else if (seen.has(it.id)) errors.push({ field: `params.items[${i}].id`, message: "repeated id" });
      else seen.add(it.id);
      if (typeof it.prompt !== "string" || it.prompt.length === 0 || it.prompt.length > MAX_PROMPT_CHARS) {
        errors.push({ field: `params.items[${i}].prompt`, message: `required, at most ${MAX_PROMPT_CHARS} characters` });
      }
    });
    return errors.slice(0, 20);
  },

  estimate(order, ctx) {
    const p = order.params as unknown as Params;
    const { key, apiId } = resolveModel(ctx.pricing, p.model);
    let min = 0;
    let max = 0;
    let input = 0;
    for (const r of requestsOf(p)) {
      // Worst case: every byte a token, every answer at its limit. Likely case:
      // about a third as many tokens as bytes for Thai, answers a quarter full.
      // The same bound the gateway reserves, so the maximum is exact.
      const bound = inputTokenBound({ ...r.params, model: apiId });
      input += bound;
      max += maxRequestCostMicro(ctx.pricing, key, bound, p.max_tokens, true);
      min += costMicro(
        ctx.pricing, key,
        { input_tokens: Math.ceil(bound / 4), output_tokens: Math.ceil(p.max_tokens / 4), cache_write_tokens: 0, cache_read_tokens: 0 },
        true,
      );
    }
    return { requests: p.items.length, input_tokens: input, output_tokens: p.items.length * p.max_tokens, models: [key], min_micro: ceilMicro(Math.min(min, max)), max_micro: max };
  },

  allowedPaths: ["forge/"],

  async start(job, ctx: JobContext): Promise<JobStep> {
    const p = paramsOf(job);
    const { batchId } = await ctx.claude.submitBatch("answer", requestsOf(p));
    return { progress: { done: 0, total: p.items.length, note: "batch submitted" }, state: { batch_id: batchId } };
  },

  async onTick(job, ctx: JobContext): Promise<JobStep> {
    const p = paramsOf(job);
    const state = job.state_json ? (JSON.parse(job.state_json) as { batch_id?: string }) : {};
    if (!state.batch_id) return { finish: { status: "failed", error: "the batch was never submitted" } };
    const poll = await ctx.claude.pollBatch(state.batch_id);
    if (!poll.ended) return { progress: { done: poll.done, total: p.items.length, note: "waiting for the batch" } };

    const results = await ctx.claude.collectBatch(state.batch_id);
    const byId = new Map(results.map((r) => [r.custom_id, r]));
    const outputs: JobOutputs = {
      items: p.items.map((item) => {
        const r = byId.get(item.id);
        if (!r) return { id: item.id, status: "missing", text: "", note: "no result came back for this item" };
        if (r.status !== "succeeded") return { id: item.id, status: r.status, text: "", note: r.error ?? undefined };
        const cut = r.stop_reason === "max_tokens";
        const refused = r.stop_reason === "refusal";
        return {
          id: item.id,
          status: refused ? "refused" : cut ? "truncated" : "ok",
          text: r.text,
          ...(cut ? { note: "the answer hit max_tokens and is cut off" } : refused ? { note: "the model declined this item" } : {}),
        };
      }),
    };
    await ctx.results.put(outputsKey(job.id), JSON.stringify(outputs));

    const ok = outputs.items.filter((i) => i.status === "ok").length;
    const flagged = outputs.items.filter((i) => i.status !== "ok");
    const result: JobResult = {
      summary:
        `${ok} of ${outputs.items.length} items answered cleanly with ${p.model}.` +
        (flagged.length > 0 ? ` Flagged: ${flagged.map((i) => `${i.id} (${i.status})`).join(", ")}.` : "") +
        " Read answers with forge_read_output.",
      files: [],
    };
    if (p.save_to_repo === true) {
      const written = await ctx.github.writeFiles(
        [
          ...outputs.items.filter((i) => i.text !== "").map((i) => ({ path: `forge/outputs/${job.id}/${i.id}.md`, content: `${i.text}\n` })),
          { path: `forge/jobs/${job.id}.json`, content: `${JSON.stringify(JSON.parse(job.order_json), null, 2)}\n` },
        ],
        `forge: ${job.id} outputs`,
        { title: `Forge: ${job.title}`.slice(0, 200), body: `Job \`${job.id}\`. ${ok} of ${outputs.items.length} items answered cleanly.` },
      );
      result.branch = written.branch;
      result.pr_url = written.pr_url;
      result.files = written.files;
    }
    if (ok === 0) return { progress: { done: outputs.items.length, total: outputs.items.length }, finish: { status: "failed", error: `no item succeeded: ${flagged.map((i) => `${i.id} (${i.status})`).join(", ").slice(0, 500)}` } };
    return { progress: { done: outputs.items.length, total: outputs.items.length }, finish: { status: "succeeded", result } };
  },

  async onCallback(): Promise<JobStep> {
    return {};
  },

  async summarize(job) {
    return job.result_json ? (JSON.parse(job.result_json) as JobResult).summary : "";
  },
};
