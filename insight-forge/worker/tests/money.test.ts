import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ClaudeGateway } from "../src/claude/client";
import { handleProxy } from "../src/claude/proxy";
import { issueJobToken, JOB_TOKEN_TTL_MS, revokeJobTokens, verifyJobToken } from "../src/claude/tokens";
import { budgetSummary, getSettings, parseHardCapMicro, updateSettings } from "../src/core/budget";
import { costMicro, estimateRange, maxRequestCostMicro, pricingAgeDays, resolveModel, type Pricing } from "../src/core/estimator";
import { getJob } from "../src/core/jobs";
import pricingFile from "../../config/pricing.json";
import { claudeMessage, fakeFetch, MCP, OWNER, PRICING, running, T0 } from "./helpers";

const db = env.DB;
const KEY = env.JOB_TOKEN_SIGNING_KEY;
const UNFILLED: Pricing = {
  ...PRICING,
  updated_at: "",
  models: { haiku: { api_id: "claude-haiku-5-5", input_per_mtok: null, output_per_mtok: null, cache_write_per_mtok: null, cache_read_per_mtok: null } },
};
const params = (max_tokens = 100, model = "haiku") => ({ model, max_tokens, messages: [{ role: "user", content: "hi" }] });

function gateway(fetchImpl: typeof fetch, pricing: Pricing = PRICING, monthlyHardCapMicro = 1_000_000_000) {
  return new ClaudeGateway({ db, pricing, monthlyHardCapMicro, apiKey: "sk-ant-test-not-a-real-key", fetch: fetchImpl, now: () => T0 });
}

describe("estimator", () => {
  it("prices usage per million tokens and rounds up to a micro-dollar", () => {
    // 1000 in @ $1 + 200 out @ $5 + 300 write @ $2 + 4000 read @ $0.1 = 1000+1000+600+400 micro
    expect(costMicro(PRICING, "haiku", { input_tokens: 1000, output_tokens: 200, cache_write_tokens: 300, cache_read_tokens: 4000 })).toBe(3000);
    // 1 token read @ $0.1/M = 0.1 micro -> 1
    expect(costMicro(PRICING, "haiku", { input_tokens: 0, output_tokens: 0, cache_write_tokens: 0, cache_read_tokens: 1 })).toBe(1);
    expect(costMicro(PRICING, "claude-sonnet-5-5", { input_tokens: 1000, output_tokens: 1000, cache_write_tokens: 0, cache_read_tokens: 0 }, true)).toBe(9000);
  });

  it("bounds a request by the dearest input rate and the full max_tokens", () => {
    expect(maxRequestCostMicro(PRICING, "haiku", 1000, 100)).toBe(1000 * 2 + 100 * 5);
  });

  it("refuses negative or fractional token counts", () => {
    expect(() => costMicro(PRICING, "haiku", { input_tokens: -5, output_tokens: 0, cache_write_tokens: 0, cache_read_tokens: 0 })).toThrow();
    expect(() => maxRequestCostMicro(PRICING, "haiku", 10, 1.5)).toThrow();
  });

  it("gives a range whose minimum never exceeds its maximum", () => {
    const r = estimateRange(PRICING, [
      { model: "haiku", requests: 4, input_tokens: 5000, cached_input_tokens: 4000, min_output_tokens: 200, max_output_tokens: 1500, batch: true },
      { model: "sonnet", requests: 4, input_tokens: 6000, min_output_tokens: 200, max_output_tokens: 1500, batch: true },
    ]);
    expect(r.requests).toBe(8);
    expect(r.min_micro).toBeGreaterThan(0);
    expect(r.min_micro).toBeLessThanOrEqual(r.max_micro);
    expect(r.models).toEqual(["haiku", "sonnet"]);
  });

  it("an unfilled price refuses to price, and the shipped table is complete", () => {
    expect(() => resolveModel(UNFILLED, "haiku")).toThrow(/pricing is not filled in/);
    expect(pricingAgeDays(UNFILLED, T0)).toBeNull();
    expect(pricingAgeDays(PRICING, T0 + 31 * 86_400_000)).toBe(31);

    const shipped = pricingFile as Pricing;
    expect(Object.keys(shipped.models).sort()).toEqual(["fable", "haiku", "opus", "sonnet"]);
    for (const key of Object.keys(shipped.models)) {
      const r = resolveModel(shipped, key);
      // Sanity only: output dearer than input, cache reads cheapest.
      expect(r.output).toBeGreaterThan(r.input);
      expect(r.cacheRead).toBeLessThan(r.input);
      expect(r.cacheWrite).toBeGreaterThanOrEqual(r.input);
    }
    expect(shipped.batch_discount_multiplier).toBe(0.5);
    expect(resolveModel(shipped, "haiku").maxPromptTokens).toBe(100_000);
    expect(Number.isNaN(Date.parse(shipped.updated_at))).toBe(false);
  });
});

