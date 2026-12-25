import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { updateSettings } from "../src/core/budget";
import { buildServices } from "../src/context";
import { approve, getJob, propose } from "../src/core/jobs";
import { validateOrder } from "../src/core/order";
import { outputsKey, type JobOutputs, type JobResult } from "../src/core/registry";
import { startJob, tick } from "../src/core/runner";
import { composePrompt, decodeBase64, isFreeTierZero, isKeyWideError, readUsage } from "../src/gemini/client";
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
        // Over 1 MB: GitHub sends no content, only the size and the blob's sha.
        if (path.endsWith("/huge.png")) return Response.json({ type: "file", encoding: "none", content: "", size: 8_000_000, sha: "a".repeat(40) });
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

/** start() lays out the work; the first cron tick makes the pictures. */
async function startAndTick(svc: ReturnType<typeof services>, id: string) {
  await startJob(svc.runner, id);
  await tick(svc.runner);
}

const stateOf = async (id: string) => JSON.parse((await getJob(db, id)).state_json!) as {
  phase: string; ticks: number; slow?: boolean; units: { i: number; v: number; s: string; a: number; note?: string }[];
};

/** Counts Gemini calls in flight at once. */
function inFlight() {
  let now = 0;
  const t = { max: 0, reply: async (): Promise<Response> => {
    now++;
    t.max = Math.max(t.max, now);
    await new Promise((r) => setTimeout(r, 5));
    now--;
    return picture(png(1024, 1024));
  } };
  return t;
}

