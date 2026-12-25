import type { JobStep, JobType } from "../../core/registry";

/** STUB, replaced by the trend.report builder. */
export const TREND_TYPE_ID = "trend.report";

export const trendJobType: JobType = {
  id: TREND_TYPE_ID,
  internal: true,
  describe: () => ({ summary: "not built yet", params_schema: { type: "object" } }),
  validate: () => [{ field: "type", message: "not built yet" }],
  estimate: () => ({ requests: 0, input_tokens: 0, output_tokens: 0, models: [], min_micro: 0, max_micro: 0 }),
  allowedPaths: [],
  start: async (): Promise<JobStep> => ({ finish: { status: "failed", error: "not built yet" } }),
  onTick: async (): Promise<JobStep> => ({ finish: { status: "failed", error: "not built yet" } }),
  onCallback: async (): Promise<JobStep> => ({}),
  summarize: async () => "",
};
