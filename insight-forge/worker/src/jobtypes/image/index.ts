import { ForgeError } from "../../core/errors";
import type { JobRow } from "../../core/jobs";
import {
  outputsKey, type Estimate, type FieldError, type FileWrite, type JobContext, type JobOrder, type JobOutputs, type JobResult, type JobStep, type JobType, type MediaFile,
} from "../../core/registry";
import type { GeminiReference } from "../../gemini/port";
import {
  ASPECT_RATIOS_ALL, callReserveMicro, DEFAULT_MODEL, IMAGE_MODELS, MODEL_IDS, PRICING_CHECKED, PRICING_URL, THINKING_ALLOWANCE, typicalPictureMicro,
  type ImageModel, type ReferenceLabel, type ThinkingLevel,
} from "../../gemini/pricing";
import { MIME_OF, pictureSize, sniff } from "./imageinfo";

/**
 * Many 2D game pictures (scene illustrations, item icons, portraits,
 * full-body art, backgrounds) with Gemini image models, one generateContent
 * call per picture. start() only checks the order and lays out the work; every
 * paid call happens in cron ticks. Each tick starts calls for about 3 minutes,
 * stores each picture in R2 as soon as it exists and checkpoints right after,
 * so a killed invocation never pays for a finished picture twice. A tick that
 * finds its state missing rebuilds it from the order and from the pictures
 * already in R2. With save_to_repo the pictures are then committed to the game
 * repo on forge/<job_id>, one file in memory at a time.
 */

export const IMAGE_TYPE_ID = "image.generate";

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const UPLOAD_RE = /^uploads\/[0-9a-f-]{36}\.(png|jpg|webp)$/;
const REPO_PATH_RE = /^[A-Za-z0-9._ ()-]+(\/[A-Za-z0-9._ ()-]+)*\.(png|jpe?g|webp)$/i;
const LABELS: ReferenceLabel[] = ["character", "object", "style"];
const THINKING: ThinkingLevel[] = ["MINIMAL", "MEDIUM", "HIGH"];
const MAX_ITEMS = 200;
const MAX_VARIANTS = 4;
const PROMPT_MAX = 6000;
const STYLE_MAX = 4000;
const DEFAULT_ASPECT = "1:1";
/**
 * Calls in flight at once, by size: each answer is buffered whole (base64 text
 * plus the decoded picture), so big pictures go one or two at a time to stay
 * inside the Worker's 128 MB. At most CALLS_PER_TICK calls start per tick.
 */
const CONCURRENCY: Record<string, number> = { "1K": 4, "2K": 4, "4K": 2, "8K": 1 };
const CALLS_PER_TICK: Record<string, number> = { "1K": 16, "2K": 16, "4K": 8, "8K": 4 };
/** A call whose references total more than this takes two slots (one call alone at 4K). */
const HEAVY_REF_BYTES = 2_000_000;
const MAX_ATTEMPTS = 3;
/**
 * No new call starts after this much of a tick. A cron invocation ticks every
 * running job one after another inside 15 minutes, so each gets about 3
 * minutes of new work (plus the timeout of calls already in flight).
 */
const TICK_BUDGET_MS = 3 * 60_000;
/** Storing a paid picture in R2: tries, while its bytes are still in memory. */
const PUT_TRIES = 3;
const PUT_BACKOFF_MS = 100;
/** Reference pictures: one, and all of one call together. Gemini reads any picture at about 1120 tokens, so bigger files add nothing. */
const REF_MAX_BYTES = 7_000_000;
const CALL_REF_MAX_BYTES = 10_000_000;
/** GitHub writes: files and bytes per commit, and the largest binary file (the GitHub client's MAX_BINARY_BYTES). */
const COMMIT_MAX_FILES = 200;
const COMMIT_MAX_BYTES = 40_000_000;
const REPO_FILE_MAX_BYTES = 10_000_000;
const SAVE_BUDGET_MS = 3 * 60_000;

export interface RefSpec {
  upload?: string;
  repo_path?: string;
  label?: ReferenceLabel;
}

export interface ImageItem {
  id: string;
  prompt: string;
  aspect_ratio?: string;
  variants?: number;
  references?: RefSpec[];
}

export interface ImageParams {
  model?: string;
  style?: string;
  image_size?: string;
  aspect_ratio?: string;
  transparent?: boolean;
  thinking?: ThinkingLevel;
  references?: RefSpec[];
  items: ImageItem[];
  save_to_repo?: boolean;
}

type UnitStatus = "pending" | "ok" | "refused" | "errored" | "skipped";

/** One picture to make: item index and variant number. */
interface Unit {
  i: number;
  v: number;
  s: UnitStatus;
  /** Calls made for it. */
  a: number;
  note?: string;
  file?: MediaFile;
  /** Micro-USD its calls cost. */
  cost: number;
}

interface SaveState {
  /** Index into the list of files to commit. */
  next: number;
  commits: string[];
  notes: string[];
  branch?: string;
  pr_url?: string | null;
  failed?: string;
}

interface ImageState {
  phase: "make" | "save";
  units: Unit[];
  ticks: number;
  /** Why making pictures stopped early (a ceiling, the stop-all switch, billing). */
  stop?: string;
  save?: SaveState;
  /** A call was billed above its reservation: one call in flight for the rest of the job. */
  slow?: boolean;
  /** Byte sizes of repo references already read, so later ticks know which calls are heavy. */
  ref_bytes?: Record<string, number>;
}

const paramsOf = (job: JobRow) => (JSON.parse(job.order_json) as JobOrder).params as unknown as ImageParams;

/** The settings every call of an order uses, with defaults filled in. */
export function resolve(p: ImageParams): { model: ImageModel; size: string; thinking: ThinkingLevel | undefined } {
  const model = IMAGE_MODELS[p.model ?? DEFAULT_MODEL]!;
  const size = p.image_size ?? model.default_size;
  const thinking = model.thinking_levels.length > 0 ? (p.thinking ?? model.default_thinking) : undefined;
  return { model, size, thinking };
}

