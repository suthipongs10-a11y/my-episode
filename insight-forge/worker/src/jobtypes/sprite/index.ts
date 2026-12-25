import type { JobRow } from "../../core/jobs";
import {
  outputsKey, type FieldError, type JobContext, type JobOrder, type JobOutputs, type JobResult, type JobStep, type JobType, type MeshyTaskView,
} from "../../core/registry";
import { MESHY_CREDITS } from "../../meshy/client";
import { stripToAnimation } from "./glb";

/**
 * Turns one character picture into a rigged 3D character plus a set of
 * animations, through Meshy: image-to-3d, rigging, then one animation task per
 * action not already in the shared library. Every Meshy rig has the same
 * 24-bone skeleton, so an animation bought once is reused by every later
 * character and is never bought again.
 *
 * The Forge app's sprite studio then renders the character in 8 directions,
 * pixelizes it and exports sprite sheets in the browser, at no further cost.
 */

export const SPRITE_TYPE_ID = "sprite.character";
export const CREDITS = MESHY_CREDITS;
const MAX_ACTIONS = 20;
const NAME_MAX = 60;
const UPLOAD_RE = /^uploads\/[0-9a-f-]{36}\.(png|jpg|webp)$/;
/** Basic clips the rig task returns for free, kept under these library ids. */
const FREE_CLIPS = { walking: "walk", running: "run" } as const;
/** Tolerated failed status reads in a row before the job gives up. */
const MAX_POLL_ERRORS = 6;

export interface SpriteAction {
  id: number;
  name: string;
}

export interface SpriteParams {
  image_key: string;
  name: string;
  actions: SpriteAction[];
  height_m?: number;
  max_credits: number;
}

interface SpriteState {
  stage: "model" | "rig" | "animate";
  task?: string;
  /** action id -> Meshy task id, for actions being bought. */
  anims?: Record<string, string>;
  failed?: Record<string, string>;
  poll_errors?: number;
}

/** What the studio loads: the character and where each clip lives. */
export interface SpriteManifest {
  name: string;
  character: string;
  height_m: number;
  image: string;
  clips: { id: string; name: string; key: string }[];
  failed: { id: string; name: string; reason: string }[];
}

const paramsOf = (job: JobRow) => (JSON.parse(job.order_json) as JobOrder).params as unknown as SpriteParams;
export const characterKey = (jobId: string) => `results/${jobId}/character.glb`;
export const manifestKey = (jobId: string) => `results/${jobId}/sprite.json`;
export const animKey = (id: string) => `library/anims/${id}.glb`;

/** The most credits an order can spend, before knowing what the library holds. */
export function maxCredits(p: Pick<SpriteParams, "actions">): number {
  return CREDITS.model + CREDITS.rig + CREDITS.perAction * p.actions.length;
}

function mimeOf(key: string): string {
  return key.endsWith(".png") ? "image/png" : key.endsWith(".webp") ? "image/webp" : "image/jpeg";
}

function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

