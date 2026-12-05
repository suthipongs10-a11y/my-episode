// The bridge from a Cloudflare Pages Function to server/api.ts. The database
// comes only from the binding named DB, set on the Pages project; nothing
// about the account, the database or the host is written in the code.
import { type Deps, handle, type Route } from "./api";
import { serverGameData } from "./data";
import { type D1Database, d1Store } from "./store";

export interface Env {
  DB?: D1Database;
}

export interface PagesContext {
  request: Request;
  env: Env;
}

function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}

/** Answers `route` for a Pages Function. 503 `not_configured` when the DB binding is missing. */
export async function pagesHandle(route: Route, ctx: PagesContext): Promise<Response> {
  const db = ctx.env.DB;
  if (!db) {
    return new Response(JSON.stringify({ ok: false, code: "not_configured" }), {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }
  const deps: Deps = { store: d1Store(db), data: serverGameData, now: () => Date.now(), randomBytes };
  return handle(route, ctx.request, deps);
}
