import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { handleApi, type ApiDeps } from "../src/api/routes";
import { buildServices } from "../src/context";
import { approve, getJob, propose } from "../src/core/jobs";
import { validateOrder } from "../src/core/order";
import { outputsKey, type JobOutputs } from "../src/core/registry";
import { startJob, tick } from "../src/core/runner";
import { buildRegistry } from "../src/jobtypes";
import { animKey, characterKey, manifestKey, type SpriteManifest } from "../src/jobtypes/sprite";
import { buildGlb, parseGlb, stripToAnimation } from "../src/jobtypes/sprite/glb";
import { allowRepo, fakeFetch, OWNER, PRICING, REPO, T0, type FakeCall } from "./helpers";

/** Sprite characters through a stand-in Meshy: model, rig, animations, credit ceilings. */

const db = env.DB;
const MESHY = "https://api.meshy.ai/openapi/v1";
const ASSET = "https://assets.meshy.ai/t";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

/** A small GLB with a mesh, a skin and one animation, like a Meshy animation file. */
function animGlb(): ArrayBuffer {
  const bin = new Uint8Array(4096 + 24);
  const f = new Float32Array(bin.buffer, 4096, 6);
  f.set([0, 1, 7, 8, 9, 0]);
  return buildGlb({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Hips", mesh: 0, skin: 0 }],
    meshes: [{ primitives: [] }],
    skins: [{ joints: [0] }],
    animations: [{ name: "Clip", channels: [{ sampler: 0, target: { node: 0, path: "translation" } }], samplers: [{ input: 0, output: 1 }] }],
    accessors: [
      { bufferView: 1, byteOffset: 0, componentType: 5126, count: 2, type: "SCALAR" },
      { bufferView: 1, byteOffset: 8, componentType: 5126, count: 1, type: "VEC3" },
      { bufferView: 0, componentType: 5126, count: 1024, type: "SCALAR" },
    ],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4096 }, { buffer: 0, byteOffset: 4096, byteLength: 24 }],
    buffers: [{ byteLength: bin.length }],
  }, bin);
}

interface Meshy {
  fetch: typeof fetch;
  calls: FakeCall[];
  created: (kind: string) => FakeCall[];
  /** Status each task reports when read. */
  status: Map<string, string>;
}

function fakeMeshy(): Meshy {
  const status = new Map<string, string>();
  let n = 0;
  const fake = fakeFetch((call) => {
    const u = call.url;
    if (u.startsWith(ASSET)) return new Response(animGlb());
    if (call.method === "POST") {
      const id = `0000000${++n}-aaaa-bbbb-cccc-dddddddddddd`;
      status.set(id, "SUCCEEDED");
      return Response.json({ result: id });
    }
    const m = /\/openapi\/v1\/(image-to-3d|rigging|animations)\/([0-9a-f-]+)$/.exec(u);
    if (call.method === "GET" && m) {
      const s = status.get(m[2]!) ?? "SUCCEEDED";
      const done = s === "SUCCEEDED";
      const result = m[1] === "rigging"
        ? { rigged_character_glb_url: done ? `${ASSET}/character.glb` : "", basic_animations: done ? { walking_glb_url: `${ASSET}/walk.glb`, running_glb_url: `${ASSET}/run.glb` } : null }
        : m[1] === "animations" ? { animation_glb_url: done ? `${ASSET}/anim.glb` : "" } : null;
      const consumed = m[1] === "image-to-3d" ? 30 : m[1] === "rigging" ? 5 : 3;
      return Response.json({ id: m[2], status: s, progress: done ? 100 : 40, consumed_credits: done ? consumed : undefined, result, task_error: s === "FAILED" ? { message: "bad pose" } : null });
    }
    throw new Error(`unexpected ${call.method} ${u}`);
  });
  return {
    ...fake,
    status,
    created: (kind) => fake.calls.filter((c) => c.method === "POST" && c.url === `${MESHY}/${kind}`),
  };
}

async function upload(): Promise<string> {
  const key = `uploads/${crypto.randomUUID()}.png`;
  await env.RESULTS.put(key, PNG);
  return key;
}