describe("ceiling enforcement", () => {
  it("records the real usage in the ledger and on the job", async () => {
    const job = await running(1_000_000);
    const { fetch, calls } = fakeFetch(() => claudeMessage({ input_tokens: 1000, output_tokens: 200 }));
    await gateway(fetch).messages(job.id, params());
    expect(calls).toHaveLength(1);
    // The SDK chooses the header; the key must arrive in exactly one of them.
    const sent = calls[0]?.headers.get("x-api-key") ?? calls[0]?.headers.get("authorization");
    expect(sent).toContain("sk-ant-test-not-a-real-key");
    expect(calls[0]?.url).toBe("https://api.anthropic.com/v1/messages");
    expect((calls[0]?.body as { model: string }).model).toBe("claude-haiku-5-5");
    const after = await getJob(db, job.id);
    expect(after).toMatchObject({ spent_micro: 2000, reserved_micro: 0, status: "running" });
  });

  it("refuses a request that could exceed the ceiling before it leaves the Worker, and stops the job", async () => {
    const job = await running(100); // 100 micro-dollars
    const { fetch, calls } = fakeFetch(() => claudeMessage({ input_tokens: 1, output_tokens: 1 }));
    await expect(gateway(fetch).messages(job.id, params(1000))).rejects.toMatchObject({ code: "budget_exceeded" });
    expect(calls).toHaveLength(0);
    expect((await getJob(db, job.id)).status).toBe("budget_stopped");
    await expect(gateway(fetch).messages(job.id, params(1))).rejects.toMatchObject({ code: "job_not_running" });
    expect(calls).toHaveLength(0);
  });

  it("a zero ceiling allows nothing", async () => {
    const job = await running(0);
    const { fetch, calls } = fakeFetch(() => claudeMessage({ input_tokens: 1, output_tokens: 1 }));
    await expect(gateway(fetch).messages(job.id, params(1))).rejects.toMatchObject({ code: "budget_exceeded" });
    expect(calls).toHaveLength(0);
  });

  it("concurrent requests cannot together overshoot the ceiling", async () => {
    // Each request reserves (bytes + margin) * $2 + 1000 * $5 ~ 7,200 micro. Ceiling fits two.
    const one = maxRequestCostMicro(PRICING, "haiku", new TextEncoder().encode(JSON.stringify({ ...params(1000), model: "claude-haiku-5-5" })).byteLength + 1000, 1000);
    const job = await running(one * 2 + 10);
    const { fetch, calls } = fakeFetch(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return claudeMessage({ input_tokens: 1000, output_tokens: 1000 });
    });
    const gw = gateway(fetch);
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => gw.messages(job.id, params(1000))));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect(calls).toHaveLength(2);
    const after = await getJob(db, job.id);
    expect(after.spent_micro).toBeLessThanOrEqual(after.cap_micro);
    expect(after.reserved_micro).toBe(0);
  });

  it("releases the reservation when the API call fails, and records nothing", async () => {
    const job = await running(1_000_000);
    const { fetch } = fakeFetch(() => Response.json({ type: "error", error: { type: "invalid_request_error", message: "bad" } }, { status: 400 }));
    await expect(gateway(fetch).messages(job.id, params())).rejects.toBeDefined();
    expect(await getJob(db, job.id)).toMatchObject({ spent_micro: 0, reserved_micro: 0, status: "running" });
    expect((await db.prepare("SELECT COUNT(*) AS n FROM ledger").first<{ n: number }>())?.n).toBe(0);
  });

  it("the stop-all switch refuses every request immediately", async () => {
    const job = await running(1_000_000);
    await updateSettings(db, { kill_switch: true }, OWNER, T0);
    const { fetch, calls } = fakeFetch(() => claudeMessage({ input_tokens: 1, output_tokens: 1 }));
    await expect(gateway(fetch).messages(job.id, params())).rejects.toMatchObject({ code: "kill_switch" });
    expect(calls).toHaveLength(0);
  });

  it("refuses unpriceable requests: unknown fields, streaming, fast mode, server tools, unknown models", async () => {
    const job = await running(1_000_000);
    const { fetch, calls } = fakeFetch(() => claudeMessage({ input_tokens: 1, output_tokens: 1 }));
    const gw = gateway(fetch);
    for (const bad of [
      { ...params(), stream: true },
      { ...params(), speed: "fast" },
      { ...params(), tools: [{ type: "web_search_20260209", name: "web_search" }] },
      { ...params(), model: "claude-opus-5-5" },
      { ...params(), max_tokens: -5 },
      { ...params(), max_tokens: 1e9 },
    ]) {
      await expect(gw.messages(job.id, bad)).rejects.toBeDefined();
    }
    expect(calls).toHaveLength(0);
  });

  it("refuses to call a model whose price the owner has not filled in", async () => {
    const job = await running(1_000_000);
    const { fetch, calls } = fakeFetch(() => claudeMessage({ input_tokens: 1, output_tokens: 1 }));
    await expect(gateway(fetch, UNFILLED).messages(job.id, params())).rejects.toMatchObject({ code: "pricing_missing" });
    expect(calls).toHaveLength(0);
  });

  it("ledger total over 20 requests equals the hand calculation", async () => {
    const job = await running(10_000_000);
    let i = 0;
    const { fetch } = fakeFetch(() => {
      i++;
      // request i: i*100 input, i*10 output, i*7 cache write, i*1000 cache read
      return claudeMessage({ input_tokens: i * 100, output_tokens: i * 10, cache_creation_input_tokens: i * 7, cache_read_input_tokens: i * 1000 });
    });
    const gw = gateway(fetch);
    for (let n = 0; n < 20; n++) await gw.messages(job.id, params());
    // per i: 100i*1 + 10i*5 + 7i*2 + 1000i*0.1 = 264i micro; sum i=1..20 = 210 -> 55,440
    const expected = 264 * 210;
    const sum = await db.prepare("SELECT SUM(cost_micro) AS total, COUNT(*) AS n FROM ledger WHERE job_id = ?").bind(job.id).first<{ total: number; n: number }>();
    expect(sum).toEqual({ total: expected, n: 20 });
    expect((await getJob(db, job.id)).spent_micro).toBe(expected);
    expect((await budgetSummary(db, T0, 1_000_000_000)).spent_micro).toBe(expected);
  });
});