const imagesPrefix = (jobId: string) => `results/${jobId}/images/`;
/** A picture's file name without its extension: <id>, or <id>-<n> for variant n > 1. */
const stemOf = (itemId: string, variant: number) => `${itemId}${variant > 1 ? `-${variant}` : ""}`;

export function imageKey(jobId: string, itemId: string, variant: number, ext: string): string {
  return `${imagesPrefix(jobId)}${stemOf(itemId, variant)}.${ext}`;
}

/** The worst case of every call in the order, in micro-USD: the job's Gemini ceiling. */
export function worstCaseMicro(p: ImageParams): number {
  const { model, size, thinking } = resolve(p);
  const shared = p.references?.length ?? 0;
  let total = 0;
  for (const item of p.items) {
    const one = callReserveMicro({
      model: model.id,
      promptChars: item.prompt.length,
      styleChars: p.style?.length ?? 0,
      references: shared + (item.references?.length ?? 0),
      imageSize: size,
      thinking,
    });
    total += one * (item.variants ?? 1);
  }
  return total;
}

function refKey(r: RefSpec): string {
  return r.upload ? r.upload : `repo:${r.repo_path}`;
}

function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

const usdText = (micro: number) => `$${(micro / 1_000_000).toFixed(micro < 1_000_000 ? 4 : 2)}`;

// ---------------------------------------------------------------- validation

function checkRefs(list: unknown, field: string, errors: FieldError[]): RefSpec[] {
  if (list === undefined) return [];
  if (!Array.isArray(list)) {
    errors.push({ field, message: "a list of reference pictures" });
    return [];
  }
  const out: RefSpec[] = [];
  list.forEach((raw: unknown, j) => {
    const f = `${field}[${j}]`;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return void errors.push({ field: f, message: 'an object: { "upload": "uploads/<uuid>.png" } or { "repo_path": "path/in/repo.png" }' });
    const r = raw as Record<string, unknown>;
    for (const k of Object.keys(r)) if (!["upload", "repo_path", "label"].includes(k)) errors.push({ field: `${f}.${k}`, message: "unknown field" });
    const hasUpload = r.upload !== undefined;
    const hasPath = r.repo_path !== undefined;
    if (hasUpload === hasPath) errors.push({ field: f, message: "give exactly one of upload or repo_path" });
    if (hasUpload && (typeof r.upload !== "string" || !UPLOAD_RE.test(r.upload))) {
      errors.push({ field: `${f}.upload`, message: "an upload key from the Forge app: uploads/<uuid>.png, .jpg or .webp" });
    }
    if (hasPath) {
      const v = r.repo_path;
      if (typeof v !== "string" || v.length > 300 || v.startsWith("/") || v.includes("\\") || v.split("/").some((s) => s === ".." || s === "." || s === "") || !REPO_PATH_RE.test(v)) {
        errors.push({ field: `${f}.repo_path`, message: "a relative path in the game repo to a .png, .jpg, .jpeg or .webp file, without .. or a leading /" });
      }
    }
    if (r.label !== undefined && !LABELS.includes(r.label as ReferenceLabel)) errors.push({ field: `${f}.label`, message: `one of ${LABELS.join(", ")}` });
    out.push(r as RefSpec);
  });
  return out;
}

/** Reference limits of one call: in total and per label. Unlabeled pictures count as objects. */
function refLimitProblem(m: ImageModel, refs: RefSpec[]): string | null {
  if (refs.length > m.max_references) return `${m.id} takes at most ${m.max_references} reference pictures per picture (shared plus the item's own); this one would have ${refs.length}`;
  const characters = refs.filter((r) => r.label === "character").length;
  const style = refs.filter((r) => r.label === "style").length;
  const objects = refs.length - characters - (m.max_style > 0 ? style : 0);
  if (characters > m.max_characters) return `${m.id} takes at most ${m.max_characters} character references per picture`;
  if (m.max_style > 0 && style > m.max_style) return `${m.id} takes at most ${m.max_style} style references per picture`;
  if (objects > m.max_objects) return `${m.id} takes at most ${m.max_objects} object references per picture${m.max_style === 0 ? " (style and unlabeled pictures count as objects)" : " (unlabeled pictures count as objects)"}`;
  return null;
}

