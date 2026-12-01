import { ForgeError } from "../core/errors";

/**
 * Per-job proxy tokens (SPEC section 8). A token is bound to one job, expires
 * in at most three hours, is HMAC-signed, and is stored only as a SHA-256 hash
 * so it can be revoked. Spend is bounded by the job's ceiling in the gateway.
 */

export const JOB_TOKEN_TTL_MS = 3 * 60 * 60 * 1000;
const PREFIX = "fjt_";

export interface TokenScope {
  models: string[];
  max_tokens: number;
}

interface Payload extends TokenScope {
  jti: string;
  job: string;
  exp: number;
}

const enc = new TextEncoder();

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of u8) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacKey(secret: string | undefined): Promise<CryptoKey> {
  if (!secret || secret.length < 16) throw new ForgeError("not_configured", "JOB_TOKEN_SIGNING_KEY is not set on the Worker", 503);
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

const denied = () => new ForgeError("unauthorized", "invalid or expired job token", 401);

export async function issueJobToken(
  db: D1Database,
  signingKey: string | undefined,
  jobId: string,
  scope: TokenScope,
  now: number,
  ttlMs = JOB_TOKEN_TTL_MS,
): Promise<string> {
  const key = await hmacKey(signingKey);
  const payload: Payload = {
    jti: b64url(crypto.getRandomValues(new Uint8Array(16))),
    job: jobId,
    exp: now + Math.min(ttlMs, JOB_TOKEN_TTL_MS),
    models: scope.models,
    max_tokens: scope.max_tokens,
  };
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = b64url(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  const token = `${PREFIX}${body}.${sig}`;
  await db
    .prepare("INSERT INTO job_tokens (token_hash, job_id, scope_json, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
    .bind(await sha256Hex(token), jobId, JSON.stringify(scope), now, payload.exp)
    .run();
  return token;
}

/** Verifies signature, expiry and revocation. Every failure looks the same to the caller. */
export async function verifyJobToken(
  db: D1Database,
  signingKey: string | undefined,
  token: string,
  now: number,
): Promise<{ jobId: string; scope: TokenScope }> {
  const key = await hmacKey(signingKey);
  if (!token.startsWith(PREFIX)) throw denied();
  const [body, sig, ...rest] = token.slice(PREFIX.length).split(".");
  if (!body || !sig || rest.length > 0) throw denied();
  let payload: Payload;
  try {
    if (!(await crypto.subtle.verify("HMAC", key, unb64url(sig), enc.encode(body)))) throw denied();
    payload = JSON.parse(new TextDecoder().decode(unb64url(body))) as Payload;
  } catch {
    throw denied();
  }
  if (typeof payload.exp !== "number" || payload.exp <= now) throw denied();
  const row = await db
    .prepare("SELECT job_id, expires_at, revoked_at FROM job_tokens WHERE token_hash = ?")
    .bind(await sha256Hex(token))
    .first<{ job_id: string; expires_at: number; revoked_at: number | null }>();
  if (!row || row.revoked_at !== null || row.expires_at <= now || row.job_id !== payload.job) throw denied();
  return { jobId: row.job_id, scope: { models: payload.models, max_tokens: payload.max_tokens } };
}

export async function revokeJobTokens(db: D1Database, jobId: string, now: number): Promise<void> {
  await db.prepare("UPDATE job_tokens SET revoked_at = ? WHERE job_id = ? AND revoked_at IS NULL").bind(now, jobId).run();
}
