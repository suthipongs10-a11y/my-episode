/**
 * Screenshots of generated HTML through Cloudflare Browser Run (the BROWSER
 * binding), so a job can show a model what its scene looks like.
 *
 * The binding's quick action is documented to take raw HTML; its return type
 * is not, so every shape it might return is handled. Failures come back as a
 * short reason, never as a thrown error: a missing screenshot degrades a job,
 * it does not fail it.
 */

export const SHOT_WIDTH = 1024;
export const SHOT_HEIGHT = 640;
/** Generated scenes mark themselves ready with this attribute after the first frame. */
export const READY_SELECTOR = "body[data-scene-ready]";

export interface BrowserBinding {
  quickAction(action: "screenshot", options: Record<string, unknown>): Promise<unknown>;
}

export type ShotResult = { ok: true; jpeg: Uint8Array } | { ok: false; reason: string; retry: boolean };

async function bytesOf(value: unknown): Promise<Uint8Array | null> {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value instanceof Response) return value.ok ? new Uint8Array(await value.arrayBuffer()) : null;
  if (value && typeof value === "object") {
    const v = value as { arrayBuffer?: () => Promise<ArrayBuffer>; body?: unknown };
    if (typeof v.arrayBuffer === "function") return new Uint8Array(await v.arrayBuffer());
  }
  return null;
}

const isJpeg = (b: Uint8Array) => b.length > 1000 && b[0] === 0xff && b[1] === 0xd8;

export async function screenshotHtml(browser: BrowserBinding | undefined, html: string): Promise<ShotResult> {
  if (!browser) return { ok: false, reason: "Browser Run is not connected to this Worker", retry: false };
  try {
    const out = await browser.quickAction("screenshot", {
      html,
      viewport: { width: SHOT_WIDTH, height: SHOT_HEIGHT },
      screenshotOptions: { type: "jpeg", quality: 80 },
      gotoOptions: { waitUntil: "networkidle0", timeout: 30_000 },
      waitForSelector: { selector: READY_SELECTOR, timeout: 20_000 },
    });
    const bytes = await bytesOf(out);
    if (!bytes || !isJpeg(bytes)) return { ok: false, reason: "the browser returned no image", retry: false };
    return { ok: true, jpeg: bytes };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // The free plan allows one request every 10 seconds and 10 minutes a day.
    const retry = /429|rate|too many|limit/i.test(message);
    const timeout = /timeout|waitForSelector|selector/i.test(message);
    return {
      ok: false,
      retry,
      reason: retry
        ? "the browser rate limit was reached"
        : timeout
          ? "the scene never finished drawing (it may have crashed, or the cloud browser may lack WebGL)"
          : `screenshot failed: ${message.slice(0, 160)}`,
    };
  }
}

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