export function validateImageParams(params: Record<string, unknown>): FieldError[] {
  const errors: FieldError[] = [];
  const p = params as Partial<ImageParams> & Record<string, unknown>;
  const known = ["model", "style", "image_size", "aspect_ratio", "transparent", "thinking", "references", "items", "save_to_repo"];
  for (const k of Object.keys(p)) if (!known.includes(k)) errors.push({ field: `params.${k}`, message: "unknown field" });

  if (p.model !== undefined && (typeof p.model !== "string" || !MODEL_IDS.includes(p.model))) {
    errors.push({ field: "params.model", message: `one of ${MODEL_IDS.join(", ")}` });
    return errors;
  }
  const m = IMAGE_MODELS[(p.model as string | undefined) ?? DEFAULT_MODEL]!;
  if (p.style !== undefined && (typeof p.style !== "string" || p.style.length > STYLE_MAX)) errors.push({ field: "params.style", message: `text, at most ${STYLE_MAX} characters` });
  if (p.image_size !== undefined && (typeof p.image_size !== "string" || !(p.image_size in m.image_tokens))) {
    errors.push({ field: "params.image_size", message: `${m.id} makes ${Object.keys(m.image_tokens).join(", ")}` });
  }
  const ratioOk = (v: unknown) => typeof v === "string" && m.aspect_ratios.includes(v);
  if (p.aspect_ratio !== undefined && !ratioOk(p.aspect_ratio)) errors.push({ field: "params.aspect_ratio", message: `${m.id} takes ${m.aspect_ratios.join(", ")}` });
  if (p.transparent !== undefined) {
    if (typeof p.transparent !== "boolean") errors.push({ field: "params.transparent", message: "true or false" });
    else if (p.transparent && !m.transparency) errors.push({ field: "params.transparent", message: `${m.id} cannot make transparent pictures; use gemini-nano-banana-3` });
  }
  if (p.thinking !== undefined) {
    if (m.thinking_levels.length === 0) errors.push({ field: "params.thinking", message: `${m.id} does not take a thinking level; leave it out` });
    else if (!m.thinking_levels.includes(p.thinking as ThinkingLevel)) errors.push({ field: "params.thinking", message: `${m.id} takes ${m.thinking_levels.join(", ")}` });
  }
  if (p.save_to_repo !== undefined && typeof p.save_to_repo !== "boolean") errors.push({ field: "params.save_to_repo", message: "true or false" });

  const shared = checkRefs(p.references, "params.references", errors);
  const sharedProblem = refLimitProblem(m, shared);
  if (sharedProblem) errors.push({ field: "params.references", message: sharedProblem });

  if (!Array.isArray(p.items) || p.items.length === 0 || p.items.length > MAX_ITEMS) {
    errors.push({ field: "params.items", message: `a list of 1 to ${MAX_ITEMS} pictures` });
    return errors.slice(0, 30);
  }
  const seen = new Set<string>();
  p.items.forEach((raw: unknown, i) => {
    const f = `params.items[${i}]`;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return void errors.push({ field: f, message: 'an object: { "id": "...", "prompt": "..." }' });
    const it = raw as Record<string, unknown>;
    for (const k of Object.keys(it)) if (!["id", "prompt", "aspect_ratio", "variants", "references"].includes(k)) errors.push({ field: `${f}.${k}`, message: "unknown field" });
    if (typeof it.id !== "string" || !ID_RE.test(it.id)) errors.push({ field: `${f}.id`, message: "1 to 40 characters: lowercase letters, digits, - or _, starting with a letter or digit" });
    else if (seen.has(it.id)) errors.push({ field: `${f}.id`, message: `repeated id ${it.id}` });
    else seen.add(it.id);
    if (typeof it.prompt !== "string" || it.prompt.trim() === "" || it.prompt.length > PROMPT_MAX) errors.push({ field: `${f}.prompt`, message: `required, at most ${PROMPT_MAX} characters` });
    if (it.aspect_ratio !== undefined && !ratioOk(it.aspect_ratio)) errors.push({ field: `${f}.aspect_ratio`, message: `${m.id} takes ${m.aspect_ratios.join(", ")}` });
    if (it.variants !== undefined && (typeof it.variants !== "number" || !Number.isInteger(it.variants) || it.variants < 1 || it.variants > MAX_VARIANTS)) {
      errors.push({ field: `${f}.variants`, message: `an integer from 1 to ${MAX_VARIANTS}` });
    }
    const own = checkRefs(it.references, `${f}.references`, errors);
    if (own.length > 0 && !sharedProblem) {
      const problem = refLimitProblem(m, [...shared, ...own]);
      if (problem) errors.push({ field: `${f}.references`, message: problem });
    }
  });
  // Variant n > 1 of item X is stored as X-n: no other item may be named that.
  const variantsOf = new Map<string, number>();
  for (const raw of p.items) {
    const it = raw as unknown as Record<string, unknown>;
    if (typeof it?.id === "string" && !variantsOf.has(it.id)) variantsOf.set(it.id, typeof it.variants === "number" ? it.variants : 1);
  }
  p.items.forEach((raw: unknown, i) => {
    const id = (raw as Record<string, unknown> | null)?.id;
    if (typeof id !== "string") return;
    const m2 = /^(.+)-([1-9]\d*)$/.exec(id);
    if (!m2) return;
    const n = Number(m2[2]);
    const owner = variantsOf.get(m2[1]!);
    if (owner !== undefined && n >= 2 && n <= owner) {
      errors.push({ field: `params.items[${i}].id`, message: `${id} is the file name of variant ${n} of item ${m2[1]}; rename one of them` });
    }
  });
  return errors.slice(0, 30);
}

// ---------------------------------------------------------------- the job type

