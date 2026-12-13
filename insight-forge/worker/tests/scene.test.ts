import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { buildServices } from "../src/context";
import { approve, getJob, propose } from "../src/core/jobs";
import { validateOrder } from "../src/core/order";
import { outputsKey, type JobOutputs, type ScreenshotResult } from "../src/core/registry";
import { startJob, tick } from "../src/core/runner";
import { buildRegistry } from "../src/jobtypes";
import { extractHtml } from "../src/jobtypes/scene";
import { screenshotHtml } from "../src/browser/screenshot";
import { allowRepo, fakeFetch, MCP, order, OWNER, PRICING, REPO, T0 } from "./helpers";

/**
 * 3D scene jobs: build, screenshot, review with the picture, rebuild.
 * Claude's Batch API and the cloud browser are both stand-ins here.
 */

const db = env.DB;
const API = "https://api.anthropic.com/v1/messages/batches";
const HTML = (label: string) => `<!doctype html><html><head><script type="importmap">{"imports":{"three":"x"}}</script></head><body><script type="module">import * as THREE from "three"; // ${label}</script></body></html>`;
const JPEG = new Uint8Array(2000).fill(7);
JPEG[0] = 0xff;
JPEG[1] = 0xd8;

interface Req { custom_id: string; params: { max_tokens: number; output_config?: unknown; messages: { content: unknown }[] } }
/** An answer of "<max_tokens>" stands for a reply that spent every token thinking. */
const OUT_OF_TOKENS = "<max_tokens>";