describe("monthly ceiling", () => {
  const usage = () => claudeMessage({ input_tokens: 1000, output_tokens: 1000 }); // 6,000 micro each

  it("stops spending across all jobs once the month's total would pass the hard ceiling", async () => {
    const a = await running(10_000_000);
    const b = await running(10_000_000);
    const { fetch, calls } = fakeFetch(usage);
    const gw = gateway(fetch, PRICING, 19_000); // $0.019 for the whole month
    await gw.messages(a.id, params(1000));
    await gw.messages(b.id, params(1000)); // 12,000 spent; a third could cost up to ~7,200 more
    await expect(gw.messages(a.id, params(1000))).rejects.toMatchObject({ code: "monthly_budget_exceeded" });
    expect(calls).toHaveLength(2);
    expect((await getJob(db, a.id)).status).toBe("budget_stopped");
    const total = await db.prepare("SELECT SUM(cost_micro) AS t FROM ledger").first<{ t: number }>();
    expect(total?.t).toBe(12_000);
  });

  it("concurrent requests on different jobs cannot together pass the monthly ceiling", async () => {
    const jobs = await Promise.all(Array.from({ length: 5 }, () => running(10_000_000)));
    const { fetch, calls } = fakeFetch(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return usage();
    });
    const gw = gateway(fetch, PRICING, 16_000); // room for two worst-case reservations (~7,200 each)
    const results = await Promise.allSettled(jobs.map((j) => gw.messages(j.id, params(1000))));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect(calls).toHaveLength(2);
  });

  it("the owner can lower the monthly limit but never raise it past the hard ceiling", async () => {
    await expect(updateSettings(db, { monthly_budget_micro: 100_000_001 }, OWNER, T0, 100_000_000)).rejects.toMatchObject({ code: "invalid" });
    await updateSettings(db, { monthly_budget_micro: 5_000 }, OWNER, T0, 100_000_000);
    const job = await running(10_000_000);
    const { fetch, calls } = fakeFetch(usage);
    await expect(gateway(fetch, PRICING, 100_000_000).messages(job.id, params(1000))).rejects.toMatchObject({ code: "monthly_budget_exceeded" });
    expect(calls).toHaveLength(0);
    expect(await budgetSummary(db, T0, 100_000_000)).toMatchObject({ hard_cap_micro: 100_000_000, enforced_cap_micro: 5_000 });
  });

  it("a budget row above the hard ceiling in the database is still capped", async () => {
    await db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('monthly_budget_micro', '999000000', ?)").bind(T0).run();
    const job = await running(10_000_000);
    const { fetch, calls } = fakeFetch(usage);
    await expect(gateway(fetch, PRICING, 1_000).messages(job.id, params(1000))).rejects.toMatchObject({ code: "monthly_budget_exceeded" });
    expect(calls).toHaveLength(0);
  });

  it("last month's spending does not count, and a missing ceiling means no calls at all", async () => {
    const job = await running(10_000_000);
    await db.prepare("INSERT INTO ledger (job_id, at, model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, cost_micro) VALUES (?, ?, 'haiku', 0, 0, 0, 0, 90000000)")
      .bind(job.id, T0 - 40 * 86_400_000).run();
    const { fetch, calls } = fakeFetch(usage);
    await expect(gateway(fetch, PRICING, 100_000_000).messages(job.id, params(1000))).resolves.toBeDefined();
    expect(calls).toHaveLength(1);
    for (const raw of [undefined, "", "abc", "-5", "NaN"]) expect(parseHardCapMicro(raw)).toBe(0);
    expect(parseHardCapMicro("100")).toBe(100_000_000);
    const other = await running(10_000_000);
    await expect(gateway(fetch, PRICING, parseHardCapMicro(undefined)).messages(other.id, params(1))).rejects.toMatchObject({ code: "monthly_budget_exceeded" });
    expect(calls).toHaveLength(1);
  });
});

