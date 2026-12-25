import { authenticateOwner } from "./api/auth";
import { handleApi } from "./api/routes";
import { handleProxy } from "./claude/proxy";
import { buildServices, type Overrides } from "./context";
import { parseHardCapMicro } from "./core/budget";
import { ForgeError } from "./core/errors";
import { parseCreditCap } from "./meshy/client";
import { deliverCallback, startJob, tick } from "./core/runner";
import type { Env } from "./env";
import { verifyCallback } from "./github/callback";
import { handleMcp } from "./mcp/server";
import { prepareScheduledOrder, preparePlan, PREVIOUS_REPORT_BYTES } from "./planner";
import { runDueSchedules, type SchedulerDeps } from "./core/schedules";
import { notifyProposed, notifyStatus, rememberOrigin } from "./notify/email";

function errorResponse(e: unknown): Response {
  if (e instanceof ForgeError) {
    return Response.json({ error: e.code, message: e.message, ...(e.details ? { fields: e.details } : {}) }, { status: e.httpStatus });
  }
  // Log the kind of failure only; messages can carry request data.
  console.error("unhandled", e instanceof Error ? e.name : typeof e);
  return Response.json({ error: "internal", message: "internal error" }, { status: 500 });
}

function schedulerDeps(svc: ReturnType<typeof buildServices>): SchedulerDeps {
  return { db: svc.db, registry: svc.registry, pricing: svc.pricing, now: svc.now, prepareOrder: prepareScheduledOrder };
}

export function createHandler(overrides: Overrides = {}): ExportedHandler<Env> {
  return {
    async fetch(request, env, ctx): Promise<Response> {
      const origin = env.PWA_ORIGIN || new URL(request.url).origin;
      const svc = buildServices(env, overrides, origin);
      const path = new URL(request.url).pathname;
      try {
        if (path === "/healthz") return Response.json({ ok: true, service: "insight-forge" });

        if (path === "/mcp" || path.startsWith("/mcp/")) {
          return await handleMcp(request, {
            db: svc.db,
            registry: svc.registry,
            pricing: svc.pricing,
            pwaOrigin: origin,
            results: env.RESULTS,
            onProposed: async (job) => {
              await rememberOrigin(svc.db, origin, svc.now());
              await notifyProposed(env, job, origin);
            },
            now: svc.now,
            makeContext: svc.makeContext,
            authToken: env.MCP_AUTH_TOKEN,
          });
        }

        if (path === "/proxy/messages" || path === "/proxy/v1/messages") {
          return await handleProxy(request, { db: svc.db, gateway: svc.gateway, signingKey: env.JOB_TOKEN_SIGNING_KEY, now: svc.now });
        }

        const callback = /^\/callback\/github\/([^/]+)$/.exec(path);
        if (callback && request.method === "POST") {
          const raw = await request.text();
          await verifyCallback(env.GITHUB_CALLBACK_SECRET, request.headers, raw, svc.now());
          await deliverCallback(svc.runner, callback[1] as string, JSON.parse(raw) as unknown);
          return Response.json({ ok: true });
        }

        if (path.startsWith("/api/")) {
          const owner = await authenticateOwner(request, env, svc.fetch, svc.now());
          return await handleApi(request, path.slice(4), owner, {
            db: svc.db,
            registry: svc.registry,
            pricing: svc.pricing,
            monthlyHardCapMicro: parseHardCapMicro(env.MONTHLY_HARD_CAP_USD),
            results: env.RESULTS,
            notifyStatus: () => notifyStatus(env),
            now: svc.now,
            startInBackground: (jobId) => ctx.waitUntil(startJob(svc.runner, jobId).catch(() => undefined)),
            preparePlan: (text) => preparePlan(svc, text),
            scheduler: schedulerDeps(svc),
            previousReportBytes: PREVIOUS_REPORT_BYTES,
            sprites: {
              catalog: () => svc.meshy.catalog(),
              library: () => svc.meshy.library(),
              monthSpent: () => svc.meshy.monthSpent(),
              monthlyCap: parseCreditCap(env.MESHY_MONTHLY_CREDIT_CAP),
            },
            media: {
              usage: async () => {
                const [meshy, gemini, cartesia] = await Promise.all([svc.meshy.monthSpent(), svc.gemini.ledger.monthSpent(), svc.cartesia.ledger.monthSpent()]);
                return [
                  { service: "meshy", unit: "credits" as const, spent: meshy, cap: parseCreditCap(env.MESHY_MONTHLY_CREDIT_CAP) },
                  { service: "gemini", unit: "usd_micro" as const, spent: gemini, cap: svc.gemini.ledger.cap },
                  { service: "cartesia", unit: "credits" as const, spent: cartesia, cap: svc.cartesia.ledger.cap },
                ];
              },
              voices: (language) => svc.cartesia.voices(language),
            },
          });
        }

        return Response.json({ error: "not_found", message: "not found" }, { status: 404 });
      } catch (e) {
        return errorResponse(e);
      }
    },

    async scheduled(_controller, env, ctx): Promise<void> {
      const svc = buildServices(env, overrides);
      ctx.waitUntil(
        runDueSchedules(schedulerDeps(svc))
          .catch((e: unknown) => console.error("schedules failed", e instanceof Error ? e.name : "error"))
          .then(() => tick(svc.runner))
          .then(() => svc.batches.settleOrphans())
          .then(() => undefined),
      );
    },
  };
}

export default createHandler();
