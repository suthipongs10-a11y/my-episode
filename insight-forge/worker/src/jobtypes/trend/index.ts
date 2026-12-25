import type { JobRow } from "../../core/jobs";
import { outputsKey, type JobContext, type JobOrder, type JobOutputs, type JobResult, type JobStep, type JobType } from "../../core/registry";
import { batchEngine } from "../prompt_batch";
import {
  buildBatchParams, checkParams, DEPTHS, DOMAINS, HORIZONS, MAX_FOCUS, MAX_NOTE, MAX_REGIONS, MAX_TOPIC_CHARS, MAX_TOPICS, PLATFORMS, REGIONS, type TrendParams,
} from "./params";

export const TREND_TYPE_ID = "trend.report";
export { buildBatchParams, researchItems } from "./params";

const SUMMARY_ID = "_summary";

/**
 * The job's state is the batch engine's own ({ stage, batch_id }), plus a
 * marker saved just before each submission and cleared once the batch id is
 * saved. No state at all means nothing was submitted yet.
 */
interface State {
  stage?: string;
  batch_id?: string;
  submitting?: string;
}

function stateOf(job: JobRow): State {
  if (!job.state_json) return {};
  const parsed = JSON.parse(job.state_json) as State | null;
  return parsed && typeof parsed === "object" ? parsed : {};
}

/**
 * A context whose batch submissions are checkpoint-safe: the marker before
 * the submission, the batch id right after it. A later tick that finds the
 * marker knows the invocation died in between and will not pay twice.
 */
function guardSubmits(ctx: JobContext, base: State): JobContext {
  const submitBatch: JobContext["claude"]["submitBatch"] = async (stage, requests) => {
    await ctx.checkpoint({ state: { ...base, submitting: stage } });
    const r = await ctx.claude.submitBatch(stage, requests);
    await ctx.checkpoint({ state: { stage, batch_id: r.batchId }, progress: { done: 0, total: requests.length, note: stage === "summary" ? "writing the report" : "research batch submitted" } });
    return r;
  };
  return { ...ctx, claude: { ...ctx.claude, submitBatch } };
}

/** The order's params, checked. Orders that reach start/onTick were validated, so a failure here is a bug. */
function paramsOf(order: JobOrder): TrendParams {
  const { params, errors } = checkParams(order.params);
  if (!params) throw new Error(`invalid trend.report params: ${errors.map((e) => `${e.field} ${e.message}`).join("; ")}`);
  return params;
}

const batchParamsOf = (job: JobRow) => buildBatchParams(paramsOf(JSON.parse(job.order_json) as JobOrder));

/**
 * After the engine finishes: put the report first and mark every text item as
 * Markdown for the app's renderer. The result summary stays the report itself
 * (it begins with the headline the report prompt asks for), because a
 * scheduled run hands that summary to the next run as "the previous report".
 */
async function polish(job: JobRow, ctx: JobContext, step: JobStep): Promise<JobStep> {
  if (!step.finish) return step;
  const stored = await ctx.results.get(outputsKey(job.id));
  const outputs = stored ? ((await stored.json()) as JobOutputs) : null;
  if (!outputs) return step;
  outputs.items = [
    ...outputs.items.filter((i) => i.id === SUMMARY_ID),
    ...outputs.items.filter((i) => i.id !== SUMMARY_ID),
  ].map((i) => (i.text !== "" ? { ...i, format: "markdown" as const } : i));
  await ctx.results.put(outputsKey(job.id), JSON.stringify(outputs));
  return step;
}