function fakeBatches(answer: (r: Req, batchNo: number) => string) {
  const batches: Req[][] = [];
  let ended = false;
  const id = (n: number) => `msgbatch_s${n}`;
  const body = (n: number) => ({
    id: id(n), type: "message_batch", processing_status: ended ? "ended" : "in_progress",
    request_counts: { processing: ended ? 0 : batches[n]!.length, succeeded: ended ? batches[n]!.length : 0, errored: 0, canceled: 0, expired: 0 },
    results_url: ended ? `${API}/${id(n)}/results` : null, created_at: "2026-12-01T00:00:00Z", expires_at: "2026-12-02T00:00:00Z",
    ended_at: null, archived_at: null, cancel_initiated_at: null,
  });
  const fake = fakeFetch((call) => {
    if (call.method === "POST" && call.url === API) {
      batches.push((call.body as { requests: Req[] }).requests);
      return Response.json(body(batches.length - 1));
    }
    const m = /batches\/msgbatch_s(\d+)(\/results)?$/.exec(call.url);
    if (m) {
      const n = Number(m[1]);
      if (!m[2]) return Response.json(body(n));
      const lines = batches[n]!.map((r) => JSON.stringify({
        custom_id: r.custom_id,
        result: { type: "succeeded", message: { id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: answer(r, n) === OUT_OF_TOKENS ? [] : [{ type: "text", text: answer(r, n) }], stop_reason: answer(r, n) === OUT_OF_TOKENS ? "max_tokens" : "end_turn", stop_sequence: null, usage: { input_tokens: 2000, output_tokens: 3000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
      }));
      return new Response(lines.join("\n") + "\n");
    }
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  return { ...fake, batches, end: () => { ended = true; }, reset: () => { ended = false; } };
}

function services(fetchImpl: typeof fetch, shots: (html: string) => ScreenshotResult) {
  const svc = buildServices(env, { fetch: fetchImpl, now: () => T0, pricing: PRICING, shotSpacingMs: 0 });
  const makeContext = svc.makeContext;
  svc.runner.makeContext = async (job, type) => ({ ...(await makeContext(job, type)), browser: { screenshot: async (h) => shots(h), spacingMs: 0 } });
  return svc;
}

const sceneOrder = (params: Record<string, unknown>) => ({ ...order(), type: "scene.threejs", title: "ฉาก", max_cost_usd: 5, params: { model: "sonnet", items: [{ id: "inn", prompt: "โรงเตี๊ยมจีน" }, { id: "hero", prompt: "จอมยุทธ์" }], ...params } });

async function approved(params: Record<string, unknown> = {}) {
  const registry = buildRegistry();
  const { order: o, errors } = validateOrder(sceneOrder(params), registry, [REPO]);
  if (!o) throw new Error(JSON.stringify(errors));
  const estimate = registry.get("scene.threejs")!.estimate(o, { pricing: PRICING });
  const job = await propose(db, { order: o, estimate, requestedCapMicro: 10_000_000, defaultCapMicro: 10_000_000 }, MCP, T0);
  await approve(db, job.id, OWNER, T0);
  return { id: job.id, estimate };
}

const outputsOf = async (id: string) => (await (await env.RESULTS.get(outputsKey(id)))!.json()) as JobOutputs;

beforeEach(async () => {
  await allowRepo();
});

describe("scene.threejs", () => {
  it("builds, screenshots, reviews with the picture, and keeps the corrected file", async () => {
    const { id, estimate } = await approved({ review_rounds: 1 });
    expect(estimate.requests).toBe(4); // 2 builds + 2 reviews
    const fake = fakeBatches((r, n) => "Here:\n```html\n" + HTML(`${r.custom_id}-v${n}`) + "\n```");
    const svc = services(fake.fetch, () => ({ ok: true, jpeg: JPEG }));

    await startJob(svc.runner, id);
    fake.end();
    await tick(svc.runner); // build done
    expect((await outputsOf(id)).items.map((i) => [i.id, i.status, i.format])).toEqual([["inn", "ok", "html"], ["hero", "ok", "html"]]);
    await tick(svc.runner); // screenshots taken, review submitted
    expect(fake.batches).toHaveLength(2);
    const review = fake.batches[1]![0]!.params.messages[0]!.content as { type: string; source?: { data: string }; text?: string }[];
    expect(review[0]!.type).toBe("image");
    expect(review[0]!.source!.data.length).toBeGreaterThan(100);
    expect(review[1]!.text).toContain("<current_file>");
    expect(review[1]!.text).toContain("inn-v0");

    await tick(svc.runner); // review done, final screenshots
    await tick(svc.runner); // finish
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(job.spent_micro).toBeLessThanOrEqual(estimate.max_micro);
    const out = await outputsOf(id);
    expect(out.items[0]!.text).toContain("inn-v1");
    expect(out.items[0]!.shots).toEqual(["inn-r1.jpg", "inn-r2.jpg"]);
    expect(await env.RESULTS.get(`results/${id}/shots/inn-r2.jpg`)).not.toBeNull();
  });

  it("keeps the built scene and says why when no screenshot can be taken", async () => {
    const { id } = await approved({ review_rounds: 1 });
    const fake = fakeBatches((r) => "```html\n" + HTML(r.custom_id) + "\n```");
    const svc = services(fake.fetch, () => ({ ok: false, reason: "the scene never finished drawing (it may have crashed, or the cloud browser may lack WebGL)", retry: false }));
    await startJob(svc.runner, id);
    fake.end();
    await tick(svc.runner);
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(fake.batches).toHaveLength(1); // no review sent
    expect(JSON.parse(job.result_json!).summary).toContain("Not reviewed, no screenshot");
    expect((await outputsOf(id)).items[0]!.note).toContain("lack WebGL");
  });

  it("waits for the next round when the browser rate limit is hit", async () => {
    const { id } = await approved({ review_rounds: 0 });
    const fake = fakeBatches((r) => "```html\n" + HTML(r.custom_id) + "\n```");
    let calls = 0;
    const svc = services(fake.fetch, () => (++calls === 2 ? { ok: false, reason: "rate", retry: true } : { ok: true, jpeg: JPEG }));
    await startJob(svc.runner, id);
    fake.end();
    await tick(svc.runner);
    await tick(svc.runner); // first shot ok, second rate limited
    expect((await getJob(db, id)).status).toBe("running");
    await tick(svc.runner); // second shot taken, finish
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect((await outputsOf(id)).items.map((i) => i.shots)).toEqual([["inn-r1.jpg"], ["hero-r1.jpg"]]);
  });

  it("flags answers without a complete file", async () => {
    const { id } = await approved({ review_rounds: 0 });
    const fake = fakeBatches((r) => (r.custom_id === "inn" ? "sorry, no file" : "```html\n" + HTML("ok") + "\n```"));
    const svc = services(fake.fetch, () => ({ ok: true, jpeg: JPEG }));
    await startJob(svc.runner, id);
    fake.end();
    await tick(svc.runner);
    await tick(svc.runner);
    expect((await outputsOf(id)).items.map((i) => i.status)).toEqual(["no_html", "ok"]);
  });

  it("leaves room for the file: medium effort, 32,000 tokens, and a clear note when thinking used them all", async () => {
    const { id } = await approved({ review_rounds: 0 });
    const fake = fakeBatches((r) => (r.custom_id === "inn" ? OUT_OF_TOKENS : "```html\n" + HTML("ok") + "\n```"));
    const svc = services(fake.fetch, () => ({ ok: true, jpeg: JPEG }));
    await startJob(svc.runner, id);
    expect(fake.batches[0]![0]!.params).toMatchObject({ max_tokens: 32_000, output_config: { effort: "medium" } });
    fake.end();
    await tick(svc.runner);
    await tick(svc.runner);
    const inn = (await outputsOf(id)).items.find((i) => i.id === "inn")!;
    expect(inn.status).toBe("truncated");
    expect(inn.note).toContain("used up by thinking");
  });

  it("validates params and prices review rounds", () => {
    const registry = buildRegistry();
    const fields = (p: Record<string, unknown>) => validateOrder(sceneOrder(p), registry, [REPO]).errors.map((e) => e.field);
    expect(fields({ review_rounds: 3 })).toEqual(["params.review_rounds"]);
    expect(fields({ max_tokens: 100 })).toEqual(["params.max_tokens"]);
    expect(fields({ web_search: { max_uses: 1 } })).toEqual(["params.web_search"]);
    const type = registry.get("scene.threejs")!;
    const est = (r: number) => type.estimate(validateOrder(sceneOrder({ review_rounds: r }), registry, [REPO]).order!, { pricing: PRICING }).max_micro;
    expect(est(1)).toBeGreaterThan(est(0));
    expect(est(2)).toBeGreaterThan(est(1));
  });

  it("extracts the HTML document from an answer", () => {
    expect(extractHtml("text\n```html\n<!doctype html><html><script>three</script></html>\n```")).toBe("<!doctype html><html><script>three</script></html>");
    expect(extractHtml("<html>no library</html>")).toBeNull();
    expect(extractHtml("<!doctype html><html>three")).toBeNull();
  });
});

describe("screenshot module", () => {
  it("handles every shape the binding may return, and reports failures without throwing", async () => {
    const opts: Record<string, unknown>[] = [];
    const ok = (v: unknown) => ({ quickAction: async (_a: string, o: Record<string, unknown>) => (opts.push(o), v) });
    expect((await screenshotHtml(ok(JPEG), "<html>")).ok).toBe(true);
    expect((await screenshotHtml(ok(JPEG.buffer), "<html>")).ok).toBe(true);
    expect((await screenshotHtml(ok(new Response(JPEG)), "<html>")).ok).toBe(true);
    expect(await screenshotHtml(ok(new Response("x", { status: 500 })), "<html>")).toMatchObject({ ok: false, retry: false });
    expect(await screenshotHtml(ok("nope"), "<html>")).toMatchObject({ ok: false });
    expect(opts[0]).toMatchObject({ html: "<html>", screenshotOptions: { type: "jpeg" }, waitForSelector: { selector: "body[data-scene-ready]" } });
    const failing = (msg: string) => ({ quickAction: async () => { throw new Error(msg); } });
    expect(await screenshotHtml(failing("429 Too Many Requests"), "x")).toMatchObject({ ok: false, retry: true });
    expect(await screenshotHtml(failing("waitForSelector timeout"), "x")).toMatchObject({ ok: false, retry: false, reason: expect.stringContaining("WebGL") });
    expect(await screenshotHtml(undefined, "x")).toMatchObject({ ok: false, reason: expect.stringContaining("not connected") });
  });
});

describe("screenshot route", () => {
  it("serves a stored screenshot to the owner and nothing outside the shots folder", async () => {
    const { createHandler } = await import("../src/index");
    const { createExecutionContext, waitOnExecutionContext } = await import("cloudflare:test");
    const { id } = await approved();
    await env.RESULTS.put(`results/${id}/shots/inn-r1.jpg`, JPEG);
    const dev = { ...env, ENVIRONMENT: "development" } as typeof env;
    const get = async (path: string) => {
      const ctx = createExecutionContext();
      const res = await createHandler({ now: () => T0, pricing: PRICING }).fetch!(new Request(`https://forge.test/api${path}`) as never, dev, ctx);
      await waitOnExecutionContext(ctx);
      return res;
    };
    const res = await get(`/jobs/${id}/shots/inn-r1.jpg`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect((await get(`/jobs/${id}/shots/..%2Foutputs.json`)).status).toBe(404);
    expect((await get(`/jobs/${id}/shots/missing-r1.jpg`)).status).toBe(404);
  });
});
