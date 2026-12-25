import type { JobRow } from "../../core/jobs";
import { ForgeError } from "../../core/errors";
import {
  outputsKey, type FileWrite, type JobContext, type JobOrder, type JobOutputs, type JobResult, type JobStep, type JobType, type MediaFile, type MeshyTaskV2, type MeshyV2Kind,
} from "../../core/registry";
import { MIME, pictureSize, sniffPicture, toBase64 } from "./media";
import {
  generateCredits, maxCredits, PARAMS_SCHEMA, POLYCOUNT, qualityOf, resolutionOf, retextureCredits, validateParams, withStyle,
  type ImageRef, type PropItem, type PropParams,
} from "./params";

/**
 * 3D props for the wuxia game (weapons, furniture, trees, buildings, items)
 * as GLB files, through Meshy API v2: a text-to-3d or image-to-3d task, then
 * an optional retexture of that task. Up to IN_FLIGHT tasks run at once; each
 * round polls every running task once, stores finished models in R2 the same
 * round (Meshy's links expire after 3 days), and starts queued work.
 *
 * start() only queues: it runs inside the approving request's waitUntil,
 * which Cloudflare stops about 30 s after the response, so every paid call
 * happens in the cron rounds. A round starts no new create, read or download
 * after ROUND_BUDGET_MS, so the other jobs of the same cron invocation get
 * their turn. The state is checkpointed right after every create and every
 * stored model, so a killed invocation never loses a task id it paid for and
 * never pays for a finished item twice. A round that finds no state rebuilds
 * it from the order and from what is already stored in R2.
 */

export const PROP_TYPE_ID = "prop.model";

const IN_FLIGHT = 5;
/** No new create, read or download starts this long after a round began (calls in flight keep their own timeouts). */
export const ROUND_BUDGET_MS = 3 * 60_000;
/** Tries of one step that end in a retryable error (429, 5xx, Meshy-side timeout). */
const MAX_TRIES = 3;
/** Failed status reads or downloads in a row before an item is given up. */
const MAX_POLL_ERRORS = 6;
/** Meshy asks clients to wait at least 60 minutes; we wait 90. */
const TASK_TIMEOUT_MS = 90 * 60_000;
/** Rounds (5 minutes apart) before the job stops waiting: 6 hours. */
const MAX_TICKS = 72;
/** The largest GLB Forge stores in R2. */
const MAX_GLB_BYTES = 20_000_000;
/** The largest file committed to the game repo (github/client.ts MAX_BINARY_BYTES); larger GLBs stay in R2. */
const MAX_REPO_FILE_BYTES = 10_000_000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MIN_IMAGE_PX = 32;
/** Files per commit when saving to the repo. Files load one at a time, so memory does not bound this. */
const COMMIT_MAX_FILES = 200;
const RETRYABLE_TASK_ERRORS = new Set(["timeout", "service_unavailable", "server_error"]);

type OutputItem = JobOutputs["items"][number];

interface ItemState {
  id: string;
  /** queued: waiting to create the step's task. running: a task to poll. done: has its output item. */
  phase: "queued" | "running" | "done";
  /** fallback: retexture failed, the generate task's model is downloaded instead. */
  step: "generate" | "retexture" | "fallback";
  task?: string;
  started_at?: number;
  gen_task?: string;
  tries: number;
  poll_errors: number;
  /** Credits Meshy reported for this item's finished tasks. */
  credits: number;
  /** Task ids whose credits are already in `credits`, so a task read twice is counted once. */
  counted?: string[];
  face_count?: number;
  /** Why the retexture was dropped, for the fallback's note. */
  fallback_note?: string;
  out?: OutputItem;
}

interface PropState {
  ticks: number;
  items: ItemState[];
  /** Set once no new task may start: the ceiling was hit. Running tasks still finish. */
  budget_stop?: string;
  round_errors?: number;
}

class StopJob extends Error {}
/** The owner cancelled (or the job was stopped) mid-round: keep what is stored, start and save nothing more. */
class Cancelled extends StopJob {}

