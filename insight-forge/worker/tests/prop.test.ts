import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServices } from "../src/context";
import { updateSettings } from "../src/core/budget";
import { approve, getJob, LEASE_MS, propose } from "../src/core/jobs";
import { validateOrder } from "../src/core/order";
import { outputsKey, type Estimate, type JobContext, type JobOutputs, type JobResult } from "../src/core/registry";
import { startJob, tick } from "../src/core/runner";
import { buildRegistry } from "../src/jobtypes";
import { modelKey, propJobType, ROUND_BUDGET_MS } from "../src/jobtypes/prop";
import { pictureSize } from "../src/jobtypes/prop/media";
import { MeshyGateway } from "../src/meshy/client";
import { allowRepo, fakeFetch, MCP, OWNER, PRICING, REPO, running, T0, type FakeCall } from "./helpers";

/** 3D props through a stand-in Meshy API v2: generate, retexture, retries, ceilings and saving to the repo. */

const db = env.DB;
const V2 = "https://api.meshy.ai/openapi/v2";
const ASSET = "https://assets.meshy.ai/out";

/** A PNG header with a real IHDR chunk, enough for size reading. */
function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const v = new DataView(b.buffer);
  v.setUint32(16, width);
  v.setUint32(20, height);
  b.set([8, 6, 0, 0, 0], 24);
  return b;
}
const GLB = new TextEncoder().encode("glTF-binary-model-bytes");

type Create = (call: FakeCall, kind: string) => Response | "throw" | undefined;

interface FakeMeshy {
  fetch: typeof fetch;
  calls: FakeCall[];
  posts: (kind?: string) => FakeCall[];
  /** Status each task reports when read; defaults to SUCCEEDED. */
  status: Map<string, string>;
  taskError: Map<string, { type: string; code?: string; message: string }>;
  /** consumed_credits reported on SUCCEEDED, per task (default: the list price). */
  charged: Map<string, number | null>;
  ids: string[];
  /** Scripted answers for the next creates; undefined falls through to success. */
  onCreate: Create[];
  glbBytes: Uint8Array;
  /** GLB downloads still to answer with a 500. */
  glbFails: number;
  github: FakeCall[];
  githubFails: boolean;
}

function listPrice(kind: string, body: Record<string, unknown>): number {
  if (kind === "retexture") return body.texture_resolution === "8k" ? 15 : 10;
  if (body.ai_model === "meshy-t3-preview") return 20;
  return body.texture_resolution === "8k" ? 35 : 30;
}

