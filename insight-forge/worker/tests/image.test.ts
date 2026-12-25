import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { updateSettings } from "../src/core/budget";
import { buildServices } from "../src/context";
import { approve, getJob, propose } from "../src/core/jobs";
import { validateOrder } from "../src/core/order";
import { outputsKey, type JobOutputs, type JobResult } from "../src/core/registry";
import { startJob, tick } from "../src/core/runner";
import { composePrompt, isFreeTierZero, readUsage } from "../src/gemini/client";
import { callReserveMicro, typicalPictureMicro, usageMicro } from "../src/gemini/pricing";
import { buildRegistry } from "../src/jobtypes";
import { imageKey, worstCaseMicro, type ImageParams } from "../src/jobtypes/image";
import { pictureSize, sniff } from "../src/jobtypes/image/imageinfo";
import { allowRepo, fakeFetch, OWNER, PRICING, REPO, T0, type FakeCall } from "./helpers";

/** image.generate through a stand-in Gemini (and GitHub): never a real call. */

const db = env.DB;
const GEMINI = "https://generativelanguage.googleapis.com/v1beta/models";

/** A PNG header (signature + IHDR) is all the job reads of a picture. */
function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
}

/** A JPEG with an APP0 segment then a SOF0 frame header. */
function jpeg(width: number, height: number): Uint8Array {
  const b = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 3, 0, 0, 0, 0]);
  return b;
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

const USAGE = { promptTokenCount: 100, candidatesTokenCount: 1680, thoughtsTokenCount: 500, candidatesTokensDetails: [{ modality: "IMAGE", tokenCount: 1680 }] };
/** What USAGE costs on gemini-nano-banana-3: 100 x $1.50 + 1680 x $30 + 500 x $7.50 per 1M tokens. */
const USAGE_MICRO = 54_300;

function picture(bytes: Uint8Array, mime = "image/png", usage: unknown = USAGE): Response {
  return Response.json({
    candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: b64(png(8, 8)) }, thought: true }, { inlineData: { mimeType: mime, data: b64(bytes) } }] }, finishReason: "STOP" }],
    ...(usage ? { usageMetadata: usage } : {}),
  });
}

type Reply = (call: FakeCall, n: number) => Response | Promise<Response>;

interface FakeGemini {
  fetch: typeof fetch;
  calls: FakeCall[];
  gemini: () => FakeCall[];
  github: () => FakeCall[];
}

