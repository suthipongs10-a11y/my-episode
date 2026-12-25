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
 * round (Meshy's links expire after 3 days), and starts queued work. Progress
 * is kept in the job state after every paid call, so a stopped Worker never
 * pays for a finished item twice.
 */

export const PROP_TYPE_ID = "prop.model";

const IN_FLIGHT = 5;
/** Tries of one step that end in a retryable error (429, 5xx, Meshy-side timeout). */
const MAX_TRIES = 3;
/** Failed status reads or downloads in a row before an item is given up. */
const MAX_POLL_ERRORS = 6;
/** Meshy asks clients to wait at least 60 minutes; we wait 90. */
const TASK_TIMEOUT_MS = 90 * 60_000;
/** Rounds (5 minutes apart) before the job stops waiting: 6 hours. */
const MAX_TICKS = 72;
/** GitHub's per-file limit, also the largest GLB Forge stores. */
const MAX_GLB_BYTES = 20_000_000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MIN_IMAGE_PX = 32;
/** Per-commit bounds when saving to the repo: GitHub's file count, and memory. */
const COMMIT_MAX_FILES = 200;
const COMMIT_MAX_BYTES = 40_000_000;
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

  async start(job, ctx): Promise<JobStep> {
    const p = paramsOf(job);
    const state: PropState = { ticks: 0, items: p.items.map((i) => ({ id: i.id, phase: "queued", step: "generate", tries: 0, poll_errors: 0, credits: 0 })) };
    return safeRound(job, ctx, p, state);
  },

  async onTick(job, ctx): Promise<JobStep> {
    const p = paramsOf(job);
    const state = JSON.parse(job.state_json ?? "{}") as PropState;
    if (!Array.isArray(state.items)) return { finish: { status: "failed", error: "prop job state is missing" } };
    return safeRound(job, ctx, p, state);
  },

  async onCallback(): Promise<JobStep> {
    return {};
  },

  async summarize(job) {
    return job.result_json ? (JSON.parse(job.result_json) as JobResult).summary : "";
  },
};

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
  let stop: string | null = null;
  try {
    if (state.ticks > MAX_TICKS) {
      for (const s of state.items) if (s.phase !== "done") done(s, "errored", `gave up after ${MAX_TICKS} rounds without a result`, p, items.get(s.id)!);
    } else {
      for (const s of state.items) if (s.phase === "running") await poll(job, ctx, p, items.get(s.id)!, s);
      if (!state.budget_stop) await startQueued(ctx, p, items, state);
    }
  } catch (e) {
    if (!(e instanceof StopJob)) throw e;
    stop = e.message;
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

  await writeOutputs(job, ctx, state);
  const finished = state.items.filter((s) => s.phase === "done").length;
  const running = state.items.filter((s) => s.phase === "running").length;
  const progress = { done: finished, total: state.items.length, note: running > 0 ? `${running} prop(s) being made by Meshy` : undefined };
  if (finished < state.items.length) return { progress, state };
  return finishJob(job, ctx, p, state, progress, stop ?? state.budget_stop ?? null);
}

/** Reads one running task and acts on what it says. Never throws except to stop the job. */
async function poll(job: JobRow, ctx: JobContext, p: PropParams, item: PropItem, s: ItemState): Promise<void> {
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
    if (s.step !== "fallback") {
      s.credits += typeof t.consumed_credits === "number" ? t.consumed_credits : stepPrice(p, s.step);
      if (typeof t.output?.face_count === "number") s.face_count = t.output.face_count;
    }
    if (s.step === "generate" && item.retexture) {
      // Chain by task id within Meshy's 3-day retention; never by stored links.
      Object.assign(s, { phase: "queued", step: "retexture", gen_task: s.task, task: undefined, started_at: undefined, tries: 0 });
      return;
    }
    try {
      await store(job, ctx, p, item, s, t);
    } catch (e) {
      // The links stay valid for 3 days: try the download again next round.
      return pollError(p, item, s, `download failed: ${messageOf(e)}`);
    }
    return;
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

/** Starts queued steps until IN_FLIGHT tasks are running. */
async function startQueued(ctx: JobContext, p: PropParams, items: Map<string, PropItem>, state: PropState): Promise<void> {
  let slots = IN_FLIGHT - state.items.filter((s) => s.phase === "running" && s.step !== "fallback").length;
  for (const s of state.items) {
    if (slots <= 0) return;
    if (s.phase !== "queued") continue;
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
      const code = codeOf(e);
      if (code === "budget_exceeded") {
        state.budget_stop = `not started: ${messageOf(e)}`;
        return;
      }
      if (code === "kill_switch") throw new StopJob("stopped by the owner's stop-all switch");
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
  }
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
    bytes = await ctx.github.readFileBytes(ref.repo_path);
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

/** Commits the stored files under forge/props/<job_id>/, in as few commits as the limits allow. Never throws. */
async function saveToRepo(job: JobRow, ctx: JobContext, state: PropState): Promise<{ note: string; branch?: string; files: string[] }> {
  const keys = state.items.flatMap((s) => (s.out?.status === "ok" ? (s.out.files ?? []) : []));
  const written: string[] = [];
  const skipped: string[] = [];
  let branch: string | undefined;
  let batch: FileWrite[] = [];
  let batchBytes = 0;
  let commits = 0;
  const flush = async () => {
    if (batch.length === 0) return;
    commits++;
    const res = await ctx.github.writeFiles(batch, `forge: ${job.id} props (${commits})`);
    branch = res.branch;
    written.push(...res.files);
    batch = [];
    batchBytes = 0;
  };
  try {
    for (const f of keys) {
      if (f.bytes > MAX_GLB_BYTES) {
        skipped.push(f.key);
        continue;
      }
      if (batch.length >= COMMIT_MAX_FILES || (batch.length > 0 && batchBytes + f.bytes > COMMIT_MAX_BYTES)) await flush();
      const object = await ctx.results.get(f.key);
      if (!object) {
        skipped.push(f.key);
        continue;
      }
      batch.push({ path: `${repoDir(job.id)}${f.key.split("/").pop()}`, bytes: new Uint8Array(await object.arrayBuffer()) });
      batchBytes += f.bytes;
    }
    await flush();
  } catch (e) {
    const done = written.length ? `${written.length} file(s) were committed to ${branch} before that.` : "Nothing was committed.";
    return { note: `Saving to the repo failed: ${messageOf(e)}. ${done}`, branch, files: written };
  }
  const extra = skipped.length ? ` Not committed: ${skipped.length} file(s) too large or missing.` : "";
  return { note: `Committed ${written.length} file(s) to ${branch} under ${repoDir(job.id)}.${extra}`, branch, files: written };
}
