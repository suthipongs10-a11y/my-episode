import type { Caller } from "../core/caller";
import { ForgeError } from "../core/errors";
import type { Env } from "../env";

/**
 * Owner authentication. This is the only module that builds an `owner` caller.
 *
 * Production: the request must carry a Cloudflare Access JWT, verified here
 * against the team's public keys, audience and issuer — the Worker does not
 * trust that Access is in front of it. Fails closed when Access is not
 * configured. Local development only: ENVIRONMENT=development in .dev.vars.
 */

interface Jwk extends JsonWebKey {
  kid?: string;
}

let jwksCache: { domain: string; keys: Jwk[]; at: number } | null = null;
const JWKS_TTL_MS = 10 * 60 * 1000;

const denied = (why: string) => new ForgeError("unauthorized", `owner authentication failed: ${why}`, 401);

function decodePart<T>(part: string): T {
  const bin = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))) as T;
}

async function loadKeys(domain: string, fetchImpl: typeof fetch, now: number, force = false): Promise<Jwk[]> {
  if (!force && jwksCache && jwksCache.domain === domain && now - jwksCache.at < JWKS_TTL_MS) return jwksCache.keys;
  const res = await fetchImpl(`https://${domain}/cdn-cgi/access/certs`);
  if (!res.ok) throw denied("could not load Access keys");
  const body = (await res.json()) as { keys?: Jwk[] };
  jwksCache = { domain, keys: body.keys ?? [], at: now };
  return jwksCache.keys;
}

export async function authenticateOwner(request: Request, env: Env, fetchImpl: typeof fetch, now: number): Promise<Caller> {
  if (env.ENVIRONMENT === "development") return { kind: "owner", email: "dev@localhost" };

  const domain = env.ACCESS_TEAM_DOMAIN;
  const aud = env.ACCESS_AUD;
  if (!domain || !aud || !/^[a-z0-9.-]+$/i.test(domain)) throw new ForgeError("not_configured", "Cloudflare Access is not configured on the Worker", 503);

  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) throw denied("no Access token");
  const parts = token.split(".");
  if (parts.length !== 3) throw denied("malformed token");
  const [h, p, s] = parts as [string, string, string];

  let header: { alg?: string; kid?: string };
  let claims: { aud?: string | string[]; iss?: string; exp?: number; nbf?: number; email?: string };
  let signature: Uint8Array;
  try {
    header = decodePart(h);
    claims = decodePart(p);
    signature = Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  } catch {
    throw denied("malformed token");
  }
  if (header.alg !== "RS256" || !header.kid) throw denied("unsupported token");

  let jwk = (await loadKeys(domain, fetchImpl, now)).find((k) => k.kid === header.kid);
  if (!jwk) jwk = (await loadKeys(domain, fetchImpl, now, true)).find((k) => k.kid === header.kid);
  if (!jwk) throw denied("unknown signing key");

  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw denied("bad signature");

  const seconds = Math.floor(now / 1000);
  const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!auds.includes(aud)) throw denied("wrong audience");
  if (claims.iss !== `https://${domain}`) throw denied("wrong issuer");
  if (typeof claims.exp !== "number" || claims.exp <= seconds) throw denied("token expired");
  if (typeof claims.nbf === "number" && claims.nbf > seconds + 60) throw denied("token not yet valid");
  if (typeof claims.email !== "string" || claims.email === "") throw denied("token has no email");
  return { kind: "owner", email: claims.email };
}

/** For tests. */
export function resetAccessKeyCache(): void {
  jwksCache = null;
}