export const imageJobType: JobType = {
  id: IMAGE_TYPE_ID,

  describe() {
    const models = MODEL_IDS.map((id) => {
      const m = IMAGE_MODELS[id]!;
      const prices = Object.keys(m.image_tokens).map((s) => `${s} $${(typicalPictureMicro(id, s) / 1_000_000).toFixed(4)}`).join(", ");
      return `${id}${id === DEFAULT_MODEL ? " (default)" : ""}: ${m.note} Sizes ${Object.keys(m.image_tokens).join("/")} (default ${m.default_size}); worst case per picture with a short prompt and no references: ${prices}. ` +
        `Up to ${m.max_references} references (${m.max_characters} character, ${m.max_style ? `${m.max_style} style, ` : ""}${m.max_objects} object). ` +
        `${m.thinking_levels.length ? `Thinking ${m.thinking_levels.join("/")} (default ${m.default_thinking}).` : "No thinking level can be set."}${m.transparency ? " Transparent backgrounds." : ""}`;
    });
    return {
      summary:
        "Make many finished 2D game pictures with Google Gemini image models: scene illustrations, item icons, character portraits and full-body art, backgrounds. " +
        "One call per picture; every picture is stored as PNG/JPEG and listed in outputs.json, and save_to_repo commits them to forge/images/<job_id>/ on the job's forge branch. " +
        "Put the shared art direction in style and one picture per item (variants makes several takes of the same item). Reference pictures keep characters, objects and style consistent. " +
        "Costs Gemini money, not Claude spend: the estimate is the exact worst case (every call reserves input, output image and a thinking allowance before it is sent; the real price is usually lower). " +
        `Models: ${models.join(" ")} Prices from ${PRICING_URL}, checked ${PRICING_CHECKED}.`,
      params_schema: {
        type: "object",
        additionalProperties: false,
        required: ["items"],
        properties: {
          model: { type: "string", enum: MODEL_IDS, default: DEFAULT_MODEL, description: "Gemini image model. Each model's sizes, aspect ratios, reference limits and thinking levels are listed in the summary." },
          style: { type: "string", maxLength: STYLE_MAX, description: "Shared art direction for every picture: medium, palette, line work, lighting, era, what to avoid. E.g. 'Chinese ink-wash wuxia illustration, muted jade and ochre palette, soft rim light, no text, no watermark'." },
          image_size: { type: "string", enum: ["1K", "2K", "4K", "8K"], description: "Output resolution, from the model's sizes. Default 2K, or 1K for gemini-3.1-flash-lite-image. 8K only on gemini-nano-banana-3." },
          aspect_ratio: { type: "string", enum: [...ASPECT_RATIOS_ALL], default: DEFAULT_ASPECT, description: "Default aspect ratio for items. gemini-3-pro-image and gemini-3.1-flash-lite-image do not take 1:4, 4:1, 1:8 or 8:1." },
          transparent: { type: "boolean", default: false, description: "Transparent background (PNG with alpha), for item icons and cut-out characters. gemini-nano-banana-3 only. Do not also ask for a white, solid or checkerboard background in the prompt." },
          thinking: { type: "string", enum: THINKING, description: `How much the model plans before drawing. gemini-nano-banana-3 and -2.1: MINIMAL, MEDIUM (default) or HIGH; gemini-3.1-flash-lite-image: MINIMAL (default) or HIGH; gemini-3-pro-image: leave out. Thinking tokens are billed; reserved per call: ${Object.entries(THINKING_ALLOWANCE).map(([k, v]) => `${k} ${v}`).join(", ")} tokens.` },
          references: {
            type: "array",
            description: "Reference pictures sent with every item, e.g. a character sheet or a style sample. Each picture at most 7 MB, and one call's references together at most 10 MB.",
            items: { $ref: "#/$defs/reference" },
          },
          items: {
            type: "array", minItems: 1, maxItems: MAX_ITEMS,
            description: "The pictures to make. Each item is a separate call per variant; ids name the output files.",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "prompt"],
              properties: {
                id: { type: "string", pattern: ID_RE.source, description: "Unique file name: lowercase letters, digits, - or _. Output: results/<job>/images/<id>.png (variant n>1: <id>-<n>.png; .jpg when Gemini returns JPEG). So no id may equal another item's id plus -<n> for one of its variants (hero with variants 2 rules out hero-2)." },
                prompt: { type: "string", minLength: 1, maxLength: PROMPT_MAX, description: "What this picture shows: subject, pose, composition, setting, mood. Describe it fully; the style is added for you." },
                aspect_ratio: { type: "string", enum: [...ASPECT_RATIOS_ALL], description: "Overrides the order's aspect_ratio for this item." },
                variants: { type: "integer", minimum: 1, maximum: MAX_VARIANTS, default: 1, description: "How many takes of this item to make; each is billed." },
                references: { type: "array", items: { $ref: "#/$defs/reference" }, description: "Extra reference pictures for this item only; shared plus these must stay within the model's limits." },
              },
            },
          },
          save_to_repo: { type: "boolean", default: false, description: "Also commit the pictures to the game repo under forge/images/<job_id>/ on branch forge/<job_id>. A failed commit does not fail the job." },
        },
        $defs: {
          reference: {
            type: "object",
            additionalProperties: false,
            description: "Exactly one of upload or repo_path.",
            properties: {
              upload: { type: "string", pattern: UPLOAD_RE.source, description: "A picture the owner uploaded in the Forge app." },
              repo_path: { type: "string", maxLength: 300, description: "A .png, .jpg, .jpeg or .webp file in the game repo at the order's ref, e.g. assets/characters/hero.png. No .. and no leading /." },
              label: { type: "string", enum: LABELS, description: "character: keep this character's look. object: keep this object's look. style: copy the rendering style only (dedicated slots on gemini-3-pro-image; counts as an object elsewhere). Unlabeled counts as an object." },
            },
          },
        },
      },
    };
  },

  validate(order) {
    return validateImageParams(order.params);
  },

  estimate(order): Estimate {
    const p = order.params as unknown as ImageParams;
    // No Claude calls. The Gemini entry is the exact sum of every call's reservation, and is the job's Gemini ceiling.
    return { requests: 0, input_tokens: 0, output_tokens: 0, models: [], min_micro: 0, max_micro: 0, external: [{ service: "gemini", amount: worstCaseMicro(p), unit: "usd_micro" }] };
  },

  allowedPaths: ["forge/"],

  async start(job, ctx): Promise<JobStep> {
    const p = paramsOf(job);
    // An upload that is gone fails the order before any money is spent.
    const uploads = new Set<string>();
    for (const r of [...(p.references ?? []), ...p.items.flatMap((i) => i.references ?? [])]) if (r.upload) uploads.add(r.upload);
    for (const key of uploads) {
      if (!(await ctx.results.head(key))) return { finish: { status: "failed", error: `the uploaded reference picture ${key} is gone; upload it again` } };
    }
    // start() runs inside the request's waitUntil, which Cloudflare stops about
    // 30 s after the response: no paid or slow work here. The first calls are made by the cron tick.
    const units = unitsOf(p);
    const state: ImageState = { phase: "make", units, ticks: 0 };
    return { state, progress: { done: 0, total: units.length, note: "waiting for the first round" } };
  },

  async onTick(job, ctx): Promise<JobStep> {
    const p = paramsOf(job);
    let state = readState(job, p);
    let rebuilt = false;
    if (!state) {
      // Lost or never saved: rebuild from the order; pictures already in R2 are recovered by makeRound.
      state = { phase: "make", units: unitsOf(p), ticks: 0 };
      rebuilt = true;
    }
    state.ticks += 1;
    if (state.ticks > maxTicks(p, state.units.length)) {
      if (state.phase === "make") return wrapUp(job, ctx, p, { ...state, stop: `gave up after ${state.ticks - 1} rounds` });
      return finishJob(job, ctx, p, { ...state, save: { ...state.save!, failed: state.save?.failed ?? `gave up saving after ${state.ticks - 1} rounds` } });
    }
    return state.phase === "make" ? makeRound(job, ctx, p, state, rebuilt) : saveRound(job, ctx, p, state);
  },

  async onCallback(): Promise<JobStep> {
    return {};
  },

  async summarize(job) {
    return job.result_json ? (JSON.parse(job.result_json) as JobResult).summary : "";
  },
};

