import type { WebFetchOptions, WebPage } from "../../web/fetcher";
import { parseHtml, type PageFacts } from "./html";

/**
 * The crawl: robots.txt, sitemaps, then pages breadth-first, same site only.
 * Everything here is deterministic and costs no Claude money. The whole state
 * lives in one R2 object between ticks; the job's own state keeps only a cursor.
 */

export type Web = { get(url: string, opts?: WebFetchOptions): Promise<WebPage> };

export interface RobotsInfo {
  found: boolean;
  status: number;
  sitemaps: string[];
  allow: string[];
  disallow: string[];
  blocks_all: boolean;
  /**
   * robots.txt answered 5xx or could not be fetched at all. RFC 9309 asks a
   * crawler to treat that as a complete disallow, so the record holds
   * found: true with "Disallow: /" and the crawl goes no further.
   */
  unreadable?: boolean;
}

export interface SitemapFile {
  url: string;
  status: number;
  kind: "urlset" | "index" | "error";
  urls: number;
  note?: string;
}

export interface Resp {
  status: number;
  ct?: string;
  /** Where a redirect that left the site (or a duplicate page) pointed. */
  to?: string;
  chain?: { status: number; to: string }[];
  error?: string;
}

export interface CrawlState {
  version: 1;
  start_url: string;
  site_host: string;
  hosts: string[];
  max_pages: number;
  stage: "init" | "robots" | "sitemap" | "pages" | "done";
  robots: RobotsInfo | null;
  sitemap: { files: SitemapFile[]; urls: string[]; pending: string[]; truncated: boolean; ignored_offsite: number };
  queue: { u: string; d: number }[];
  seen: string[];
  pages: PageFacts[];
  responses: Record<string, Resp>;
  skipped_by_robots: string[];
  fetches: number;
  notes: string[];
}

export interface Budget {
  /** Fetches this tick may still start. */
  fetches: number;
  /** Date.now() after which no new work starts. */
  deadline: number;
}

export const PAGE_BYTES = 1_500_000;
export const PAGE_TIMEOUT_MS = 15_000;
export const SITEMAP_BYTES = 3_000_000;
export const ROBOTS_BYTES = 500_000;
export const MAX_SITEMAP_FILES = 5;
export const MAX_SITEMAP_URLS = 5000;
export const CONCURRENCY = 3;
export const MAX_SEEN = 4000;
/**
 * Longer same-site URLs are counted as links but never queued or kept. With
 * the per-page link cap this bounds crawl.json (read and written whole every
 * tick) to a few MB even for a hostile site, far inside the Worker's 128 MB.
 */
export const MAX_URL_CHARS = 300;
const ROBOTS_TOKEN = "insightforgeaudit";
const TRACKING = /^(utm_|fbclid$|gclid$|msclkid$|yclid$|mc_cid$|mc_eid$|igshid$)/i;
const NON_HTML_EXT = /\.(pdf|jpe?g|png|gif|webp|avif|svg|ico|bmp|css|js|mjs|json|xml|txt|zip|gz|rar|7z|tar|mp3|mp4|webm|mov|avi|woff2?|ttf|otf|eot|doc|docx|xls|xlsx|ppt|pptx|csv|apk|exe|dmg)$/i;

/** Parses, drops the fragment and tracking parameters; nothing else is changed. Null for non-http(s) or broken URLs. */
export function normalizeUrl(raw: string, base?: string): string | null {
  const t = raw.trim();
  if (t === "" || t.startsWith("#")) return null;
  let u: URL;
  try {
    u = new URL(t, base);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  u.hash = "";
  const drop = [...u.searchParams.keys()].filter((k) => TRACKING.test(k));
  if (drop.length > 0) for (const k of drop) u.searchParams.delete(k);
  return u.toString();
}

/** www. and non-www. of one site count as the same site. */
export function siteHosts(host: string): string[] {
  const h = host.toLowerCase();
  return h.startsWith("www.") ? [h, h.slice(4)] : [h, `www.${h}`];
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** Maps a same-site URL onto the canonical host; null when the URL is on another site. */
function toSite(url: string, st: Pick<CrawlState, "hosts" | "site_host">): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!st.hosts.includes(u.hostname.toLowerCase())) return null;
  u.hostname = st.site_host;
  return u.toString();
}