export const trendJobType: JobType = {
  id: TREND_TYPE_ID,

  describe() {
    return {
      summary:
        "Trend and opportunity research for games and apps. Runs many web-search research angles (rising and declining genres, chart movers, platform shifts, monetisation, audience, technology, funding, marketing costs, saturated versus underserved niches, one market view per region, plus owner topics) through the Batch API, then writes one Thai report: what is hot now, what is coming per horizon with confidence, market by market, a scored opportunity table, top bets with first steps and cheap validation, risks, sources. The estimate is an exact worst case. Read the report with forge_read_output item _summary. Describe the studio in params.focus for realistic recommendations. Schedules fill params.context_note themselves (date and previous report); do not set it.",
      params_schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          domains: { type: "array", minItems: 1, uniqueItems: true, items: { type: "string", enum: [...DOMAINS] }, description: "What to research. Default both." },
          regions: { type: "array", minItems: 1, maxItems: MAX_REGIONS, uniqueItems: true, items: { type: "string", enum: [...REGIONS] }, description: "Markets to cover; each adds one research item. Default global, TH, SEA." },
          platforms: { type: "array", minItems: 1, uniqueItems: true, items: { type: "string", enum: [...PLATFORMS] }, description: "Limit to these platforms. Default all." },
          horizons: { type: "array", minItems: 1, uniqueItems: true, items: { type: "string", enum: [...HORIZONS] }, description: "now, 6m, 12m, 24m. Default now and 12m." },
          focus: { type: "string", maxLength: MAX_FOCUS, description: "The studio's situation: team size, skills, budget, liked genres, existing products. Used to judge which opportunities are feasible." },
          topics: { type: "array", maxItems: MAX_TOPICS, items: { type: "string", minLength: 1, maxLength: MAX_TOPIC_CHARS }, description: "Extra topics to research, one research item each." },
          depth: { type: "string", enum: [...DEPTHS], description: "standard (about 9 to 16 research items, 6 searches each, report by sonnet) or deep (about 18 to 30 items, 10 searches each, report by opus). Default standard." },
          context_note: { type: "string", maxLength: MAX_NOTE, description: "Internal: filled by schedules with today's date and the previous report. Do not set it by hand." },
          save_to_repo: { type: "boolean", description: "Also commit the report and research notes to forge/outputs/<job_id>/ on branch forge/<job_id> and open a PR." },
        },
      },
    };
  },

  validate(order) {
    const { params, errors } = checkParams(order.params);
    if (!params) return errors;
    // The generated batch params must also pass the engine's own checks.
    return batchEngine.validate(order, buildBatchParams(params)).slice(0, 30);
  },

  estimate(order, ctx) {
    return batchEngine.estimate(order, buildBatchParams(paramsOf(order)), ctx);
  },

  allowedPaths: ["forge/outputs/", "forge/jobs/"],

  // No outside call here: start() runs inside the approving request's
  // waitUntil, which Cloudflare may cut off about 30 s after the response, so
  // a batch submitted here could be paid for and never recorded. The first
  // tick submits it.
  async start(job): Promise<JobStep> {
    const items = (batchParamsOf(job).items as unknown[]).length;
    return { progress: { done: 0, total: items + 1, note: "queued: research starts within a few minutes" }, state: {} };
  },

  async onTick(job, ctx): Promise<JobStep> {
    const params = batchParamsOf(job);
    const st = stateOf(job);
    if (st.submitting) {
      return {
        finish: {
          status: "failed",
          error: `The ${st.submitting === "summary" ? "report" : "research"} batch was being submitted to Claude when the Worker was stopped, before its id was saved. The job stops here rather than risk paying for the same batch twice; a batch that was recorded before the stop is cancelled and settled automatically. Order the report again to retry.`,
        },
      };
    }
    const guarded = guardSubmits(ctx, st);
    if (!st.batch_id) return batchEngine.start(job, params, guarded);
    return polish(job, ctx, await batchEngine.onTick({ ...job, state_json: JSON.stringify({ stage: st.stage, batch_id: st.batch_id }) }, params, guarded));
  },

  async onCallback(): Promise<JobStep> {
    return {};
  },

  async summarize(job) {
    return job.result_json ? (JSON.parse(job.result_json) as JobResult).summary : "";
  },
};
