export type JobStatus =
  | "proposed" | "approved" | "running" | "succeeded" | "failed"
  | "budget_stopped" | "cancelled" | "rejected" | "expired";

export interface Estimate {
  requests: number;
  input_tokens: number;
  output_tokens: number;
  models: string[];
  min_micro: number;
  max_micro: number;
  /** Worst-case spending on outside services; also the job's ceiling with each. */
  external?: { service: "meshy" | "gemini" | "cartesia"; amount: number; unit: "credits" | "usd_micro" }[];
}

export interface Finding {
  severity?: string;
  type?: string;
  title?: string;
  evidence?: string;
}

export interface Job {
  id: string;
  type: string;
  title: string;
  status: JobStatus;
  requested_by: string;
  repo: string;
  ref: string;
  params: Record<string, unknown>;
  estimate: Estimate;
  est_min_micro: number;
  est_max_micro: number;
  requested_cap_micro: number;
  cap_micro: number;
  spent_micro: number;
  progress: { done: number; total: number; note?: string } | null;
  result: { summary: string; branch?: string; pr_url?: string | null; files?: string[]; findings?: Finding[] } | null;
  error: string | null;
  writes_to: string[];
  branch: string;
  proposed_at: number;
  approved_at: number | null;
  started_at: number | null;
  finished_at: number | null;
}

/** A stored picture, voice line, 3D model or thumbnail of a job; read with fileUrl(key). */
export interface MediaFile {
  key: string;
  kind: "image" | "audio" | "model" | "thumbnail";
  mime: string;
  bytes: number;
  width?: number;
  height?: number;
  seconds?: number;
}

export interface JobOutputs {
  items: { id: string; status: string; text: string; note?: string; sources?: string[]; search_errors?: string[]; format?: "html" | "sprite" | "image" | "audio" | "model" | "markdown"; shots?: string[]; files?: MediaFile[] }[];
}

export interface OrderParams {
  model: string;
  max_tokens: number;
  system?: string;
  web_search?: { max_uses: number };
  summary?: { instructions?: string; model?: string };
  /** scene.threejs */
  style?: string;
  review_rounds?: number;
  items: { id: string; prompt: string }[];
}

export interface OrderDraft {
  type: string;
  title: string;
  repo: string;
  ref: string;
  requested_by: string;
  max_cost_usd: number;
  params: OrderParams;
}

export interface FieldErrorView {
  field: string;
  message: string;
}

export interface OrderEstimate {
  valid: boolean;
  errors: FieldErrorView[];
  estimate: {
    requests: number;
    min_micro: number;
    max_micro: number;
    models: string[];
    external?: { service: "meshy" | "gemini" | "cartesia"; amount: number; unit: "credits" | "usd_micro" }[];
  };
  default_cap_micro: number;
}

export interface Schedule {
  id: string;
  name: string;
  hour: number;
  cap_micro: number;
  enabled: boolean;
  type: string;
  title: string;
  last_job_id: string | null;
  last_job_status: string | null;
  last_run_at: number | null;
  last_error: string | null;
  next_run_at: number;
  created_at: number;
}

export interface Budget {
  month_start: number;
  budget_micro: number;
  spent_micro: number;
  hard_cap_micro: number;
  enforced_cap_micro: number;
  remaining_micro: number;
  kill_switch: boolean;
}

export interface Summary {
  owner: string | null;
  budget: Budget;
  counts: Record<JobStatus, number>;
  notify: { configured: boolean; last_error: { at: number; kind: string; code: string } | null };
  running: Job[];
  pricing: { updated_at: string; age_days: number | null };
}

export interface Settings {
  monthly_budget_micro: number;
  allowed_repos: string[];
  kill_switch: boolean;
  cap_multiplier: number;
}

export interface ModelPrice {
  api_id: string;
  input_per_mtok: number | null;
  output_per_mtok: number | null;
  cache_write_per_mtok: number | null;
  cache_read_per_mtok: number | null;
}

export interface SettingsResponse {
  settings: Settings;
  monthly_hard_cap_micro: number;
  pricing: { updated_at: string; batch_discount_multiplier: number | null; models: Record<string, ModelPrice> };
  pricing_age_days: number | null;
}

export interface SpriteAction {
  action_id: number;
  name: string;
  category: string;
  sub_category: string;
  preview_url: string;
}

export interface SpriteCatalog {
  actions: SpriteAction[];
  /** Library ids already bought ("walk", "run", or a Meshy action id as a string). */
  owned: string[];
  credits: { model: number; rig: number; perAction: number };
  month: { spent: number; cap: number };
}

export interface SpriteManifest {
  name: string;
  character: string;
  height_m: number;
  image: string;
  clips: { id: string; name: string; key: string }[];
  failed: { id: string; name: string; reason: string }[];
}