// ---------- robots.txt ----------

interface Rule {
  type: "allow" | "disallow";
  path: string;
}

export function parseRobots(text: string): { groups: { agents: string[]; rules: Rule[] }[]; sitemaps: string[] } {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  const sitemaps: string[] = [];
  let group: { agents: string[]; rules: Rule[] } | null = null;
  let open = false;
  for (const raw of text.split(/\r?\n/).slice(0, 5000)) {
    const line = raw.replace(/#.*$/, "").trim();
    const at = line.indexOf(":");
    if (at < 1) continue;
    const key = line.slice(0, at).trim().toLowerCase();
    const value = line.slice(at + 1).trim();
    if (key === "user-agent") {
      if (!group || !open) {
        group = { agents: [], rules: [] };
        groups.push(group);
      }
      open = true;
      group.agents.push(value.toLowerCase());
    } else if (key === "allow" || key === "disallow") {
      open = false;
      if (group && value !== "") group.rules.push({ type: key, path: value.slice(0, 500) });
    } else if (key === "sitemap") {
      if (/^https?:\/\//i.test(value) && sitemaps.length < 20) sitemaps.push(value.slice(0, 500));
    }
  }
  return { groups, sitemaps };
}

/** The rules for our crawler: groups naming it, else the * groups. */
export function robotsFor(parsed: ReturnType<typeof parseRobots>): Rule[] {
  const named = parsed.groups.filter((g) => g.agents.some((a) => a !== "*" && a !== "" && ROBOTS_TOKEN.includes(a)));
  const chosen = named.length > 0 ? named : parsed.groups.filter((g) => g.agents.includes("*"));
  return chosen.flatMap((g) => g.rules);
}

/**
 * A robots.txt rule ready to match: its literal pieces between '*', and
 * whether a trailing '$' anchors it at the end. Rules come from the audited
 * site, so they are never turned into a regular expression: a rule such as
 * "/*a*a*a*a*a*a*a*a*b" makes a backtracking regex take minutes on one URL.
 */
interface CompiledRule {
  type: "allow" | "disallow";
  /** The rule's length as written, for "longest rule wins". */
  len: number;
  segs: string[];
  anchored: boolean;
}

function compileRule(r: Rule): CompiledRule {
  const anchored = r.path.endsWith("$");
  const body = anchored ? r.path.slice(0, -1) : r.path;
  return { type: r.type, len: r.path.length, segs: body.split("*"), anchored };
}

/**
 * Whether a compiled rule matches the path. Each literal piece is found once,
 * leftmost first, with indexOf: for '*'-only wildcards the leftmost match of
 * each piece is always a safe choice, so nothing is ever retried and the work
 * is one forward scan of the path per piece.
 */
function ruleMatches(c: CompiledRule, path: string): boolean {
  const { segs, anchored } = c;
  const first = segs[0]!;
  if (segs.length === 1) return anchored ? path === first : path.startsWith(first);
  if (!path.startsWith(first)) return false;
  let pos = first.length;
  for (let i = 1; i < segs.length - 1; i++) {
    const seg = segs[i]!;
    if (seg === "") continue;
    const at = path.indexOf(seg, pos);
    if (at < 0) return false;
    pos = at + seg.length;
  }
  const last = segs[segs.length - 1]!;
  if (anchored) return path.length - last.length >= pos && path.endsWith(last);
  return last === "" || path.indexOf(last, pos) >= 0;
}

/** Whether one robots.txt path pattern ('*' wildcards, '$' end anchor) matches a path and query. */
export function robotsPatternMatches(pattern: string, pathAndQuery: string): boolean {
  return ruleMatches(compileRule({ type: "disallow", path: pattern }), pathAndQuery);
}

function allowsCompiled(rules: CompiledRule[], pathAndQuery: string): boolean {
  let best: CompiledRule | null = null;
  for (const r of rules) {
    if (!ruleMatches(r, pathAndQuery)) continue;
    if (!best || r.len > best.len || (r.len === best.len && r.type === "allow")) best = r;
  }
  return best === null || best.type === "allow";
}

/** Longest matching rule wins; Allow wins a tie; no match means allowed. */
export function robotsAllows(rules: Rule[], pathAndQuery: string): boolean {
  return allowsCompiled(rules.map(compileRule), pathAndQuery);
}

const pathOf = (url: string): string => {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return "/";
  }
};

/** Rules compiled once per robots record, not once per queued URL. */
const compiled = new WeakMap<RobotsInfo, CompiledRule[]>();

function allowed(st: CrawlState, url: string): boolean {
  const robots = st.robots;
  if (!robots?.found) return true;
  let rules = compiled.get(robots);
  if (!rules) {
    rules = [...robots.disallow.map((path) => ({ type: "disallow" as const, path })), ...robots.allow.map((path) => ({ type: "allow" as const, path }))].map(compileRule);
    compiled.set(robots, rules);
  }
  return allowsCompiled(rules, pathOf(url));
}

// ---------- sitemaps ----------

const decodeXml = (s: string) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/<!\[CDATA\[(.*?)\]\]>/g, "$1");