/** Wall-time bound of one round. Date.now() moves on with I/O in a Worker, which is what is being bounded. */
interface Round {
  deadline: number;
}

const hasTime = (r: Round) => Date.now() < r.deadline;

const paramsOf = (job: JobRow) => (JSON.parse(job.order_json) as JobOrder).params as unknown as PropParams;
export const modelKey = (jobId: string, id: string) => `results/${jobId}/models/${id}.glb`;
const thumbKey = (jobId: string, id: string, ext: string) => `results/${jobId}/models/${id}.${ext}`;
const repoDir = (jobId: string) => `forge/props/${jobId}/`;
const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

export const propJobType: JobType = {
  id: PROP_TYPE_ID,

  describe() {
    return {
      summary:
        "Make 3D props for the wuxia game (weapons, furniture, trees, buildings, items) as game-ready GLB files with Meshy, each from an English text prompt or a reference picture, " +
        "optionally retextured in a second step. Every prop gets <id>.glb and a 512 px PNG thumbnail, sized to scale with its origin at the bottom. " +
        "Costs Meshy credits, not Claude spend: game quality 20 credits per prop, hero 30 (35 at 8K), retexture +10 (+15 at 8K). " +
        "The estimate's Meshy credits are exact and are also the job's ceiling; max_cost_usd can be 0. Up to 30 props per job; results usually arrive within 15-30 minutes. " +
        "Write one object per prompt (no scenes, no characters), and put the shared art direction in style.",
      params_schema: PARAMS_SCHEMA,
    };
  },

  validate(order) {
    return validateParams(order.params);
  },

  estimate(order) {
    const p = order.params as unknown as PropParams;
    return { requests: 0, input_tokens: 0, output_tokens: 0, models: [], min_micro: 0, max_micro: 0, external: [{ service: "meshy", amount: maxCredits(p), unit: "credits" }] };
  },

  allowedPaths: ["forge/props/"],

  /** Queues every item and calls nothing: the first paid work happens in the next cron round. */
  async start(job): Promise<JobStep> {
    const p = paramsOf(job);
    if (!Array.isArray(p?.items) || p.items.length === 0) return { finish: { status: "failed", error: "the order has no props" } };
    const state = initialState(p);
    return { state, progress: { done: 0, total: state.items.length } };
  },

  async onTick(job, ctx): Promise<JobStep> {
    const p = paramsOf(job);
    let state = parseState(job.state_json);
    if (!state) state = await rebuildState(job, ctx, p);
    return safeRound(job, ctx, p, state);
  },

  async onCallback(): Promise<JobStep> {
    return {};
  },

  async summarize(job) {
    return job.result_json ? (JSON.parse(job.result_json) as JobResult).summary : "";
  },
};

function initialState(p: PropParams): PropState {
  return { ticks: 0, items: p.items.map((i) => ({ id: i.id, phase: "queued", step: "generate", tries: 0, poll_errors: 0, credits: 0, counted: [] })) };
}

function parseState(raw: string | null): PropState | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as PropState | null;
    return s && Array.isArray(s.items) ? s : null;
  } catch {
    return null;
  }
}

/**
 * The state of a job whose state was never saved (an invocation killed before
 * its first save). Items already in outputs.json keep their result; a model
 * already stored in R2 counts as done; everything else is queued again. A task
 * created by the killed invocation before its id was checkpointed is not known
 * here, which is why every create is checkpointed at once.
 */