export const spriteJobType: JobType = {
  id: SPRITE_TYPE_ID,
  ownerOnly: true,

  describe() {
    return {
      summary:
        "Turn one uploaded character picture into a rigged 3D character with chosen animations (Meshy), for 8-direction pixel sprite sheets made in the Forge app. Ordered from the Forge app only. Costs Meshy credits, not Claude spend.",
      params_schema: {
        type: "object",
        additionalProperties: false,
        required: ["image_key", "name", "actions", "max_credits"],
        properties: {
          image_key: { type: "string", pattern: UPLOAD_RE.source, description: "A picture uploaded through the Forge app." },
          name: { type: "string", minLength: 1, maxLength: NAME_MAX },
          actions: {
            type: "array", maxItems: MAX_ACTIONS,
            items: { type: "object", required: ["id", "name"], properties: { id: { type: "integer", minimum: 0 }, name: { type: "string" } } },
          },
          height_m: { type: "number", minimum: 0.3, maximum: 5 },
          max_credits: { type: "integer", minimum: CREDITS.model + CREDITS.rig, description: "Most Meshy credits this job may spend." },
        },
      },
    };
  },

  validate(order) {
    const errors: FieldError[] = [];
    const p = order.params as Partial<SpriteParams> & Record<string, unknown>;
    for (const k of Object.keys(p)) if (!["image_key", "name", "actions", "height_m", "max_credits"].includes(k)) errors.push({ field: `params.${k}`, message: "unknown field" });
    if (typeof p.image_key !== "string" || !UPLOAD_RE.test(p.image_key)) errors.push({ field: "params.image_key", message: "upload a PNG, JPG or WebP picture first" });
    if (typeof p.name !== "string" || p.name.trim() === "" || p.name.length > NAME_MAX) errors.push({ field: "params.name", message: `required, at most ${NAME_MAX} characters` });
    if (p.height_m !== undefined && (typeof p.height_m !== "number" || !(p.height_m >= 0.3 && p.height_m <= 5))) errors.push({ field: "params.height_m", message: "0.3 to 5 metres" });
    if (!Array.isArray(p.actions) || p.actions.length > MAX_ACTIONS) {
      errors.push({ field: "params.actions", message: `a list of at most ${MAX_ACTIONS} actions` });
      return errors;
    }
    const seen = new Set<number>();
    p.actions.forEach((a: unknown, i) => {
      const o = a as Partial<SpriteAction> | null;
      if (typeof o !== "object" || o === null || typeof o.id !== "number" || !Number.isInteger(o.id) || o.id < 0 || o.id > 100_000) {
        return void errors.push({ field: `params.actions[${i}].id`, message: "a Meshy animation id" });
      }
      if (seen.has(o.id)) errors.push({ field: `params.actions[${i}].id`, message: "repeated action" });
      seen.add(o.id);
      if (typeof o.name !== "string" || o.name.length === 0 || o.name.length > 120) errors.push({ field: `params.actions[${i}].name`, message: "required, at most 120 characters" });
    });
    const min = CREDITS.model + CREDITS.rig;
    if (typeof p.max_credits !== "number" || !Number.isInteger(p.max_credits) || p.max_credits < min || p.max_credits > 10_000) {
      errors.push({ field: "params.max_credits", message: `an integer from ${min} to 10000` });
    }
    return errors.slice(0, 20);
  },

  estimate(order) {
    const p = order.params as unknown as SpriteParams;
    // No Claude calls: the dollar estimate is zero and the credit bound is the job's own cap.
    return { requests: 0, input_tokens: 0, output_tokens: 0, models: [], min_micro: 0, max_micro: 0, external: [{ service: "meshy", amount: Math.min(p.max_credits, maxCredits(p)), unit: "credits" }] };
  },

  allowedPaths: ["forge/"],

  async start(job, ctx): Promise<JobStep> {
    const p = paramsOf(job);
    const object = await ctx.results.get(p.image_key);
    if (!object) return { finish: { status: "failed", error: "the uploaded picture is gone; upload it again" } };
    const bytes = new Uint8Array(await object.arrayBuffer());
    const task = await ctx.meshy.create("image-to-3d", {
      image_url: `data:${mimeOf(p.image_key)};base64,${toBase64(bytes)}`,
      ai_model: "meshy-7.5",
      pose_mode: "a-pose",
      should_texture: true,
      should_remesh: true,
      // Rigging refuses meshes above 380,000 triangles.
      target_polycount: 60_000,
      target_formats: ["glb"],
      origin_at: "bottom",
    }, CREDITS.model);
    const state: SpriteState = { stage: "model", task };
    return { progress: { done: 0, total: steps(p), note: "building the 3D model" }, state };
  },

  async onTick(job, ctx): Promise<JobStep> {
    const p = paramsOf(job);
    const state = (job.state_json ? JSON.parse(job.state_json) : {}) as SpriteState;
    try {
      const step = await advance(job, ctx, p, state);
      return step;
    } catch (e) {
      // A Meshy outage between rounds should not throw away paid work: retry a few rounds.
      if (isTransient(e) && (state.poll_errors ?? 0) < MAX_POLL_ERRORS) {
        return { state: { ...state, poll_errors: (state.poll_errors ?? 0) + 1 } };
      }
      throw e;
    }
  },

  async onCallback(): Promise<JobStep> {
    return {};
  },

  async summarize(job) {
    return job.result_json ? (JSON.parse(job.result_json) as JobResult).summary : "";
  },
};

const steps = (p: SpriteParams) => 2 + p.actions.length;

function isTransient(e: unknown): boolean {
  const code = (e as { code?: string } | null)?.code;
  return code === "upstream" || (e instanceof TypeError);
}

function failedTask(t: MeshyTaskView, what: string): JobStep {
  return { finish: { status: "failed", error: `Meshy ${what} failed: ${t.task_error?.message || t.status}`.slice(0, 500) } };
}

