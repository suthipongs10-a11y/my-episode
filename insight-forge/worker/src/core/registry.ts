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
  /**
   * Worst-case spending on outside services, for job types that use them. The
   * approved estimate is also the job's ceiling with that service: a service
   * module never lets a job spend more than its entry here.
   */
  external?: ExternalCost[];
}

export type ExternalService = "meshy" | "gemini" | "cartesia";

export interface ExternalCost {
  service: ExternalService;
  /** Integer, in `unit`. */
  amount: number;
  unit: "credits" | "usd_micro";
}

/** A file to commit: text in `content`, or binary (pictures, audio, models) in `bytes`. */
/**
 * A file to commit: text, bytes, or bytes loaded only when the commit uploads
 * it (`load`, with its `size` known up front), so a commit of many large files
 * holds one in memory at a time. Binary files are limited to 10 MB.
 */
export type FileWrite =
  | { path: string; content: string; bytes?: never; load?: never }
  | { path: string; bytes: Uint8Array; content?: never; load?: never }
  | { path: string; load: () => Promise<Uint8Array>; size: number; content?: never; bytes?: never };

export interface WriteResult {
  branch: string;
  commit: string;
  pr_url: string | null;
  files: string[];
}

/** GitHub access already scoped to one job: its repo, ref, branch and allowedPaths. */
export interface JobGitHub {
  readFile(path: string): Promise<string>;
  /** A binary file, up to 20 MB (reference pictures kept in the game repo). */
  /** maxBytes is checked against GitHub's reported size before the content is fetched. */
  readFileBytes(path: string, maxBytes?: number): Promise<Uint8Array>;
  listDir(path: string): Promise<string[]>;
  writeFiles(files: FileWrite[], message: string, pr?: { title: string; body: string }): Promise<WriteResult>;
  dispatchWorkflow(workflow: string, inputs: Record<string, string>): Promise<void>;
}

export interface BatchRequest {
  custom_id: string;
  params: Record<string, unknown>;
}

export interface BatchItemResult {
  custom_id: string;
  status: "succeeded" | "errored" | "canceled" | "expired";
  text: string;
  /** Web pages the answer cites or links, when the request used web search. */
  sources: string[];
  /** Error codes web search returned during this request, if any. */
  search_errors: string[];
  stop_reason: string | null;
  error: string | null;
}

/** Claude access already scoped to one job. Every call is ceiling-checked and ledgered. */
export interface JobClaude {
  messages(params: Record<string, unknown>): Promise<unknown>;
  /** Reserves the batch's worst-case cost against the ceilings, then submits it. */
  submitBatch(stage: string, requests: BatchRequest[]): Promise<{ batchId: string }>;
  pollBatch(batchId: string): Promise<{ ended: boolean; done: number; total: number }>;
  /** Records real usage in the ledger, releases the reservation, returns the outputs. */
  collectBatch(batchId: string): Promise<BatchItemResult[]>;
}

/**
 * Convention for job outputs a requester may read back item by item:
 * one R2 object at results/<job_id>/outputs.json holding this shape.
 */
export interface JobOutputs {
  items: { id: string; status: string; text: string; note?: string; sources?: string[]; search_errors?: string[]; format?: "html" | "sprite" | "image" | "audio" | "model" | "markdown"; shots?: string[]; files?: MediaFile[] }[];
}
/**
 * A stored media file of a job (picture, voice line, 3D model or its
 * thumbnail), served to the owner by GET /api/files/<key>. Keys live under
 * results/<job_id>/(images|audio|models)/.
 */
export interface MediaFile {
  key: string;
  kind: "image" | "audio" | "model" | "thumbnail";
  mime: string;
  bytes: number;
  /** Pixel size of pictures and thumbnails. */
  width?: number;
  height?: number;
  /** Length of voice lines in seconds, when known. */
  seconds?: number;
}

export const outputsKey = (jobId: string) => `results/${jobId}/outputs.json`;

