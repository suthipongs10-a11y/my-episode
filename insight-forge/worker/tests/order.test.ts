import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { updateSettings } from "../src/core/budget";
import { getJob, listJobs } from "../src/core/jobs";
import { createHandler } from "../src/index";
import { TOOLS } from "../src/mcp/tools";
import { buildServices } from "../src/context";
import { allowRepo, fakeFetch, MCP, order, OWNER, PRICING, REPO, T0, type FakeCall } from "./helpers";

/**
 * The order page: plan (one Sonnet call, ledgered as its own job), edit,
 * estimate, run. Owner routes run with the local development bypass here;
 * Access itself is covered in e2e.test.ts.
 */

const devEnv = { ...env, ENVIRONMENT: "development" } as typeof env;

const DRAFT = {
  feasible: true,
  title: "ค้นข้อมูลเกมกำลังภายใน",
  model: "sonnet",
  max_tokens: 6000,
  web_search_max_uses: 3,
  system: "Research and answer in Thai.",
  items: [{ id: "Weapons!", prompt: "What do players like about weapons?" }, { id: "story", prompt: "Story?" }],
  summarize: true,
  summary_instructions: "สรุป 10 ข้อ",
  warnings: ["Forge อ่านไฟล์ในเกมไม่ได้"],
};

function planner(reply: unknown = DRAFT, stop_reason = "end_turn") {
  const fake = fakeFetch((call: FakeCall) => {
    if (call.url === "https://api.anthropic.com/v1/messages") {
      return Response.json({
        id: "msg_plan", type: "message", role: "assistant", model: "claude-sonnet-5-5",
        content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: `Here is the plan:\n${typeof reply === "string" ? reply : JSON.stringify(reply)}` }],
        stop_reason, stop_sequence: null,
        usage: { input_tokens: 3000, output_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      });
    }
    throw new Error(`unexpected call ${call.method} ${call.url}`);
  });
  return { ...fake, handler: createHandler({ fetch: fake.fetch, now: () => T0, pricing: PRICING }) };
}

