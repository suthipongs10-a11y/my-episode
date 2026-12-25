import type { FieldMetric, JobPageSpeed, PageSpeedData, PageSpeedIssue, PageSpeedMetric, PageSpeedResult, PageSpeedRunOptions, PageSpeedStrategy } from "./port";

/**
 * The only module that calls the PageSpeed Insights API (CLAUDE.md rule 2).
 * Free to use; the key is optional and only raises the quota. A job gets at
 * most MAX_CALLS_PER_JOB calls (counted here and, across invocations, by
 * the count the job records before each call and passes as priorCalls), each
 * timed out and byte-capped, and only a few
 * parts of the (multi-megabyte) answer are kept. Any failure becomes
 * { ok: false, reason } so the audit goes on without PageSpeed data. The
 * reason never contains the request URL, which carries the key.
 */
export interface PageSpeedDeps {
  apiKey: string | undefined;
  fetch: typeof fetch;
  baseURL?: string;
}

export const MAX_CALLS_PER_JOB = 4;
export const PAGESPEED_TIMEOUT_MS = 60_000;
export const PAGESPEED_MAX_BYTES = 8_000_000;
const DEFAULT_BASE = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";
const CATEGORIES = ["performance", "seo", "accessibility", "best-practices"];
const LAB_AUDITS: [string, string][] = [
  ["lcp", "largest-contentful-paint"],
  ["cls", "cumulative-layout-shift"],
  ["tbt", "total-blocking-time"],
  ["fcp", "first-contentful-paint"],
  ["speed_index", "speed-index"],
  ["tti", "interactive"],
];
const FIELD_METRICS: [string, string][] = [
  ["lcp", "LARGEST_CONTENTFUL_PAINT_MS"],
  ["cls", "CUMULATIVE_LAYOUT_SHIFT_SCORE"],
  ["inp", "INTERACTION_TO_NEXT_PAINT"],
  ["fcp", "FIRST_CONTENTFUL_PAINT_MS"],
  ["ttfb", "EXPERIMENTAL_TIME_TO_FIRST_BYTE"],
];
const MAX_ISSUES = 8;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

function fieldOf(v: unknown): { overall: string | null; metrics: Record<string, FieldMetric> } | null {
  if (!isObj(v) || !isObj(v.metrics)) return null;
  const metrics: Record<string, FieldMetric> = {};
  for (const [short, key] of FIELD_METRICS) {
    const m = v.metrics[key];
    if (isObj(m)) metrics[short] = { percentile: num(m.percentile), category: typeof m.category === "string" ? m.category.slice(0, 20) : null };
  }
  return { overall: typeof v.overall_category === "string" ? v.overall_category.slice(0, 20) : null, metrics };
}

/** Keeps only the scores, metrics, field data and top failing audits of a PSI answer. */
export function parsePageSpeed(body: unknown): PageSpeedData | null {
  if (!isObj(body) || !isObj(body.lighthouseResult)) return null;
  const lh = body.lighthouseResult;
  const scores: Record<string, number | null> = {};
  if (isObj(lh.categories)) {
    for (const id of CATEGORIES) {
      const c = lh.categories[id];
      const s = isObj(c) ? num(c.score) : null;
      scores[id] = s === null ? null : Math.round(s * 100);
    }
  }
  const audits = isObj(lh.audits) ? lh.audits : {};
  const lab: Record<string, PageSpeedMetric> = {};
  for (const [short, id] of LAB_AUDITS) {
    const a = audits[id];
    if (isObj(a)) lab[short] = { display: str(a.displayValue, 40), value: num(a.numericValue) };
  }
  const metricIds = new Set(LAB_AUDITS.map(([, id]) => id));
  const issues: PageSpeedIssue[] = [];
  for (const [id, a] of Object.entries(audits)) {
    if (!isObj(a) || metricIds.has(id)) continue;
    const score = num(a.score);
    const details = isObj(a.details) ? a.details : {};
    const failing = score !== null && score < 0.9 && ["numeric", "binary", "metricSavings"].includes(String(a.scoreDisplayMode));
    if (!failing) continue;
    issues.push({
      id: id.slice(0, 60),
      title: str(a.title, 160),
      display: str(a.displayValue, 80),
      savings_ms: num(details.overallSavingsMs),
      savings_bytes: num(details.overallSavingsBytes),
      score,
    });
  }
  issues.sort((x, y) => (y.savings_ms ?? 0) - (x.savings_ms ?? 0) || (x.score ?? 1) - (y.score ?? 1) || x.id.localeCompare(y.id));
  return {
    final_url: str(body.id, 500) || str(lh.finalUrl, 500),
    scores,
    lab,
    field: fieldOf(body.loadingExperience),
    origin_field: fieldOf(body.originLoadingExperience),
    issues: issues.slice(0, MAX_ISSUES),
  };
}

async function readCapped(res: Response, maxBytes: number): Promise<string | null> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

export class PageSpeedGateway {
  private readonly used = new Map<string, number>();

  constructor(private readonly deps: PageSpeedDeps) {}

  forJob(jobId: string): JobPageSpeed {
    return { run: (url, strategy, opts) => this.run(jobId, url, strategy, opts) };
  }

  private async run(jobId: string, url: string, strategy: PageSpeedStrategy, opts: PageSpeedRunOptions = {}): Promise<PageSpeedResult> {
    const prior = typeof opts.priorCalls === "number" && Number.isFinite(opts.priorCalls) ? Math.max(0, Math.floor(opts.priorCalls)) : 0;
    const n = Math.max(this.used.get(jobId) ?? 0, prior);
    if (n >= MAX_CALLS_PER_JOB) return { ok: false, reason: `at most ${MAX_CALLS_PER_JOB} PageSpeed calls per job` };
    this.used.set(jobId, n + 1);
    if (strategy !== "mobile" && strategy !== "desktop") return { ok: false, reason: "strategy must be mobile or desktop" };
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      return { ok: false, reason: "not a URL" };
    }
    if (target.protocol !== "https:" && target.protocol !== "http:") return { ok: false, reason: "only http and https pages can be tested" };

    const query = new URLSearchParams({ url: target.toString(), strategy });
    for (const c of CATEGORIES) query.append("category", c);
    if (this.deps.apiKey) query.set("key", this.deps.apiKey);
    const endpoint = `${this.deps.baseURL || DEFAULT_BASE}?${query.toString()}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PAGESPEED_TIMEOUT_MS);
    try {
      const res = await this.deps.fetch(endpoint, { method: "GET", signal: controller.signal, headers: { accept: "application/json" } });
      if (res.status === 429) {
        await res.body?.cancel();
        return { ok: false, reason: "PageSpeed quota reached (HTTP 429)" };
      }
      if (!res.ok) {
        await res.body?.cancel();
        return { ok: false, reason: `PageSpeed answered HTTP ${res.status}` };
      }
      const text = await readCapped(res, PAGESPEED_MAX_BYTES);
      if (text === null) return { ok: false, reason: "PageSpeed answer was larger than the byte cap" };
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        return { ok: false, reason: "PageSpeed answer was not JSON" };
      }
      const data = parsePageSpeed(json);
      return data ? { ok: true, strategy, data } : { ok: false, reason: "PageSpeed answer had no Lighthouse result" };
    } catch {
      return { ok: false, reason: controller.signal.aborted ? `PageSpeed timed out after ${PAGESPEED_TIMEOUT_MS / 1000} s` : "PageSpeed could not be reached" };
    } finally {
      clearTimeout(timer);
    }
  }
}