/**
 * A safety net against a job that never ends. Every making tick spends at
 * least one attempt of some unit, and a unit has MAX_ATTEMPTS, so this is
 * never reached by a job that is still making progress.
 */
function maxTicks(p: ImageParams, units: number): number {
  return MAX_ATTEMPTS * units + (p.save_to_repo ? units : 0) + 10;
}

function unitsOf(p: ImageParams): Unit[] {
  const units: Unit[] = [];
  p.items.forEach((item, i) => {
    for (let v = 1; v <= (item.variants ?? 1); v++) units.push({ i, v, s: "pending", a: 0, cost: 0 });
  });
  return units;
}

/** The saved state, or null when it is missing or does not fit the order (then the tick rebuilds it). */
function readState(job: JobRow, p: ImageParams): ImageState | null {
  if (!job.state_json) return null;
  let s: Partial<ImageState> | null;
  try {
    s = JSON.parse(job.state_json) as Partial<ImageState> | null;
  } catch {
    return null;
  }
  if (!s || typeof s !== "object" || !Array.isArray(s.units)) return null;
  if (s.units.length !== p.items.reduce((n, it) => n + (it.variants ?? 1), 0)) return null;
  if (s.phase !== "make" && s.phase !== "save") return null;
  if (s.phase === "save" && !s.save) s.save = { next: 0, commits: [], notes: [] };
  return { ...s, ticks: typeof s.ticks === "number" && Number.isFinite(s.ticks) ? s.ticks : 0 } as ImageState;
}

// ---------------------------------------------------------------- making pictures

interface LoadedRef {
  mime: GeminiReference["mime"];
  base64: string;
  bytes: number;
}
type RefLoad = { ok: true; ref: LoadedRef } | { ok: false; reason: string; retry: boolean };

async function loadRef(ctx: JobContext, r: RefSpec): Promise<RefLoad> {
  let bytes: Uint8Array;
  const name = r.upload ?? r.repo_path!;
  if (r.upload) {
    const object = await ctx.results.get(r.upload);
    if (!object) return { ok: false, reason: `reference ${name} is gone`, retry: false };
    if (object.size > REF_MAX_BYTES) {
      await object.body?.cancel();
      return { ok: false, reason: `reference ${name} is larger than 7 MB`, retry: false };
    }
    bytes = new Uint8Array(await object.arrayBuffer());
  } else {
    try {
      // The size GitHub reports is checked before any content is fetched.
      bytes = await ctx.github.readFileBytes(r.repo_path!, REF_MAX_BYTES);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const final = (e instanceof ForgeError && e.code === "invalid") || /returned (401|403|404)\b/.test(message);
      return { ok: false, reason: `reference ${name} could not be read: ${message}`.slice(0, 300), retry: !final };
    }
  }
  const ext = sniff(bytes);
  if (!ext) return { ok: false, reason: `reference ${name} is not a PNG, JPEG or WebP picture`, retry: false };
  if (bytes.byteLength > REF_MAX_BYTES) return { ok: false, reason: `reference ${name} is larger than 7 MB`, retry: false };
  return { ok: true, ref: { mime: MIME_OF[ext], base64: toBase64(bytes), bytes: bytes.byteLength } };
}

const STOP_CODES = new Set(["budget_exceeded", "kill_switch", "not_configured", "job_not_running"]);

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Calls in flight, counted in slots. A call takes its slots before it loads
 * its references and gives them back after its picture is stored. Waiters are
 * served in order, so a heavy call is never starved by light ones.
 */
class Slots {
  private used = 0;
  private readonly waiting: { n: number; go: () => void }[] = [];
  constructor(private readonly size: number) {}
  async take(n: number): Promise<number> {
    const k = Math.min(n, this.size);
    if (this.waiting.length === 0 && this.used + k <= this.size) {
      this.used += k;
      return k;
    }
    await new Promise<void>((go) => this.waiting.push({ n: k, go }));
    return k;
  }
  give(k: number): void {
    this.used -= k;
    while (this.waiting.length > 0 && this.used + this.waiting[0]!.n <= this.size) {
      const next = this.waiting.shift()!;
      this.used += next.n;
      next.go();
    }
  }
}

/**
 * Pictures of this job already in R2 for units still pending: made and paid
 * for by an invocation that was killed before it saved. Marked ok, so they are
 * never bought again.
 */
