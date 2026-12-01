import type { Pricing } from "./estimator";
import type { JobRow } from "./jobs";

/** The order header shared by every job type (SPEC section 5). */
export interface JobOrder {
  type: string;
  title: string;
  repo: string;
  ref: string;
  requested_by: string;
  max_cost_usd: number;
  params: Record<string, unknown>;
}

export interface FieldError {
  field: string;
  message: string;
}

export interface Estimate {
  requests: number;
  input_tokens: number;
  output_tokens: number;
  /** Short model keys from the pricing table this job would call. */
  models: string[];
  min_micro: number;
  max_micro: number;
}

export interface FileWrite {
  path: string;
  content: string;
}

export interface WriteResult {
  branch: string;
  commit: string;
  pr_url: string | null;
  files: string[];
}

/** GitHub access already scoped to one job: its repo, ref, branch and allowedPaths. */
export interface JobGitHub {
  readFile(path: string): Promise<string>;
  listDir(path: string): Promise<string[]>;
  writeFiles(files: FileWrite[], message: string, pr?: { title: string; body: string }): Promise<WriteResult>;
  dispatchWorkflow(workflow: string, inputs: Record<string, string>): Promise<void>;
}

/** Claude access already scoped to one job. Every call is ceiling-checked and ledgered. */
export interface JobClaude {
  messages(params: Record<string, unknown>): Promise<unknown>;
}

export interface EstimateContext {
  pricing: Pricing;
}

export interface JobContext extends EstimateContext {
  now: number;
  results: R2Bucket;
  github: JobGitHub;
  claude: JobClaude;
}

export interface JobResult {
  summary: string;
  branch?: string;
  pr_url?: string | null;
  files?: string[];
  findings?: unknown[];
}

/** What a job type hands back to the runner. Job types never write status themselves. */
export interface JobStep {
  progress?: { done: number; total: number; note?: string };
  state?: unknown;
  finish?: { status: "succeeded"; result: JobResult } | { status: "failed"; error: string };
}

/** The job type contract (BUILD_PLAN section 2). Core knows job types only through this. */
export interface JobType {
  id: string;
  describe(): { summary: string; params_schema: Record<string, unknown> };
  validate(order: JobOrder): FieldError[];
  estimate(order: JobOrder, ctx: EstimateContext): Estimate;
  allowedPaths: string[];
  start(job: JobRow, ctx: JobContext): Promise<JobStep>;
  onTick(job: JobRow, ctx: JobContext): Promise<JobStep>;
  onCallback(job: JobRow, payload: unknown, ctx: JobContext): Promise<JobStep>;
  summarize(job: JobRow, ctx: JobContext): Promise<string>;
}

export class Registry {
  private readonly types = new Map<string, JobType>();

  register(type: JobType): this {
    if (this.types.has(type.id)) throw new Error(`job type already registered: ${type.id}`);
    for (const p of type.allowedPaths) {
      if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*\/$/.test(p) || p.split("/").includes("..")) {
        throw new Error(`job type ${type.id}: invalid allowedPaths entry "${p}"`);
      }
    }
    this.types.set(type.id, type);
    return this;
  }

  get(id: string): JobType | undefined {
    return this.types.get(id);
  }

  list(): JobType[] {
    return [...this.types.values()];
  }
}
