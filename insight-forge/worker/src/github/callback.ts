import { ForgeError } from "../core/errors";

/**
 * Signed callbacks from GitHub Actions. The sender computes
 *   HMAC-SHA256(secret, `${timestamp}.${rawBody}`)
 * and sends `x-forge-timestamp` and `x-forge-signature: sha256=<hex>`.
 */
export const CALLBACK_MAX_SKEW_MS = 5 * 60 * 1000;

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) return null;
  return Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
}

export async function signCallback(secret: string, timestamp: number, rawBody: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${timestamp}.${rawBody}`));
  return `sha256=${[...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export async function verifyCallback(secret: string | undefined, headers: Headers, rawBody: string, now: number): Promise<void> {
  const denied = new ForgeError("unauthorized", "invalid callback signature", 401);
  if (!secret || secret.length < 16) throw new ForgeError("not_configured", "GITHUB_CALLBACK_SECRET is not set on the Worker", 503);
  const timestamp = Number(headers.get("x-forge-timestamp"));
  const signature = headers.get("x-forge-signature") ?? "";
  if (!Number.isSafeInteger(timestamp) || Math.abs(now - timestamp) > CALLBACK_MAX_SKEW_MS) throw denied;
  const sig = signature.startsWith("sha256=") ? hexToBytes(signature.slice(7)) : null;
  if (!sig) throw denied;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  if (!(await crypto.subtle.verify("HMAC", key, sig, enc.encode(`${timestamp}.${rawBody}`)))) throw denied;
}