describe("budget settings", () => {
  it("only the owner can change settings, and bad values are refused", async () => {
    await expect(updateSettings(db, { kill_switch: false }, MCP, T0)).rejects.toMatchObject({ code: "forbidden" });
    await expect(updateSettings(db, { monthly_budget_micro: -1 }, OWNER, T0)).rejects.toMatchObject({ code: "invalid" });
    await expect(updateSettings(db, { allowed_repos: ["../etc"] }, OWNER, T0)).rejects.toMatchObject({ code: "invalid" });
    await expect(updateSettings(db, { cap_multiplier: 0.5 }, OWNER, T0)).rejects.toMatchObject({ code: "invalid" });
    const s = await updateSettings(db, { monthly_budget_micro: 50_000_000, allowed_repos: ["owner/wuxia-game"] }, OWNER, T0);
    expect(s).toMatchObject({ monthly_budget_micro: 50_000_000, allowed_repos: ["owner/wuxia-game"], kill_switch: false, cap_multiplier: 1.3 });
    expect((await budgetSummary(db, T0, 100_000_000)).remaining_micro).toBe(50_000_000);
  });

  it("a corrupt stop-switch row reads as ON", async () => {
    await db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('kill_switch', 'not json', ?)").bind(T0).run();
    expect((await getSettings(db)).kill_switch).toBe(true);
  });
});