/** Gemini answers through `reply` (default: a 2048x2048 PNG); GitHub serves a reference and accepts commits. */
function fakeServices(reply: Reply = () => picture(png(2048, 2048)), github: { failCommit?: boolean } = {}): FakeGemini {
  let n = 0;
  let blob = 0;
  const fake = fakeFetch((call) => {
    const u = new URL(call.url);
    if (u.hostname === "generativelanguage.googleapis.com") return reply(call, ++n);
    if (u.hostname === "api.github.com") {
      const path = u.pathname;
      if (call.method === "GET" && path.includes("/contents/")) {
        if (path.endsWith("/missing.png")) return Response.json({ message: "Not Found" }, { status: 404 });
        const bytes = png(512, 512);
        return Response.json({ type: "file", encoding: "base64", content: b64(bytes), size: bytes.length });
      }
      if (call.method === "GET" && path.includes("/git/ref/heads/forge/")) return Response.json({ message: "Not Found" }, { status: 404 });
      if (call.method === "GET" && path.includes("/commits/")) return Response.json({ sha: "base000", commit: { tree: { sha: "tree000" } } });
      if (github.failCommit) return Response.json({ message: "boom" }, { status: 500 });
      if (call.method === "POST" && path.endsWith("/git/blobs")) return Response.json({ sha: `blob${++blob}` }, { status: 201 });
      if (call.method === "POST" && path.endsWith("/git/trees")) return Response.json({ sha: "tree111" }, { status: 201 });
      if (call.method === "POST" && path.endsWith("/git/commits")) return Response.json({ sha: "commit111" }, { status: 201 });
      if (call.method === "POST" && path.endsWith("/git/refs")) return Response.json({ ref: "ok" }, { status: 201 });
      if (call.method === "POST" && path.endsWith("/pulls")) return Response.json({ html_url: "https://github.test/pr/9" }, { status: 201 });
    }
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  return {
    ...fake,
    gemini: () => fake.calls.filter((c) => c.url.startsWith(GEMINI)),
    github: () => fake.calls.filter((c) => c.url.startsWith("https://api.github.com")),
  };
}

function header(params: Record<string, unknown>) {
  return { type: "image.generate", title: "ภาพฉากกำลังภายใน", repo: REPO, ref: "main", requested_by: "claude-code", max_cost_usd: 0, params };
}

async function upload(bytes = png(1024, 1024)): Promise<string> {
  const key = `uploads/${crypto.randomUUID()}.png`;
  await env.RESULTS.put(key, bytes);
  return key;
}

async function approvedImage(params: Record<string, unknown>) {
  const registry = buildRegistry();
  const { order, errors } = validateOrder(header(params), registry, [REPO]);
  if (!order) throw new Error(JSON.stringify(errors));
  const estimate = registry.get("image.generate")!.estimate(order, { pricing: PRICING });
  const job = await propose(db, { order, estimate, requestedCapMicro: 0, defaultCapMicro: 0 }, OWNER, T0);
  await approve(db, job.id, OWNER, T0, 0);
  return { id: job.id, estimate };
}

const services = (f: FakeGemini, over: Record<string, unknown> = {}) => buildServices({ ...env, ...over } as typeof env, { fetch: f.fetch, now: () => T0, pricing: PRICING });

const ledger = async (jobId: string) =>
  (await db.prepare("SELECT kind, amount FROM service_ledger WHERE service = 'gemini' AND job_id = ? ORDER BY created_at").bind(jobId).all<{ kind: string; amount: number }>()).results;

const outputs = async (jobId: string) => (await (await env.RESULTS.get(outputsKey(jobId)))!.json()) as JobOutputs;

const items = (n: number, extra: Record<string, unknown> = {}) => Array.from({ length: n }, (_, i) => ({ id: `pic-${String(i + 1).padStart(3, "0")}`, prompt: `A wandering swordswoman, scene ${i + 1}`, ...extra }));

beforeEach(async () => {
  await allowRepo();
});

describe("image.generate params", () => {
  const errorsOf = (params: Record<string, unknown>) => validateOrder(header(params), buildRegistry(), [REPO]).errors;
  const fields = (params: Record<string, unknown>) => errorsOf(params).map((e) => e.field);

  it("is proposable through MCP, not only from the app", () => {
    expect(buildRegistry().listPublic().map((t) => t.id)).toContain("image.generate");
    expect(errorsOf({ items: items(1) })).toEqual([]);
  });

  it("describes every param for a caller writing an order", () => {
    const d = buildRegistry().get("image.generate")!.describe();
    expect(d.summary).toContain("gemini-nano-banana-3 (default)");
    const props = (d.params_schema as { properties: Record<string, { description?: string }> }).properties;
    for (const k of ["model", "style", "image_size", "aspect_ratio", "transparent", "thinking", "references", "items", "save_to_repo"]) expect(props[k]?.description).toBeTruthy();
  });

  it("rejects bad fields with clear messages", () => {
    expect(fields({ items: items(1), extra: 1, model: "imagen-4" })).toEqual(expect.arrayContaining(["params.extra", "params.model"]));
    expect(fields({ items: [] })).toEqual(["params.items"]);
    expect(fields({ items: items(201) })).toEqual(["params.items"]);
    const bad = fields({
      style: "x".repeat(4001),
      items: [
        { id: "Bad Id", prompt: "a" },
        { id: "ok", prompt: "" },
        { id: "ok", prompt: "x".repeat(6001), variants: 5, aspect_ratio: "2:1", colour: "red" },
      ],
    });
    expect(bad).toEqual(expect.arrayContaining(["params.style", "params.items[0].id", "params.items[1].prompt", "params.items[2].id", "params.items[2].prompt", "params.items[2].variants", "params.items[2].aspect_ratio", "params.items[2].colour"]));
  });

  it("rejects what the chosen model cannot do", () => {
    const one = items(1);
    expect(errorsOf({ model: "gemini-3-pro-image", transparent: true, items: one })[0]!.message).toContain("gemini-nano-banana-3");
    expect(fields({ model: "gemini-3-pro-image", thinking: "HIGH", items: one })).toEqual(["params.thinking"]);
    expect(fields({ model: "gemini-3-pro-image", aspect_ratio: "1:8", items: one })).toEqual(["params.aspect_ratio"]);
    expect(fields({ model: "gemini-3.1-flash-lite-image", image_size: "2K", items: one })).toEqual(["params.image_size"]);
    expect(fields({ model: "gemini-3.1-flash-lite-image", thinking: "MEDIUM", items: one })).toEqual(["params.thinking"]);
    expect(fields({ model: "gemini-nano-banana-2.1", image_size: "8K", items: one })).toEqual(["params.image_size"]);
    expect(fields({ image_size: "8K", transparent: true, thinking: "HIGH", aspect_ratio: "8:1", items: one })).toEqual([]);
  });

  it("checks references: shape, paths and the model's limits", () => {
    const u = "uploads/0b0c1d2e-0000-4000-8000-123456789abc.png";
    expect(fields({ references: [{ upload: u, repo_path: "a.png" }, { repo_path: "../secret.png" }, { repo_path: "/abs.png" }, { repo_path: "notes.txt" }, { upload: "results/x.png" }, { upload: u, label: "hero" }], items: items(1) }))
      .toEqual(["params.references[0]", "params.references[1].repo_path", "params.references[2].repo_path", "params.references[3].repo_path", "params.references[4].upload", "params.references[5].label"]);
    expect(fields({ references: [{ repo_path: "assets/chars/hero.png", label: "character" }, { repo_path: "assets/Style Ref.JPEG" }], items: items(1) })).toEqual([]);
    // Lite takes 3 in all; the item's own count with the shared ones.
    const four = Array.from({ length: 4 }, (_, i) => ({ repo_path: `r${i}.png` }));
    expect(fields({ model: "gemini-3.1-flash-lite-image", references: four, items: items(1) })).toEqual(["params.references"]);
    expect(fields({ model: "gemini-3.1-flash-lite-image", references: four.slice(0, 2), items: items(1, { references: four.slice(2) }) })).toEqual(["params.items[0].references"]);
    // Five characters are too many for NB3 (4) but fine on Pro (5).
    const chars = Array.from({ length: 5 }, (_, i) => ({ repo_path: `c${i}.png`, label: "character" }));
    expect(errorsOf({ references: chars, items: items(1) })[0]!.message).toContain("at most 4 character");
    expect(fields({ model: "gemini-3-pro-image", references: chars, items: items(1) })).toEqual([]);
  });
});

describe("image.generate cost", () => {
  it("reserves the exact worst case of every call, and that is the estimate", async () => {
    const params = {
      style: "s".repeat(40),
      references: [{ upload: await upload() }],
      items: [{ id: "a", prompt: "p".repeat(100), variants: 2 }, { id: "b", prompt: "q".repeat(10) }],
    };
    // Per call, NB3 at 2K with MEDIUM thinking, in micro-USD:
    //   a: (100/2 + 40/2 + 1200 + 1 x 1120) x 1.5 + 1680 x 30 + 8000 x 7.5 = 3585 + 50400 + 60000 = 113985
    //   b: (10/2 + 40/2 + 1200 + 1120) x 1.5 = 3517.5 -> 113917.5, rounded up to 113918
    const { estimate } = await approvedImage(params);
    expect(estimate).toMatchObject({ requests: 0, min_micro: 0, max_micro: 0, models: [] });
    expect(estimate.external).toEqual([{ service: "gemini", amount: 2 * 113_985 + 113_918, unit: "usd_micro" }]);
    expect(worstCaseMicro(params as ImageParams)).toBe(341_888);
  });

  it("prices models and usage from the table", () => {
    expect(typicalPictureMicro("gemini-nano-banana-3", "1K")).toBe(Math.ceil(1200 * 1.5 + 1120 * 30 + 8000 * 7.5));
    expect(typicalPictureMicro("gemini-3-pro-image", "4K")).toBe(1200 * 2 + 2000 * 120 + 24000 * 12);
    expect(typicalPictureMicro("gemini-3.1-flash-lite-image", "1K")).toBe(Math.ceil(1200 * 0.25 + 1120 * 30 + 2000 * 1.5));
    expect(callReserveMicro({ model: "gemini-3-pro-image", promptChars: 0, styleChars: 0, references: 2, imageSize: "2K" })).toBe(1200 * 2 + 2 * 560 * 2 + 1120 * 120 + 24000 * 12);
    expect(usageMicro("gemini-nano-banana-3", readUsage({ usageMetadata: USAGE })!)).toBe(USAGE_MICRO);
    // Text output and thinking go at the text rate; unknown candidate tokens at the image rate.
    expect(readUsage({ usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 1200, thoughtsTokenCount: 7, candidatesTokensDetails: [{ modality: "IMAGE", tokenCount: 1120 }, { modality: "TEXT", tokenCount: 80 }] } }))
      .toEqual({ prompt: 10, image: 1120, text: 87 });
    expect(readUsage({ usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 1200 } })).toEqual({ prompt: 10, image: 1200, text: 0 });
    expect(readUsage({})).toBeNull();
  });

  it("tells a free-tier zero quota from an ordinary rate limit", () => {
    expect(isFreeTierZero(429, "Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: x")).toBe(true);
    expect(isFreeTierZero(429, "Resource has been exhausted (e.g. check quota).")).toBe(false);
    expect(isFreeTierZero(400, "free_tier limit: 0")).toBe(false);
  });

  it("reads picture formats and sizes from their headers", () => {
    expect(sniff(png(3, 4))).toBe("png");
    expect(pictureSize(png(2720, 1530))).toEqual({ width: 2720, height: 1530 });
    expect(pictureSize(jpeg(1752, 2336))).toEqual({ width: 1752, height: 2336 });
    const webp = new Uint8Array(30);
    webp.set([...new TextEncoder().encode("RIFF"), 0, 0, 0, 0, ...new TextEncoder().encode("WEBPVP8X")]);
    webp.set([0xff, 0x03, 0x00, 0xff, 0x01, 0x00], 24); // 1024 x 512
    expect(pictureSize(webp)).toEqual({ width: 1024, height: 512 });
    expect(sniff(new TextEncoder().encode("<html>"))).toBeNull();
  });

  it("frames style and prompt as data inside delimiters", () => {
    const text = composePrompt({ prompt: "A jade sword", style: "ink wash", references: [{ mime: "image/png", base64: "", label: "character" }, { mime: "image/png", base64: "" }] });
    expect(text).toContain("<<<STYLE\nink wash\nSTYLE>>>");
    expect(text).toContain("<<<PICTURE\nA jade sword\nPICTURE>>>");
    expect(text).toContain("1. character reference");
    expect(text).toContain("2. reference picture");
  });
});