async function rebuildState(job: JobRow, ctx: JobContext, p: PropParams): Promise<PropState> {
  const state = initialState(p);
  const known = new Map<string, OutputItem>();
  try {
    const saved = await ctx.results.get(outputsKey(job.id));
    if (saved) for (const o of ((await saved.json()) as JobOutputs).items ?? []) known.set(o.id, o);
  } catch {
    // An unreadable outputs.json only means less is recovered.
  }
  const items = new Map(p.items.map((i) => [i.id, i]));
  for (const s of state.items) {
    const prior = known.get(s.id);
    if (prior) {
      Object.assign(s, { phase: "done", out: prior });
      continue;
    }
    const glb = await ctx.results.head(modelKey(job.id, s.id));
    if (glb) {
      const files: MediaFile[] = [{ key: glb.key, kind: "model", mime: "model/gltf-binary", bytes: glb.size }];
      for (const ext of ["png", "jpg", "webp"] as const) {
        const thumb = await ctx.results.head(thumbKey(job.id, s.id, ext));
        if (thumb) {
          files.push({ key: thumb.key, kind: "thumbnail", mime: MIME[ext], bytes: thumb.size });
          break;
        }
      }
      done(s, "ok", "recovered from storage after a restart; credits not known", p, items.get(s.id)!, files);
    }
  }
  return state;
}

function progressOf(state: PropState): NonNullable<JobStep["progress"]> {
  const finished = state.items.filter((s) => s.phase === "done").length;
  const running = state.items.filter((s) => s.phase === "running").length;
  return { done: finished, total: state.items.length, note: running > 0 ? `${running} prop(s) being made by Meshy` : undefined };
}

/** Saves the state now, so what was just paid for survives a killed invocation. */
async function save(ctx: JobContext, state: PropState): Promise<void> {
  try {
    await ctx.checkpoint({ state, progress: progressOf(state) });
  } catch (e) {
    if (codeOf(e) === "job_not_running") throw new Cancelled(messageOf(e));
    throw e;
  }
}

/**
 * A round that never loses paid work to an unexpected error: the state as it
 * stands (tasks already created are in it) is kept and the round is tried
 * again, up to three times in a row.
 */
async function safeRound(job: JobRow, ctx: JobContext, p: PropParams, state: PropState): Promise<JobStep> {
  try {
    const step = await round(job, ctx, p, state);
    state.round_errors = 0;
    return step;
  } catch (e) {
    state.round_errors = (state.round_errors ?? 0) + 1;
    if (state.round_errors >= 3) return { finish: { status: "failed", error: `prop job failed three rounds in a row: ${messageOf(e)}` } };
    return { state };
  }
}

/** One bounded round: poll running tasks, start queued ones, then finish when nothing is left. */
async function round(job: JobRow, ctx: JobContext, p: PropParams, state: PropState): Promise<JobStep> {
  state.ticks++;
  const items = new Map(p.items.map((i) => [i.id, i]));
  const r: Round = { deadline: Date.now() + ROUND_BUDGET_MS };
  let stop: string | null = null;
  let cancelled = false;
  try {
    if (state.ticks > MAX_TICKS) {
      for (const s of state.items) if (s.phase !== "done") done(s, "errored", `gave up after ${MAX_TICKS} rounds without a result`, p, items.get(s.id)!);
    } else {
      for (const s of state.items) {
        if (s.phase !== "running") continue;
        if (!hasTime(r)) break;
        await poll(job, ctx, p, items.get(s.id)!, s, state, r);
      }
      if (!state.budget_stop && hasTime(r)) await startQueued(ctx, p, items, state, r);
    }
  } catch (e) {
    if (!(e instanceof StopJob)) throw e;
    stop = e.message;
    cancelled = e instanceof Cancelled;
  }

  if (stop !== null) {
    // Kill switch or a key problem: stop now, keep what is done.
    for (const s of state.items) {
      if (s.phase === "running") done(s, "errored", `${stop}; the Meshy task may still finish on Meshy's side`, p, items.get(s.id)!);
      else if (s.phase === "queued") done(s, "skipped", stop, p, items.get(s.id)!);
    }
  } else if (state.budget_stop) {
    // A queued retexture keeps the model its generate step already paid for.
    for (const s of state.items) {
      if (s.phase !== "queued") continue;
      if (s.step === "retexture") stepFailed(p, items.get(s.id)!, s, "errored", state.budget_stop);
      else done(s, "skipped", state.budget_stop, p, items.get(s.id)!);
    }
  }

  // Models already paid for and stored stay listed, also when the job was cancelled.
  await writeOutputs(job, ctx, state);
  const progress = progressOf(state);
  // A cancelled job writes nothing to the game repo; the runner keeps it cancelled.
  if (cancelled || progress.done < state.items.length) return { progress, state };
  return finishJob(job, ctx, p, state, progress, stop ?? state.budget_stop ?? null);
}