/** An R2 bucket whose puts of pictures (keys containing `match`) fail the first `fails` times. */
function flakyResults(fails: number, match = "/images/") {
  let left = fails;
  const target = env.RESULTS;
  return new Proxy(target, {
    get(t, k) {
      if (k === "put") {
        return async (key: string, ...rest: unknown[]) => {
          if (key.includes(match) && left-- > 0) throw new Error("R2 is down");
          return (t.put as (...a: unknown[]) => unknown)(key, ...rest);
        };
      }
      const v = Reflect.get(t, k) as unknown;
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  });
}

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

  it("rejects an id that is another item's variant file name", () => {
    // hero with 2 variants stores hero.png and hero-2.png.
    expect(errorsOf({ items: [{ id: "hero", prompt: "a", variants: 2 }, { id: "hero-2", prompt: "b" }] })).toEqual([
      { field: "params.items[1].id", message: expect.stringContaining("variant 2 of item hero") },
    ]);
    expect(fields({ items: [{ id: "hero-3", prompt: "b" }, { id: "hero", prompt: "a", variants: 4 }] })).toEqual(["params.items[0].id"]);
    // No clash: hero makes one picture, or the suffix is beyond its variants, or not the same spelling.
    expect(fields({ items: [{ id: "hero", prompt: "a" }, { id: "hero-2", prompt: "b" }] })).toEqual([]);
    expect(fields({ items: [{ id: "hero", prompt: "a", variants: 2 }, { id: "hero-3", prompt: "b" }, { id: "hero-02", prompt: "c" }, { id: "hero_2", prompt: "d" }] })).toEqual([]);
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

  it("decodes base64 straight into bytes, as atob would", () => {
    for (let n = 0; n < 40; n++) {
      const bytes = new Uint8Array(n).map((_, i) => (i * 97 + n * 13) & 255);
      const text = b64(bytes);
      expect(Array.from(decodeBase64(text))).toEqual(Array.from(bytes));
      expect(Array.from(decodeBase64(text.replace(/=+$/, "")))).toEqual(Array.from(bytes));
    }
    expect(Array.from(decodeBase64("-_8"))).toEqual([0xfb, 0xff]);
    expect(() => decodeBase64("ab$d")).toThrow();
    expect(() => decodeBase64("abcde")).toThrow();
  });

  it("tells key-wide refusals from errors of one call", () => {
    expect(isKeyWideError(401, null)).toBe(true);
    expect(isKeyWideError(403, { error: { status: "PERMISSION_DENIED" } })).toBe(true);
    expect(isKeyWideError(400, { error: { status: "FAILED_PRECONDITION", message: "User location is not supported for the API use." } })).toBe(true);
    expect(isKeyWideError(400, { error: { status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } })).toBe(true);
    expect(isKeyWideError(400, { error: { status: "INVALID_ARGUMENT", message: "Request contains an invalid argument." } })).toBe(false);
    expect(isKeyWideError(400, null)).toBe(false);
    expect(isKeyWideError(500, null)).toBe(false);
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
    expect(f.calls).toHaveLength(0);
    await tick(svc.runner);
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
    expect(f.github().filter((c) => c.url.includes("/contents/"))).toHaveLength(1);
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
    await startAndTick(services(f), id);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect((await ledger(id)).map((r) => r.amount)).toEqual([estimate.external![0]!.amount]);
  });

  it("retries a 429 rate limit on a later tick and releases the unbilled call", async () => {
    const f = fakeServices((_c, n) => (n === 1 ? Response.json({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Resource has been exhausted" } }, { status: 429 }) : picture(png(1024, 1024))));
    const { id } = await approvedImage({ items: items(1) });
    const svc = services(f);
    await startAndTick(svc, id);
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
    await startAndTick(svc, id);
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
    await startAndTick(services(f), id);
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
    await startAndTick(svc, id);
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
    await startAndTick(services(f), id);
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
    const svc = services(f);
    await startAndTick(svc, id);
    // The first answer over its reservation ends the round's new calls; a call not yet sent, or the
    // next round, is refused by the job cap before anything is sent.
    const made = f.gemini().length;
    expect(made).toBeGreaterThanOrEqual(1);
    expect(made).toBeLessThanOrEqual(4);
    if ((await getJob(db, id)).status === "running") {
      expect((await stateOf(id)).slow).toBe(true);
      await tick(svc.runner);
    }
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(f.gemini()).toHaveLength(made);
    const result = JSON.parse(job.result_json!) as JobResult;
    expect(result.summary).toContain(`Made ${made} of 6 pictures`);
    expect(result.summary).toContain("this job's gemini cap is reached");
    const out = await outputs(id);
    expect(out.items.filter((i) => i.status === "ok")).toHaveLength(made);
    expect(out.items.filter((i) => i.status === "skipped")).toHaveLength(6 - made);
    expect(out.items[5]!.note).toContain("not made: this job's gemini cap");
  });

  it("makes no call while the owner's stop-all switch is on", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ items: items(2) });
    await updateSettings(db, { kill_switch: true }, OWNER, T0);
    await startAndTick(services(f), id);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("stop-all switch");
    expect(f.gemini()).toHaveLength(0);
    expect(await ledger(id)).toEqual([]);
  });

  it("fails clearly without a Gemini key, reserving nothing", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ items: items(1) });
    await startAndTick(services(f, { GEMINI_API_KEY: undefined }), id);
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
    await startAndTick(services(f), id);
    expect((await getJob(db, id)).status).toBe("succeeded");
    const out = await outputs(id);
    expect(out.items[1]).toMatchObject({ status: "errored", note: expect.stringContaining("assets/missing.png could not be read") });
    expect(f.gemini()).toHaveLength(1);
  });

  it("sends transparency to Nano Banana 3 and no size or level Lite does not take", async () => {
    const f = fakeServices();
    const a = await approvedImage({ transparent: true, image_size: "1K", aspect_ratio: "3:4", thinking: "MINIMAL", items: items(1, { aspect_ratio: "16:9" }) });
    await startAndTick(services(f), a.id);
    expect((f.gemini()[0]!.body as { generationConfig: unknown }).generationConfig).toEqual({
      responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "16:9", imageSize: "1K", background: "TRANSPARENT" }, thinkingConfig: { thinkingLevel: "MINIMAL" },
    });
    const b = await approvedImage({ model: "gemini-3.1-flash-lite-image", items: items(1) });
    await startAndTick(services(f), b.id);
    expect(f.gemini()[1]!.url).toBe(`${GEMINI}/gemini-3.1-flash-lite-image:generateContent`);
    expect((f.gemini()[1]!.body as { generationConfig: unknown }).generationConfig).toEqual({
      responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "1:1" }, thinkingConfig: { thinkingLevel: "MINIMAL" },
    });
    const c = await approvedImage({ model: "gemini-3-pro-image", items: items(1) });
    await startAndTick(services(f), c.id);
    expect((f.gemini()[2]!.body as { generationConfig: unknown }).generationConfig).toEqual({ responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "1:1", imageSize: "2K" } });
  });
});