describe("image.generate runs", () => {
  it("makes every picture over ticks, stores files and outputs.json, and settles the ledger", async () => {
    const shared = await upload();
    // The hero's second take comes back as JPEG: its file must be .jpg.
    let heroCalls = 0;
    const f = fakeServices((call) =>
      JSON.stringify(call.body).includes("Portrait of the heroine") && ++heroCalls === 2 ? picture(jpeg(1752, 2336), "image/jpeg") : picture(png(2048, 2048)));
    const params = {
      style: "Chinese ink-wash wuxia, muted jade palette",
      references: [{ upload: shared, label: "character" }],
      thinking: "HIGH",
      items: [
        { id: "hero-portrait", prompt: "Portrait of the heroine", variants: 2, references: [{ repo_path: "assets/sword.png", label: "object" }] },
        ...items(17),
      ],
    };
    const { id, estimate } = await approvedImage(params);
    const svc = services(f);

    await startJob(svc.runner, id);
    expect(f.gemini()).toHaveLength(16);
    // The hero waits for its repo reference, so another item may reach Gemini first.
    const first = f.gemini().find((c) => JSON.stringify(c.body).includes("Portrait of the heroine"))!;
    expect(first.url).toBe(`${GEMINI}/gemini-nano-banana-3:generateContent`);
    expect(first.headers.get("x-goog-api-key")).toBe("gemini-test-not-a-real-key");
    const body = first.body as { contents: { parts: Record<string, unknown>[] }[]; generationConfig: Record<string, unknown> };
    expect(body.generationConfig).toEqual({ responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "1:1", imageSize: "2K" }, thinkingConfig: { thinkingLevel: "HIGH" } });
    expect(body.contents[0]!.parts).toHaveLength(3);
    expect(String(body.contents[0]!.parts[0]!.text)).toContain("Chinese ink-wash wuxia");
    expect(body.contents[0]!.parts[1]).toEqual({ inline_data: { mime_type: "image/png", data: b64(png(1024, 1024)) } });
    expect(body.contents[0]!.parts[2]).toEqual({ inline_data: { mime_type: "image/png", data: b64(png(512, 512)) } });
    // The repo reference was read once for both variants.
    expect(f.github().filter((c) => c.url.includes("/contents/"))).toHaveLength(1);

    let job = await getJob(db, id);
    expect(job.status).toBe("running");
    const partial = await outputs(id);
    expect(partial.items).toHaveLength(18);
    expect(partial.items.filter((i) => i.status === "pending")).toHaveLength(3);

    await tick(svc.runner);
    expect(f.gemini()).toHaveLength(19);
    job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(job.spent_micro).toBe(0);

    const out = await outputs(id);
    const hero = out.items[0]!;
    expect(hero).toMatchObject({ id: "hero-portrait", status: "ok", format: "image" });
    expect(hero.files).toEqual([
      { key: imageKey(id, "hero-portrait", 1, "png"), kind: "image", mime: "image/png", bytes: 40, width: 2048, height: 2048 },
      { key: imageKey(id, "hero-portrait", 2, "jpg"), kind: "image", mime: "image/jpeg", bytes: jpeg(1, 1).length, width: 1752, height: 2336 },
    ]);
    expect(hero.files![1]!.key).toBe(`results/${id}/images/hero-portrait-2.jpg`);
    expect(out.items.every((i) => i.status === "ok")).toBe(true);
    const stored = await env.RESULTS.get(imageKey(id, "pic-017", 1, "png"));
    expect(stored?.httpMetadata?.contentType).toBe("image/png");
    expect(/^results\/j\d{8}-[0-9a-f]{10}\/images\/[a-z0-9][a-z0-9_-]{0,39}(-\d{1,2})?\.(png|jpg)$/.test(hero.files![1]!.key)).toBe(true);

    const rows = await ledger(id);
    expect(rows).toHaveLength(19);
    expect(rows.every((r) => r.amount === USAGE_MICRO && r.kind === "gemini-nano-banana-3")).toBe(true);
    expect(rows.length * USAGE_MICRO).toBeLessThanOrEqual(estimate.external![0]!.amount);
    const result = JSON.parse(job.result_json!) as JobResult;
    expect(result.summary).toBe(`Made 19 of 19 pictures for 18 items with gemini-nano-banana-3 at 2K; Gemini spend $${((19 * USAGE_MICRO) / 1e6).toFixed(2)}.`);
  });

  it("settles to the reservation when usage is missing", async () => {
    const f = fakeServices(() => picture(png(1024, 1024), "image/png", null));
    const { id, estimate } = await approvedImage({ image_size: "1K", items: items(1) });
    await startJob(services(f).runner, id);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect((await ledger(id)).map((r) => r.amount)).toEqual([estimate.external![0]!.amount]);
  });

  it("retries a 429 rate limit on a later tick and releases the unbilled call", async () => {
    const f = fakeServices((_c, n) => (n === 1 ? Response.json({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Resource has been exhausted" } }, { status: 429 }) : picture(png(1024, 1024))));
    const { id } = await approvedImage({ items: items(1) });
    const svc = services(f);
    await startJob(svc.runner, id);
    expect((await getJob(db, id)).status).toBe("running");
    expect(await ledger(id)).toEqual([]);
    expect((await outputs(id)).items[0]).toMatchObject({ status: "pending", note: expect.stringContaining("will retry: Gemini HTTP 429") });
    await tick(svc.runner);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect(f.gemini()).toHaveLength(2);
    expect((await ledger(id)).map((r) => r.amount)).toEqual([USAGE_MICRO]);
  });

  it("gives up on a picture after 3 failed attempts", async () => {
    const f = fakeServices(() => new Response("unavailable", { status: 503 }));
    const { id } = await approvedImage({ items: items(1) });
    const svc = services(f);
    await startJob(svc.runner, id);
    await tick(svc.runner);
    expect((await getJob(db, id)).status).toBe("running");
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("gave up after 3 attempts");
    expect(f.gemini()).toHaveLength(3);
    expect(await ledger(id)).toEqual([]);
  });

  it("marks only the failing item on a non-retryable error, and a refusal as refused", async () => {
    const f = fakeServices((call) => {
      const text = String(((call.body as { contents: { parts: { text?: string }[] }[] }).contents[0]!.parts[0]!.text));
      if (text.includes("scene 2")) return Response.json({ error: { code: 400, message: "Request contains an invalid argument." } }, { status: 400 });
      if (text.includes("scene 3")) return Response.json({ candidates: [{ content: { parts: [] }, finishReason: "IMAGE_SAFETY" }], usageMetadata: { promptTokenCount: 100, thoughtsTokenCount: 200 } });
      return picture(png(1024, 1024));
    });
    const { id } = await approvedImage({ items: items(3) });
    await startJob(services(f).runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    const out = await outputs(id);
    expect(out.items.map((i) => i.status)).toEqual(["ok", "errored", "refused"]);
    expect(out.items[1]!.note).toContain("Gemini HTTP 400: Request contains an invalid argument.");
    expect(out.items[2]!.note).toContain("IMAGE_SAFETY");
    expect(out.items[2]!.files).toEqual([]);
    // The refusal is billed per usage; the 400 is released.
    expect((await ledger(id)).map((r) => r.amount).sort((a, b) => a - b)).toEqual([Math.ceil(100 * 1.5 + 200 * 7.5), USAGE_MICRO]);
    expect(JSON.parse(job.result_json!).summary).toContain("Made 1 of 3 pictures for 3 items with gemini-nano-banana-3 at 2K (1 refused, 1 errored)");
  });

  it("stops the whole job when the Gemini project has no billing", async () => {
    const body = { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-nano-banana-3" } };
    const f = fakeServices(() => Response.json(body, { status: 429 }));
    const { id } = await approvedImage({ items: items(6) });
    const svc = services(f);
    await startJob(svc.runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("Enable billing on the Gemini project");
    expect(f.gemini().length).toBeLessThanOrEqual(4);
    expect(await ledger(id)).toEqual([]);
    expect((await outputs(id)).items.every((i) => i.status === "skipped")).toBe(true);
  });

  it("refuses before calling when the month's Gemini cap would be crossed", async () => {
    await db.prepare("INSERT INTO service_ledger (entry_id, service, job_id, kind, amount, created_at) VALUES ('old', 'gemini', 'j0', 'x', 19990000, ?)").bind(T0 - 1000).run();
    const f = fakeServices();
    const { id } = await approvedImage({ items: items(2) });
    await startJob(services(f).runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("gemini monthly cap reached");
    expect(f.gemini()).toHaveLength(0);
    expect(await ledger(id)).toEqual([]);
  });

  it("stops at the job's own cap and keeps the pictures already made", async () => {
    // Each answer reports 200,000 thinking tokens ($1.50), far above its reservation: the ledger records it,
    // so the job's ceiling (its estimate) is used up and later calls are refused before being sent.
    const heavy = { ...USAGE, thoughtsTokenCount: 200_000 };
    const f = fakeServices(() => picture(png(1024, 1024), "image/png", heavy));
    const { id } = await approvedImage({ items: items(6) });
    await startJob(services(f).runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(f.gemini()).toHaveLength(4);
    const result = JSON.parse(job.result_json!) as JobResult;
    expect(result.summary).toContain("Made 4 of 6 pictures");
    expect(result.summary).toContain("this job's gemini cap is reached");
    const out = await outputs(id);
    expect(out.items.map((i) => i.status)).toEqual(["ok", "ok", "ok", "ok", "skipped", "skipped"]);
    expect(out.items[4]!.note).toContain("not made: this job's gemini cap");
  });

  it("makes no call while the owner's stop-all switch is on", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ items: items(2) });
    await updateSettings(db, { kill_switch: true }, OWNER, T0);
    await startJob(services(f).runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("stop-all switch");
    expect(f.gemini()).toHaveLength(0);
    expect(await ledger(id)).toEqual([]);
  });

  it("fails clearly without a Gemini key, reserving nothing", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ items: items(1) });
    await startJob(services(f, { GEMINI_API_KEY: undefined }).runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("GEMINI_API_KEY is not set");
    expect(f.calls).toHaveLength(0);
    expect(await ledger(id)).toEqual([]);
  });

  it("fails before spending when an uploaded reference is gone", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ references: [{ upload: "uploads/0b0c1d2e-0000-4000-8000-123456789abc.png" }], items: items(1) });
    await startJob(services(f).runner, id);
    expect(await getJob(db, id)).toMatchObject({ status: "failed", error: expect.stringContaining("is gone") });
    expect(f.calls).toHaveLength(0);
  });

  it("fails only the item whose repo reference is missing", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ items: [...items(1), { id: "odd", prompt: "x", references: [{ repo_path: "assets/missing.png" }] }] });
    await startJob(services(f).runner, id);
    expect((await getJob(db, id)).status).toBe("succeeded");
    const out = await outputs(id);
    expect(out.items[1]).toMatchObject({ status: "errored", note: expect.stringContaining("assets/missing.png could not be read") });
    expect(f.gemini()).toHaveLength(1);
  });

  it("sends transparency to Nano Banana 3 and no size or level Lite does not take", async () => {
    const f = fakeServices();
    const a = await approvedImage({ transparent: true, image_size: "1K", aspect_ratio: "3:4", thinking: "MINIMAL", items: items(1, { aspect_ratio: "16:9" }) });
    await startJob(services(f).runner, a.id);
    expect((f.gemini()[0]!.body as { generationConfig: unknown }).generationConfig).toEqual({
      responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "16:9", imageSize: "1K", background: "TRANSPARENT" }, thinkingConfig: { thinkingLevel: "MINIMAL" },
    });
    const b = await approvedImage({ model: "gemini-3.1-flash-lite-image", items: items(1) });
    await startJob(services(f).runner, b.id);
    expect(f.gemini()[1]!.url).toBe(`${GEMINI}/gemini-3.1-flash-lite-image:generateContent`);
    expect((f.gemini()[1]!.body as { generationConfig: unknown }).generationConfig).toEqual({
      responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "1:1" }, thinkingConfig: { thinkingLevel: "MINIMAL" },
    });
    const c = await approvedImage({ model: "gemini-3-pro-image", items: items(1) });
    await startJob(services(f).runner, c.id);
    expect((f.gemini()[2]!.body as { generationConfig: unknown }).generationConfig).toEqual({ responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "1:1", imageSize: "2K" } });
  });
});