/** Reads one running task and acts on what it says. Never throws except to stop the job. */
async function poll(job: JobRow, ctx: JobContext, p: PropParams, item: PropItem, s: ItemState, state: PropState, r: Round): Promise<void> {
  let t: MeshyTaskV2;
  try {
    t = await ctx.meshy.getTask(s.task!);
  } catch (e) {
    const code = codeOf(e);
    if (code === "not_configured") throw new StopJob(`Meshy is not usable: ${messageOf(e)}`);
    if (code === "task_gone") return stepFailed(p, item, s, "errored", messageOf(e));
    return pollError(p, item, s, messageOf(e));
  }

  if (t.status === "SUCCEEDED") {
    s.poll_errors = 0;
    // A task is counted once, however often it is read: a failed download
    // reads the same task again next round, and the fallback reads the
    // generate task that was already counted.
    const counted = (s.counted ??= []);
    if (s.step !== "fallback" && !counted.includes(s.task!)) {
      s.credits += typeof t.consumed_credits === "number" ? t.consumed_credits : stepPrice(p, s.step);
      counted.push(s.task!);
      if (typeof t.output?.face_count === "number") s.face_count = t.output.face_count;
    }
    if (s.step === "generate" && item.retexture) {
      // Chain by task id within Meshy's 3-day retention; never by stored links.
      Object.assign(s, { phase: "queued", step: "retexture", gen_task: s.task, task: undefined, started_at: undefined, tries: 0 });
      return save(ctx, state);
    }
    // Out of time: the links stay valid for 3 days, so the next round downloads it.
    if (!hasTime(r)) return;
    try {
      await store(job, ctx, p, item, s, t);
    } catch (e) {
      // The links stay valid for 3 days: try the download again next round.
      return pollError(p, item, s, `download failed: ${messageOf(e)}`);
    }
    return save(ctx, state);
  }

  if (t.status === "FAILED" || t.status === "CANCELED") {
    const err = t.task_error ?? {};
    const reason = `Meshy ${s.step === "retexture" ? "retexture" : "generation"} failed: ${err.message || t.status}`.slice(0, 300);
    if (s.step !== "fallback" && err.type && RETRYABLE_TASK_ERRORS.has(err.type) && s.tries + 1 < MAX_TRIES) {
      Object.assign(s, { phase: "queued", task: undefined, started_at: undefined, tries: s.tries + 1 });
      return;
    }
    return stepFailed(p, item, s, (err.code ?? "").startsWith("moderation_blocked") ? "refused" : "errored", reason);
  }

  s.poll_errors = 0;
  if (s.started_at !== undefined && ctx.now - s.started_at > TASK_TIMEOUT_MS) {
    // Its credits stay reserved: the task may still finish and be billed.
    stepFailed(p, item, s, "errored", `Meshy task did not finish within ${TASK_TIMEOUT_MS / 60_000} minutes`);
  }
}

function pollError(p: PropParams, item: PropItem, s: ItemState, reason: string): void {
  s.poll_errors++;
  if (s.poll_errors >= MAX_POLL_ERRORS) stepFailed(p, item, s, "errored", `gave up after ${MAX_POLL_ERRORS} failed reads: ${reason}`);
}

/**
 * A step ended without a model. A failed retexture falls back to the model
 * the generate step already paid for; anything else ends the item.
 */
