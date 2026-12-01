import type { Caller } from "../core/caller";
import { ForgeError } from "../core/errors";
import { sha256Hex } from "../claude/tokens";
import { TOOLS, type ToolDeps } from "./tools";

/**
 * Remote MCP server over Streamable HTTP, stateless JSON responses.
 *
 * Authentication (SPEC section 4, option B — see docs/CONNECT.md for why):
 * the shared secret MCP_AUTH_TOKEN arrives either as `Authorization: Bearer`
 * (Claude Code) or as the last path segment `/mcp/<token>` (Claude app custom
 * connector). Requests are rate limited per minute.
 */

const SUPPORTED_PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
export const RATE_LIMIT_PER_MINUTE = 60;

interface RpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: Record<string, unknown>;
}

const rpcError = (id: RpcRequest["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const rpcResult = (id: RpcRequest["id"], result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result });

/** Compares two secrets without leaking where they differ. */
async function secretsEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return diff === 0;
}

export async function authenticateMcp(request: Request, expected: string | undefined): Promise<boolean> {
  if (!expected || expected.length < 24) return false; // fail closed when unset or weak
  const auth = request.headers.get("authorization");
  const fromHeader = auth?.startsWith("Bearer ") ? auth.slice(7) : null;
  const segments = new URL(request.url).pathname.split("/").filter(Boolean);
  const fromPath = segments.length === 2 && segments[0] === "mcp" ? (segments[1] as string) : null;
  const presented = fromHeader ?? fromPath;
  return presented !== null && (await secretsEqual(presented, expected));
}

async function withinRateLimit(db: D1Database, bucket: string, now: number): Promise<boolean> {
  const window = Math.floor(now / 60_000) * 60_000;
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT (bucket, window_start) DO UPDATE SET count = count + 1 RETURNING count`,
    )
    .bind(bucket, window)
    .first<{ count: number }>();
  if (row && row.count === 1) await db.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(window - 3_600_000).run();
  return (row?.count ?? 1) <= RATE_LIMIT_PER_MINUTE;
}

async function dispatch(msg: RpcRequest, deps: ToolDeps, caller: Caller): Promise<unknown | null> {
  if (typeof msg !== "object" || msg === null) return rpcError(null, -32600, "invalid JSON-RPC request");
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return rpcError(msg.id, -32600, "invalid JSON-RPC request");
  const isNotification = msg.id === undefined;
  switch (msg.method) {
    case "initialize": {
      const asked = msg.params?.protocolVersion;
      return rpcResult(msg.id, {
        protocolVersion: typeof asked === "string" && SUPPORTED_PROTOCOLS.includes(asked) ? asked : SUPPORTED_PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "insight-forge", version: "0.1.0" },
        instructions:
          "Forge runs batch jobs for game development. Estimate, then propose; the owner approves in the Forge app. No tool can approve a job.",
      });
    }
    case "ping":
      return rpcResult(msg.id, {});
    case "tools/list":
      return rpcResult(msg.id, {
        tools: TOOLS.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, annotations })),
      });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return rpcError(msg.id, -32602, `unknown tool: ${String(msg.params?.name)}`);
      const args = msg.params?.arguments;
      try {
        const out = await tool.run(typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {}, deps, caller);
        return rpcResult(msg.id, { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out });
      } catch (e) {
        // Tool failures are results the model can read and correct, not protocol errors.
        const body =
          e instanceof ForgeError
            ? { error: e.code, message: e.message, ...(e.details ? { fields: e.details } : {}) }
            : { error: "internal", message: "Forge hit an internal error; try again or tell the owner." };
        if (!(e instanceof ForgeError)) console.error("mcp tool failed", tool.name, e instanceof Error ? e.name : "error");
        return rpcResult(msg.id, { content: [{ type: "text", text: JSON.stringify(body) }], isError: true });
      }
    }
    default:
      return isNotification ? null : rpcError(msg.id, -32601, `method not found: ${msg.method}`);
  }
}

export async function handleMcp(request: Request, deps: ToolDeps & { authToken: string | undefined }): Promise<Response> {
  if (!(await authenticateMcp(request, deps.authToken))) {
    return Response.json(rpcError(null, -32001, "unauthorized"), { status: 401, headers: { "www-authenticate": "Bearer" } });
  }
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } });
  if (!(await withinRateLimit(deps.db, "mcp", deps.now()))) {
    return Response.json(rpcError(null, -32002, "rate limit exceeded; retry in a minute"), { status: 429, headers: { "retry-after": "60" } });
  }
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json(rpcError(null, -32700, "parse error"), { status: 400 });
  }
  const caller: Caller = { kind: "mcp", client: "claude" };
  if (Array.isArray(payload)) {
    const replies = (await Promise.all(payload.slice(0, 20).map((m) => dispatch(m as RpcRequest, deps, caller)))).filter((r) => r !== null);
    return replies.length > 0 ? Response.json(replies) : new Response(null, { status: 202 });
  }
  const reply = await dispatch(payload as RpcRequest, deps, caller);
  return reply === null ? new Response(null, { status: 202 }) : Response.json(reply);
}
