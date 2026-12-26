import { createExecutionContext, createScheduledController, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { resetAccessKeyCache } from "../src/api/auth";
import { PROPOSAL_TTL_MS } from "../src/core/jobs";
import { createHandler } from "../src/index";
import { RATE_LIMIT_PER_MINUTE } from "../src/mcp/server";
import { TOOLS, truncateToTokens } from "../src/mcp/tools";
import { allowRepo, fakeFetch, order, PRICING, REPO, T0 } from "./helpers";

/**
 * End to end, in-process, with no external service: Claude proposes over MCP,
 * the owner approves through the Access-protected API, cron runs the job, and
 * Claude fetches the result.
 */

const MCP_TOKEN = env.MCP_AUTH_TOKEN as string;
let clock = T0;
let accessKeys: CryptoKeyPair;
let githubCalls: { url: string; method: string; body: unknown }[] = [];

const b64url = (data: ArrayBuffer | string) => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

async function accessJwt(claims: Record<string, unknown> = {}, signWith: CryptoKey = accessKeys.privateKey): Promise<string> {
  const header = b64url(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" }));
  const body = b64url(JSON.stringify({
    aud: ["test-aud"], iss: "https://team.test", email: "owner@test",
    exp: Math.floor(clock / 1000) + 600, nbf: Math.floor(clock / 1000) - 10, ...claims,
  }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signWith, new TextEncoder().encode(`${header}.${body}`));
  return `${header}.${body}.${b64url(sig)}`;
}

function handler() {
  const fake = fakeFetch(async ({ url, method, body }) => {
    const u = new URL(url);
    if (u.hostname === "team.test" && u.pathname === "/cdn-cgi/access/certs") {
      const jwk = (await crypto.subtle.exportKey("jwk", accessKeys.publicKey)) as JsonWebKey;
      return Response.json({ keys: [{ ...jwk, kid: "k1", alg: "RS256", use: "sig" }] });
    }
    if (u.hostname === "api.github.com") {
      githubCalls.push({ url, method, body });
      const p = u.pathname;
      if (method === "GET" && p.includes("/git/ref/heads/")) return Response.json({ message: "Not Found" }, { status: 404 });
      if (method === "GET" && p.includes("/commits/")) return Response.json({ sha: "base000", commit: { tree: { sha: "tree000" } } });
      if (p.endsWith("/git/trees")) return Response.json({ sha: "tree111" }, { status: 201 });
      if (p.endsWith("/git/commits")) return Response.json({ sha: "commit111" }, { status: 201 });
      if (p.endsWith("/git/refs")) return Response.json({}, { status: 201 });
    }
    throw new Error(`unexpected external call: ${method} ${url}`);
  });
  return createHandler({ fetch: fake.fetch, now: () => clock, pricing: PRICING });
}

async function send(request: Request): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await handler().fetch!(request as never, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function cron(): Promise<void> {
  const ctx = createExecutionContext();
  await handler().scheduled!(createScheduledController({ scheduledTime: clock, cron: "*/5 * * * *" }), env, ctx);
  await waitOnExecutionContext(ctx);
}

interface ToolReply { isError?: boolean; data: Record<string, any> }

async function mcp(method: string, params?: unknown, opts: { token?: string | null; viaPath?: boolean } = {}): Promise<{ status: number; json: any }> {
  const token = opts.token === undefined ? MCP_TOKEN : opts.token;
  const res = await send(new Request(`https://forge.test/mcp${opts.viaPath && token ? `/${token}` : ""}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token && !opts.viaPath ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }));
  return { status: res.status, json: res.status === 202 ? null : await res.json() };
}

async function tool(name: string, args: Record<string, unknown> = {}): Promise<ToolReply> {
  const { status, json } = await mcp("tools/call", { name, arguments: args });
  expect(status).toBe(200);
  return { isError: json.result.isError, data: JSON.parse(json.result.content[0].text) };
}

async function api(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: any }> {
  const res = await send(new Request(`https://forge.test/api${path}`, {
    method,
    headers: {
      "cf-access-jwt-assertion": await accessJwt(),
      ...(method === "GET" ? {} : { "x-forge-request": "1", "content-type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  return { status: res.status, json: await res.json() };
}

beforeEach(async () => {
  clock = T0;
  githubCalls = [];
  resetAccessKeyCache();
  accessKeys ??= (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"],
  )) as CryptoKeyPair;
  await allowRepo();
});

describe("echo job, full lifecycle", () => {
  it("propose -> approve -> run -> result", async () => {
    const types = await tool("forge_list_job_types");
    expect(types.data.job_types.map((t: { type: string }) => t.type)).toEqual(["echo", "prompt.batch", "scene.threejs", "image.generate", "voice.lines", "prop.model", "seo.audit", "trend.report", "promo.kit"]);

    const est = await tool("forge_estimate_job", { order: order() });
    expect(est.data).toMatchObject({ valid: true, estimate: { requests: 0, cost_usd: { min: 0, max: 0 } } });

    const prop = await tool("forge_propose_job", { order: order({ params: { message: "สวัสดี Forge", write_file: true } }) });
    const id: string = prop.data.job_id;
    expect(prop.data).toMatchObject({ status: "proposed", approval_url: `https://forge.test/#/pending/${id}` });

    // Cron does nothing to a job nobody approved.
    await cron();
    expect((await tool("forge_job_status", { job_id: id })).data.status).toBe("proposed");

    const summary = await api("GET", "/summary");
    expect(summary.json.counts.proposed).toBe(1);
    const card = (await api("GET", `/jobs/${id}`)).json.job;
    expect(card).toMatchObject({ title: "ทดสอบ echo", type: "echo", requested_by: "claude-code", writes_to: ["forge/"], branch: `forge/${id}` });

    const approved = await api("POST", `/jobs/${id}/approve`, { cap_usd: 0.25 });
    expect(approved.status).toBe(200);
    expect(approved.json.job.cap_micro).toBe(250_000);

    // Approval starts the job; echo then waits for one scheduler round.
    expect((await tool("forge_job_status", { job_id: id })).data).toMatchObject({ status: "running", progress: { done: 0, total: 1 } });
    expect((await tool("forge_get_result", { job_id: id })).isError).toBe(true);

    clock += 5 * 60_000;
    await cron();

    const status = (await tool("forge_job_status", { job_id: id })).data;
    expect(status).toMatchObject({ status: "succeeded", spent_usd: 0, progress: { done: 1, total: 1 } });

    const result = await tool("forge_get_result", { job_id: id });
    expect(result.data).toMatchObject({
      summary: "สวัสดี Forge", branch: `forge/${id}`,
      files: [`forge/echo/${id}.txt`, `forge/jobs/${id}.json`], cost_usd: 0,
    });
    expect(await (await env.RESULTS.get(`results/${id}/echo.txt`))?.text()).toBe("สวัสดี Forge");
    expect(githubCalls.find((c) => c.url.endsWith("/git/refs"))?.body).toEqual({ ref: `refs/heads/forge/${id}`, sha: "commit111" });
    expect(githubCalls.every((c) => c.url.includes(`/repos/${REPO}/`))).toBe(true);

    const listed = await tool("forge_list_jobs", { status: "succeeded" });
    expect(listed.data.jobs).toHaveLength(1);
  });

  it("reject", async () => {
    const id = (await tool("forge_propose_job", { order: order() })).data.job_id;
    expect((await api("POST", `/jobs/${id}/reject`)).json.job.status).toBe("rejected");
    await cron();
    expect((await tool("forge_job_status", { job_id: id })).data.status).toBe("rejected");
    expect((await api("POST", `/jobs/${id}/approve`)).status).toBe(409);
  });

  it("cancel while running, from MCP", async () => {
    const id = (await tool("forge_propose_job", { order: order() })).data.job_id;
    expect((await tool("forge_cancel_job", { job_id: id })).isError).toBe(true);
    await api("POST", `/jobs/${id}/approve`);
    expect((await tool("forge_cancel_job", { job_id: id })).data).toEqual({ job_id: id, status: "cancelled" });
    clock += 5 * 60_000;
    await cron();
    expect((await tool("forge_job_status", { job_id: id })).data.status).toBe("cancelled");
  });

  it("expire after 72 hours", async () => {
    const id = (await tool("forge_propose_job", { order: order() })).data.job_id;
    clock += PROPOSAL_TTL_MS;
    await cron();
    expect((await tool("forge_job_status", { job_id: id })).data.status).toBe("expired");
    expect((await api("POST", `/jobs/${id}/approve`)).status).toBe(409);
  });

  it("a job whose write is refused fails instead of hanging", async () => {
    const id = (await tool("forge_propose_job", { order: order({ params: { message: "x", write_file: true } }) })).data.job_id;
    await api("POST", `/jobs/${id}/approve`);
    await api("PUT", "/settings", { allowed_repos: [] }); // owner removes the repo mid-run
    clock += 5 * 60_000;
    await cron();
    const status = (await tool("forge_job_status", { job_id: id })).data;
    expect(status.status).toBe("failed");
    expect(status.error).toContain("not in the allowed list");
  });
});

describe("MCP surface", () => {
  it("exposes exactly the eight tools, none of which can approve or configure", () => {
    expect(TOOLS.map((t) => t.name)).toEqual([
      "forge_list_job_types", "forge_estimate_job", "forge_propose_job", "forge_job_status",
      "forge_get_result", "forge_read_output", "forge_list_jobs", "forge_cancel_job",
    ]);
    for (const t of TOOLS) {
      expect(t.name).not.toMatch(/approve|setting|budget|ceiling|cap|reject/);
      expect(t.description.split(/(?<=\.)\s+/).length).toBeLessThanOrEqual(2);
    }
  });

  it("tools/list over the wire matches, and initialize negotiates a version", async () => {
    const list = await mcp("tools/list");
    expect(list.json.result.tools.map((t: { name: string }) => t.name)).toEqual(TOOLS.map((t) => t.name));
    const init = await mcp("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "0" } });
    expect(init.json.result).toMatchObject({ protocolVersion: "2025-03-26", serverInfo: { name: "insight-forge" } });
    expect((await mcp("nope")).json.error.code).toBe(-32601);
    expect((await mcp("tools/call", { name: "forge_approve_job", arguments: { job_id: "x" } })).json.error.code).toBe(-32602);
  });

  it("rejects every tool and method without the token", async () => {
    for (const token of [null, "wrong-token-0123456789abcdef-wrong", `${MCP_TOKEN}x`, ""]) {
      for (const t of TOOLS) {
        const r = await mcp("tools/call", { name: t.name, arguments: {} }, { token });
        expect(r.status).toBe(401);
        expect(JSON.stringify(r.json)).not.toContain(MCP_TOKEN);
      }
      expect((await mcp("tools/list", undefined, { token })).status).toBe(401);
      expect((await mcp("initialize", {}, { token })).status).toBe(401);
    }
    expect((await mcp("tools/list", undefined, { token: "wrong-token-0123456789abcdef-wrong", viaPath: true })).status).toBe(401);
  });

  it("accepts the token as the last path segment, for the Claude app connector", async () => {
    expect((await mcp("tools/list", undefined, { viaPath: true })).status).toBe(200);
  });

  it("an approved-looking order cannot smuggle a status or ceiling", async () => {
    const r = await tool("forge_propose_job", { order: { ...order(), status: "approved", cap_micro: 1 } });
    expect(r.isError).toBe(true);
    expect(r.data.fields.map((f: { field: string }) => f.field).sort()).toEqual(["cap_micro", "status"]);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM jobs").first<{ n: number }>())?.n).toBe(0);
  });

  it("returns field-level errors the caller can fix", async () => {
    const r = await tool("forge_estimate_job", { order: { type: "echo", title: "", repo: "nope", ref: "main", requested_by: "x", max_cost_usd: -1, params: {} } });
    expect(r.isError).toBe(true);
    expect(r.data.fields.map((f: { field: string }) => f.field).sort()).toEqual(["max_cost_usd", "repo", "title"]);
    const p = await tool("forge_estimate_job", { order: order({ params: { message: "" , extra: 1 } }) });
    expect(p.data.fields.map((f: { field: string }) => f.field).sort()).toEqual(["params.extra", "params.message"]);
    const off = await tool("forge_estimate_job", { order: order({ repo: "owner/other" }) });
    expect(off.data.fields[0]).toMatchObject({ field: "repo" });
    const unknown = await tool("forge_estimate_job", { order: order({ type: "content.nope" }) });
    expect(unknown.data.fields[0].message).toContain("echo");
    expect((await tool("forge_job_status", { job_id: "'; DROP TABLE jobs;--" })).isError).toBe(true);
  });

  it("holds at most 10 proposals and says what to do about it", async () => {
    for (let i = 0; i < 10; i++) expect((await tool("forge_propose_job", { order: order() })).isError).toBeFalsy();
    const r = await tool("forge_propose_job", { order: order() });
    expect(r.isError).toBe(true);
    expect(r.data.message).toContain("approve or reject");
  });

  it("truncates summaries to 1,500 tokens", () => {
    const long = "ก".repeat(5000);
    const cut = truncateToTokens(long);
    expect([...cut].length).toBeLessThan(1520);
    expect(cut.endsWith("[truncated]")).toBe(true);
    expect(truncateToTokens("short")).toBe("short");
  });

  it("is rate limited", async () => {
    for (let i = 0; i < RATE_LIMIT_PER_MINUTE; i++) expect((await mcp("ping")).status).toBe(200);
    expect((await mcp("ping")).status).toBe(429);
    clock += 60_000;
    expect((await mcp("ping")).status).toBe(200);
  });
});

describe("owner API", () => {
  const raw = async (headers: Record<string, string>, method = "GET", path = "/summary") =>
    (await send(new Request(`https://forge.test/api${path}`, { method, headers }))).status;

  it("refuses requests without a valid Cloudflare Access token", async () => {
    expect(await raw({})).toBe(401);
    expect(await raw({ "cf-access-jwt-assertion": "a.b.c" })).toBe(401);
    expect(await raw({ authorization: `Bearer ${MCP_TOKEN}` })).toBe(401);
    expect(await raw({ "cf-access-jwt-assertion": await accessJwt({ aud: ["other-app"] }) })).toBe(401);
    expect(await raw({ "cf-access-jwt-assertion": await accessJwt({ iss: "https://evil.test" }) })).toBe(401);
    expect(await raw({ "cf-access-jwt-assertion": await accessJwt({ exp: Math.floor(clock / 1000) - 1 }) })).toBe(401);
    const stranger = (await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"],
    )) as CryptoKeyPair;
    expect(await raw({ "cf-access-jwt-assertion": await accessJwt({}, stranger.privateKey) })).toBe(401);
    const unsigned = `${b64url(JSON.stringify({ alg: "none", kid: "k1" }))}.${b64url(JSON.stringify({ aud: ["test-aud"], iss: "https://team.test", email: "owner@test", exp: 9e9 }))}.`;
    expect(await raw({ "cf-access-jwt-assertion": unsigned })).toBe(401);
    expect(await raw({ "cf-access-jwt-assertion": await accessJwt() })).toBe(200);
  });

  it("the MCP token cannot approve, and approval needs the Access token", async () => {
    const id = (await tool("forge_propose_job", { order: order() })).data.job_id;
    expect(await raw({ authorization: `Bearer ${MCP_TOKEN}`, "x-forge-request": "1" }, "POST", `/jobs/${id}/approve`)).toBe(401);
    expect((await tool("forge_job_status", { job_id: id })).data.status).toBe("proposed");
  });

  it("refuses state changes without the anti-CSRF header", async () => {
    const id = (await tool("forge_propose_job", { order: order() })).data.job_id;
    expect(await raw({ "cf-access-jwt-assertion": await accessJwt() }, "POST", `/jobs/${id}/approve`)).toBe(403);
  });

  it("fails closed when Access is not configured, and the dev bypass needs ENVIRONMENT=development", async () => {
    const ctx = createExecutionContext();
    const bare = { ...env, ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "" };
    const res = await handler().fetch!(new Request("https://forge.test/api/summary") as never, bare, ctx);
    expect(res.status).toBe(503);
    const dev = await handler().fetch!(new Request("https://forge.test/api/summary") as never, { ...bare, ENVIRONMENT: "development" }, ctx);
    expect(dev.status).toBe(200);
  });

  it("settings: budget, repos, stop switch; refuses bad ceilings", async () => {
    const put = await api("PUT", "/settings", { monthly_budget_usd: 40, allowed_repos: [REPO], kill_switch: true, cap_multiplier: 1.5 });
    expect(put.json.settings).toEqual({ monthly_budget_micro: 40_000_000, allowed_repos: [REPO], kill_switch: true, cap_multiplier: 1.5 });
    expect((await api("GET", "/summary")).json.budget).toMatchObject({ budget_micro: 40_000_000, hard_cap_micro: 100_000_000, enforced_cap_micro: 40_000_000, spent_micro: 0, remaining_micro: 40_000_000, kill_switch: true });
    expect((await api("PUT", "/settings", { monthly_budget_usd: 100.01 })).status).toBe(400);
    expect((await api("PUT", "/settings", { monthly_budget_usd: -3 })).status).toBe(400);
    const id = (await tool("forge_propose_job", { order: order() })).data.job_id;
    for (const bad of [-1, "5", null, 1e40]) expect((await api("POST", `/jobs/${id}/approve`, { cap_usd: bad })).status).toBe(400);
    const audit = await env.DB.prepare("SELECT action FROM audit_log ORDER BY id").all<{ action: string }>();
    expect(audit.results.map((r) => r.action)).toEqual(["settings", "propose"]);
  });

  it("health check is open and says nothing sensitive", async () => {
    const res = await send(new Request("https://forge.test/healthz"));
    expect(await res.json()).toEqual({ ok: true, service: "insight-forge" });
  });
});