function stepFailed(p: PropParams, item: PropItem, s: ItemState, status: "errored" | "refused", reason: string): void {
  if (s.step === "retexture" && s.gen_task) {
    Object.assign(s, { phase: "running", step: "fallback", task: s.gen_task, started_at: undefined, poll_errors: 0, fallback_note: `retexture dropped (${reason}); kept the model from the first step` });
    return;
  }
  done(s, status, reason, p, item);
}

function stepPrice(p: PropParams, step: ItemState["step"]): number {
  return step === "retexture" ? retextureCredits(resolutionOf(p)) : generateCredits(qualityOf(p), resolutionOf(p));
}

/** Starts queued steps until IN_FLIGHT tasks are running, checkpointing each new task id at once. */
async function startQueued(ctx: JobContext, p: PropParams, items: Map<string, PropItem>, state: PropState, r: Round): Promise<void> {
  let slots = IN_FLIGHT - state.items.filter((s) => s.phase === "running" && s.step !== "fallback").length;
  for (const s of state.items) {
    if (slots <= 0) return;
    if (s.phase !== "queued") continue;
    if (!hasTime(r)) return;
    const item = items.get(s.id)!;
    let req: { kind: MeshyV2Kind; body: Record<string, unknown> };
    try {
      req = await buildRequest(ctx, p, item, s);
    } catch (e) {
      // A missing or unusable reference picture fails only this item.
      if (codeOf(e) === "input" || codeOf(e) === "invalid" || codeOf(e) === "not_found") stepFailed(p, item, s, "errored", messageOf(e));
      else retryLater(p, item, s, `reading the reference picture failed: ${messageOf(e)}`);
      continue;
    }
    try {
      const task = await ctx.meshy.createTask(req.kind, req.body, stepPrice(p, s.step));
      Object.assign(s, { phase: "running", task, started_at: ctx.now, poll_errors: 0 });
      slots--;
    } catch (e) {
      failedCreate(e, p, item, s, state);
      // The task may exist and be billed: save that it must not be sent again.
      if (codeOf(e) === "upstream_no_answer") await save(ctx, state);
      // Out of credits, or Meshy busy: nothing more starts this round.
      if (state.budget_stop || codeOf(e) === "upstream_busy") return;
      continue;
    }
    // Outside the try: a failed save must not be taken for a failed create.
    await save(ctx, state);
  }
}

/** What a refused or unanswered create means for the item, or for the whole job (StopJob, budget_stop). */
function failedCreate(e: unknown, p: PropParams, item: PropItem, s: ItemState, state: PropState): void {
  const code = codeOf(e);
  if (code === "budget_exceeded") {
    state.budget_stop = `not started: ${messageOf(e)}`;
    return;
  }
  if (code === "kill_switch") throw new StopJob("stopped by the owner's stop-all switch");
  if (code === "job_not_running") throw new Cancelled(messageOf(e));
  if (code === "not_configured") throw new StopJob(`Meshy is not usable: ${messageOf(e)}`);
  if (code === "upstream_busy") {
    // Meshy's concurrent-task limit is not this item's fault: wait without using a try.
    const meshyCode = (e as { meshyCode?: string }).meshyCode;
    if (meshyCode !== "pending_task_limit_reached") retryLater(p, item, s, messageOf(e));
    return;
  }
  if (code === "upstream_no_answer") stepFailed(p, item, s, "errored", `${messageOf(e)}; not sent again so it cannot be paid twice`);
  else stepFailed(p, item, s, code === "invalid" ? "refused" : "errored", messageOf(e));
}

function retryLater(p: PropParams, item: PropItem, s: ItemState, reason: string): void {
  s.tries++;
  if (s.tries >= MAX_TRIES) stepFailed(p, item, s, "errored", `gave up after ${MAX_TRIES} tries: ${reason}`);
}

class InputError extends Error {
  readonly code = "input";
}