function fakeMeshy(): FakeMeshy {
  const m: Omit<FakeMeshy, "fetch" | "calls" | "posts"> = {
    status: new Map(), taskError: new Map(), charged: new Map(), ids: [], onCreate: [], glbBytes: GLB, glbFails: 0, github: [], githubFails: false,
  };
  const prices = new Map<string, number>();
  let n = 0;
  const fake = fakeFetch((call) => {
    const u = new URL(call.url);
    if (u.hostname === "api.github.com") {
      m.github.push(call);
      if (m.githubFails && call.method === "POST") return Response.json({ message: "boom" }, { status: 500 });
      if (call.method === "GET" && u.pathname.includes("/git/ref/heads/")) {
        return m.github.some((c) => c.url.endsWith("/git/refs")) ? Response.json({ object: { sha: "head111" } }) : Response.json({ message: "Not Found" }, { status: 404 });
      }
      if (call.method === "GET") return Response.json({ sha: "base000", commit: { tree: { sha: "tree000" } } });
      return Response.json({ sha: "sha111", ref: "ok" }, { status: call.method === "PATCH" ? 200 : 201 });
    }
    if (call.url.startsWith(ASSET)) {
      if (call.url.endsWith(".glb") && m.glbFails > 0) {
        m.glbFails--;
        return new Response("asset host down", { status: 500 });
      }
      return new Response(call.url.endsWith(".png") ? png(512, 512) : m.glbBytes);
    }
    const create = /^\/openapi\/v2\/(text-to-3d|image-to-3d|retexture)$/.exec(u.pathname);
    if (call.method === "POST" && create) {
      const scripted = m.onCreate.shift()?.(call, create[1]!);
      if (scripted === "throw") throw new TypeError("network connection lost");
      if (scripted) return scripted;
      const id = `${String(++n).padStart(8, "0")}-aaaa-bbbb-cccc-dddddddddddd`;
      m.ids.push(id);
      const price = listPrice(create[1]!, call.body as Record<string, unknown>);
      prices.set(id, price);
      return Response.json({ id, type: create[1], status: "PENDING", progress: 0, consumed_credits: price, task_error: null, output: null }, { status: 202 });
    }
    const read = /^\/openapi\/v2\/tasks\/([0-9a-f-]+)$/.exec(u.pathname);
    if (call.method === "GET" && read) {
      const id = read[1]!;
      if (!prices.has(id)) return Response.json({ type: "not_found", code: "task_not_found", message: "Task not found" }, { status: 404 });
      const s = m.status.get(id) ?? "SUCCEEDED";
      const ok = s === "SUCCEEDED";
      const charged = m.charged.has(id) ? m.charged.get(id) : prices.get(id);
      return Response.json({
        id, status: s, progress: ok ? 100 : 40,
        consumed_credits: ok ? charged : s === "FAILED" ? 0 : prices.get(id),
        task_error: s === "FAILED" ? (m.taskError.get(id) ?? { type: "invalid_input", code: "bad_input", message: "cannot model this" }) : null,
        output: ok ? { model_urls: { glb: `${ASSET}/${id}.glb` }, thumbnail_url: `${ASSET}/${id}.png`, face_count: 7900 } : null,
      });
    }
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  return Object.assign(m, {
    fetch: fake.fetch,
    calls: fake.calls,
    posts: (kind?: string) => fake.calls.filter((c) => c.method === "POST" && c.url.startsWith(V2) && (!kind || c.url === `${V2}/${kind}`)),
  });
}

async function upload(): Promise<string> {
  const key = `uploads/${crypto.randomUUID()}.png`;
  await env.RESULTS.put(key, png(64, 64));
  return key;
}

function input(params: Record<string, unknown>) {
  return { type: "prop.model", title: "อาวุธชุดแรก", repo: REPO, ref: "main", requested_by: "claude-code", max_cost_usd: 0, params };
}

/** Proposed over MCP like Claude would, then approved by the owner. */
async function approvedProp(params: Record<string, unknown>) {
  const registry = buildRegistry();
  const { order, errors } = validateOrder(input(params), registry, [REPO]);
  if (!order) throw new Error(JSON.stringify(errors));
  const estimate = registry.get("prop.model")!.estimate(order, { pricing: PRICING });
  const job = await propose(db, { order, estimate, requestedCapMicro: 0, defaultCapMicro: 0 }, MCP, T0);
  await approve(db, job.id, OWNER, T0, 0);
  return { id: job.id, estimate };
}

let clock = T0;
const services = (meshy: FakeMeshy) => buildServices(env, { fetch: meshy.fetch, now: () => clock, pricing: PRICING });
const ledger = async (jobId: string) =>
  (await db.prepare("SELECT task_id, kind, credits FROM meshy_ledger WHERE job_id = ? ORDER BY created_at, task_id").bind(jobId).all<{ task_id: string; kind: string; credits: number }>()).results;
const credits = async (jobId: string) => (await ledger(jobId)).reduce((s, r) => s + r.credits, 0);
const outputs = async (jobId: string) => (await (await env.RESULTS.get(outputsKey(jobId)))!.json()) as JobOutputs;
const resultOf = async (jobId: string) => JSON.parse((await getJob(db, jobId)).result_json!) as JobResult;
/** start() only queues; the first cron round makes the first paid calls. */
async function begin(runner: Parameters<typeof startJob>[0], id: string) {
  await startJob(runner, id);
  await tick(runner);
}
const fieldsOf = (params: Record<string, unknown>) => validateOrder(input(params), buildRegistry(), [REPO]).errors.map((e) => e.field);

beforeEach(async () => {
  clock = T0;
  await allowRepo();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("prop.model params", () => {
  it("is offered to MCP callers", () => {
    expect(buildRegistry().listPublic().map((t) => t.id)).toContain("prop.model");
    const d = buildRegistry().get("prop.model")!.describe();
    expect(d.summary).toMatch(/GLB/);
    expect((d.params_schema as { required: string[] }).required).toEqual(["items"]);
  });

  it("accepts text, picture, texture and retexture items", () => {
    expect(fieldsOf({
      quality: "hero", texture_resolution: "8k", enable_pbr: true, style: "wuxia prop, hand-painted", save_to_repo: true,
      items: [
        { id: "jade-sword", prompt: "a jian sword with a jade pommel", polycount: 20000, retexture: { prompt: "rusty iron" } },
        { id: "lantern", image: { repo_path: "art/props/lantern ref.png" }, texture_image: { upload: "uploads/0d3f4c2a-1b2c-4d5e-8f90-123456789abc.webp" } },
      ],
    })).toEqual([]);
  });

  it("reports clear field errors", () => {
    const fields = fieldsOf({
      quality: "epic", texture_resolution: "16k", extra: 1, style: 7,
      items: [
        { id: "Bad Id", prompt: "x", image: { upload: "uploads/x.png" } },
        { id: "a", prompt: "y".repeat(801) },
        { id: "a", image: { repo_path: "../secret.png" }, texture_prompt: "t", texture_image: { repo_path: "/abs.png" } },
        { id: "c", prompt: "z", polycount: 100, retexture: { prompt: "p", image: { upload: "uploads/x.png" } }, junk: true },
        { id: "d", image: { repo_path: "art/ref.gif" } },
      ],
    });
    expect(fields).toEqual(expect.arrayContaining([
      "params.quality", "params.texture_resolution", "params.extra", "params.style",
      "params.items[0].id", "params.items[0]", "params.items[0].image.upload",
      "params.items[1].prompt", "params.items[2].id", "params.items[2].image.repo_path", "params.items[2]",
      "params.items[2].texture_image.repo_path", "params.items[3].polycount", "params.items[3].retexture", "params.items[3].junk",
      "params.items[4].image.repo_path",
    ]));
    expect(fieldsOf({ items: [] })).toEqual(["params.items"]);
    expect(fieldsOf({ items: Array.from({ length: 31 }, (_, i) => ({ id: `p${i}`, prompt: "x" })) })).toEqual(["params.items"]);
    expect(fieldsOf({ texture_resolution: "4k", enable_pbr: true, items: [{ id: "a", prompt: "x" }] })).toEqual(["params.texture_resolution", "params.enable_pbr"]);
    // The style counts toward each prompt's 800 characters.
    expect(fieldsOf({ style: "s".repeat(500), items: [{ id: "a", prompt: "p".repeat(298) }, { id: "b", prompt: "p".repeat(299) }] })).toEqual(["params.items[1].prompt"]);
  });

  it("estimates the exact worst case in Meshy credits and no Claude spend", () => {
    const registry = buildRegistry();
    const est = (params: Record<string, unknown>) => {
      const { order } = validateOrder(input(params), registry, [REPO]);
      return registry.get("prop.model")!.estimate(order!, { pricing: PRICING });
    };
    const game = est({ items: [{ id: "a", prompt: "x" }, { id: "b", prompt: "y", retexture: { prompt: "z" } }, { id: "c", prompt: "w" }] });
    expect(game).toEqual({ requests: 0, input_tokens: 0, output_tokens: 0, models: [], min_micro: 0, max_micro: 0, external: [{ service: "meshy", amount: 70, unit: "credits" }] });
    expect(est({ quality: "hero", items: [{ id: "a", prompt: "x", retexture: { prompt: "z" } }] }).external).toEqual([{ service: "meshy", amount: 40, unit: "credits" }]);
    expect(est({ quality: "hero", texture_resolution: "8k", items: [{ id: "a", prompt: "x", retexture: { prompt: "z" } }, { id: "b", prompt: "y" }] }).external![0]!.amount).toBe(85);
  });
});

describe("prop.model run", () => {
  it("makes props from text and pictures, retextures, stores GLBs and thumbnails, and settles the ledger", async () => {
    const image = await upload();
    const { id, estimate } = await approvedProp({
      style: "wuxia game prop",
      items: [
        { id: "jade-sword", prompt: "a jian sword" },
        { id: "lantern", image: { upload: image } },
        { id: "table", prompt: "a low tea table", texture_prompt: "dark rosewood", retexture: { prompt: "red lacquer" } },
      ],
    });
    expect(estimate.external).toEqual([{ service: "meshy", amount: 70, unit: "credits" }]);
    const meshy = fakeMeshy();
    const svc = services(meshy);

    await begin(svc.runner, id);
    expect(meshy.posts().map((c) => c.url)).toEqual([`${V2}/text-to-3d`, `${V2}/image-to-3d`, `${V2}/text-to-3d`]);
    const [sword, lantern, table] = meshy.posts().map((c) => c.body as Record<string, unknown>);
    expect(sword).toEqual({
      prompt: "a jian sword, wuxia game prop", ai_model: "meshy-t3-preview", should_texture: true, texture_model: "meshy-n1", topology: "triangle",
      target_polycount: 8000, auto_size: true, origin_at: "bottom", target_formats: ["glb"], thumbnail_resolution: 512,
    });
    expect(String(lantern!.image_url)).toMatch(/^data:image\/png;base64,/);
    expect(lantern).not.toHaveProperty("prompt");
    expect(table).toMatchObject({ texture_model: "meshy-7", texture_prompt: "dark rosewood, wuxia game prop", texture_resolution: "2k" });
    expect(meshy.posts()[0]!.headers.get("authorization")).toBe("Bearer meshy-test-not-a-real-key");
    expect((await getJob(db, id)).status).toBe("running");

    await tick(svc.runner); // all three generated; sword and lantern stored; table's retexture starts
    const retex = meshy.posts("retexture");
    expect(retex).toHaveLength(1);
    expect(retex[0]!.body).toMatchObject({ input_task_id: meshy.ids[2], texture_model: "meshy-7", texture_prompt: "red lacquer, wuxia game prop", texture_resolution: "2k", target_formats: ["glb"] });
    expect((await outputs(id)).items.map((i) => i.id)).toEqual(["jade-sword", "lantern"]);

    await tick(svc.runner); // retexture done -> finish
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(job.spent_micro).toBe(0);
    expect(await credits(id)).toBe(70);
    expect((await ledger(id)).map((r) => r.kind)).toEqual(["text-to-3d", "image-to-3d", "text-to-3d", "retexture"]);

    const out = await outputs(id);
    expect(out.items.map((i) => [i.id, i.status, i.format])).toEqual([["jade-sword", "ok", "model"], ["lantern", "ok", "model"], ["table", "ok", "model"]]);
    const t = out.items[2]!;
    expect(t.text).toContain("Prompt: a low tea table, wuxia game prop");
    expect(t.text).toContain("Polycount: 7900 faces");
    expect(t.text).toContain("Credits: 30");
    expect(t.files).toEqual([
      { key: `results/${id}/models/table.glb`, kind: "model", mime: "model/gltf-binary", bytes: GLB.byteLength },
      { key: `results/${id}/models/table.png`, kind: "thumbnail", mime: "image/png", bytes: 33, width: 512, height: 512 },
    ]);
    // The table's final model is the retextured one.
    expect(meshy.calls.some((c) => c.url === `${ASSET}/${meshy.ids[3]}.glb`)).toBe(true);
    const glb = await env.RESULTS.get(`results/${id}/models/table.glb`);
    expect(glb!.httpMetadata?.contentType).toBe("model/gltf-binary");
    expect((await env.RESULTS.get(`results/${id}/models/lantern.png`))!.httpMetadata?.contentType).toBe("image/png");
    expect((await resultOf(id)).summary).toBe("3 of 3 props made; 70 Meshy credits spent.");
  });

  it("uses the hero settings and reads reference pictures from the game repo", async () => {
    const { id } = await approvedProp({ quality: "hero", texture_resolution: "4k", enable_pbr: true, items: [{ id: "gate", image: { repo_path: "art/gate.png" }, polycount: 50000 }] });
    const meshy = fakeMeshy();
    const github = fakeFetch(async (call) => {
      if (call.url.includes("/contents/art/gate.png")) return Response.json({ type: "file", encoding: "base64", content: btoa(String.fromCharCode(...png(40, 40))), size: 33 });
      return meshy.fetch(call.url, { method: call.method, body: call.body === undefined ? undefined : JSON.stringify(call.body) });
    });
    const svc = buildServices(env, { fetch: github.fetch, now: () => clock, pricing: PRICING });
    await begin(svc.runner, id);
    expect(meshy.posts("image-to-3d")[0]!.body).toMatchObject({
      ai_model: "meshy-7.5", texture_model: "meshy-7", should_remesh: true, topology: "triangle", target_polycount: 50000, texture_resolution: "4k", enable_pbr: true,
    });
    await tick(svc.runner);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect(await credits(id)).toBe(30);
  });

  it("retries a 429 on a later round and waits out Meshy's concurrent-task limit without using a try", async () => {
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x" }] });
    const meshy = fakeMeshy();
    const busy = (code: string) => () => Response.json({ type: "rate_limited", code, message: "slow down" }, { status: 429 });
    meshy.onCreate.push(busy("rate_limit_exceeded"), busy("pending_task_limit_reached"), busy("pending_task_limit_reached"), busy("pending_task_limit_reached"), busy("rate_limit_exceeded"));
    const svc = services(meshy);
    await begin(svc.runner, id);
    for (let i = 0; i < 4; i++) {
      expect(await ledger(id)).toEqual([]); // every refused hold was released
      await tick(svc.runner);
    }
    // Two rate-limit tries plus three concurrency waits, then the third try works.
    await tick(svc.runner);
    await tick(svc.runner);
    expect(meshy.posts()).toHaveLength(6);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect(await credits(id)).toBe(20);
  });

  it("gives up on an item after three retryable failures", async () => {
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x" }] });
    const meshy = fakeMeshy();
    const down = () => Response.json({ type: "server_error", code: "internal", message: "down" }, { status: 503 });
    meshy.onCreate.push(down, down, down, down);
    const svc = services(meshy);
    await begin(svc.runner, id);
    await tick(svc.runner);
    expect((await getJob(db, id)).status).toBe("running");
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("gave up after 3 tries");
    expect(meshy.posts()).toHaveLength(3);
    expect(await ledger(id)).toEqual([]);
  });

  it("retries a task that failed on Meshy's side, and fails only the item with bad input", async () => {
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x" }, { id: "b", prompt: "y" }, { id: "c", prompt: "z" }, { id: "d", prompt: "w" }] });
    const meshy = fakeMeshy();
    meshy.onCreate.push(
      () => undefined,
      () => Response.json({ type: "invalid_input", code: "parameter_invalid", message: "Prompt is not usable" }, { status: 400 }),
      () => Response.json({ type: "forbidden", code: "moderation_blocked_text", message: "Blocked by moderation" }, { status: 403 }),
    );
    const svc = services(meshy);
    await begin(svc.runner, id);
    const [taskA, taskD] = meshy.ids;
    meshy.status.set(taskA!, "FAILED");
    meshy.taskError.set(taskA!, { type: "server_error", message: "worker crashed" });
    meshy.status.set(taskD!, "FAILED");
    await tick(svc.runner); // a re-created, d failed for good (invalid_input)
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    const out = await outputs(id);
    expect(out.items.map((i) => [i.id, i.status])).toEqual([["a", "ok"], ["b", "errored"], ["c", "refused"], ["d", "errored"]]);
    expect(out.items[1]!.note).toContain("Prompt is not usable");
    expect(out.items[3]!.note).toContain("cannot model this");
    expect(await credits(id)).toBe(20); // failed tasks settle to 0, refused creates hold nothing
    expect((await resultOf(id)).summary).toBe("1 of 4 props made, 3 failed (b, c, d); 20 Meshy credits spent.");
  });

  it("keeps the first model when a retexture fails", async () => {
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x", retexture: { prompt: "gold" } }] });
    const meshy = fakeMeshy();
    const svc = services(meshy);
    await begin(svc.runner, id);
    await tick(svc.runner); // generated, retexture created
    meshy.status.set(meshy.ids[1]!, "FAILED");
    await tick(svc.runner); // retexture failed -> fall back
    await tick(svc.runner); // base model stored
    const out = await outputs(id);
    expect(out.items[0]).toMatchObject({ status: "ok", note: expect.stringContaining("retexture dropped") });
    expect(meshy.calls.some((c) => c.url === `${ASSET}/${meshy.ids[0]}.glb`)).toBe(true);
    expect(await credits(id)).toBe(20);
    expect((await getJob(db, id)).status).toBe("succeeded");
  });

  it("keeps the hold and does not resend when a create gets no answer", async () => {
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x" }, { id: "b", prompt: "y" }] });
    const meshy = fakeMeshy();
    meshy.onCreate.push(() => "throw");
    const svc = services(meshy);
    await begin(svc.runner, id);
    await tick(svc.runner);
    expect(meshy.posts()).toHaveLength(2);
    const rows = await ledger(id);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.task_id.startsWith("hold-"))!.credits).toBe(20);
    const out = await outputs(id);
    expect(out.items.find((i) => i.id === "a")).toMatchObject({ status: "errored", note: expect.stringContaining("not sent again") });
    expect((await getJob(db, id)).status).toBe("succeeded");
  });

  it("refuses to start when the month's Meshy credits are used up", async () => {
    await db.prepare("INSERT INTO meshy_ledger (task_id, job_id, kind, credits, created_at) VALUES ('old', 'j0', 'image-to-3d', 490, ?)").bind(T0 - 1000).run();
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x" }] });
    const meshy = fakeMeshy();
    await begin(services(meshy).runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("monthly credit cap");
    expect(meshy.calls).toHaveLength(0);
    expect(await ledger(id)).toEqual([]);
    expect((await outputs(id)).items[0]).toMatchObject({ status: "skipped" });
  });

  it("stops starting props at the monthly cap but finishes the ones already paid for", async () => {
    await db.prepare("INSERT INTO meshy_ledger (task_id, job_id, kind, credits, created_at) VALUES ('old', 'j0', 'image-to-3d', 480, ?)").bind(T0 - 1000).run();
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x" }, { id: "b", prompt: "y" }] });
    const meshy = fakeMeshy();
    meshy.status.set("00000001-aaaa-bbbb-cccc-dddddddddddd", "IN_PROGRESS");
    const svc = services(meshy);
    await begin(svc.runner, id);
    expect(meshy.posts()).toHaveLength(1);
    expect((await getJob(db, id)).status).toBe("running");
    meshy.status.delete(meshy.ids[0]!);
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect((await outputs(id)).items.map((i) => i.status)).toEqual(["ok", "skipped"]);
    expect((await resultOf(id)).summary).toMatch(/^1 of 2 props made, 1 skipped; 20 Meshy credits spent\. Stopped early: not started: Meshy monthly credit cap reached/);
  });

  it("never lets a job spend past its own ceiling", async () => {
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x" }, { id: "b", prompt: "y" }] });
    // Lower the approved ceiling, as if the estimate had been for one prop.
    const est = { requests: 0, input_tokens: 0, output_tokens: 0, models: [], min_micro: 0, max_micro: 0, external: [{ service: "meshy", amount: 30, unit: "credits" }] } satisfies Estimate;
    await db.prepare("UPDATE jobs SET estimate_json = ? WHERE id = ?").bind(JSON.stringify(est), id).run();
    const meshy = fakeMeshy();
    const svc = services(meshy);
    await begin(svc.runner, id);
    expect(meshy.posts()).toHaveLength(1);
    await tick(svc.runner);
    expect((await outputs(id)).items[1]).toMatchObject({ id: "b", status: "skipped", note: expect.stringContaining("this job's credit cap") });
    expect(await credits(id)).toBe(20);
  });

  it("stops at the kill switch, keeping finished props", async () => {
    const items = Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, prompt: `prop ${i}` }));
    const { id } = await approvedProp({ items });
    const meshy = fakeMeshy();
    const svc = services(meshy);
    await begin(svc.runner, id);
    expect(meshy.posts()).toHaveLength(5); // five in flight at most
    await updateSettings(db, { kill_switch: true }, OWNER, T0);
    await tick(svc.runner);
    expect(meshy.posts()).toHaveLength(5);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect((await outputs(id)).items.map((i) => i.status)).toEqual(["ok", "ok", "ok", "ok", "ok", "skipped"]);
    expect((await resultOf(id)).summary).toContain("stop-all switch");
  });

  it("keeps models paid for and stored when the owner cancels mid-round, and writes nothing to the repo", async () => {
    const { id } = await approvedProp({ save_to_repo: true, items: [{ id: "a", prompt: "x" }, { id: "b", prompt: "y" }, { id: "c", prompt: "z" }] });
    const meshy = fakeMeshy();
    const inner = meshy.fetch;
    let cancelled = false;
    meshy.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await inner(input, init);
      // The first model finishes downloading just as the owner cancels.
      if (!cancelled && String(input instanceof Request ? input.url : input).endsWith(".glb")) {
        cancelled = true;
        await db.prepare("UPDATE jobs SET status = 'cancelled', finished_at = ? WHERE id = ?").bind(T0, id).run();
      }
      return res;
    }) as typeof fetch;
    const svc = services(meshy);
    await begin(svc.runner, id);
    await tick(svc.runner);
    expect((await getJob(db, id)).status).toBe("cancelled");
    const items = (await outputs(id)).items;
    expect(items.find((i) => i.id === "a")).toMatchObject({ status: "ok" });
    expect(items.filter((i) => i.status === "ok")).toHaveLength(1);
    expect(meshy.github.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("times a task out after 90 minutes and gives the job up after enough rounds", async () => {
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x" }] });
    const meshy = fakeMeshy();
    meshy.status.set("00000001-aaaa-bbbb-cccc-dddddddddddd", "IN_PROGRESS");
    const svc = services(meshy);
    await begin(svc.runner, id);
    clock = T0 + 89 * 60_000;
    await tick(svc.runner);
    expect((await getJob(db, id)).status).toBe("running");
    clock = T0 + 91 * 60_000;
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("did not finish within 90 minutes");
    expect(await credits(id)).toBe(20); // still reserved: it may yet be billed
  });

  it("skips a GLB over 20 MB", async () => {
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x" }] });
    const meshy = fakeMeshy();
    meshy.glbBytes = new Uint8Array(20_000_001);
    const svc = services(meshy);
    await begin(svc.runner, id);
    await tick(svc.runner);
    expect((await outputs(id)).items[0]).toMatchObject({ status: "skipped", note: expect.stringContaining("20 MB") });
    expect(await env.RESULTS.get(`results/${id}/models/a.glb`)).toBeNull();
  });

  it("settles each task to what Meshy charged", async () => {
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x" }, { id: "b", prompt: "y" }] });
    const meshy = fakeMeshy();
    const svc = services(meshy);
    await begin(svc.runner, id);
    meshy.charged.set(meshy.ids[0]!, 15);
    meshy.charged.set(meshy.ids[1]!, null); // charge not readable yet
    await tick(svc.runner);
    expect((await ledger(id)).map((r) => r.credits)).toEqual([15, 20]);
  });

  it("commits the props to the game repo when asked", async () => {
    const { id } = await approvedProp({ save_to_repo: true, items: [{ id: "a", prompt: "x" }, { id: "b", prompt: "y" }] });
    const meshy = fakeMeshy();
    const svc = services(meshy);
    await begin(svc.runner, id);
    await tick(svc.runner);
    const result = await resultOf(id);
    expect(result.branch).toBe(`forge/${id}`);
    expect(result.files).toEqual([`forge/props/${id}/a.glb`, `forge/props/${id}/a.png`, `forge/props/${id}/b.glb`, `forge/props/${id}/b.png`]);
    expect(result.summary).toContain(`Committed 4 file(s) to forge/${id}`);
    expect(meshy.github.filter((c) => c.url.endsWith("/git/blobs"))).toHaveLength(4);
    const tree = meshy.github.find((c) => c.url.endsWith("/git/trees"))!.body as { tree: { path: string }[] };
    expect(tree.tree.map((e) => e.path)).toEqual(result.files);
  });

  it("finishes the job even when the commit fails", async () => {
    const { id } = await approvedProp({ save_to_repo: true, items: [{ id: "a", prompt: "x" }] });
    const meshy = fakeMeshy();
    meshy.githubFails = true;
    const svc = services(meshy);
    await begin(svc.runner, id);
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect((await resultOf(id)).summary).toContain("Saving to the repo failed");
  });
});

const taskId = (n: number) => `${String(n).padStart(8, "0")}-aaaa-bbbb-cccc-dddddddddddd`;
interface SavedItem { id: string; phase: string; task?: string; credits: number }
const savedItems = async (jobId: string) => (JSON.parse((await getJob(db, jobId)).state_json!) as { items: SavedItem[] }).items;
const promptsSent = (meshy: FakeMeshy) => meshy.posts().map((c) => (c.body as { prompt?: string }).prompt);

describe("prop.model under killed invocations", () => {
  it("start() only queues: it calls nothing and touches no service", async () => {
    const image = await upload();
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x" }, { id: "b", image: { upload: image } }] });
    const meshy = fakeMeshy();
    const svc = services(meshy);

    // Called directly with a context that throws on any use.
    const untouchable = new Proxy({}, { get: (_t, key) => { throw new Error(`start() used ctx.${String(key)}`); } }) as JobContext;
    const step = await propJobType.start(await getJob(db, id), untouchable);
    expect(step.finish).toBeUndefined();
    expect(step.progress).toEqual({ done: 0, total: 2 });

    await startJob(svc.runner, id);
    expect(meshy.calls).toHaveLength(0);
    expect(await ledger(id)).toEqual([]);
    expect(await env.RESULTS.get(outputsKey(id))).toBeNull();
    const job = await getJob(db, id);
    expect(job.status).toBe("running");
    expect((await savedItems(id)).map((i) => i.phase)).toEqual(["queued", "queued"]);

    await tick(svc.runner); // the first paid calls happen in the cron round
    expect(meshy.posts()).toHaveLength(2);
  });

  it("checkpoints every new task id at once, so a round killed mid-create never creates it again", async () => {
    const items = ["a", "b", "c", "d"].map((x) => ({ id: x, prompt: `prop ${x}` }));
    const { id } = await approvedProp({ items });
    const meshy = fakeMeshy();
    for (let n = 1; n <= 6; n++) meshy.status.set(taskId(n), "IN_PROGRESS");
    const svc = services(meshy);
    await startJob(svc.runner, id);

    const job = await getJob(db, id);
    const ctx = await svc.makeContext(job, propJobType);
    const realCheckpoint = ctx.checkpoint;
    const realCreate = ctx.meshy.createTask;
    const saved: (string | undefined)[][] = [];
    let creates = 0;
    ctx.checkpoint = async (step) => {
      saved.push((step.state as { items: SavedItem[] }).items.map((i) => i.task));
      await realCheckpoint(step);
    };
    // The third create never returns: the invocation is killed while it waits.
    ctx.meshy = { ...ctx.meshy, createTask: (...a) => (++creates === 3 ? new Promise<string>(() => {}) : realCreate(...a)) };
    void propJobType.onTick(job, ctx);
    await new Promise((r) => setTimeout(r, 100));

    expect(meshy.posts()).toHaveLength(2);
    expect(saved).toEqual([[taskId(1), undefined, undefined, undefined], [taskId(1), taskId(2), undefined, undefined]]);
    expect((await savedItems(id)).map((i) => i.task)).toEqual([taskId(1), taskId(2), undefined, undefined]);

    // The next invocation, once the killed one's lease has run out, reads the
    // saved tasks and creates only c and d.
    clock = T0 + LEASE_MS + 1;
    await tick(svc.runner);
    expect(promptsSent(meshy)).toEqual(["prop a", "prop b", "prop c", "prop d"]);
    expect(meshy.calls.filter((c) => c.method === "GET" && c.url.includes("/tasks/")).map((c) => c.url.split("/").pop())).toEqual([taskId(1), taskId(2)]);
  });

  it("checkpoints after every stored model and after a generate step that chains a retexture", async () => {
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x" }, { id: "b", prompt: "y", retexture: { prompt: "gold" } }] });
    const meshy = fakeMeshy();
    const svc = services(meshy);
    await begin(svc.runner, id);

    const job = await getJob(db, id);
    const ctx = await svc.makeContext(job, propJobType);
    const realCheckpoint = ctx.checkpoint;
    const saved: { phases: string[]; credits: number[]; glbs: number }[] = [];
    ctx.checkpoint = async (step) => {
      const items = (step.state as { items: SavedItem[] }).items;
      const glbs = meshy.calls.filter((c) => c.url.endsWith(".glb")).length;
      saved.push({ phases: items.map((i) => i.phase), credits: items.map((i) => i.credits), glbs });
      await realCheckpoint(step);
    };
    const step = await propJobType.onTick(job, ctx);
    expect(saved).toEqual([
      { phases: ["done", "running"], credits: [20, 0], glbs: 1 }, // a stored
      { phases: ["done", "queued"], credits: [20, 20], glbs: 1 }, // b generated, retexture queued
      { phases: ["done", "running"], credits: [20, 20], glbs: 1 }, // b's retexture created
    ]);
    expect(step.state).toBeDefined();
  });

  it("rebuilds a lost state from outputs.json, and never pays past the ceiling for a task id lost with it", async () => {
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x" }, { id: "b", prompt: "y" }, { id: "c", prompt: "z" }] });
    const meshy = fakeMeshy();
    meshy.status.set(taskId(2), "IN_PROGRESS");
    const svc = services(meshy);
    await begin(svc.runner, id);
    await tick(svc.runner); // a and c stored, b still being made
    expect((await outputs(id)).items.map((i) => i.id)).toEqual(["a", "c"]);

    await db.prepare("UPDATE jobs SET state_json = NULL WHERE id = ?").bind(id).run();
    await tick(svc.runner);
    // a and c keep their results. b's task id was lost with the state; its
    // credits stay reserved (the task may still be billed), so the job's exact
    // ceiling refuses to pay for b a second time.
    expect(promptsSent(meshy)).toEqual(["x", "y", "z"]);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    const out = await outputs(id);
    expect(out.items.map((i) => [i.id, i.status])).toEqual([["a", "ok"], ["b", "skipped"], ["c", "ok"]]);
    expect(out.items[0]!.text).toContain("Credits: 20");
    expect(out.items[1]!.note).toContain("this job's credit cap");
    expect(await credits(id)).toBe(60);
  });

  it("recovers models stored in R2 when outputs.json was never written, and starts from scratch with nothing", async () => {
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x" }, { id: "b", prompt: "y" }] });
    const meshy = fakeMeshy();
    const svc = services(meshy);
    await startJob(svc.runner, id);
    await db.prepare("UPDATE jobs SET state_json = NULL WHERE id = ?").bind(id).run();
    await env.RESULTS.put(modelKey(id, "a"), GLB);
    await env.RESULTS.put(`results/${id}/models/a.png`, png(512, 512));

    await tick(svc.runner);
    expect(promptsSent(meshy)).toEqual(["y"]);
    const a = (await outputs(id)).items.find((i) => i.id === "a")!;
    expect(a).toMatchObject({ status: "ok", note: expect.stringContaining("recovered") });
    expect(a.files!.map((f) => [f.kind, f.key])).toEqual([["model", modelKey(id, "a")], ["thumbnail", `results/${id}/models/a.png`]]);
    await tick(svc.runner);
    expect((await getJob(db, id)).status).toBe("succeeded");

    // Nothing stored and no state at all: the job is queued again rather than failed.
    const fresh = await approvedProp({ items: [{ id: "c", prompt: "w" }] });
    await startJob(svc.runner, fresh.id);
    await db.prepare("UPDATE jobs SET state_json = NULL WHERE id = ?").bind(fresh.id).run();
    await tick(svc.runner);
    expect((await getJob(db, fresh.id)).status).toBe("running");
    expect(promptsSent(meshy)).toEqual(["y", "w"]);
  });

  it("counts a task's credits once when its download is retried, across the retexture chain", async () => {
    const { id } = await approvedProp({ items: [{ id: "a", prompt: "x", retexture: { prompt: "gold" } }] });
    const meshy = fakeMeshy();
    const svc = services(meshy);
    await begin(svc.runner, id); // generate created
    await tick(svc.runner); // generated (20), retexture created
    meshy.glbFails = 2;
    await tick(svc.runner); // retexture done (10), download fails
    await tick(svc.runner); // read again, download fails again
    expect((await savedItems(id))[0]!.credits).toBe(30);
    await tick(svc.runner); // stored
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect((await outputs(id)).items[0]!.text).toContain("Credits: 30");
    expect(await credits(id)).toBe(30);
  });

  it("starts no new create, read or download once a round has used its time", async () => {
    const items = ["a", "b", "c", "d", "e"].map((x) => ({ id: x, prompt: x }));
    const { id } = await approvedProp({ items });
    const meshy = fakeMeshy();
    let wall = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => wall);
    // Every Meshy call takes a little over a minute.
    const slow: typeof fetch = (input, init) => {
      wall += 61_000;
      return meshy.fetch(input, init);
    };
    const svc = buildServices(env, { fetch: slow, now: () => clock, pricing: PRICING });
    await begin(svc.runner, id);
    expect(ROUND_BUDGET_MS).toBe(180_000);
    expect(meshy.posts()).toHaveLength(3); // 0, 61 and 122 s in; the fourth would start at 183 s
    expect((await savedItems(id)).map((i) => i.phase)).toEqual(["running", "running", "running", "queued", "queued"]);

    await tick(svc.runner); // one read and its two downloads use the round
    expect(meshy.posts()).toHaveLength(3);
    expect((await outputs(id)).items.map((i) => i.id)).toEqual(["a"]);
    expect(meshy.calls.filter((c) => c.method === "GET" && c.url.includes("/tasks/"))).toHaveLength(1);

    for (let i = 0; i < 20 && (await getJob(db, id)).status === "running"; i++) await tick(svc.runner);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect(promptsSent(meshy)).toEqual(["a", "b", "c", "d", "e"]);
    expect(await credits(id)).toBe(100);
  });

  it("keeps GLBs over 10 MB in R2 and commits the rest", async () => {
    const { id } = await approvedProp({ save_to_repo: true, items: [{ id: "a", prompt: "x" }, { id: "b", prompt: "y" }] });
    const meshy = fakeMeshy();
    meshy.glbBytes = new Uint8Array(10_000_001);
    const svc = services(meshy);
    await begin(svc.runner, id);
    await tick(svc.runner);
    const result = await resultOf(id);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect(result.files).toEqual([`forge/props/${id}/a.png`, `forge/props/${id}/b.png`]);
    expect(result.summary).toContain("Not committed, over 10 MB (kept in Forge storage");
    expect(result.summary).toContain("a.glb, b.glb");
    expect(meshy.github.filter((c) => c.url.endsWith("/git/blobs"))).toHaveLength(2);
    expect((await env.RESULTS.head(modelKey(id, "a")))!.size).toBe(10_000_001);
  });

  it("refuses a repo reference picture over 10 MB from GitHub's reported size, without fetching it", async () => {
    const { id } = await approvedProp({ items: [{ id: "gate", image: { repo_path: "art/gate.png" } }] });
    const meshy = fakeMeshy();
    const github = fakeFetch(async (call) => {
      if (call.url.includes("/contents/art/gate.png")) return Response.json({ type: "file", encoding: "none", content: "", size: 11_000_000, sha: "a".repeat(40) });
      if (call.url.includes("/git/blobs/")) throw new Error("the blob must not be fetched");
      return meshy.fetch(call.url, { method: call.method, body: call.body === undefined ? undefined : JSON.stringify(call.body) });
    });
    const svc = buildServices(env, { fetch: github.fetch, now: () => clock, pricing: PRICING });
    await begin(svc.runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("larger than");
    expect(meshy.posts()).toHaveLength(0);
    expect(github.calls.some((c) => c.url.includes("/git/blobs/"))).toBe(false);
  });
});

describe("Meshy v2 gateway", () => {
  const gateway = (fetchImpl: typeof fetch, opts: { apiKey?: string } = { apiKey: "k" }) =>
    new MeshyGateway({ db, apiKey: opts.apiKey, monthlyCapCredits: 500, fetch: fetchImpl, now: () => T0 });

  it("refuses before reserving anything when the key is not set", async () => {
    const fake = fakeFetch(() => Response.json({}));
    await expect(gateway(fake.fetch, {}).createTask("j1", 100, "text-to-3d", {}, 20)).rejects.toMatchObject({ code: "not_configured" });
    expect(fake.calls).toHaveLength(0);
    expect(await ledger("j1")).toEqual([]);
  });

  it("maps v2 errors and releases holds that got an answer", async () => {
    const answers = [
      Response.json({ type: "payment_required", code: "insufficient_credits", message: "Not enough credits" }, { status: 402 }),
      Response.json({ type: "forbidden", code: "moderation_blocked_text", message: "Blocked" }, { status: 403 }),
      Response.json({ type: "forbidden", code: "ip_not_authorized", message: "IP" }, { status: 403 }),
      Response.json({ type: "invalid_input", code: "parameter_unknown", message: "art_style" }, { status: 400 }),
      Response.json({ type: "rate_limited", code: "pending_task_limit_reached", message: "Too many" }, { status: 429 }),
    ];
    const g = gateway(fakeFetch(() => answers.shift()!).fetch);
    const { id: j2 } = await running();
    const create = () => g.createTask(j2, 100, "text-to-3d", { prompt: "x" }, 20);
    await expect(create()).rejects.toMatchObject({ code: "budget_exceeded", message: expect.stringContaining("Not enough credits") });
    await expect(create()).rejects.toMatchObject({ code: "invalid" });
    await expect(create()).rejects.toMatchObject({ code: "not_configured" });
    await expect(create()).rejects.toMatchObject({ code: "upstream" });
    await expect(create()).rejects.toMatchObject({ code: "upstream_busy", meshyCode: "pending_task_limit_reached" });
    expect(await ledger(j2)).toEqual([]);
  });

  it("reserves nothing and sends nothing for a job that is no longer running", async () => {
    const fake = fakeFetch(() => Response.json({ result: "t" }, { status: 202 }));
    const { id } = await running();
    await db.prepare("UPDATE jobs SET status = 'cancelled' WHERE id = ?").bind(id).run();
    await expect(gateway(fake.fetch).createTask(id, 100, "text-to-3d", { prompt: "x" }, 20)).rejects.toMatchObject({ code: "job_not_running" });
    expect(fake.calls).toHaveLength(0);
    expect(await ledger(id)).toEqual([]);
  });

  it("bounds v2 downloads with a timeout and leaves v1 downloads as they were", async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    const g = gateway((async (_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal);
      return new Response(GLB);
    }) as typeof fetch);
    expect(new Uint8Array(await g.download(`${ASSET}/x.glb`, 1_000_000))).toEqual(GLB);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    await g.download(`${ASSET}/x.glb`);
    expect(signals[1]).toBeUndefined();

    const stalled = gateway((async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    }) as typeof fetch);
    await expect(stalled.download(`${ASSET}/x.glb`, 1_000_000)).rejects.toMatchObject({ code: "upstream", message: expect.stringContaining("did not finish within 120 s") });
  });

  it("takes the task id from result when id is missing, and treats unknown tasks as gone", async () => {
    const id = "11111111-2222-3333-4444-555555555555";
    const g = gateway(fakeFetch((c) => (c.method === "POST"
      ? Response.json({ result: id, consumed_credits: 20 }, { status: 202 })
      : Response.json({ type: "not_found", code: "task_not_found", message: "Task not found" }, { status: 404 }))).fetch);
    const { id: j3 } = await running();
    expect(await g.createTask(j3, 100, "text-to-3d", { prompt: "x" }, 20)).toBe(id);
    expect(await ledger(j3)).toEqual([{ task_id: id, kind: "text-to-3d", credits: 20 }]);
    await expect(g.getTask(id)).rejects.toMatchObject({ code: "task_gone" });
    await expect(g.getTask("not a task")).rejects.toMatchObject({ code: "task_gone" });
  });
});

describe("prop media helpers", () => {
  it("reads picture sizes from PNG, JPEG and WebP headers", () => {
    expect(pictureSize(png(512, 256))).toEqual({ width: 512, height: 256 });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 100, 0, 200, 3, 0, 0, 0, 0]);
    expect(pictureSize(jpeg)).toEqual({ width: 200, height: 100 });
    const webp = new Uint8Array(30);
    webp.set(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8X"));
    webp.set([63, 0, 0, 31, 0, 0], 24);
    expect(pictureSize(webp)).toEqual({ width: 64, height: 32 });
    expect(pictureSize(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});