describe("image.generate save_to_repo", () => {
  it("commits the pictures to the job's forge branch after making them", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ save_to_repo: true, items: items(2, { variants: 2 }) });
    const svc = services(f);
    await startAndTick(svc, id);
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
    await startAndTick(svc, id);
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(JSON.parse(job.result_json!).summary).toContain("Saving to the repo failed: GitHub POST /git/blobs returned 500");
  });
});

describe("image.generate survives being cut off", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("start() makes no outside call: it only lays out the work", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ references: [{ upload: await upload() }], items: [...items(2, { variants: 2 }), { id: "r", prompt: "x", references: [{ repo_path: "assets/a.png" }] }] });
    await startJob(services(f).runner, id);
    expect(f.calls).toHaveLength(0);
    expect(await ledger(id)).toEqual([]);
    const job = await getJob(db, id);
    expect(job.status).toBe("running");
    expect(JSON.parse(job.progress_json!)).toMatchObject({ done: 0, total: 5 });
    const state = await stateOf(id);
    expect(state.units.map((u) => [u.i, u.v, u.s, u.a])).toEqual([[0, 1, "pending", 0], [0, 2, "pending", 0], [1, 1, "pending", 0], [1, 2, "pending", 0], [2, 1, "pending", 0]]);
  });

  it("rebuilds a missing state and recovers pictures already in R2 instead of buying them again", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ items: items(3) });
    const svc = services(f);
    await startJob(svc.runner, id);
    // A killed invocation stored pic-002 and lost its state.
    await env.RESULTS.put(imageKey(id, "pic-002", 1, "png"), png(1536, 1024));
    await db.prepare("UPDATE jobs SET state_json = NULL WHERE id = ?").bind(id).run();
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(f.gemini()).toHaveLength(2);
    expect(f.gemini().some((c) => JSON.stringify(c.body).includes("scene 2"))).toBe(false);
    const out = await outputs(id);
    expect(out.items.map((i) => i.status)).toEqual(["ok", "ok", "ok"]);
    expect(out.items[1]!.files).toEqual([{ key: imageKey(id, "pic-002", 1, "png"), kind: "image", mime: "image/png", bytes: 40, width: 1536, height: 1024 }]);
  });

  it("looks in R2 before calling again for a unit whose attempt is on record", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ items: items(2) });
    const svc = services(f);
    await startJob(svc.runner, id);
    const state = await stateOf(id);
    state.units[0]!.a = 1; // the call was made, then the invocation was killed before it saved
    await db.prepare("UPDATE jobs SET state_json = ? WHERE id = ?").bind(JSON.stringify(state), id).run();
    await env.RESULTS.put(imageKey(id, "pic-001", 1, "jpg"), jpeg(800, 600));
    await tick(svc.runner);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect(f.gemini()).toHaveLength(1);
    expect((await outputs(id)).items[0]!.files![0]).toMatchObject({ key: imageKey(id, "pic-001", 1, "jpg"), mime: "image/jpeg", width: 800, height: 600 });
  });

  it("stops paying as soon as the owner cancels mid-round", async () => {
    let id = "";
    const f = fakeServices(async (_c, n) => {
      if (n === 1) await db.prepare("UPDATE jobs SET status = 'cancelled', finished_at = ? WHERE id = ?").bind(T0, id).run();
      return picture(png(2048, 2048));
    });
    ({ id } = await approvedImage({ items: items(12) }));
    const svc = services(f);
    await startJob(svc.runner, id);
    await tick(svc.runner);
    // Calls already in flight when the cancel landed may finish; nothing new starts after it.
    expect(f.gemini().length).toBeLessThanOrEqual(4);
    expect((await getJob(db, id)).status).toBe("cancelled");
    expect((await ledger(id)).length).toBe(f.gemini().length);
  });

  it("never buys a picture again after its calls were interrupted MAX_ATTEMPTS times", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ items: items(2) });
    const svc = services(f);
    await startJob(svc.runner, id);
    const state = await stateOf(id);
    state.units[0]!.a = 3; // three invocations were killed during this unit's call, none stored a file
    await db.prepare("UPDATE jobs SET state_json = ? WHERE id = ?").bind(JSON.stringify(state), id).run();
    await tick(svc.runner);
    expect(f.gemini()).toHaveLength(1);
    expect(f.gemini().some((c) => JSON.stringify(c.body).includes("scene 1"))).toBe(false);
    const out = await outputs(id);
    expect(out.items[0]).toMatchObject({ status: "errored" });
    expect(out.items[0]!.note).toContain("interrupted 3 times");
  });

  it("records the attempt before each call and checkpoints each paid picture right after it is stored", async () => {
    let id = "";
    const seen: { units: { s: string; a: number }[] }[] = [];
    const f = fakeServices(async () => {
      seen.push(await stateOf(id));
      return picture(png(1024, 1024));
    });
    // 8K: one call in flight, so the calls run one after another.
    ({ id } = await approvedImage({ image_size: "8K", items: items(3) }));
    await startAndTick(services(f), id);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect(seen.map((s) => s.units.map((u) => `${u.s}:${u.a}`))).toEqual([
      ["pending:1", "pending:0", "pending:0"],
      ["ok:1", "pending:1", "pending:0"],
      ["ok:1", "ok:1", "pending:1"],
    ]);
  });

  it("starts no new call after about 3 minutes of a tick, and goes on next tick", async () => {
    let clock = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const f = fakeServices(() => {
      clock += 4 * 60_000;
      return picture(png(1024, 1024));
    });
    const { id } = await approvedImage({ image_size: "8K", items: items(3) });
    const svc = services(f);
    await startAndTick(svc, id);
    expect(f.gemini()).toHaveLength(1);
    expect((await getJob(db, id)).status).toBe("running");
    await tick(svc.runner);
    expect(f.gemini()).toHaveLength(2);
    await tick(svc.runner);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect(f.gemini()).toHaveLength(3);
  });

  it("retries a failed R2 put in place, without calling Gemini again", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ items: items(1) });
    await startAndTick(services(f, { RESULTS: flakyResults(2) }), id);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect(f.gemini()).toHaveLength(1);
    expect(await env.RESULTS.head(imageKey(id, "pic-001", 1, "png"))).not.toBeNull();
  });

  it("marks a paid picture that cannot be stored as errored, never buying it again", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ items: items(2) });
    const svc = services(f, { RESULTS: flakyResults(Infinity, "/images/pic-001.") });
    await startAndTick(svc, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(f.gemini()).toHaveLength(2);
    expect((await ledger(id))).toHaveLength(2);
    const out = await outputs(id);
    expect(out.items.map((i) => i.status)).toEqual(["errored", "ok"]);
    expect(out.items[0]!.note).toContain("made and paid for but could not be stored: R2 is down");
    const state = await stateOf(id);
    expect(state.units.map((u) => u.a)).toEqual([1, 1]);
  });

  it("drops to one call in flight for the rest of the job once a call is billed above its reservation", async () => {
    const over = { ...USAGE, thoughtsTokenCount: 9000 }; // MEDIUM reserves 8000
    const counter = inFlight();
    let n = 0;
    const f = fakeServices(async () => (++n === 1 ? picture(png(1024, 1024), "image/png", over) : counter.reply()));
    const { id } = await approvedImage({ items: items(8) });
    const svc = services(f);
    await startAndTick(svc, id);
    expect((await getJob(db, id)).status).toBe("running");
    expect((await stateOf(id)).slow).toBe(true);
    const first = f.gemini().length;
    expect(first).toBeLessThanOrEqual(4);
    counter.max = 0;
    await tick(svc.runner);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect(f.gemini()).toHaveLength(8);
    expect(counter.max).toBe(1);
  });

  it("limits calls in flight by picture size and by reference weight", async () => {
    const at = async (params: Record<string, unknown>) => {
      const counter = inFlight();
      const f = fakeServices(() => counter.reply());
      const { id } = await approvedImage(params);
      await startAndTick(services(f), id);
      expect((await getJob(db, id)).status).toBe("succeeded");
      return counter.max;
    };
    expect(await at({ image_size: "2K", items: items(8) })).toBe(4);
    expect(await at({ image_size: "4K", items: items(4) })).toBe(2);
    expect(await at({ image_size: "8K", items: items(3) })).toBe(1);
    // References over 2 MB take two slots: two such calls at 2K.
    const big = new Uint8Array(2_100_000);
    big.set(png(2048, 2048));
    expect(await at({ references: [{ upload: await upload(big) }], items: items(4) })).toBe(2);
  });

  it("stops the whole job when Gemini refuses the key itself", async () => {
    const f = fakeServices(() => Response.json({ error: { code: 403, status: "PERMISSION_DENIED", message: "Method doesn't allow unregistered callers." } }, { status: 403 }));
    const { id } = await approvedImage({ items: items(8) });
    await startAndTick(services(f), id);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("Gemini refused the API key or project");
    expect(f.gemini().length).toBeLessThanOrEqual(4);
    expect((await outputs(id)).items.every((i) => i.status === "skipped")).toBe(true);
  });

  it("checks a repo reference's size before fetching it", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ items: [...items(1), { id: "big", prompt: "x", references: [{ repo_path: "assets/huge.png" }] }] });
    await startAndTick(services(f), id);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect((await outputs(id)).items[1]).toMatchObject({ status: "errored", note: expect.stringContaining("larger than 7000000 bytes") });
    expect(f.github().some((c) => c.url.includes("/git/blobs/"))).toBe(false);
    expect(f.gemini()).toHaveLength(1);
  });

  it("skips a picture over 10 MB when saving to the repo, with a note", async () => {
    const f = fakeServices();
    const { id } = await approvedImage({ save_to_repo: true, items: items(2) });
    const svc = services(f);
    await startJob(svc.runner, id);
    const small = imageKey(id, "pic-001", 1, "png");
    const large = imageKey(id, "pic-002", 1, "png");
    await env.RESULTS.put(small, png(64, 64));
    await env.RESULTS.put(large, png(64, 64));
    const file = (key: string, bytes: number) => ({ key, kind: "image", mime: "image/png", bytes });
    const state = {
      phase: "save", ticks: 1, save: { next: 0, commits: [], notes: [] },
      units: [{ i: 0, v: 1, s: "ok", a: 1, cost: 0, file: file(small, 40) }, { i: 1, v: 1, s: "ok", a: 1, cost: 0, file: file(large, 11_000_000) }],
    };
    await db.prepare("UPDATE jobs SET state_json = ? WHERE id = ?").bind(JSON.stringify(state), id).run();
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(f.gemini()).toHaveLength(0);
    const tree = f.github().find((c) => c.url.endsWith("/git/trees"))!.body as { tree: { path: string }[] };
    expect(tree.tree.map((t) => t.path)).toEqual([`forge/images/${id}/pic-001.png`]);
    expect(JSON.parse(job.result_json!).summary).toContain("pic-002.png is over 10 MB and was not committed");
  });
});
