import type { JobRow } from "../../core/jobs";
import type { FieldError, JobContext, JobOrder, JobResult, JobStep, JobType } from "../../core/registry";

/**
 * Test job type. Calls no model and costs nothing: it waits one cron round and
 * returns its message, optionally writing forge/echo/<job_id>.txt to the repo.
 * It exists to exercise the whole job lifecycle for free.
 */

interface EchoParams {
  message: string;
  write_file?: boolean;
}

const MAX_MESSAGE = 2000;

function paramsOf(job: JobRow): EchoParams {
  return (JSON.parse(job.order_json) as JobOrder).params as unknown as EchoParams;
}

export const echoJobType: JobType = {
  id: "echo",

  describe() {
    return {
      summary: "Free test job: waits one scheduler round, then returns the message. Calls no model.",
      params_schema: {
        type: "object",
        additionalProperties: false,
        required: ["message"],
        properties: {
          message: { type: "string", minLength: 1, maxLength: MAX_MESSAGE },
          write_file: { type: "boolean", description: "Also commit forge/echo/<job_id>.txt to the repo on branch forge/<job_id>." },
        },
      },
    };
  },

  validate(order) {
    const errors: FieldError[] = [];
    const p = order.params;
    for (const k of Object.keys(p)) if (k !== "message" && k !== "write_file") errors.push({ field: `params.${k}`, message: "unknown field" });
    if (typeof p.message !== "string" || p.message.length === 0) errors.push({ field: "params.message", message: "required, non-empty string" });
    else if (p.message.length > MAX_MESSAGE) errors.push({ field: "params.message", message: `must be at most ${MAX_MESSAGE} characters` });
    if (p.write_file !== undefined && typeof p.write_file !== "boolean") errors.push({ field: "params.write_file", message: "must be true or false" });
    return errors;
  },

  estimate() {
    return { requests: 0, input_tokens: 0, output_tokens: 0, models: [], min_micro: 0, max_micro: 0 };
  },

  allowedPaths: ["forge/"],

  async start(): Promise<JobStep> {
    return { progress: { done: 0, total: 1, note: "waiting for the next scheduler round" }, state: { ticks: 0 } };
  },

  async onTick(job, ctx: JobContext): Promise<JobStep> {
    const params = paramsOf(job);
    const result: JobResult = { summary: params.message, files: [] };
    await ctx.results.put(`results/${job.id}/echo.txt`, params.message);
    if (params.write_file === true) {
      const written = await ctx.github.writeFiles(
        [
          { path: `forge/echo/${job.id}.txt`, content: params.message },
          { path: `forge/jobs/${job.id}.json`, content: `${JSON.stringify(JSON.parse(job.order_json), null, 2)}\n` },
        ],
        `forge: echo ${job.id}`,
      );
      result.branch = written.branch;
      result.pr_url = written.pr_url;
      result.files = written.files;
    }
    return { progress: { done: 1, total: 1 }, state: { ticks: 1 }, finish: { status: "succeeded", result } };
  },

  async onCallback(): Promise<JobStep> {
    return {};
  },

  async summarize(job) {
    const result = job.result_json ? (JSON.parse(job.result_json) as JobResult) : null;
    return result ? result.summary : "";
  },
};