/** Reads a reference picture and returns it as a data URI. */
async function dataUri(ctx: JobContext, ref: ImageRef, what: string): Promise<string> {
  let bytes: Uint8Array;
  if ("upload" in ref) {
    const object = await ctx.results.get(ref.upload);
    if (!object) throw new InputError(`the uploaded ${what} is gone; upload it again`);
    if (object.size > MAX_IMAGE_BYTES) throw new InputError(`the ${what} is larger than 10 MB`);
    bytes = new Uint8Array(await object.arrayBuffer());
  } else {
    // GitHub's reported size is checked before any content is fetched.
    bytes = await ctx.github.readFileBytes(ref.repo_path, MAX_IMAGE_BYTES);
  }
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new InputError(`the ${what} is larger than 10 MB`);
  const type = sniffPicture(bytes);
  if (!type) throw new InputError(`the ${what} is not a PNG, JPG or WebP picture`);
  const size = pictureSize(bytes);
  if (size && (size.width < MIN_IMAGE_PX || size.height < MIN_IMAGE_PX)) throw new InputError(`the ${what} is smaller than ${MIN_IMAGE_PX} px`);
  return `data:${MIME[type]};base64,${toBase64(bytes)}`;
}

/** The Meshy v2 request for an item's current step. */
async function buildRequest(ctx: JobContext, p: PropParams, item: PropItem, s: ItemState): Promise<{ kind: MeshyV2Kind; body: Record<string, unknown> }> {
  const quality = qualityOf(p);
  const res = resolutionOf(p);
  const hero = quality === "hero";
  const common = { target_formats: ["glb"], thumbnail_resolution: 512 };

  if (s.step === "retexture") {
    const r = item.retexture!;
    return {
      kind: "retexture",
      body: {
        input_task_id: s.gen_task,
        texture_model: "meshy-7",
        ...(r.prompt !== undefined ? { texture_prompt: withStyle(r.prompt, p.style) } : { texture_image_url: await dataUri(ctx, r.image!, "retexture picture") }),
        texture_resolution: res,
        ...(hero && p.enable_pbr !== undefined ? { enable_pbr: p.enable_pbr } : {}),
        ...common,
      },
    };
  }

  const texture: Record<string, unknown> = {};
  if (item.texture_prompt !== undefined) texture.texture_prompt = withStyle(item.texture_prompt, p.style);
  else if (item.texture_image !== undefined) texture.texture_image_url = await dataUri(ctx, item.texture_image, "texture picture");
  const guided = Object.keys(texture).length > 0;
  // meshy-n1 textures from the prompt alone and takes no texture prompt; meshy-7 does. Same price at 2K.
  const textureModel = hero || guided ? "meshy-7" : "meshy-n1";
  const body: Record<string, unknown> = {
    ai_model: hero ? "meshy-7.5" : "meshy-t3-preview",
    should_texture: true,
    texture_model: textureModel,
    topology: "triangle",
    target_polycount: item.polycount ?? POLYCOUNT[quality].default,
    ...(hero ? { should_remesh: true } : {}),
    ...(textureModel === "meshy-7" ? { texture_resolution: res } : {}),
    ...(hero && p.enable_pbr !== undefined ? { enable_pbr: p.enable_pbr } : {}),
    ...texture,
    auto_size: true,
    origin_at: "bottom",
    ...common,
  };
  if (item.prompt !== undefined) return { kind: "text-to-3d", body: { prompt: withStyle(item.prompt, p.style), ...body } };
  return { kind: "image-to-3d", body: { image_url: await dataUri(ctx, item.image!, "reference picture"), ...body } };
}