describe("job tokens and proxy", () => {
  const scope = { models: ["haiku"], max_tokens: 500 };
  const proxyReq = (token: string | null, body: unknown = params()) =>
    new Request("https://forge.test/proxy/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { "x-api-key": token } : {}) },
      body: JSON.stringify(body),
    });
  const deps = (fetchImpl: typeof fetch, now = T0) => ({ db, gateway: gateway(fetchImpl), signingKey: KEY, now: () => now });

  it("stores only a hash of the token", async () => {
    const job = await running();
    const token = await issueJobToken(db, KEY, job.id, scope, T0);
    const rows = await db.prepare("SELECT token_hash FROM job_tokens").all<{ token_hash: string }>();
    expect(rows.results).toHaveLength(1);
    expect(rows.results[0]?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(token).not.toContain(rows.results[0]?.token_hash as string);
    expect(await verifyJobToken(db, KEY, token, T0)).toEqual({ jobId: job.id, scope });
  });

  it("never lives longer than three hours", async () => {
    const job = await running();
    const token = await issueJobToken(db, KEY, job.id, scope, T0, 99 * JOB_TOKEN_TTL_MS);
    await expect(verifyJobToken(db, KEY, token, T0 + JOB_TOKEN_TTL_MS - 1)).resolves.toBeDefined();
    await expect(verifyJobToken(db, KEY, token, T0 + JOB_TOKEN_TTL_MS)).rejects.toMatchObject({ code: "unauthorized" });
  });

  it("rejects revoked, tampered, foreign-key and unknown tokens", async () => {
    const job = await running();
    const token = await issueJobToken(db, KEY, job.id, scope, T0);
    const [body, sig] = token.slice(4).split(".") as [string, string];
    const other = JSON.parse(atob(body.replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;
    other.job = "j20261201-ffffffffff";
    const forgedBody = btoa(JSON.stringify(other)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    for (const bad of [`fjt_${forgedBody}.${sig}`, `${token}x`, "fjt_a.b", "", "sk-ant-whatever"]) {
      await expect(verifyJobToken(db, KEY, bad, T0)).rejects.toMatchObject({ code: "unauthorized" });
    }
    const signedElsewhere = await issueJobToken(db, "another-signing-key-0123456789", job.id, scope, T0);
    await expect(verifyJobToken(db, KEY, signedElsewhere, T0)).rejects.toMatchObject({ code: "unauthorized" });
    await revokeJobTokens(db, job.id, T0);
    await expect(verifyJobToken(db, KEY, token, T0)).rejects.toMatchObject({ code: "unauthorized" });
  });

  it("a token spends only its own job's budget", async () => {
    const a = await running(1_000_000);
    const b = await running(1_000_000);
    const token = await issueJobToken(db, KEY, a.id, scope, T0);
    const { fetch } = fakeFetch(() => claudeMessage({ input_tokens: 100, output_tokens: 10 }));
    const res = await handleProxy(proxyReq(token), deps(fetch));
    expect(res.status).toBe(200);
    expect((await getJob(db, a.id)).spent_micro).toBe(150);
    expect((await getJob(db, b.id)).spent_micro).toBe(0);
  });

  it("enforces the token's model and max_tokens scope, and needs a token at all", async () => {
    const job = await running();
    const token = await issueJobToken(db, KEY, job.id, scope, T0);
    const { fetch, calls } = fakeFetch(() => claudeMessage({ input_tokens: 1, output_tokens: 1 }));
    expect((await handleProxy(proxyReq(token, params(100, "sonnet")), deps(fetch))).status).toBe(403);
    expect((await handleProxy(proxyReq(token, params(501)), deps(fetch))).status).toBe(400);
    expect((await handleProxy(proxyReq(null), deps(fetch))).status).toBe(401);
    expect((await handleProxy(proxyReq(token), deps(fetch, T0 + JOB_TOKEN_TTL_MS))).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("stops serving once the job is no longer running, and never echoes the API key", async () => {
    const job = await running(100);
    const token = await issueJobToken(db, KEY, job.id, scope, T0);
    const { fetch } = fakeFetch(() => claudeMessage({ input_tokens: 1, output_tokens: 1 }));
    const res = await handleProxy(proxyReq(token, params(500)), deps(fetch));
    expect(res.status).toBe(402);
    expect(await res.text()).not.toContain("sk-ant");
    expect((await getJob(db, job.id)).status).toBe("budget_stopped");
    expect((await handleProxy(proxyReq(token, params(1)), deps(fetch))).status).toBe(402);
  });
});

describe("image inputs", () => {
  it("prices an image as a fixed allowance, not its base64 bytes", async () => {
    const { inputTokenBound, IMAGE_TOKEN_ALLOWANCE } = await import("../src/core/estimator");
    const big = "A".repeat(500_000);
    const withImage = { model: "m", messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: big } }, { type: "text", text: "x" }] }] };
    const without = { model: "m", messages: [{ role: "user", content: [{ type: "image" }, { type: "text", text: "x" }] }] };
    expect(inputTokenBound(withImage)).toBe(inputTokenBound(without));
    expect(inputTokenBound(withImage)).toBeLessThan(10_000);
    expect(inputTokenBound(withImage)).toBeGreaterThanOrEqual(IMAGE_TOKEN_ALLOWANCE);
  });
});
