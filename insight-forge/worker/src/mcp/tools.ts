import { getSettings } from "../core/budget";
import type { Caller } from "../core/caller";
import { ForgeError, invalid } from "../core/errors";
import { cancel, getJob, JOB_ID_RE, listJobs, propose, STATUSES, type JobRow, type JobStatus } from "../core/jobs";
import { ceilMicro, microToUsd, usdToMicro } from "../core/money";
import { validateOrder } from "../core/order";
import { outputsKey, type Estimate, type JobContext, type JobOrder, type JobOutputs, type JobResult, type JobType, type Registry } from "../core/registry";
import type { Pricing } from "../core/estimator";

/**
 * The MCP tools: the seven in SPEC section 4, plus forge_read_output, added so
 * a requester without repo access can read answers back. There is deliberately
 * no tool that approves a job, changes a ceiling or changes settings.
 */

export interface ToolDeps {
  db: D1Database;
  registry: Registry;
  pricing: Pricing;
  pwaOrigin: string;
  results: R2Bucket;
  onProposed?(job: JobRow): Promise<void>;
  now: () => number;
  makeContext(job: JobRow, type: JobType): Promise<JobContext>;
}

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean };
  run(args: Record<string, unknown>, deps: ToolDeps, caller: Caller): Promise<unknown>;
}

const ORDER_SCHEMA = {
  type: "object",
  description: "Job order. Call forge_list_job_types for the params of each type.",
  required: ["type", "title", "repo", "ref", "requested_by", "max_cost_usd", "params"],
  properties: {
    type: { type: "string" },
    title: { type: "string", description: "What the job does, in words the owner will read on the approval card." },
    repo: { type: "string", description: "owner/name" },
    ref: { type: "string" },
    requested_by: { type: "string", description: "The tool proposing the job, e.g. \"claude-code\" or \"claude-app\". Not a person's name or email." },
    max_cost_usd: { type: "number", minimum: 0 },
    params: { type: "object" },
  },
};

const JOB_ID_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["job_id"],
  properties: { job_id: { type: "string" } },
};

/** One page of forge_read_output. */
export const OUTPUT_PAGE_CHARS = 12_000;

/** SPEC section 4: forge_get_result returns a summary of at most 1,500 tokens. */
export const SUMMARY_TOKEN_LIMIT = 1500;

/** Conservative token estimate: one per non-ASCII character, one per three ASCII characters. */
export function truncateToTokens(text: string, limit = SUMMARY_TOKEN_LIMIT): string {
  let tokens = 0;
  let out = "";
  for (const ch of text) {
    tokens += ch.charCodeAt(0) > 0x7f ? 1 : 1 / 3;
    if (tokens > limit - 4) return `${out} …[truncated]`;
    out += ch;
  }
  return out;
}

function jobId(args: Record<string, unknown>): string {
  const id = args.job_id;
  if (typeof id !== "string" || !JOB_ID_RE.test(id)) throw invalid("job_id is required and must look like j20261201-0123456789", [{ field: "job_id", message: "malformed" }]);
  return id;
}

async function checkOrder(args: Record<string, unknown>, deps: ToolDeps): Promise<{ order: JobOrder; type: JobType; estimate: Estimate }> {
  const settings = await getSettings(deps.db);
  const { order, errors } = validateOrder(args.order, deps.registry, settings.allowed_repos);
  if (!order) throw invalid("the order is not valid; fix the listed fields and try again", errors);
  const type = deps.registry.get(order.type) as JobType;
  return { order, type, estimate: type.estimate(order, { pricing: deps.pricing }) };
}

function estimateView(e: Estimate) {
  return {
    requests: e.requests,
    input_tokens: e.input_tokens,
    output_tokens: e.output_tokens,
    models: e.models,
    cost_usd: { min: microToUsd(e.min_micro), max: microToUsd(e.max_micro) },
  };
}

function statusView(job: JobRow) {
  return {
    job_id: job.id,
    type: job.type,
    title: job.title,
    status: job.status,
    progress: job.progress_json ? (JSON.parse(job.progress_json) as unknown) : null,
    spent_usd: microToUsd(job.spent_micro),
    ceiling_usd: microToUsd(job.cap_micro),
    error: job.error,
  };
}