async function recoverStored(job: JobRow, ctx: JobContext, p: ImageParams, units: Unit[]): Promise<number> {
  const pending = units.filter((u) => u.s === "pending");
  if (pending.length === 0) return 0;
  const prefix = imagesPrefix(job.id);
  const found = new Map<string, R2Object>();
  let cursor: string | undefined;
  do {
    const page = await ctx.results.list({ prefix, ...(cursor ? { cursor } : {}) });
    for (const o of page.objects) {
      const name = o.key.slice(prefix.length);
      const dot = name.lastIndexOf(".");
      if (dot > 0) found.set(name.slice(0, dot), o);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  let recovered = 0;
  for (const u of pending) {
    const o = found.get(stemOf(p.items[u.i]!.id, u.v));
    if (!o) continue;
    const ext = o.key.slice(o.key.lastIndexOf(".") + 1) as keyof typeof MIME_OF;
    if (!(ext in MIME_OF)) continue;
    // The header is enough for the pixel size; never the whole picture.
    const head = await ctx.results.get(o.key, { range: { offset: 0, length: 65_536 } });
    const dims = head ? pictureSize(new Uint8Array(await head.arrayBuffer())) : null;
    u.file = { key: o.key, kind: "image", mime: MIME_OF[ext], bytes: o.size, ...(dims ? { width: dims.width, height: dims.height } : {}) };
    u.s = "ok";
    u.note = "recovered from storage after an interrupted round";
    recovered++;
  }
  return recovered;
}

async function makeRound(job: JobRow, ctx: JobContext, p: ImageParams, state: ImageState, rebuilt = false): Promise<JobStep> {
  const { model, size, thinking } = resolve(p);
  const shared = p.references ?? [];
  const progress = () => progressOf(state.units, "making pictures");

  // Checkpoints run one after another, each saving the state as it is when it runs.
  // save() resolves to whether this checkpoint was stored.
  let chain: Promise<boolean> = Promise.resolve(true);
  const save = () => {
    chain = chain.then(() => ctx.checkpoint({ state, progress: progress() })).then(() => true, () => false);
    // The end of the step saves again; a failed checkpoint after a result only widens the window.
    return chain;
  };

  // A unit with an attempt on record may have been paid for by a killed invocation: look in R2 first.
  if (rebuilt || state.units.some((u) => u.s === "pending" && u.a > 0)) {
    if ((await recoverStored(job, ctx, p, state.units)) > 0) await save();
  }

  const pending = state.units.filter((u) => u.s === "pending");
  const batch = pending.slice(0, CALLS_PER_TICK[size] ?? 4);

  // References are loaded once per tick and dropped when no call of this tick still needs them.
  const uses = new Map<string, number>();
  const refsOf = (u: Unit) => [...shared, ...(p.items[u.i]!.references ?? [])];
  for (const u of batch) for (const r of refsOf(u)) uses.set(refKey(r), (uses.get(refKey(r)) ?? 0) + 1);
  const cache = new Map<string, Promise<RefLoad>>();
  const release = (u: Unit) => {
    for (const r of refsOf(u)) {
      const k = refKey(r);
      const left = (uses.get(k) ?? 1) - 1;
      uses.set(k, left);
      if (left <= 0) cache.delete(k);
    }
  };

  // How heavy each call is, known before anything is loaded: upload sizes from R2, repo sizes from earlier ticks (unknown counts as heavy).
  const refBytes = { ...(state.ref_bytes ?? {}) };
  for (const key of new Set(batch.flatMap((u) => refsOf(u).filter((r) => r.upload).map((r) => r.upload!)))) {
    const head = await ctx.results.head(key);
    refBytes[`upload:${key}`] = head ? head.size : 0;
  }
  const bytesOf = (r: RefSpec) => (r.upload ? refBytes[`upload:${r.upload}`] ?? 0 : refBytes[refKey(r)] ?? REF_MAX_BYTES);
  // A transparent 4K answer is a large PNG held whole in memory: one at a time.
  const capacity = state.slow || (size === "4K" && p.transparent) ? 1 : CONCURRENCY[size] ?? 1;
  const heavyCost = capacity >= 4 ? 2 : capacity;
  const slots = new Slots(capacity);
  const slotsOf = (u: Unit) => (refsOf(u).reduce((n, r) => n + bytesOf(r), 0) > HEAVY_REF_BYTES ? heavyCost : 1);

  const began = Date.now();
  let stop: string | undefined;
  /** No new call this round (the job goes on next tick). */
  let pause = false;
  const queue = [...batch];

  const fail = (u: Unit, reason: string) => {
    if (u.a < MAX_ATTEMPTS) u.note = `will retry: ${reason}`;
    else Object.assign(u, { s: "errored", note: `gave up after ${u.a} attempts: ${reason}` });
  };

  const store = async (key: string, bytes: Uint8Array, contentType: string): Promise<string | null> => {
    let last = "";
    for (let t = 1; t <= PUT_TRIES; t++) {
      try {
        await ctx.results.put(key, bytes, { httpMetadata: { contentType } });
        return null;
      } catch (e) {
        last = (e instanceof Error ? e.message : String(e)).slice(0, 200);
        if (t < PUT_TRIES) await sleep(PUT_BACKOFF_MS * t);
      }
    }
    return last;
  };

  const runUnit = async (u: Unit) => {
    const item = p.items[u.i]!;
    const refs: GeminiReference[] = [];
    let total = 0;
    for (const r of refsOf(u)) {
      const k = refKey(r);
      if (!cache.has(k)) cache.set(k, loadRef(ctx, r));
      const loaded = await cache.get(k)!;
      if (!loaded.ok) {
        u.a += 1;
        if (loaded.retry && u.a < MAX_ATTEMPTS) u.note = `will retry: ${loaded.reason}`;
        else Object.assign(u, { s: "errored", note: loaded.reason });
        return;
      }
      if (r.repo_path) refBytes[k] = loaded.ref.bytes;
      total += loaded.ref.bytes;
      refs.push({ mime: loaded.ref.mime, base64: loaded.ref.base64, ...(r.label ? { label: r.label } : {}) });
    }
    if (total > CALL_REF_MAX_BYTES) return void Object.assign(u, { s: "errored", note: "reference pictures of one call total more than 10 MB; use smaller pictures" });
    if (stop || pause) return;

    // An attempt count at the limit here means earlier invocations were killed
    // during this unit's call, each possibly paid: do not buy it again.
    if (u.a >= MAX_ATTEMPTS) {
      return void Object.assign(u, { s: "errored", note: `interrupted ${u.a} times while being made (Gemini may have billed those calls); not tried again` });
    }
    // The attempt is on record before the call, so a killed invocation still counts it (and the next tick looks in R2 first).
    u.a += 1;
    if (!(await save())) {
      // Without the record a kill would lose track of a paid call: skip it this tick.
      u.a -= 1;
      return;
    }
    let result;
    try {
      result = await ctx.gemini.generateImage({
        model: model.id,
        prompt: item.prompt,
        ...(p.style !== undefined ? { style: p.style } : {}),
        references: refs,
        aspect_ratio: item.aspect_ratio ?? p.aspect_ratio ?? DEFAULT_ASPECT,
        image_size: size,
        ...(p.transparent ? { transparent: true } : {}),
        ...(thinking ? { thinking } : {}),
      });
    } catch (e) {
      if (e instanceof ForgeError && STOP_CODES.has(e.code)) {
        u.a -= 1; // refused before anything was sent or reserved
        stop ??= e.message;
        return;
      }
      return fail(u, (e instanceof Error ? e.message : String(e)).slice(0, 200));
    }
    refs.length = 0;
    u.cost += result.cost_micro;
    if (result.reserved_micro !== undefined && result.cost_micro > result.reserved_micro) {
      // Billed above the worst case priced in: start nothing more this round, then one call at a time.
      pause = true;
      state.slow = true;
    }
    if (result.ok) {
      const bytes = result.image.bytes;
      const ext = sniff(bytes);
      if (!ext) return void Object.assign(u, { s: "errored", note: `Gemini returned a file that is not PNG, JPEG or WebP (${result.image.mime})` });
      const key = imageKey(job.id, item.id, u.v, ext);
      const failed = await store(key, bytes, MIME_OF[ext]);
      if (failed !== null) {
        // Paid for: never bought again by a retry. The owner sees why it is missing.
        return void Object.assign(u, { s: "errored", note: `the picture was made and paid for but could not be stored: ${failed}` });
      }
      const dims = pictureSize(bytes);
      u.file = { key, kind: "image", mime: MIME_OF[ext], bytes: bytes.byteLength, ...(dims ? { width: dims.width, height: dims.height } : {}) };
      u.s = "ok";
      delete u.note;
      return;
    }
    if (result.outcome === "stop") {
      stop ??= result.reason;
      return;
    }
    if (result.outcome === "refused") return void Object.assign(u, { s: "refused", note: result.reason });
    if (result.outcome === "retry" && u.a < MAX_ATTEMPTS) return void (u.note = `will retry: ${result.reason}`);
    Object.assign(u, { s: "errored", note: result.outcome === "retry" ? `gave up after ${u.a} attempts: ${result.reason}` : result.reason });
  };

  const over = () => stop !== undefined || pause || Date.now() - began > TICK_BUDGET_MS;
  const worker = async () => {
    for (let u = queue.shift(); u; u = queue.shift()) {
      if (over()) return;
      const n = slotsOf(u);
      const taken = await slots.take(n);
      try {
        if (over()) return;
        const before = `${u.s}:${u.a}`;
        try {
          await runUnit(u);
        } catch (e) {
          // Not a paid call that failed (those are handled inside): count nothing twice.
          fail(u, (e instanceof Error ? e.message : String(e)).slice(0, 200));
        }
        if (`${u.s}:${u.a}` !== before) await save();
      } finally {
        release(u);
        slots.give(taken);
      }
    }
  };
  await Promise.all(Array.from({ length: capacity }, worker));
  await chain;
  state.ref_bytes = Object.fromEntries(Object.entries(refBytes).filter(([k]) => k.startsWith("repo:")));

  if (stop) return wrapUp(job, ctx, p, { ...state, stop });
  await writeOutputs(job, ctx, p, state.units);
  if (!state.units.some((u) => u.s === "pending")) return wrapUp(job, ctx, p, state);
  return { progress: progress(), state };
}

function progressOf(units: Unit[], note: string) {
  const done = units.filter((u) => u.s !== "pending").length;
  return { done, total: units.length, note: `${note}: ${units.filter((u) => u.s === "ok").length} made` };
}

/** One outputs item per order item, its variants' files together. */
function outputsOf(p: ImageParams, units: Unit[]): JobOutputs {
  return {
    items: p.items.map((item, i) => {
      const mine = units.filter((u) => u.i === i).sort((a, b) => a.v - b.v);
      const ok = mine.filter((u) => u.s === "ok");
      const notes = mine.filter((u) => u.s !== "ok" && u.note).map((u) => (mine.length > 1 ? `variant ${u.v}: ${u.note}` : u.note!));
      let status: string;
      if (ok.length > 0) status = "ok";
      else if (mine.some((u) => u.s === "pending")) status = "pending";
      else if (mine.some((u) => u.s === "refused")) status = "refused";
      else if (mine.some((u) => u.s === "errored")) status = "errored";
      else status = "skipped";
      const partial = ok.length > 0 && ok.length < mine.length ? `${ok.length} of ${mine.length} variants made` : "";
      const note = [partial, ...notes].filter(Boolean).join("; ").slice(0, 1000);
      return {
        id: item.id,
        status,
        text: item.prompt.slice(0, 2000),
        format: "image" as const,
        files: ok.map((u) => u.file!),
        ...(note ? { note } : {}),
      };
    }),
  };
}

async function writeOutputs(job: JobRow, ctx: JobContext, p: ImageParams, units: Unit[]): Promise<void> {
  await ctx.results.put(outputsKey(job.id), JSON.stringify(outputsOf(p, units)), { httpMetadata: { contentType: "application/json" } });
}

/** Making is over: mark what was not made, then save to the repo or finish. */
async function wrapUp(job: JobRow, ctx: JobContext, p: ImageParams, state: ImageState): Promise<JobStep> {
  for (const u of state.units) {
    if (u.s === "pending") Object.assign(u, { s: "skipped", note: state.stop ? `not made: ${state.stop}` : "not made" });
  }
  await writeOutputs(job, ctx, p, state.units);
  if (p.save_to_repo && state.units.some((u) => u.s === "ok")) {
    const next: ImageState = { ...state, phase: "save", save: { next: 0, commits: [], notes: [] } };
    return { progress: progressOf(state.units, "saving to the repo"), state: next };
  }
  return finishJob(job, ctx, p, state);
}

// ---------------------------------------------------------------- saving to the repo

const repoPath = (jobId: string, key: string) => `forge/images/${jobId}/${key.slice(key.lastIndexOf("/") + 1)}`;

async function saveRound(job: JobRow, ctx: JobContext, p: ImageParams, state: ImageState): Promise<JobStep> {
  const save: SaveState = { ...state.save!, commits: [...state.save!.commits], notes: [...state.save!.notes] };
  const files = state.units.filter((u) => u.s === "ok").map((u) => u.file!);
  const began = Date.now();
  const nameOf = (key: string) => key.slice(key.lastIndexOf("/") + 1);
  while (save.next < files.length && !save.failed && Date.now() - began < SAVE_BUDGET_MS) {
    // One commit: up to 200 files and 40 MB, oversize pictures skipped. Each file is
    // read from R2 only when the commit uploads it, so one picture is in memory at a time.
    const chunk: FileWrite[] = [];
    let bytes = 0;
    let at = save.next;
    while (at < files.length && chunk.length < COMMIT_MAX_FILES) {
      const f = files[at]!;
      if (f.bytes > REPO_FILE_MAX_BYTES) {
        save.notes.push(`${nameOf(f.key)} is over 10 MB and was not committed`);
        at++;
        continue;
      }
      if (chunk.length > 0 && bytes + f.bytes > COMMIT_MAX_BYTES) break;
      const head = await ctx.results.head(f.key);
      if (!head) {
        save.notes.push(`${nameOf(f.key)} is missing from storage and was not committed`);
        at++;
        continue;
      }
      const key = f.key;
      chunk.push({
        path: repoPath(job.id, key),
        size: head.size,
        load: async () => {
          const object = await ctx.results.get(key);
          if (!object) throw new Error(`${nameOf(key)} disappeared from storage while committing`);
          return new Uint8Array(await object.arrayBuffer());
        },
      });
      bytes += head.size;
      at++;
    }
    if (chunk.length > 0) {
      try {
        const first = save.commits.length === 0;
        const written = await ctx.github.writeFiles(
          chunk,
          `forge: ${job.id} pictures${files.length > chunk.length ? ` (part ${save.commits.length + 1})` : ""}`,
          first ? { title: `Forge: ${job.title}`.slice(0, 200), body: `Pictures made by Forge job \`${job.id}\` with ${resolve(p).model.id}.` } : undefined,
        );
        save.commits.push(written.commit);
        save.branch = written.branch;
        if (first) save.pr_url = written.pr_url;
      } catch (e) {
        save.failed = (e instanceof Error ? e.message : String(e)).slice(0, 300);
        break;
      }
    }
    save.next = at;
    // A killed invocation resumes after the last commit instead of committing it again.
    await ctx.checkpoint({ state: { ...state, save }, progress: progressOf(state.units, "saving to the repo") });
  }
  const next: ImageState = { ...state, save };
  if (save.next < files.length && !save.failed) return { progress: progressOf(state.units, "saving to the repo"), state: next };
  return finishJob(job, ctx, p, next);
}

// ---------------------------------------------------------------- finishing

async function finishJob(job: JobRow, ctx: JobContext, p: ImageParams, state: ImageState): Promise<JobStep> {
  const units = state.units;
  const count = (s: UnitStatus) => units.filter((u) => u.s === s).length;
  const ok = count("ok");
  const { model, size } = resolve(p);
  const spent = await ctx.gemini.spent();
  const flagged = [["refused", count("refused")], ["errored", count("errored")], ["skipped", count("skipped")]].filter(([, n]) => (n as number) > 0);
  let summary = `Made ${ok} of ${units.length} pictures for ${p.items.length} items with ${model.id} at ${size}${flagged.length ? ` (${flagged.map(([k, n]) => `${n} ${k}`).join(", ")})` : ""}; Gemini spend ${usdText(spent)}.`;
  if (state.stop) summary += ` Stopped early: ${state.stop}`.replace(/([^.])$/, "$1.");
  const result: JobResult = { summary, files: units.filter((u) => u.s === "ok").map((u) => u.file!.key) };
  const save = state.save;
  if (save) {
    if (save.commits.length > 0) {
      result.branch = save.branch;
      result.pr_url = save.pr_url ?? null;
      summary += ` Committed to ${save.branch} in ${save.commits.length} commit(s).`;
    }
    if (save.failed) summary += ` Saving to the repo failed: ${save.failed}`.replace(/([^.])$/, "$1.");
    if (save.notes.length) summary += ` ${save.notes.slice(0, 5).join("; ")}${save.notes.length > 5 ? ` and ${save.notes.length - 5} more` : ""}.`;
  }
  result.summary = summary;
  const progress = { done: units.length, total: units.length, note: `${ok} made` };
  if (ok === 0) {
    const reasons = [...new Set(units.map((u) => u.note).filter(Boolean))].slice(0, 3).join("; ");
    return { progress, finish: { status: "failed", error: (state.stop ? `no picture made: ${state.stop}` : `no picture made: ${reasons || "every call failed"}`).slice(0, 500) } };
  }
  return { progress, finish: { status: "succeeded", result } };
}