async function approvedSprite(params: Record<string, unknown>) {
  const registry = buildRegistry();
  const input = { type: "sprite.character", title: "อัศวิน", repo: REPO, ref: "main", requested_by: "forge-app", max_cost_usd: 0, params };
  const { order, errors } = validateOrder(input, registry, [REPO], { owner: true });
  if (!order) throw new Error(JSON.stringify(errors));
  const estimate = registry.get("sprite.character")!.estimate(order, { pricing: PRICING });
  const job = await propose(db, { order, estimate, requestedCapMicro: 0, defaultCapMicro: 0 }, OWNER, T0);
  await approve(db, job.id, OWNER, T0, 0);
  return { id: job.id, estimate };
}

const ledger = async (jobId: string) =>
  (await db.prepare("SELECT kind, credits FROM meshy_ledger WHERE job_id = ? ORDER BY created_at, kind").bind(jobId).all<{ kind: string; credits: number }>()).results;

beforeEach(async () => {
  await allowRepo();
});

describe("sprite.character", () => {
  it("is ordered from the app only: hidden from MCP callers and refused without the owner flag", async () => {
    const registry = buildRegistry();
    expect(registry.listPublic().map((t) => t.id)).not.toContain("sprite.character");
    const input = { type: "sprite.character", title: "x", repo: REPO, ref: "main", requested_by: "claude-code", max_cost_usd: 0, params: { image_key: await upload(), name: "x", actions: [], max_credits: 35 } };
    expect(validateOrder(input, registry, [REPO]).errors[0]!.field).toBe("type");
    expect(validateOrder(input, registry, [REPO], { owner: true }).errors).toEqual([]);
  });

  it("checks its params", () => {
    const registry = buildRegistry();
    const bad = { type: "sprite.character", title: "x", repo: REPO, ref: "main", requested_by: "a", max_cost_usd: 0, params: { image_key: "results/x.png", name: "", actions: [{ id: 4, name: "a" }, { id: 4, name: "b" }], max_credits: 10, extra: 1 } };
    const fields = validateOrder(bad, registry, [REPO], { owner: true }).errors.map((e) => e.field);
    expect(fields).toEqual(expect.arrayContaining(["params.extra", "params.image_key", "params.name", "params.actions[1].id", "params.max_credits"]));
  });

  it("builds, rigs and animates, keeps free clips, and stores a manifest", async () => {
    const image = await upload();
    const { id, estimate } = await approvedSprite({ image_key: image, name: "อัศวิน", actions: [{ id: 4, name: "Attack" }, { id: 97, name: "Left Slash" }], max_credits: 41 });
    expect(estimate.external).toEqual([{ service: "meshy", amount: 41, unit: "credits" }]);
    expect(estimate.max_micro).toBe(0);
    const meshy = fakeMeshy();
    const svc = buildServices(env, { fetch: meshy.fetch, now: () => T0, pricing: PRICING });

    await startJob(svc.runner, id);
    const model = meshy.created("image-to-3d")[0]!.body as Record<string, unknown>;
    expect(String(model.image_url)).toMatch(/^data:image\/png;base64,/);
    expect(model).toMatchObject({ pose_mode: "a-pose", should_remesh: true, target_polycount: 60_000 });
    expect(meshy.created("image-to-3d")[0]!.headers.get("authorization")).toBe("Bearer meshy-test-not-a-real-key");

    await tick(svc.runner); // model done -> rig
    await tick(svc.runner); // rig done -> animations
    expect(meshy.created("animations").map((c) => (c.body as { action_id: number }).action_id)).toEqual([4, 97]);
    await tick(svc.runner); // animations done -> finish

    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(job.spent_micro).toBe(0);
    expect(await ledger(id)).toEqual(expect.arrayContaining([{ kind: "image-to-3d", credits: 30 }, { kind: "rigging", credits: 5 }, { kind: "animations", credits: 3 }]));
    expect((await ledger(id)).reduce((s, r) => s + r.credits, 0)).toBe(41);

    expect(await env.RESULTS.get(characterKey(id))).not.toBeNull();
    const clip = await (await env.RESULTS.get(animKey("4")))!.arrayBuffer();
    const { json } = parseGlb(clip);
    expect(clip.byteLength).toBeLessThan(animGlb().byteLength);
    expect((json as { nodes: Record<string, unknown>[] }).nodes[0]).toEqual({ name: "Hips" });
    const manifest = (await (await env.RESULTS.get(manifestKey(id)))!.json()) as SpriteManifest;
    expect(manifest.clips.map((c) => c.id)).toEqual(["walk", "run", "4", "97"]);
    expect(manifest.image).toBe(image);
    const outputs = (await (await env.RESULTS.get(outputsKey(id)))!.json()) as JobOutputs;
    expect(outputs.items[0]!.format).toBe("sprite");
  });

  it("buys an animation once: a second character reuses the library", async () => {
    const meshy = fakeMeshy();
    const svc = buildServices(env, { fetch: meshy.fetch, now: () => T0, pricing: PRICING });
    const first = await approvedSprite({ image_key: await upload(), name: "a", actions: [{ id: 4, name: "Attack" }], max_credits: 38 });
    await startJob(svc.runner, first.id);
    for (let i = 0; i < 3; i++) await tick(svc.runner);
    expect((await getJob(db, first.id)).status).toBe("succeeded");

    const second = await approvedSprite({ image_key: await upload(), name: "b", actions: [{ id: 4, name: "Attack" }, { id: 97, name: "Left Slash" }], max_credits: 41 });
    await startJob(svc.runner, second.id);
    for (let i = 0; i < 3; i++) await tick(svc.runner);
    expect((await getJob(db, second.id)).status).toBe("succeeded");
    expect(meshy.created("animations").map((c) => (c.body as { action_id: number }).action_id)).toEqual([4, 97]);
    expect((await ledger(second.id)).reduce((s, r) => s + r.credits, 0)).toBe(38);
  });

  it("refuses a step above the job's credit cap, before calling Meshy", async () => {
    const meshy = fakeMeshy();
    const svc = buildServices(env, { fetch: meshy.fetch, now: () => T0, pricing: PRICING });
    const { id } = await approvedSprite({ image_key: await upload(), name: "a", actions: [{ id: 4, name: "Attack" }], max_credits: 35 });
    await startJob(svc.runner, id);
    await tick(svc.runner);
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("credit cap");
    expect(meshy.created("animations")).toHaveLength(0);
  });

  it("refuses to start when the month's credits are used up", async () => {
    await db.prepare("INSERT INTO meshy_ledger (task_id, job_id, kind, credits, created_at) VALUES ('old', 'j0', 'image-to-3d', 480, ?)").bind(T0 - 1000).run();
    const meshy = fakeMeshy();
    const svc = buildServices(env, { fetch: meshy.fetch, now: () => T0, pricing: PRICING });
    const { id } = await approvedSprite({ image_key: await upload(), name: "a", actions: [], max_credits: 35 });
    await startJob(svc.runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("monthly credit cap");
    expect(meshy.calls).toHaveLength(0);
    expect(await ledger(id)).toEqual([]);
  });

  it("settles a failed Meshy task to zero credits", async () => {
    const meshy = fakeMeshy();
    const svc = buildServices(env, { fetch: meshy.fetch, now: () => T0, pricing: PRICING });
    const { id } = await approvedSprite({ image_key: await upload(), name: "a", actions: [], max_credits: 35 });
    await startJob(svc.runner, id);
    meshy.status.set([...meshy.status.keys()][0]!, "FAILED");
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("bad pose");
    expect(await ledger(id)).toEqual([{ kind: "image-to-3d", credits: 0 }]);
  });

  it("waits while a task is still running", async () => {
    const meshy = fakeMeshy();
    const svc = buildServices(env, { fetch: meshy.fetch, now: () => T0, pricing: PRICING });
    const { id } = await approvedSprite({ image_key: await upload(), name: "a", actions: [], max_credits: 35 });
    await startJob(svc.runner, id);
    meshy.status.set([...meshy.status.keys()][0]!, "IN_PROGRESS");
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("running");
    expect(job.progress_json).toContain("40%");
    expect(meshy.created("rigging")).toHaveLength(0);
  });
});

describe("stripToAnimation", () => {
  it("keeps nodes and motion and drops mesh data", () => {
    const out = parseGlb(stripToAnimation(animGlb()));
    const json = out.json as unknown as { accessors: unknown[]; animations: { samplers: { input: number; output: number }[] }[] };
    expect(json.accessors).toHaveLength(2);
    expect(json.animations[0]!.samplers[0]).toEqual({ input: 0, output: 1 });
    expect([...new Float32Array(out.bin.buffer.slice(out.bin.byteOffset, out.bin.byteOffset + 20))]).toEqual([0, 1, 7, 8, 9]);
  });
});

describe("sprite owner routes", () => {
  const deps = (fetchImpl: typeof fetch): ApiDeps => {
    const svc = buildServices(env, { fetch: fetchImpl, now: () => T0, pricing: PRICING });
    return {
      db, registry: svc.registry, pricing: PRICING, monthlyHardCapMicro: 100_000_000, results: env.RESULTS,
      notifyStatus: async () => ({}), now: () => T0, startInBackground: () => undefined,
      scheduler: { db, registry: svc.registry, pricing: PRICING, now: () => T0, prepareOrder: (o) => o },
      previousReportBytes: 0,
      preparePlan: async () => { throw new Error("unused"); },
      sprites: { catalog: () => svc.meshy.catalog(), library: () => svc.meshy.library(), monthSpent: () => svc.meshy.monthSpent(), monthlyCap: 500 },
    };
  };
  const call = (d: ApiDeps, path: string, init: RequestInit = {}) =>
    handleApi(new Request(`https://forge.test/api${path}`, init), path, OWNER, d);

  it("stores an upload only when the bytes are the picture type they claim", async () => {
    const d = deps(fakeMeshy().fetch);
    const headers = { "x-forge-request": "1", "content-type": "image/png" };
    const ok = (await (await call(d, "/uploads", { method: "POST", headers, body: PNG })).json()) as { key: string };
    expect(ok.key).toMatch(/^uploads\/[0-9a-f-]{36}\.png$/);
    expect(await env.RESULTS.get(ok.key)).not.toBeNull();
    await expect(call(d, "/uploads", { method: "POST", headers: { ...headers, "content-type": "image/jpeg" }, body: PNG })).rejects.toThrow();
    await expect(call(d, "/uploads", { method: "POST", headers: { "content-type": "image/png" }, body: PNG })).rejects.toThrow(/X-Forge-Request/);
    const back = await call(d, `/files/${ok.key}`);
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(PNG);
  });

  it("serves only sprite files by key", async () => {
    const d = deps(fakeMeshy().fetch);
    await env.RESULTS.put("results/j20261201-0123456789/outputs.json", "{}");
    await expect(call(d, "/files/results/j20261201-0123456789/outputs.json")).rejects.toThrow(/not found/i);
    await expect(call(d, "/files/settings%2F..%2Fx")).rejects.toThrow(/not found/i);
  });

  it("lists biped animations with what is owned and the month's credits, and caches the list", async () => {
    let lists = 0;
    const fake = fakeFetch((c) => {
      if (c.url === `${MESHY}/animations/library`) {
        lists++;
        return Response.json([
          { action_id: 4, name: "Attack", category: "Fighting", sub_category: "Sword", preview_url: "https://assets.meshy.ai/p/4.gif", rig_type: "biped" },
          { action_id: 900, name: "Trot", category: "Move", sub_category: "", preview_url: "https://assets.meshy.ai/p/9.gif", rig_type: "quadruped" },
          { action_id: 5, name: "Odd", category: "x", sub_category: "", preview_url: "https://evil.example/x.gif", rig_type: "biped" },
        ]);
      }
      throw new Error(`unexpected ${c.url}`);
    });
    await db.prepare("INSERT INTO anim_library (action_id, name, r2_key, job_id, created_at) VALUES ('4', 'Attack', 'library/anims/4.glb', 'j', ?)").bind(T0).run();
    const d = deps(fake.fetch);
    const body = (await (await call(d, "/sprites/catalog")).json()) as { actions: { action_id: number; preview_url: string }[]; owned: string[]; month: { cap: number } };
    expect(body.actions.map((a) => a.action_id)).toEqual([4, 5]);
    expect(body.actions[1]!.preview_url).toBe("");
    expect(body.owned).toEqual(["4"]);
    expect(body.month.cap).toBe(500);
    await call(d, "/sprites/catalog");
    expect(lists).toBe(1);
  });
});