/** Downloads a finished task's GLB and thumbnail into R2 and marks the item done. */
async function store(job: JobRow, ctx: JobContext, p: PropParams, item: PropItem, s: ItemState, t: MeshyTaskV2): Promise<void> {
  const out = (t.output ?? {}) as { model_urls?: Record<string, unknown>; thumbnail_url?: unknown };
  const glbUrl = out.model_urls?.glb;
  if (typeof glbUrl !== "string") return done(s, "errored", "Meshy returned no GLB file", p, item);
  let glb: ArrayBuffer;
  try {
    glb = await ctx.meshy.download(glbUrl, MAX_GLB_BYTES);
  } catch (e) {
    if (e instanceof ForgeError && e.code === "file_too_large") {
      return done(s, "skipped", `the GLB is over the ${MAX_GLB_BYTES / 1_000_000} MB limit; not stored (try a lower polycount or 2k textures)`, p, item);
    }
    throw e;
  }
  const key = modelKey(job.id, s.id);
  await ctx.results.put(key, glb, { httpMetadata: { contentType: "model/gltf-binary" } });
  const files: MediaFile[] = [{ key, kind: "model", mime: "model/gltf-binary", bytes: glb.byteLength }];

  const notes: string[] = s.fallback_note ? [s.fallback_note] : [];
  if (typeof out.thumbnail_url === "string") {
    try {
      const bytes = new Uint8Array(await ctx.meshy.download(out.thumbnail_url, 5_000_000));
      const type = sniffPicture(bytes);
      if (!type) throw new Error("not a picture");
      const tkey = thumbKey(job.id, s.id, type);
      await ctx.results.put(tkey, bytes, { httpMetadata: { contentType: MIME[type] } });
      files.push({ key: tkey, kind: "thumbnail", mime: MIME[type], bytes: bytes.byteLength, ...(pictureSize(bytes) ?? {}) });
    } catch (e) {
      notes.push(`no thumbnail (${messageOf(e)})`);
    }
  } else {
    notes.push("no thumbnail");
  }
  done(s, "ok", notes.join("; ") || undefined, p, item, files);
}

function done(s: ItemState, status: "ok" | "refused" | "errored" | "skipped", note: string | undefined, p: PropParams, item: PropItem, files?: MediaFile[]): void {
  s.phase = "done";
  s.task = undefined;
  s.out = { id: s.id, status, format: "model", text: describeItem(p, item, s), ...(note ? { note: note.slice(0, 500) } : {}), ...(files ? { files } : {}) };
}

/** The item text: prompt used, models, polycount and credits. */
function describeItem(p: PropParams, item: PropItem, s: ItemState): string {
  const quality = qualityOf(p);
  const guided = item.texture_prompt !== undefined || item.texture_image !== undefined;
  const lines = [
    item.prompt !== undefined ? `Prompt: ${withStyle(item.prompt, p.style)}` : `Picture: ${refName(item.image!)}`,
    `Model: ${quality === "hero" ? "meshy-7.5" : "meshy-t3-preview"}, texture ${quality === "hero" || guided ? "meshy-7" : "meshy-n1"} ${resolutionOf(p)}`,
  ];
  if (item.texture_prompt !== undefined) lines.push(`Texture prompt: ${withStyle(item.texture_prompt, p.style)}`);
  if (item.retexture) {
    const r = item.retexture;
    lines.push(`Retexture: ${r.prompt !== undefined ? withStyle(r.prompt, p.style) : "from a picture"}${s.fallback_note ? " (dropped)" : ""}`);
  }
  lines.push(`Polycount: ${s.face_count !== undefined ? `${s.face_count} faces` : `target ${item.polycount ?? POLYCOUNT[quality].default}`}`);
  lines.push(`Credits: ${s.credits}`);
  return lines.join("\n");
}

const refName = (ref: ImageRef) => ("upload" in ref ? ref.upload : ref.repo_path);

/** results/<job>/outputs.json with every finished item, in order. */
async function writeOutputs(job: JobRow, ctx: JobContext, state: PropState): Promise<void> {
  const outputs: JobOutputs = { items: state.items.flatMap((s) => (s.out ? [s.out] : [])) };
  await ctx.results.put(outputsKey(job.id), JSON.stringify(outputs), { httpMetadata: { contentType: "application/json" } });
}