export function parseSitemap(xml: string): { kind: "urlset" | "index" | "error"; locs: string[] } {
  const kind = /<sitemapindex[\s>]/i.test(xml) ? "index" : /<urlset[\s>]/i.test(xml) ? "urlset" : "error";
  if (kind === "error") return { kind, locs: [] };
  const locs: string[] = [];
  const re = /<loc>\s*([^<]*?)\s*<\/loc>|<loc>\s*(<!\[CDATA\[[\s\S]*?\]\]>)\s*<\/loc>/gi;
  for (let m = re.exec(xml); m && locs.length < MAX_SITEMAP_URLS + 50; m = re.exec(xml)) locs.push(decodeXml(m[1] ?? m[2] ?? "").trim());
  return { kind, locs };
}

// ---------- the crawl ----------

export function newCrawl(startUrl: string, maxPages: number): CrawlState {
  return {
    version: 1,
    start_url: startUrl,
    site_host: hostOf(startUrl),
    hosts: siteHosts(hostOf(startUrl)),
    max_pages: maxPages,
    stage: "init",
    robots: null,
    sitemap: { files: [], urls: [], pending: [], truncated: false, ignored_offsite: 0 },
    queue: [],
    seen: [],
    pages: [],
    responses: {},
    skipped_by_robots: [],
    fetches: 0,
    notes: [],
  };
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/**
 * The site's origin as the start page was actually served: its scheme after
 * redirects, on the canonical host. robots.txt and the default sitemap are read
 * from here, so an http-only site is not asked over https.
 */
function siteOrigin(st: CrawlState): string {
  try {
    return `${new URL(st.pages[0]?.final_url ?? st.start_url).protocol}//${st.site_host}`;
  } catch {
    return `https://${st.site_host}`;
  }
}

/** Longest final URL kept: the start URL may be up to 2000 characters. */
const MAX_FINAL_URL_CHARS = 2000;
/** Longest redirect target kept in a page's or response's chain. */
const MAX_HOP_CHARS = 500;
const hops = (chain: { status: number; to: string }[]) => chain.slice(0, 6).map((h) => ({ status: h.status, to: h.to.slice(0, MAX_HOP_CHARS) }));

function pageFactsOf(url: string, r: WebPage, parsed: Awaited<ReturnType<typeof parseHtml>>): PageFacts {
  const h = r.headers;
  return {
    url: url.slice(0, MAX_FINAL_URL_CHARS),
    final_url: r.final_url.slice(0, MAX_FINAL_URL_CHARS),
    status: r.status,
    redirects: hops(r.redirects),
    ms: r.ms,
    bytes: r.bytes,
    truncated: r.truncated,
    content_type: (h["content-type"] ?? "").slice(0, 100),
    headers: {
      x_robots_tag: (h["x-robots-tag"] ?? "").slice(0, 200),
      cache_control: (h["cache-control"] ?? "").slice(0, 200),
      content_encoding: (h["content-encoding"] ?? "").slice(0, 40),
      hsts: "strict-transport-security" in h,
      csp: "content-security-policy" in h,
    },
    ...parsed,
  };
}

/** Reads one fetched page into the state: a page, or a recorded response. Queues the page's links. */
async function absorb(st: CrawlState, url: string, depth: number, r: WebPage): Promise<void> {
  const chain = hops(r.redirects);
  const finalSite = toSite(r.final_url, st);
  if (r.status >= 300 && r.status < 400 && (finalSite === null || r.text === "")) {
    st.responses[url] = { status: r.status, to: r.final_url.slice(0, 500), chain };
    return;
  }
  if (finalSite === null) {
    st.responses[url] = { status: r.status, to: r.final_url.slice(0, 500), chain };
    return;
  }
  const ct = r.headers["content-type"] ?? "";
  st.responses[url] = { status: r.status, ct: ct.slice(0, 80), ...(chain.length > 0 ? { chain } : {}) };
  if (r.status >= 400) return;
  if (ct !== "" && !/html|xml/i.test(ct)) return;
  if (st.pages.some((p) => toSite(p.final_url, st) === finalSite)) {
    st.responses[url] = { status: r.status, to: finalSite.slice(0, MAX_HOP_CHARS), ...(chain.length > 0 ? { chain } : {}) };
    return;
  }
  if (finalSite !== url && finalSite.length <= MAX_URL_CHARS && st.seen.length < MAX_SEEN && !st.seen.includes(finalSite)) st.seen.push(finalSite);
  const parsed = await parseHtml(r.text, r.final_url, (href) => {
    const raw = href.trim();
    if (/^(mailto:|tel:|javascript:|data:|sms:|whatsapp:)/i.test(raw)) return { internal: null, external: false };
    const n = normalizeUrl(raw, r.final_url);
    if (n === null) return { internal: null, external: false };
    const site = toSite(n, st);
    if (site === null) return { internal: null, external: true };
    return { internal: site, external: false, list: site.length <= MAX_URL_CHARS && !NON_HTML_EXT.test(new URL(site).pathname) };
  });
  st.pages.push(pageFactsOf(url, r, parsed));
  const seen = new Set(st.seen);
  for (const l of parsed.internal_links) {
    if (seen.has(l) || st.seen.length >= MAX_SEEN) continue;
    seen.add(l);
    st.seen.push(l);
    st.queue.push({ u: l, d: depth + 1 });
  }
}

async function getSafe(web: Web, url: string, opts: WebFetchOptions): Promise<WebPage | { error: string }> {
  try {
    return await web.get(url, opts);
  } catch (e) {
    return { error: msg(e) };
  }
}

/**
 * Advances the crawl within the budget. Returns when the crawl is done or the
 * budget is spent; the caller saves the state either way.
 */
export async function crawlStep(st: CrawlState, web: Web, budget: Budget): Promise<void> {
  const left = () => budget.fetches > 0 && Date.now() < budget.deadline;

  if (st.stage === "init") {
    if (!left()) return;
    budget.fetches--;
    st.fetches++;
    const r = await getSafe(web, st.start_url, { maxBytes: PAGE_BYTES, timeoutMs: PAGE_TIMEOUT_MS });
    if ("error" in r) {
      st.responses[st.start_url] = { status: 0, error: r.error };
      st.notes.push(`The start URL could not be fetched: ${r.error}`);
      st.stage = "done";
      return;
    }
    const finalHost = hostOf(r.final_url);
    if (finalHost !== "" && finalHost !== st.site_host) {
      st.notes.push(`The start URL redirects to ${finalHost}; the audit follows that host.`);
      st.site_host = finalHost;
      st.hosts = siteHosts(finalHost);
    }
    st.seen.push(st.start_url);
    await absorb(st, st.start_url, 0, r);
    st.stage = st.pages.length > 0 ? "robots" : "done";
    if (st.pages.length === 0) st.notes.push(`The start URL answered HTTP ${r.status}${r.headers["content-type"] ? ` (${r.headers["content-type"]})` : ""}, which is not an HTML page.`);
  }

  if (st.stage === "robots") {
    if (!left()) return;
    budget.fetches--;
    st.fetches++;
    const origin = siteOrigin(st);
    const r = await getSafe(web, `${origin}/robots.txt`, { maxBytes: ROBOTS_BYTES, timeoutMs: PAGE_TIMEOUT_MS, sameHosts: st.hosts });
    // RFC 9309: a server error or no answer at all means "assume complete
    // disallow"; only a 4xx (or no robots.txt to read) means "no rules".
    if ("error" in r || r.status >= 500) {
      const why = "error" in r ? r.error : `HTTP ${r.status}`;
      st.robots = { found: true, unreadable: true, status: "error" in r ? 0 : r.status, sitemaps: [], allow: [], disallow: ["/"], blocks_all: true };
      st.notes.push(`robots.txt could not be read (${why}). As RFC 9309 asks, the audit treated the whole site as disallowed and fetched nothing beyond the start page.`);
    } else if (r.status !== 200 || r.text === "" || /html/i.test(r.headers["content-type"] ?? "") || /^\s*</.test(r.text)) {
      st.robots = { found: false, status: r.status, sitemaps: [], allow: [], disallow: [], blocks_all: false };
    } else {
      const parsed = parseRobots(r.text);
      const rules = robotsFor(parsed);
      st.robots = {
        found: true,
        status: r.status,
        sitemaps: parsed.sitemaps,
        allow: rules.filter((x) => x.type === "allow").map((x) => x.path).slice(0, 100),
        disallow: rules.filter((x) => x.type === "disallow").map((x) => x.path).slice(0, 100),
        blocks_all: rules.some((x) => x.type === "disallow" && x.path === "/") && !rules.some((x) => x.type === "allow" && x.path !== "/"),
      };
    }
    const fromRobots = st.robots.sitemaps.map((s) => normalizeUrl(s)).filter((s): s is string => s !== null && toSite(s, st) !== null);
    st.sitemap.pending = st.robots.unreadable ? [] : fromRobots.length > 0 ? fromRobots.slice(0, MAX_SITEMAP_FILES) : [`${origin}/sitemap.xml`];
    st.stage = "sitemap";
  }

  if (st.stage === "sitemap") {
    while (st.sitemap.pending.length > 0 && st.sitemap.files.length < MAX_SITEMAP_FILES) {
      if (!left()) return;
      const url = st.sitemap.pending.shift()!;
      budget.fetches--;
      st.fetches++;
      const r = await getSafe(web, url, { maxBytes: SITEMAP_BYTES, timeoutMs: PAGE_TIMEOUT_MS, sameHosts: st.hosts, accept: "application/xml,text/xml;q=0.9,*/*;q=0.5" });
      if ("error" in r) {
        st.sitemap.files.push({ url, status: 0, kind: "error", urls: 0, note: r.error });
        continue;
      }
      if (r.status !== 200) {
        st.sitemap.files.push({ url, status: r.status, kind: "error", urls: 0 });
        continue;
      }
      const parsed = parseSitemap(r.text);
      if (parsed.kind === "error") {
        st.sitemap.files.push({ url, status: r.status, kind: "error", urls: 0, note: /gzip/i.test(r.headers["content-type"] ?? "") || url.endsWith(".gz") ? "compressed sitemaps are not read" : "not a sitemap" });
        continue;
      }
      if (r.truncated) st.sitemap.truncated = true;
      if (parsed.kind === "index") {
        st.sitemap.files.push({ url, status: r.status, kind: "index", urls: parsed.locs.length });
        for (const loc of parsed.locs) {
          const n = normalizeUrl(loc);
          if (n && toSite(n, st) !== null && st.sitemap.pending.length + st.sitemap.files.length < MAX_SITEMAP_FILES) st.sitemap.pending.push(n);
        }
      } else {
        let kept = 0;
        for (const loc of parsed.locs) {
          const n = normalizeUrl(loc);
          const site = n ? toSite(n, st) : null;
          if (site === null) st.sitemap.ignored_offsite++;
          else if (st.sitemap.urls.length >= MAX_SITEMAP_URLS || site.length > MAX_URL_CHARS) st.sitemap.truncated = true;
          else if (!st.sitemap.urls.includes(site)) {
            st.sitemap.urls.push(site);
            kept++;
          }
        }
        st.sitemap.files.push({ url, status: r.status, kind: "urlset", urls: kept });
      }
    }
    const seen = new Set(st.seen);
    for (const u of st.sitemap.urls) {
      if (seen.has(u) || st.seen.length >= MAX_SEEN || NON_HTML_EXT.test(pathOf(u).split("?")[0] ?? "")) continue;
      seen.add(u);
      st.seen.push(u);
      st.queue.push({ u, d: 2 });
    }
    st.sitemap.pending = [];
    st.stage = "pages";
  }

  if (st.stage === "pages") {
    const hardStop = st.max_pages * 3 + 30;
    while (left()) {
      if (st.pages.length >= st.max_pages || st.fetches >= hardStop) break;
      st.queue.sort((a, b) => a.d - b.d);
      const batch: { u: string; d: number }[] = [];
      const room = Math.min(CONCURRENCY, budget.fetches, st.max_pages - st.pages.length);
      while (batch.length < room && st.queue.length > 0) {
        const next = st.queue.shift()!;
        if (!allowed(st, next.u)) {
          if (st.skipped_by_robots.length < 100) st.skipped_by_robots.push(next.u);
          continue;
        }
        batch.push(next);
      }
      if (batch.length === 0) break;
      budget.fetches -= batch.length;
      st.fetches += batch.length;
      const results = await Promise.all(batch.map((b) => getSafe(web, b.u, { maxBytes: PAGE_BYTES, timeoutMs: PAGE_TIMEOUT_MS, sameHosts: st.hosts })));
      for (let i = 0; i < batch.length; i++) {
        const b = batch[i]!;
        const r = results[i]!;
        if ("error" in r) st.responses[b.u] = { status: 0, error: r.error };
        else await absorb(st, b.u, b.d, r);
      }
    }
    const exhausted = st.queue.length === 0 || st.pages.length >= st.max_pages || st.fetches >= hardStop;
    if (exhausted) st.stage = "done";
  }
}

// ---------- findings ----------

export function pageIssues(p: PageFacts): string[] {
  const out: string[] = [];
  const thai = /[\u0e00-\u0e7f]/.test(p.title + p.description);
  if (p.title === "") out.push("missing title");
  else if (p.title_len > 60 && !thai) out.push("title too long");
  else if (p.title_len > 70) out.push("title too long");
  else if (p.title_len < 15) out.push("title too short");
  if (p.description === "") out.push("missing meta description");
  else if (p.description_len > 160 && !thai) out.push("description too long");
  else if (p.description_len > 200) out.push("description too long");
  else if (p.description_len < 50) out.push("description too short");
  if (p.h1_count === 0) out.push("missing h1");
  if (p.h1_count > 1) out.push("multiple h1");
  if (p.canonical === "") out.push("missing canonical");
  if (/noindex/i.test(p.robots) || /noindex/i.test(p.headers.x_robots_tag)) out.push("noindex");
  if (p.lang === "") out.push("missing html lang");
  if (p.viewport === "") out.push("missing viewport");
  if (p.chars < 600 && p.words < 250) out.push("thin content");
  if (p.images.missing_alt > 0) out.push(`${p.images.missing_alt} images without alt`);
  if (p.images.count > 0 && p.images.missing_dims > 0) out.push(`${p.images.missing_dims} images without width/height`);
  if (p.mixed_content > 0) out.push(`${p.mixed_content} http resources on https page`);
  if (p.jsonld_types.length === 0) out.push("no structured data");
  if (p.jsonld_errors > 0) out.push("invalid JSON-LD");
  if (!p.og.title && !p.og.image) out.push("no Open Graph tags");
  if (p.ms > 2000) out.push("slow response");
  if (p.truncated) out.push("page larger than the audit's size cap");
  return out;
}

export interface SiteFacts {
  start_url: string;
  site_host: string;
  stage: string;
  pages_crawled: number;
  fetches: number;
  notes: string[];
  https: boolean;
  hsts_pages: number;
  robots: { found: boolean; status: number; sitemaps: string[]; disallow: string[]; blocks_all: boolean; skipped_by_robots: string[] };
  sitemap: { found: boolean; files: SitemapFile[]; urls: number; truncated: boolean; ignored_offsite: number; not_crawled: number; with_errors: { url: string; status: number }[] };
  broken_links: { url: string; status: number; from: string[] }[];
  redirects: { url: string; hops: number; chain: string[] }[];
  internal_links_to_redirects: number;
  duplicate_titles: { title: string; urls: string[] }[];
  duplicate_descriptions: { description: string; urls: string[] }[];
  missing: { title: string[]; description: string[]; h1: string[]; canonical: string[] };
  multiple_h1: string[];
  canonical_elsewhere: { url: string; canonical: string }[];
  noindex: string[];
  orphans: string[];
  avg_ms: number;
  avg_kb: number;
  slow_pages: string[];
  mixed_content_pages: string[];
  schema_types: Record<string, number>;
  hreflang_pages: number;
  images: { total: number; missing_alt: number; missing_dims: number };
  thin_pages: string[];
}

const cap = <T>(a: T[], n = 25): T[] => a.slice(0, n);

export function analyse(st: CrawlState): SiteFacts {
  const pages = st.pages;
  const key = (p: PageFacts) => toSite(p.final_url, st) ?? p.final_url;
  const crawled = new Set(pages.map(key));
  const inbound = new Map<string, Set<string>>();
  for (const p of pages) {
    for (const l of p.internal_links) {
      if (l === key(p)) continue;
      if (!inbound.has(l)) inbound.set(l, new Set());
      inbound.get(l)!.add(key(p));
    }
  }

  const broken: SiteFacts["broken_links"] = [];
  for (const [url, from] of inbound) {
    const r = st.responses[url];
    if (r && (r.status >= 400 || r.status === 0)) broken.push({ url, status: r.status, from: cap([...from], 5) });
  }
  const redirects: SiteFacts["redirects"] = [];
  let linksToRedirects = 0;
  for (const [url, r] of Object.entries(st.responses)) {
    if (r.chain && r.chain.length > 0) {
      redirects.push({ url, hops: r.chain.length, chain: r.chain.map((c) => `${c.status} ${c.to}`) });
      linksToRedirects += inbound.get(url)?.size ?? 0;
    }
  }
  redirects.sort((a, b) => b.hops - a.hops);

  const groupBy = (get: (p: PageFacts) => string) => {
    const m = new Map<string, string[]>();
    for (const p of pages) {
      const v = get(p);
      if (v === "") continue;
      m.set(v, [...(m.get(v) ?? []), key(p)]);
    }
    return [...m.entries()].filter(([, urls]) => urls.length > 1);
  };

  const sitemapSet = new Set(st.sitemap.urls);
  const sitemapErrors = st.sitemap.urls.filter((u) => {
    const r = st.responses[u];
    return r && (r.status >= 400 || r.status === 0);
  }).map((u) => ({ url: u, status: st.responses[u]!.status }));
  const schema: Record<string, number> = {};
  for (const p of pages) for (const t of p.jsonld_types) schema[t] = (schema[t] ?? 0) + 1;
  const sum = (f: (p: PageFacts) => number) => pages.reduce((s, p) => s + f(p), 0);
  const startKey = pages[0] ? key(pages[0]) : "";

  return {
    start_url: st.start_url,
    site_host: st.site_host,
    stage: st.stage,
    pages_crawled: pages.length,
    fetches: st.fetches,
    notes: st.notes,
    https: pages[0]?.final_url.startsWith("https:") ?? false,
    hsts_pages: pages.filter((p) => p.headers.hsts).length,
    robots: {
      found: st.robots?.found ?? false,
      status: st.robots?.status ?? 0,
      sitemaps: st.robots?.sitemaps ?? [],
      disallow: st.robots?.disallow ?? [],
      blocks_all: st.robots?.blocks_all ?? false,
      skipped_by_robots: cap(st.skipped_by_robots),
    },
    sitemap: {
      found: st.sitemap.files.some((f) => f.kind !== "error"),
      files: st.sitemap.files,
      urls: st.sitemap.urls.length,
      truncated: st.sitemap.truncated,
      ignored_offsite: st.sitemap.ignored_offsite,
      not_crawled: st.sitemap.urls.filter((u) => !crawled.has(u) && !st.responses[u]).length,
      with_errors: cap(sitemapErrors),
    },
    broken_links: cap(broken),
    redirects: cap(redirects),
    internal_links_to_redirects: linksToRedirects,
    duplicate_titles: cap(groupBy((p) => p.title).map(([title, urls]) => ({ title, urls: cap(urls, 6) })), 15),
    duplicate_descriptions: cap(groupBy((p) => p.description).map(([description, urls]) => ({ description, urls: cap(urls, 6) })), 15),
    missing: {
      title: cap(pages.filter((p) => p.title === "").map(key)),
      description: cap(pages.filter((p) => p.description === "").map(key)),
      h1: cap(pages.filter((p) => p.h1_count === 0).map(key)),
      canonical: cap(pages.filter((p) => p.canonical === "").map(key)),
    },
    multiple_h1: cap(pages.filter((p) => p.h1_count > 1).map(key)),
    canonical_elsewhere: cap(
      pages.filter((p) => {
        if (p.canonical === "") return false;
        const c = normalizeUrl(p.canonical, p.final_url);
        const site = c ? toSite(c, st) : null;
        return site === null || site.replace(/\/$/, "") !== key(p).replace(/\/$/, "");
      }).map((p) => ({ url: key(p), canonical: p.canonical })),
    ),
    noindex: cap(pages.filter((p) => /noindex/i.test(p.robots) || /noindex/i.test(p.headers.x_robots_tag)).map(key)),
    orphans: cap(pages.filter((p) => sitemapSet.has(key(p)) && key(p) !== startKey && (inbound.get(key(p))?.size ?? 0) === 0).map(key)),
    avg_ms: pages.length ? Math.round(sum((p) => p.ms) / pages.length) : 0,
    avg_kb: pages.length ? Math.round(sum((p) => p.bytes) / pages.length / 1024) : 0,
    slow_pages: cap(pages.filter((p) => p.ms > 2000).map(key)),
    mixed_content_pages: cap(pages.filter((p) => p.mixed_content > 0).map(key)),
    schema_types: schema,
    hreflang_pages: pages.filter((p) => p.hreflang.length > 0).length,
    images: { total: sum((p) => p.images.count), missing_alt: sum((p) => p.images.missing_alt), missing_dims: sum((p) => p.images.missing_dims) },
    thin_pages: cap(pages.filter((p) => p.chars < 600 && p.words < 250).map(key)),
  };
}