async function post(h: ReturnType<typeof planner>["handler"], path: string, body: unknown, headers: Record<string, string> = { "x-forge-request": "1" }) {
  const ctx = createExecutionContext();
  const res = await h.fetch!(new Request(`https://forge.test/api${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }) as never, devEnv, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, json: (await res.json()) as any };
}

beforeEach(async () => {
  await allowRepo();
});

describe("order page", () => {
  it("drafts an order with one ledgered planning call, then estimates and runs it", async () => {
    const p = planner();
    const plan = await post(p.handler, "/plan", { request: "ค้นข้อมูลว่าผู้เล่นชอบเกมกำลังภายในแบบไหน" });
    expect(plan.status).toBe(200);
    expect(plan.json).toMatchObject({
      feasible: true,
      warnings: ["Forge อ่านไฟล์ในเกมไม่ได้"],
      order: {
        type: "prompt.batch", title: "ค้นข้อมูลเกมกำลังภายใน", repo: REPO, requested_by: "forge-app",
        params: { model: "sonnet", max_tokens: 6000, system: "Research and answer in Thai.", web_search: { max_uses: 3 }, summary: { instructions: "สรุป 10 ข้อ" } },
      },
    });
    // Ids are cleaned up into valid slugs.
    expect(plan.json.order.params.items.map((i: { id: string }) => i.id)).toEqual(["weapons-", "story"]);
    // (3000 x $3 + 1000 x $15) / 1M, not batched
    expect(plan.json.plan_cost_usd).toBe(0.024);
    const sent = p.calls[0]?.body as { model: string; system: string; messages: { content: string }[]; output_config: unknown };
    expect(sent.model).toBe("claude-sonnet-5-5");
    expect(sent.messages[0]?.content).toContain("<owner_request>\nค้นข้อมูลว่าผู้เล่นชอบเกมกำลังภายในแบบไหน\n</owner_request>");
    expect(sent.system).toContain('"prompt.batch"');

    const planJob = await getJob(env.DB, plan.json.plan_job_id);
    expect(planJob).toMatchObject({ type: "forge.plan", status: "succeeded", spent_micro: 24_000, requested_by: "forge-app" });

    const est = await post(p.handler, "/orders/estimate", { order: plan.json.order });
    expect(est.json).toMatchObject({ valid: true, errors: [] });
    expect(est.json.estimate.max_micro).toBeGreaterThan(0);
    expect(est.json.default_cap_micro).toBeGreaterThan(est.json.estimate.max_micro);

    const run = await post(p.handler, "/orders/run", { order: plan.json.order, cap_usd: 2 });
    expect(run.status).toBe(200);
    const job = await getJob(env.DB, run.json.job.id);
    // Approved by the owner and started; the batch call fails in this test
    // because the fake knows no batch API, which is fine here.
    expect(job.type).toBe("prompt.batch");
    expect(job.cap_micro).toBe(2_000_000);
    expect(job.approved_at).toBe(T0);
    expect(["running", "failed"]).toContain(job.status);
    const audit = await env.DB.prepare("SELECT actor, action FROM audit_log WHERE job_id = ? ORDER BY id").bind(job.id).all();
    expect(audit.results).toEqual([{ actor: "owner:dev@localhost", action: "propose" }, { actor: "owner:dev@localhost", action: "approve" }]);
  });

  it("estimate reports fixable errors instead of failing", async () => {
    const p = planner();
    const bad = { ...order(), type: "prompt.batch", params: { model: "haiku", max_tokens: 4000, web_search: { max_uses: 11 }, items: [{ id: "a", prompt: "x" }] } };
    const est = await post(p.handler, "/orders/estimate", { order: bad });
    expect(est.json.valid).toBe(false);
    expect(est.json.errors[0].field).toBe("params.web_search.max_uses");
    const empty = await post(p.handler, "/orders/estimate", { order: { ...bad, params: { model: "haiku", max_tokens: 4000, items: [] } } });
    expect(empty.json.errors[0].field).toBe("params.items");
    const run = await post(p.handler, "/orders/run", { order: bad, cap_usd: 1 });
    expect(run.status).toBe(400);
    expect(await listJobs(env.DB, "proposed")).toHaveLength(0);
  });

  it("the app cannot be used to run internal job types", async () => {
    const p = planner();
    const run = await post(p.handler, "/orders/run", { order: { ...order(), type: "forge.plan", params: { request: "x" } }, cap_usd: 1 });
    expect(run.status).toBe(400);
    expect(run.json.fields[0]).toMatchObject({ field: "type" });
  });

  it("a malformed draft fails the planning job and spends only that call", async () => {
    const p = planner("not json at all");
    const plan = await post(p.handler, "/plan", { request: "อะไรก็ได้" });
    expect(plan.status).toBe(502);
    expect(plan.json.error).toBe("plan_failed");
    const jobs = await listJobs(env.DB, "failed");
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ type: "forge.plan", spent_micro: 24_000 });
  });

  it("refusals, cut-off drafts, the stop switch and missing repos are reported", async () => {
    expect((await post(planner(DRAFT, "refusal").handler, "/plan", { request: "x" })).json.error).toBe("refused");
    expect((await post(planner(DRAFT, "max_tokens").handler, "/plan", { request: "x" })).json.error).toBe("plan_failed");

    await updateSettings(env.DB, { kill_switch: true }, OWNER, T0);
    const p = planner();
    const killed = await post(p.handler, "/plan", { request: "x" });
    expect(killed.json.error).toBe("kill_switch");
    expect(p.calls).toHaveLength(0);
    await updateSettings(env.DB, { kill_switch: false, allowed_repos: [] }, OWNER, T0);
    expect((await post(p.handler, "/plan", { request: "x" })).status).toBe(400);
    expect((await post(p.handler, "/plan", { request: "" })).status).toBe(400);
    expect((await post(p.handler, "/plan", { request: "ก".repeat(4001) })).status).toBe(400);
  });

  it("needs the anti-CSRF header like every owner change", async () => {
    const p = planner();
    expect((await post(p.handler, "/plan", { request: "x" }, {})).status).toBe(403);
    expect((await post(p.handler, "/orders/run", { order: order() }, {})).status).toBe(403);
    expect(p.calls).toHaveLength(0);
  });

  it("MCP callers never see or propose the planning job type", async () => {
    const svc = buildServices(env, { now: () => T0, pricing: PRICING });
    const deps = { db: env.DB, registry: svc.registry, pricing: PRICING, pwaOrigin: "https://forge.test", results: env.RESULTS, now: () => T0, makeContext: svc.makeContext };
    const list = (await TOOLS.find((t) => t.name === "forge_list_job_types")!.run({}, deps, MCP)) as { job_types: { type: string }[] };
    expect(list.job_types.map((t) => t.type)).toEqual(["echo", "prompt.batch", "scene.threejs", "image.generate", "voice.lines", "prop.model", "seo.audit", "trend.report", "promo.kit"]);
    const propose = TOOLS.find((t) => t.name === "forge_propose_job")!;
    await expect(propose.run({ order: { ...order(), type: "forge.plan", params: { request: "x" } } }, deps, MCP)).rejects.toMatchObject({ code: "invalid" });
  });
});

describe("plan draft parsing", () => {
  it("clamps and cleans whatever the model returns", async () => {
    const { parseDraft } = await import("../src/jobtypes/plan");
    const d = parseDraft(`noise {"model":"gpt","max_tokens":999999,"web_search_max_uses":50,"items":[{"id":"A A","prompt":"p"},{"id":"a-a","prompt":"q"},{"prompt":""}],"warnings":[1,"w"]} tail`);
    expect(d).toMatchObject({ feasible: true, title: "งานจากหน้าสั่งงาน", model: "sonnet", max_tokens: 64_000, web_search_max_uses: 10, warnings: ["w"] });
    expect(d.items).toEqual([{ id: "a-a", prompt: "p" }, { id: "item-02", prompt: "q" }]);
    expect(() => parseDraft("no braces")).toThrow();
  });

  it("turns SEO and trend drafts into params their job types accept", async () => {
    const { parseDraft, draftParams } = await import("../src/jobtypes/plan");
    const svc = buildServices(env, { now: () => T0, pricing: PRICING });
    const seo = parseDraft(JSON.stringify({ job_type: "seo.audit", system: "ร้านกาแฟในเชียงใหม่", items: [{ id: "site", prompt: "example.com" }, { id: "kw-1", prompt: "กาแฟ เชียงใหม่" }] }));
    expect(draftParams(seo)).toEqual({ url: "https://example.com", business: "ร้านกาแฟในเชียงใหม่", keywords: ["กาแฟ เชียงใหม่"] });
    expect(svc.registry.get("seo.audit")!.validate({ ...order(), type: "seo.audit", params: draftParams(seo) })).toEqual([]);
    const trend = parseDraft(JSON.stringify({ job_type: "trend.report", system: "indie studio, wuxia", items: [] }));
    expect(draftParams(trend)).toEqual({ focus: "indie studio, wuxia" });
    expect(svc.registry.get("trend.report")!.validate({ ...order(), type: "trend.report", params: draftParams(trend) })).toEqual([]);
  });

  it("turns a promotion-kit draft into params promo.kit accepts, dropping what it does not know", async () => {
    const { parseDraft, draftParams, promoDraftComplete } = await import("../src/jobtypes/plan");
    const svc = buildServices(env, { now: () => T0, pricing: PRICING });
    const promo = parseDraft(JSON.stringify({
      job_type: "promo.kit",
      system: "เกมแอ็กชันกำลังภายในบนมือถือ",
      items: [
        { id: "name", prompt: "ดาบพเนจร" }, { id: "genre", prompt: "wuxia RPG" }, { id: "tone", prompt: "ขรึม ลึกลับ" },
        { id: "platforms", prompt: "Mobile, PC, vr" }, { id: "languages", prompt: "th, EN, zh-hans, ja, ko" },
        { id: "deliverables", prompt: "store_listing, ad_copy, posters" }, { id: "regions", prompt: "th sea global jp" },
        { id: "feature-1", prompt: "ต่อสู้แบบคอมโบ" }, { id: "feature-2", prompt: "  " }, { id: "link-1", prompt: "https://example.com/game" }, { id: "link-2", prompt: "javascript:alert(1)" },
      ],
    }));
    expect(promoDraftComplete(promo)).toBe(true);
    expect(draftParams(promo)).toEqual({
      game: { name: "ดาบพเนจร", pitch: "เกมแอ็กชันกำลังภายในบนมือถือ", genre: "wuxia RPG", tone: "ขรึม ลึกลับ", features: ["ต่อสู้แบบคอมโบ"], links: ["https://example.com/game"], platforms: ["mobile", "pc"] },
      languages: ["th", "en", "zh-Hans", "ja"],
      deliverables: ["store_listing", "ad_copy"],
      regions: ["TH", "SEA", "global"],
    });
    expect(svc.registry.get("promo.kit")!.validate({ ...order(), type: "promo.kit", params: draftParams(promo) })).toEqual([]);
    // A console-only game implies no store: the draft leaves store listings out and stays valid.
    const consoleOnly = parseDraft(JSON.stringify({ job_type: "promo.kit", system: "x", items: [{ id: "name", prompt: "N" }, { id: "platforms", prompt: "console" }] }));
    expect(draftParams(consoleOnly)).toMatchObject({ deliverables: ["press_kit", "social_calendar", "video_scripts"] });
    expect(svc.registry.get("promo.kit")!.validate({ ...order(), type: "promo.kit", params: draftParams(consoleOnly) })).toEqual([]);
    // Without a name the draft is not feasible and its params say why.
    const noName = parseDraft(JSON.stringify({ job_type: "promo.kit", system: "a game", items: [{ id: "genre", prompt: "rpg" }] }));
    expect(promoDraftComplete(noName)).toBe(false);
    expect(svc.registry.get("promo.kit")!.validate({ ...order(), type: "promo.kit", params: draftParams(noName) }).map((e) => e.field)).toEqual(["params.game.name"]);
  });
});
