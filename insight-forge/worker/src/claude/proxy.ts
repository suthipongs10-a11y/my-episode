import Anthropic from "@anthropic-ai/sdk";
import { ForgeError } from "../core/errors";
import type { ClaudeGateway } from "./client";
import { verifyJobToken } from "./tokens";

/**
 * POST /proxy/messages (also /proxy/v1/messages, so an Anthropic SDK pointed at
 * `<worker>/proxy` with the job token as its API key works unchanged).
 * The caller holds a per-job token, never the API key.
 */

function errorResponse(status: number, type: string, message: string): Response {
  return Response.json({ type: "error", error: { type, message } }, { status });
}

export async function handleProxy(
  request: Request,
  deps: { db: D1Database; gateway: ClaudeGateway; signingKey: string | undefined; now: () => number },
): Promise<Response> {
  if (request.method !== "POST") return errorResponse(405, "invalid_request_error", "POST only");
  const auth = request.headers.get("authorization");
  const token = request.headers.get("x-api-key") ?? (auth?.startsWith("Bearer ") ? auth.slice(7) : null);
  try {
    if (!token) throw new ForgeError("unauthorized", "missing job token", 401);
    const { jobId, scope } = await verifyJobToken(deps.db, deps.signingKey, token, deps.now());
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ForgeError("invalid", "body must be JSON", 400);
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new ForgeError("invalid", "body must be a JSON object", 400);
    const message = await deps.gateway.messages(jobId, body as Record<string, unknown>, {
      models: scope.models,
      maxTokens: scope.max_tokens,
    });
    return Response.json(message);
  } catch (e) {
    if (e instanceof ForgeError) {
      const type = e.httpStatus === 401 ? "authentication_error" : e.httpStatus === 403 ? "permission_error" : e.httpStatus === 402 ? "billing_error" : e.httpStatus === 429 ? "rate_limit_error" : "invalid_request_error";
      return errorResponse(e.httpStatus, type, e.message);
    }
    // Upstream errors: pass on status and type, never headers or the key.
    if (e instanceof Anthropic.APIConnectionError) return errorResponse(502, "api_error", "could not reach the Claude API");
    if (e instanceof Anthropic.APIError) {
      return errorResponse(typeof e.status === "number" ? e.status : 502, e.type ?? "api_error", "the Claude API rejected the request");
    }
    return errorResponse(500, "api_error", "internal error");
  }
}
