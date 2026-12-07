import { env } from "cloudflare:test";
import type { Caller } from "../src/core/caller";
import type { Pricing } from "../src/core/estimator";
import { approve, markRunning, propose, type JobRow } from "../src/core/jobs";
import type { JobOrder } from "../src/core/registry";

export const OWNER: Caller = { kind: "owner", email: "owner@test" };
export const MCP: Caller = { kind: "mcp", client: "claude" };
export const SYSTEM: Caller = { kind: "system", component: "test" };
export const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);
export const REPO = "owner/wuxia-game";

/** Round numbers chosen so expected costs can be worked out by hand. */
export const PRICING: Pricing = {
  updated_at: "2026-12-01",
  currency: "USD",
  batch_discount_multiplier: 0.5,
  web_search_per_1k_usd: 10,
  models: {
    haiku: { api_id: "claude-haiku-5-5", input_per_mtok: 1, output_per_mtok: 5, cache_write_per_mtok: 2, cache_read_per_mtok: 0.1, web_search_tool: "web_search_20250305" },
    sonnet: { api_id: "claude-sonnet-5-5", input_per_mtok: 3, output_per_mtok: 15, cache_write_per_mtok: 6, cache_read_per_mtok: 0.3, web_search_tool: "web_search_20260209" },
  },
};

export function order(overrides: Partial<JobOrder> = {}): JobOrder {
  return {
    type: "echo",
    title: "ทดสอบ echo",
    repo: REPO,
    ref: "main",
    requested_by: "claude-code",
    max_cost_usd: 1,
    params: { message: "สวัสดี" },
    ...overrides,
  };
}

export async function proposed(capMicro = 1_000_000, now = T0): Promise<JobRow> {
  return propose(
    env.DB,
    {
      order: order(),
      estimate: { requests: 0, input_tokens: 0, output_tokens: 0, models: [], min_micro: 0, max_micro: 0 },
      requestedCapMicro: capMicro,
      defaultCapMicro: capMicro,
    },
    MCP,
    now,
  );
}

export async function running(capMicro = 1_000_000): Promise<JobRow> {
  const job = await proposed(capMicro);
  await approve(env.DB, job.id, OWNER, T0);
  return markRunning(env.DB, job.id, T0);
}

export async function allowRepo(repo = REPO): Promise<void> {
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('allowed_repos', ?, ?)")
    .bind(JSON.stringify([repo]), T0)
    .run();
}

export interface FakeCall {
  url: string;
  method: string;
  headers: Headers;
  body: unknown;
}

/** A fetch stand-in that records calls and answers from a handler. No network. */
export function fakeFetch(handler: (call: FakeCall) => Response | Promise<Response>): { fetch: typeof fetch; calls: FakeCall[] } {
  const calls: FakeCall[] = [];
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = new Request(input as RequestInfo, init);
    const text = await req.text();
    const call: FakeCall = { url: req.url, method: req.method, headers: req.headers, body: text ? JSON.parse(text) : undefined };
    calls.push(call);
    return handler(call);
  };
  return { fetch: impl as typeof fetch, calls };
}

export function claudeMessage(usage: { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number }, model = "claude-haiku-5-5"): Response {
  return Response.json({
    id: "msg_test",
    type: "message",
    role: "assistant",
    model,
    content: [{ type: "text", text: "ok" }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...usage },
  });
}