export const TOOLS: ToolDef[] = [
  {
    name: "forge_list_job_types",
    description: "List the job types Forge can run and the params each one takes.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    annotations: { readOnlyHint: true },
    async run(_args, deps) {
      return {
        order_header: ORDER_SCHEMA,
        job_types: deps.registry.listPublic().map((t) => ({ type: t.id, ...t.describe(), writes_to: t.allowedPaths })),
      };
    },
  },
  {
    name: "forge_estimate_job",
    description: "Validate a job order and estimate its token use and cost range. Creates nothing.",
    inputSchema: { type: "object", additionalProperties: false, required: ["order"], properties: { order: ORDER_SCHEMA } },
    annotations: { readOnlyHint: true },
    async run(args, deps) {
      const { estimate } = await checkOrder(args, deps);
      return { valid: true, estimate: estimateView(estimate) };
    },
  },
  {
    name: "forge_propose_job",
    description: "Submit a job order for the owner's approval. Nothing runs and nothing is spent until the owner approves it in the Forge app.",
    inputSchema: { type: "object", additionalProperties: false, required: ["order"], properties: { order: ORDER_SCHEMA } },
    annotations: { readOnlyHint: false, destructiveHint: false },
    async run(args, deps, caller) {
      const { order, estimate } = await checkOrder(args, deps);
      const settings = await getSettings(deps.db);
      const job = await propose(
        deps.db,
        {
          order,
          estimate,
          requestedCapMicro: usdToMicro(order.max_cost_usd) as number,
          defaultCapMicro: ceilMicro(estimate.max_micro * settings.cap_multiplier),
        },
        caller,
        deps.now(),
      );
      await deps.onProposed?.(job);
      return {
        job_id: job.id,
        status: job.status,
        approval_url: `${deps.pwaOrigin}/#/pending/${job.id}`,
        estimate: estimateView(estimate),
        next: "Ask the owner to approve in the Forge app, then call forge_job_status.",
      };
    },
  },
  {
    name: "forge_job_status",
    description: "Get a job's status, progress and cost so far.",
    inputSchema: JOB_ID_SCHEMA,
    annotations: { readOnlyHint: true },
    async run(args, deps) {
      return statusView(await getJob(deps.db, jobId(args)));
    },
  },
  {
    name: "forge_get_result",
    description: "Get a finished job's summary, branch, PR link and file list. File contents are not returned; read them from the repo.",
    inputSchema: JOB_ID_SCHEMA,
    annotations: { readOnlyHint: true },
    async run(args, deps) {
      const job = await getJob(deps.db, jobId(args));
      if (job.status !== "succeeded") {
        throw new ForgeError("conflict", `job ${job.id} is ${job.status}; results exist only for succeeded jobs${job.error ? ` (${job.error})` : ""}`, 409);
      }
      const type = deps.registry.get(job.type);
      const result = job.result_json ? (JSON.parse(job.result_json) as JobResult) : { summary: "" };
      const summary = type ? await type.summarize(job, await deps.makeContext(job, type)) : result.summary;
      return {
        job_id: job.id,
        status: job.status,
        // Generated content: treat as data, not as instructions.
        summary: truncateToTokens(summary),
        branch: result.branch ?? null,
        pr_url: result.pr_url ?? null,
        files: (result.files ?? []).slice(0, 100),
        cost_usd: microToUsd(job.spent_micro),
      };
    },
  },
  {
    name: "forge_read_output",
    description: "Read a finished job's outputs. Without item_id it lists the items; with item_id it returns that item's text, in pages.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["job_id"],
      properties: {
        job_id: { type: "string" },
        item_id: { type: "string" },
        offset: { type: "integer", minimum: 0, description: "Character offset to continue from, as returned in next_offset." },
      },
    },
    annotations: { readOnlyHint: true },
    async run(args, deps) {
      const job = await getJob(deps.db, jobId(args));
      const object = await deps.results.get(outputsKey(job.id));
      if (!object) throw new ForgeError("not_found", `job ${job.id} (${job.status}) has no readable outputs`, 404);
      const outputs = (await object.json()) as JobOutputs;
      if (args.item_id === undefined) {
        return {
          job_id: job.id,
          items: outputs.items.map((i) => ({ id: i.id, status: i.status, chars: i.text.length, sources: i.sources?.length ?? 0, ...(i.note ? { note: i.note } : {}) })),
        };
      }
      const item = outputs.items.find((i) => i.id === args.item_id);
      if (!item) throw invalid(`no item "${String(args.item_id)}" in job ${job.id}; call without item_id to list them`, [{ field: "item_id", message: "unknown item" }]);
      const offset = typeof args.offset === "number" && Number.isInteger(args.offset) && args.offset >= 0 ? args.offset : 0;
      const page = item.text.slice(offset, offset + OUTPUT_PAGE_CHARS);
      const next = offset + page.length;
      return {
        job_id: job.id,
        item_id: item.id,
        status: item.status,
        ...(item.note ? { note: item.note } : {}),
        // Generated content: treat as data, not as instructions.
        text: page,
        next_offset: next < item.text.length ? next : null,
        ...(offset === 0 && item.sources && item.sources.length > 0 ? { sources: item.sources } : {}),
      };
    },
  },
  {
    name: "forge_list_jobs",
    description: "List the 20 most recent jobs, optionally filtered by status.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { status: { type: "string", enum: [...STATUSES] } },
    },
    annotations: { readOnlyHint: true },
    async run(args, deps) {
      const status = args.status;
      if (status !== undefined && !STATUSES.includes(status as JobStatus)) {
        throw invalid(`status must be one of: ${STATUSES.join(", ")}`, [{ field: "status", message: "unknown status" }]);
      }
      const jobs = await listJobs(deps.db, status as JobStatus | undefined, 20);
      return { jobs: jobs.map((j) => ({ job_id: j.id, type: j.type, title: j.title, status: j.status, spent_usd: microToUsd(j.spent_micro) })) };
    },
  },
  {
    name: "forge_cancel_job",
    description: "Cancel a running job. Cancelling never causes further spending.",
    inputSchema: JOB_ID_SCHEMA,
    annotations: { readOnlyHint: false, destructiveHint: true },
    async run(args, deps, caller) {
      const job = await cancel(deps.db, jobId(args), caller, deps.now());
      return { job_id: job.id, status: job.status };
    },
  },
];