describe("image.generate save_to_repo", () => {
  it("commits the pictures to the job's forge branch after making them", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ save_to_repo: true, items: items(2, { variants: 2 }) });
    const svc = services(f);
    await startJob(svc.runner, id);
    expect((await getJob(db, id)).status).toBe("running");
    expect(f.github()).toHaveLength(0);
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    const tree = f.github().find((c) => c.url.endsWith("/git/trees"))!.body as { tree: { path: string; sha: string }[] };
    expect(tree.tree.map((t) => t.path)).toEqual([
      `forge/images/${id}/pic-001.png`, `forge/images/${id}/pic-001-2.png`, `forge/images/${id}/pic-002.png`, `forge/images/${id}/pic-002-2.png`,
    ]);
    const blob = f.github().find((c) => c.url.endsWith("/git/blobs"))!.body as { content: string; encoding: string };
    expect(blob).toEqual({ content: b64(png(2048, 2048)), encoding: "base64" });
    expect(f.github().find((c) => c.url.endsWith("/git/refs"))!.body).toEqual({ ref: `refs/heads/forge/${id}`, sha: "commit111" });
    const result = JSON.parse(job.result_json!) as JobResult;
    expect(result).toMatchObject({ branch: `forge/${id}`, pr_url: "https://github.test/pr/9" });
    expect(result.summary).toContain(`Committed to forge/${id} in 1 commit(s).`);
  });

  it("does not fail the job when the commit fails", async () => {
    const f = fakeServices(undefined, { failCommit: true });
    const { id } = await approvedImage({ save_to_repo: true, items: items(1) });
    const svc = services(f);
    await startJob(svc.runner, id);
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(JSON.parse(job.result_json!).summary).toContain("Saving to the repo failed: GitHub POST /git/blobs returned 500");
  });
});
