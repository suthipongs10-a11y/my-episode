import { ForgeError, invalid } from "../core/errors";

/**
 * Fetches public web pages for job types that read a site the owner names
 * (an SEO audit). Job orders can come from MCP callers, so the URL is
 * untrusted: only http(s) on default ports, only DNS names (no IP literals,
 * no localhost or internal suffixes), redirects followed by hand and checked
 * again at every hop, bodies cut at a byte limit, every request timed out.
 * No cookies or credentials are ever sent.
 */

export interface WebPage {
  url: string;
  /** The URL after redirects. */
  final_url: string;
  status: number;
  /** Each hop: status and the URL it pointed to. */
  redirects: { status: number; to: string }[];
  headers: Record<string, string>;
  /** Decoded text when the type is text-like; "" otherwise. */
  text: string;
  bytes: number;
  truncated: boolean;
  ms: number;
}

export interface WebFetchOptions {
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  /** Only follow redirects that stay on these hosts (lowercase). */
  sameHosts?: string[];
  accept?: string;
}

const BLOCKED_SUFFIXES = [".local", ".localhost", ".internal", ".lan", ".home", ".corp", ".intranet", ".arpa", ".test", ".invalid", ".example"];
const USER_AGENT = "InsightForgeAudit/1.0 (+site audit requested by the site's owner)";

/** Parses and checks a URL a job may fetch; throws invalid with a reason. */
export function checkPublicUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw invalid(`not a URL: ${raw.slice(0, 200)}`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw invalid("only http and https URLs can be fetched");
  if (u.username || u.password) throw invalid("URLs with a user name or password cannot be fetched");
  if (u.port !== "") throw invalid("only the default port can be fetched");
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (host.includes(":") || /^[\d.]+$/.test(host) || /^0x/i.test(host)) throw invalid("IP addresses cannot be fetched; use the site's domain name");
  if (!host.includes(".") || host === "localhost" || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) throw invalid(`"${host}" is not a public domain name`);
  if (!/^[a-z0-9.-]+$/.test(host) || host.length > 253) throw invalid(`"${host}" is not a valid domain name (use punycode for non-ASCII domains)`);
  u.hash = "";
  return u;
}

const TEXT_TYPE = /^(text\/|application\/(xhtml\+xml|xml|rss\+xml|atom\+xml|json|ld\+json))/i;

export class WebFetcher {
  constructor(private readonly fetchImpl: typeof fetch) {}

  async get(raw: string, opts: WebFetchOptions = {}): Promise<WebPage> {
    const maxBytes = opts.maxBytes ?? 2_000_000;
    const timeoutMs = opts.timeoutMs ?? 15_000;
    const maxRedirects = opts.maxRedirects ?? 5;
    const started = Date.now();
    let url = checkPublicUrl(raw);
    const redirects: { status: number; to: string }[] = [];

    for (let hop = 0; ; hop++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let res: Response;
      try {
        res = await this.fetchImpl(url.toString(), {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: { "user-agent": USER_AGENT, accept: opts.accept ?? "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5" },
        });
      } catch (e) {
        clearTimeout(timer);
        throw new ForgeError("fetch_failed", controller.signal.aborted ? `timed out after ${timeoutMs} ms: ${url}` : `could not connect: ${url}`, 502);
      }

      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        clearTimeout(timer);
        await res.body?.cancel();
        if (hop >= maxRedirects) throw new ForgeError("fetch_failed", `more than ${maxRedirects} redirects from ${raw}`, 502);
        const next = checkPublicUrl(new URL(res.headers.get("location")!, url).toString());
        redirects.push({ status: res.status, to: next.toString() });
        if (opts.sameHosts && !opts.sameHosts.includes(next.hostname.toLowerCase())) {
          return { url: raw, final_url: next.toString(), status: res.status, redirects, headers: {}, text: "", bytes: 0, truncated: false, ms: Date.now() - started };
        }
        url = next;
        continue;
      }

      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        if (k !== "set-cookie") headers[k] = v.slice(0, 1000);
      });
      const type = res.headers.get("content-type") ?? "";
      let bytes = 0;
      let truncated = false;
      let text = "";
      try {
        if (res.body) {
          const reader = res.body.getReader();
          const chunks: Uint8Array[] = [];
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            const room = maxBytes - bytes;
            if (value.byteLength > room) {
              chunks.push(value.subarray(0, room));
              bytes += room;
              truncated = true;
              await reader.cancel();
              break;
            }
            chunks.push(value);
            bytes += value.byteLength;
          }
          if (TEXT_TYPE.test(type) || type === "") {
            const all = new Uint8Array(bytes);
            let at = 0;
            for (const c of chunks) {
              all.set(c, at);
              at += c.byteLength;
            }
            const charset = /charset=([\w-]+)/i.exec(type)?.[1];
            try {
              text = new TextDecoder(charset ?? "utf-8").decode(all);
            } catch {
              text = new TextDecoder("utf-8").decode(all);
            }
          }
        }
      } catch {
        truncated = true;
      } finally {
        clearTimeout(timer);
      }
      return { url: raw, final_url: url.toString(), status: res.status, redirects, headers, text, bytes, truncated, ms: Date.now() - started };
    }
  }
}