async function advance(job: JobRow, ctx: JobContext, p: SpriteParams, state: SpriteState): Promise<JobStep> {
  const total = steps(p);
  const ok = { ...state, poll_errors: 0 };

  if (state.stage === "model") {
    const t = await ctx.meshy.get("image-to-3d", state.task!);
    if (t.status === "FAILED" || t.status === "CANCELED") return failedTask(t, "3D model");
    if (t.status !== "SUCCEEDED") return { progress: { done: 0, total, note: `building the 3D model, ${t.progress}%` }, state: ok };
    const rig = await ctx.meshy.create("rigging", { input_task_id: state.task, height_meters: p.height_m ?? 1.8 }, CREDITS.rig);
    return { progress: { done: 1, total, note: "adding a skeleton" }, state: { stage: "rig", task: rig } };
  }

  if (state.stage === "rig") {
    const t = await ctx.meshy.get("rigging", state.task!);
    if (t.status === "FAILED" || t.status === "CANCELED") return failedTask(t, "rigging");
    if (t.status !== "SUCCEEDED") return { progress: { done: 1, total, note: `adding a skeleton, ${t.progress}%` }, state: ok };
    const result = (t.result ?? {}) as { rigged_character_glb_url?: string; basic_animations?: Record<string, string> };
    if (!result.rigged_character_glb_url) return { finish: { status: "failed", error: "Meshy rigging returned no character file" } };
    const character = await ctx.meshy.download(result.rigged_character_glb_url);
    await ctx.results.put(characterKey(job.id), character, { httpMetadata: { contentType: "model/gltf-binary" } });

    // The rig comes with walking and running clips for free: keep them once.
    const library = await ctx.meshy.library();
    for (const [field, id] of Object.entries(FREE_CLIPS)) {
      const url = result.basic_animations?.[`${field}_glb_url`];
      if (library.has(id) || !url) continue;
      const glb = stripToAnimation(await ctx.meshy.download(url));
      await ctx.results.put(animKey(id), glb, { httpMetadata: { contentType: "model/gltf-binary" } });
      await ctx.meshy.addToLibrary({ action_id: id, name: field === "walking" ? "Walking" : "Running", r2_key: animKey(id) });
    }

    // Buy only what the library does not have yet.
    const owned = await ctx.meshy.library();
    const anims: Record<string, string> = {};
    for (const a of p.actions) {
      if (owned.has(String(a.id))) continue;
      anims[String(a.id)] = await ctx.meshy.create("animations", { rig_task_id: state.task, action_id: a.id }, CREDITS.perAction);
    }
    if (Object.keys(anims).length === 0) return finishSprite(job, ctx, p, {});
    return { progress: { done: 2 + p.actions.length - Object.keys(anims).length, total, note: "adding animations" }, state: { stage: "animate", anims } };
  }

  // animate
  const anims = { ...(state.anims ?? {}) };
  const failed = { ...(state.failed ?? {}) };
  for (const [actionId, taskId] of Object.entries(anims)) {
    const t = await ctx.meshy.get("animations", taskId);
    if (t.status === "FAILED" || t.status === "CANCELED") {
      failed[actionId] = t.task_error?.message || t.status;
      delete anims[actionId];
      continue;
    }
    if (t.status !== "SUCCEEDED") continue;
    const url = (t.result as { animation_glb_url?: string } | null)?.animation_glb_url;
    if (!url) {
      failed[actionId] = "no animation file returned";
      delete anims[actionId];
      continue;
    }
    const glb = stripToAnimation(await ctx.meshy.download(url));
    await ctx.results.put(animKey(actionId), glb, { httpMetadata: { contentType: "model/gltf-binary" } });
    const name = p.actions.find((a) => String(a.id) === actionId)?.name ?? actionId;
    await ctx.meshy.addToLibrary({ action_id: actionId, name, r2_key: animKey(actionId) });
    delete anims[actionId];
  }
  if (Object.keys(anims).length > 0) {
    return { progress: { done: total - Object.keys(anims).length, total, note: "adding animations" }, state: { stage: "animate", anims, failed } };
  }
  return finishSprite(job, ctx, p, failed);
}

async function finishSprite(job: JobRow, ctx: JobContext, p: SpriteParams, failed: Record<string, string>): Promise<JobStep> {
  const library = await ctx.meshy.library();
  const clips: SpriteManifest["clips"] = [];
  for (const [id, name] of [["walk", "Walking"], ["run", "Running"]] as const) {
    const key = library.get(id);
    if (key) clips.push({ id, name, key });
  }
  for (const a of p.actions) {
    const key = library.get(String(a.id));
    if (key && !failed[String(a.id)]) clips.push({ id: String(a.id), name: a.name, key });
  }
  const manifest: SpriteManifest = {
    name: p.name,
    character: characterKey(job.id),
    height_m: p.height_m ?? 1.8,
    image: p.image_key,
    clips,
    failed: Object.entries(failed).map(([id, reason]) => ({ id, name: p.actions.find((a) => String(a.id) === id)?.name ?? id, reason })),
  };
  await ctx.results.put(manifestKey(job.id), JSON.stringify(manifest), { httpMetadata: { contentType: "application/json" } });
  const outputs: JobOutputs = {
    items: [{ id: "character", status: "ok", format: "sprite", text: JSON.stringify(manifest), note: manifest.failed.length ? `${manifest.failed.length} animation(s) failed` : undefined }],
  };
  await ctx.results.put(outputsKey(job.id), JSON.stringify(outputs));
  const spent = await ctx.meshy.spent();
  const total = steps(p);
  const summary =
    `${p.name}: rigged character with ${clips.length} animation(s), ${spent} Meshy credits.` +
    (manifest.failed.length ? ` Failed: ${manifest.failed.map((f) => f.name).join(", ")}.` : "") +
    " Open it in the Forge app's sprite studio to render 8-direction sprite sheets.";
  const result: JobResult = { summary, files: [] };
  return { progress: { done: total, total }, finish: { status: "succeeded", result } };
}