async function finishJob(job: JobRow, ctx: JobContext, p: PropParams, state: PropState, progress: JobStep["progress"], stop: string | null): Promise<JobStep> {
  const outs = state.items.map((s) => s.out!);
  const count = (st: string) => outs.filter((o) => o.status === st).length;
  const ok = count("ok");
  const spent = await ctx.meshy.spent();
  const failed = outs.filter((o) => o.status === "errored" || o.status === "refused");
  let summary =
    `${ok} of ${outs.length} props made` +
    (failed.length ? `, ${failed.length} failed (${failed.map((o) => o.id).slice(0, 10).join(", ")})` : "") +
    (count("skipped") ? `, ${count("skipped")} skipped` : "") +
    `; ${spent} Meshy credits spent.` +
    (stop ? ` Stopped early: ${stop}.` : "");

  const result: JobResult = { summary, files: [] };
  if (p.save_to_repo === true && ok > 0) {
    const saved = await saveToRepo(job, ctx, state);
    summary += ` ${saved.note}`;
    result.summary = summary;
    if (saved.branch) result.branch = saved.branch;
    result.files = saved.files;
  }
  if (ok === 0) {
    const why = outs.slice(0, 5).map((o) => `${o.id}: ${o.note ?? o.status}`).join("; ");
    return { progress, finish: { status: "failed", error: `no prop was made (${why}). ${summary}`.slice(0, 1000) } };
  }
  return { progress, finish: { status: "succeeded", result } };
}

/**
 * Commits the stored files under forge/props/<job_id>/, in as few commits as
 * the file-count limit allows. Each file is read from R2 only when its blob is
 * uploaded, so one file at a time is in memory. Files over MAX_REPO_FILE_BYTES
 * stay in R2 and are named in the note. Never throws.
 */
async function saveToRepo(job: JobRow, ctx: JobContext, state: PropState): Promise<{ note: string; branch?: string; files: string[] }> {
  const keys = state.items.flatMap((s) => (s.out?.status === "ok" ? (s.out.files ?? []) : []));
  const written: string[] = [];
  const tooLarge: string[] = [];
  const missing: string[] = [];
  let branch: string | undefined;
  let batch: FileWrite[] = [];
  let commits = 0;
  const flush = async () => {
    if (batch.length === 0) return;
    commits++;
    const res = await ctx.github.writeFiles(batch, `forge: ${job.id} props (${commits})`);
    branch = res.branch;
    written.push(...res.files);
    batch = [];
  };
  const fileName = (key: string) => key.split("/").pop()!;
  try {
    for (const f of keys) {
      // The size R2 holds, not the one recorded: it is what the commit uploads.
      const head = await ctx.results.head(f.key);
      if (!head) {
        missing.push(fileName(f.key));
        continue;
      }
      if (head.size > MAX_REPO_FILE_BYTES) {
        tooLarge.push(fileName(f.key));
        continue;
      }
      if (batch.length >= COMMIT_MAX_FILES) await flush();
      const key = f.key;
      batch.push({
        path: `${repoDir(job.id)}${fileName(key)}`,
        size: head.size,
        load: async () => {
          const object = await ctx.results.get(key);
          if (!object) throw new Error(`${fileName(key)} is no longer in storage`);
          return new Uint8Array(await object.arrayBuffer());
        },
      });
    }
    await flush();
  } catch (e) {
    const done = written.length ? `${written.length} file(s) were committed to ${branch} before that.` : "Nothing was committed.";
    return { note: `Saving to the repo failed: ${messageOf(e)}. ${done}`, branch, files: written };
  }
  const extra =
    (tooLarge.length ? ` Not committed, over ${MAX_REPO_FILE_BYTES / 1_000_000} MB (kept in Forge storage, download them from the results page): ${tooLarge.join(", ")}.` : "") +
    (missing.length ? ` Not committed, missing from storage: ${missing.join(", ")}.` : "");
  if (written.length === 0) return { note: `Nothing was committed to the repo.${extra}`, files: written };
  return { note: `Committed ${written.length} file(s) to ${branch} under ${repoDir(job.id)}.${extra}`, branch, files: written };
}