/** A screenshot of an HTML page, or why there is none. */
export type ScreenshotResult = { ok: true; jpeg: Uint8Array } | { ok: false; reason: string; retry: boolean };

export interface JobBrowser {
  screenshot(html: string): Promise<ScreenshotResult>;
  /** Pause between screenshots, to stay within the browser's rate limit. */
  spacingMs: number;
}

export interface MeshyTaskView {
  id: string;
  status: string;
  progress: number;
  task_error?: { message?: string } | null;
  model_urls?: Record<string, string>;
  result?: Record<string, unknown> | null;
}

/**
 * Meshy access scoped to one job. Credits are reserved against the job's cap
 * (order params.max_credits) and the deploy-time monthly cap before a task is
 * created.
 */
/** A Meshy API v2 task (GET /openapi/v2/tasks/{id}); results sit under `output`. */
export interface MeshyTaskV2 {
  id: string;
  type?: string;
  status: string;
  progress: number;
  consumed_credits?: number | null;
  task_error?: { type?: string; code?: string; message?: string } | null;
  output?: Record<string, unknown> | null;
  expires_at?: number | null;
}

export type MeshyV2Kind = "text-to-3d" | "image-to-3d" | "multi-image-to-3d" | "retexture" | "remesh";

export interface JobMeshy {
  /** Meshy API v2 (props). Reserves `credits` against both ceilings first. */
  createTask(kind: MeshyV2Kind, body: Record<string, unknown>, credits: number): Promise<string>;
  getTask(taskId: string): Promise<MeshyTaskV2>;
  create(kind: "image-to-3d" | "rigging" | "animations", body: Record<string, unknown>, credits: number): Promise<string>;
  get(kind: "image-to-3d" | "rigging" | "animations", taskId: string): Promise<MeshyTaskView>;
  /** With maxBytes, a larger file throws (code "file_too_large") without being buffered whole. */
  download(url: string, maxBytes?: number): Promise<ArrayBuffer>;
  spent(): Promise<number>;
  /** Animations already bought, shared by every job: action id -> R2 key. */
  library(): Promise<Map<string, string>>;
  addToLibrary(entry: { action_id: string; name: string; r2_key: string }): Promise<void>;
}

export interface EstimateContext {
  pricing: Pricing;
}

export interface JobContext extends EstimateContext {
  now: number;
  results: R2Bucket;
  github: JobGitHub;
  claude: JobClaude;
  browser: JobBrowser;
  meshy: JobMeshy;
  gemini: import("../gemini/port").JobGemini;
  cartesia: import("../cartesia/port").JobCartesia;
  /**
   * Saves progress and state in the middle of a step (and keeps the job's
   * lease). A step that pays for work in several calls should checkpoint after
   * each paid result, so a killed invocation never loses work already paid for.
   */
  checkpoint(step: { progress?: JobStep["progress"]; state?: JobStep["state"] }): Promise<void>;
  /** Public web pages, through the guarded fetcher (worker/src/web/fetcher.ts). */
  web: { get(url: string, opts?: import("../web/fetcher").WebFetchOptions): Promise<import("../web/fetcher").WebPage> };
  pagespeed: import("../pagespeed/port").JobPageSpeed;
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
  /** Internal job types are run by the Worker itself: never listed to or proposable by MCP callers. */
  internal?: boolean;
  /** Owner-only job types are ordered from the Forge app (they need an upload): hidden from MCP callers. */
  ownerOnly?: boolean;
  describe(): { summary: string; params_schema: Record<string, unknown> };
  validate(order: JobOrder): FieldError[];
  estimate(order: JobOrder, ctx: EstimateContext): Estimate;
  allowedPaths: string[];
  start(job: JobRow, ctx: JobContext): Promise<JobStep>;
  onTick(job: JobRow, ctx: JobContext): Promise<JobStep>;
  /** May run while a step holds the job: it must act only through the step it returns. */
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

  /** Job types a requester may see and propose. */
  listPublic(): JobType[] {
    return this.list().filter((t) => !t.internal && !t.ownerOnly);
  }
}
