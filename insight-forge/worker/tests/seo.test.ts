import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import pricingJson from "../../config/pricing.json";
import { buildServices } from "../src/context";
import { updateSettings } from "../src/core/budget";
import type { Pricing } from "../src/core/estimator";
import { approve, getJob, propose, type JobRow } from "../src/core/jobs";
import { validateOrder } from "../src/core/order";
import { outputsKey, type JobContext, type JobOutputs, type JobResult } from "../src/core/registry";
import { startJob, tick } from "../src/core/runner";
import { buildRegistry } from "../src/jobtypes";
import { batchEngine } from "../src/jobtypes/prompt_batch";
import { TICK_MS } from "../src/jobtypes/seo";
import { WebFetcher } from "../src/web/fetcher";
import { crawlStep, MAX_URL_CHARS, newCrawl, normalizeUrl, parseRobots, parseSitemap, robotsAllows, robotsFor, robotsPatternMatches, type CrawlState, type Web } from "../src/jobtypes/seo/crawl";
import { MAX_DESCRIPTION_CHARS, MAX_TITLE_CHARS, parseHtml } from "../src/jobtypes/seo/html";
import { normalize } from "../src/jobtypes/seo/params";
import { buildPassA, buildPassB, widestAnalysis, widestSource } from "../src/jobtypes/seo/prompts";
import { cutJson, jsonLen } from "../src/jobtypes/seo/text";
import { PageSpeedGateway } from "../src/pagespeed/client";
import { allowRepo, fakeFetch, MCP, order, OWNER, REPO, T0, type FakeCall } from "./helpers";

const db = env.DB;
const PRICING = pricingJson as Pricing;
const API = "https://api.anthropic.com/v1/messages/batches";
const PSI = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";

// ---------- a fake six-page site ----------

const html = (o: { title?: string; desc?: string; h1?: string; lang?: string; body?: string; head?: string }) =>
  `<!doctype html><html${o.lang === undefined ? ' lang="en"' : o.lang ? ` lang="${o.lang}"` : ""}><head><meta charset="utf-8">` +
  (o.title === undefined ? "" : `<title>${o.title}</title>`) +
  (o.desc ? `<meta name="description" content="${o.desc}">` : "") +
  `<meta name="viewport" content="width=device-width, initial-scale=1">${o.head ?? ""}</head><body>` +
  `${o.h1 ? `<h1>${o.h1}</h1>` : ""}${o.body ?? ""}</body></html>`;

const longText = "Quality products for every home. ".repeat(40);

const PAGES: Record<string, string> = {
  "/": html({
    title: "Example Shop home page for everything",
    desc: "A friendly shop with a long enough meta description for the home page, listing what we sell and where we are.",
    h1: "Welcome to Example Shop",
    head: `<link rel="canonical" href="https://www.example.com/"><script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Example"}</script><link rel="icon" href="/f.ico">`,
    body: `<p>${longText}</p><img src="/a.jpg" alt="a" width="10" height="10"><img src="http://cdn.example.com/b.jpg">` +
      `<a href="/about">About</a> <a href="/about?utm_source=news&utm_medium=x#top">About again</a> <a href="/products">Products</a> <a href="/services">Services</a>` +
      `<a href="/blog/post-1">Blog</a> <a href="/private/secret">Secret</a> <a href="/missing">Gone</a> <a href="/old">Old</a>` +
      `<a href="https://other.com/page" rel="nofollow">Elsewhere</a> <a href="mailto:a@b.com">Mail</a> <a href="/file.pdf">PDF</a>`,
  }),
  "/about": html({ title: "About Example Shop and our story", desc: "Who we are, what we believe and how the shop started, in a few sentences for you.", h1: "About us", body: `<p>${longText}</p><a href="/">Home</a>` }),
  "/products": html({ title: "Our products and services", desc: "All our products listed with prices, sizes and delivery information for every region.", h1: "Products", body: `<p>${longText}</p><a href="/missing">Gone again</a>` }),
  "/services": html({ title: "Our products and services", h1: "Services", body: `<p>${longText}</p>` }),
  "/blog/post-1": html({
    lang: "th", title: "วิธีเลือกซื้อสินค้าให้เหมาะกับบ้านของคุณ", desc: "คู่มือเลือกซื้อสินค้าสำหรับบ้านของคุณ อ่านง่าย ครบถ้วน พร้อมเคล็ดลับประหยัดเงินสำหรับมือใหม่",
    h1: "วิธีเลือกซื้อสินค้า", body: `<p>${"สินค้าคุณภาพดีสำหรับทุกบ้าน เลือกซื้ออย่างฉลาด ".repeat(30)}</p>`,
  }),
  "/orphan": html({ title: "A page nothing links to", desc: "Only the sitemap knows about this page, which is why it counts as an orphan in the audit.", h1: "Orphan", body: `<p>${longText}</p>` }),
};

const ROBOTS = "User-agent: *\nDisallow: /private/\n\nSitemap: https://www.example.com/sitemap.xml\n";
const sitemapXml = (paths: string[]) =>
  `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((p) => `<url><loc>https://www.example.com${p}</loc></url>`).join("")}</urlset>`;
const SITEMAP = sitemapXml(["/", "/about", "/products", "/services", "/blog/post-1", "/orphan", "/private/secret"]);

const htmlRes = (body: string, status = 200) => new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "strict-transport-security": "max-age=1" } });
const redirect = (to: string, status = 301) => new Response(null, { status, headers: { location: to } });

/** The site, by request URL. Anything else is a test bug. */
function site(url: URL): Response {
  if (url.hostname === "example.com") return redirect(`https://www.example.com${url.pathname}${url.search}`);
  if (url.hostname === "www.example.com") {
    if (url.pathname === "/robots.txt") return new Response(ROBOTS, { headers: { "content-type": "text/plain" } });
    if (url.pathname === "/sitemap.xml") return new Response(SITEMAP, { headers: { "content-type": "application/xml" } });
    if (url.pathname === "/old") return redirect("/products");
    const page = PAGES[url.pathname];
    if (page) return htmlRes(page);
    if (url.pathname === "/missing") return htmlRes("<html><title>Not found</title></html>", 404);
    if (url.pathname === "/file.pdf") return new Response("%PDF", { headers: { "content-type": "application/pdf" } });
  }
  return new Response("unexpected", { status: 599 });
}

// ---------- fake Claude batches, PageSpeed and GitHub ----------

interface Sent {
  custom_id: string;
  params: { model: string; max_tokens: number; system?: string; tools?: { max_uses?: number }[]; messages: { content: string }[] };
}

function succeeded(r: Sent, text: string) {
  return {
    type: "succeeded",
    message: {
      id: `msg_${r.custom_id}`, type: "message", role: "assistant", model: r.params.model,
      content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null,
      usage: { cache_creation_input_tokens: 0, cache_read_input_tokens: 0, input_tokens: 2000, output_tokens: 900 },
    },
  };
}

const PSI_BODY = {
  id: "https://www.example.com/",
  lighthouseResult: {
    categories: { performance: { score: 0.62 }, seo: { score: 0.91 }, accessibility: { score: 0.8 }, "best-practices": { score: 1 } },
    audits: {
      "largest-contentful-paint": { displayValue: "3.1 s", numericValue: 3100, score: 0.4 },
      "cumulative-layout-shift": { displayValue: "0.02", numericValue: 0.02, score: 1 },
      "render-blocking-resources": { title: "Eliminate render-blocking resources", score: 0.3, scoreDisplayMode: "metricSavings", displayValue: "Potential savings of 450 ms", details: { type: "opportunity", overallSavingsMs: 450 } },
      "uses-text-compression": { title: "Enable text compression", score: 1, scoreDisplayMode: "binary" },
    },
  },
  loadingExperience: { overall_category: "AVERAGE", metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 3000, category: "AVERAGE" } } },
  originLoadingExperience: { overall_category: "FAST", metrics: {} },
};

interface Knobs {
  psi: "ok" | "429";
  /** Answer every page of the site with this status. */
  siteStatus?: number;
  /** Answer robots.txt with this status. */
  robotsStatus?: number;
  answer?: (r: Sent) => Record<string, unknown>;
}

function fakeWorld(knobs: Knobs = { psi: "ok" }) {
  const s = { batches: [] as Sent[][], ended: false, github: [] as FakeCall[], site: [] as string[], psi: [] as string[], anthropic: 0 };
  const idOf = (n: number) => (n === 0 ? "msgbatch_test" : `msgbatch_test${n}`);
  const reqsOf = (id: string) => s.batches[s.batches.findIndex((_, n) => idOf(n) === id)] ?? [];
  const batch = (id: string) => {
    const n = reqsOf(id).length;
    return {
      id, type: "message_batch", processing_status: s.ended ? "ended" : "in_progress",
      request_counts: { processing: s.ended ? 0 : n, succeeded: s.ended ? n : 0, errored: 0, canceled: 0, expired: 0 },
      results_url: s.ended ? `${API}/${id}/results` : null, created_at: "2026-12-01T12:00:00Z", expires_at: "2026-12-02T12:00:00Z", ended_at: null, archived_at: null, cancel_initiated_at: null,
    };
  };
  const answer = knobs.answer ?? ((r: Sent) => succeeded(r, r.custom_id === "summary" ? "# Shop needs titles and links\n\nFull report text." : `Analysis of ${r.custom_id}`));
  const fake = fakeFetch((call) => {
    const u = new URL(call.url);
    if (u.hostname === "api.anthropic.com") {
      s.anthropic++;
      if (call.method === "POST" && call.url === API) {
        const requests = (call.body as { requests: Sent[] }).requests;
        s.batches.push(requests);
        return Response.json(batch(idOf(s.batches.length - 1)));
      }
      const m = /\/batches\/(msgbatch_test\d*)(\/results)?$/.exec(call.url);
      if (m && m[2]) return new Response(reqsOf(m[1]!).map((r) => JSON.stringify({ custom_id: r.custom_id, result: answer(r) })).join("\n") + "\n", { headers: { "content-type": "application/x-jsonl" } });
      if (m) return Response.json(batch(m[1]!));
      throw new Error(`unexpected Anthropic call ${call.url}`);
    }
    if (u.hostname === "www.googleapis.com") {
      s.psi.push(call.url);
      return knobs.psi === "429" ? new Response("quota", { status: 429 }) : Response.json(PSI_BODY);
    }
    if (u.hostname === "api.github.com") {
      s.github.push(call);
      if (call.method === "GET" && u.pathname.includes("/git/ref/heads/")) return Response.json({ message: "Not Found" }, { status: 404 });
      if (call.method === "GET") return Response.json({ sha: "base000", commit: { tree: { sha: "tree000" } } });
      if (u.pathname.endsWith("/pulls")) return Response.json({ html_url: "https://github.test/pr/9" }, { status: 201 });
      return Response.json({ sha: "sha111" }, { status: 201 });
    }
    s.site.push(call.url);
    if (knobs.robotsStatus && u.pathname === "/robots.txt") return new Response("busy", { status: knobs.robotsStatus });
    if (knobs.siteStatus) return new Response("down", { status: knobs.siteStatus });
    return site(u);
  });
  return { ...fake, state: s };
}

const services = (fetchImpl: typeof fetch, extra: Record<string, unknown> = {}) =>
  buildServices({ ...env, ...extra } as typeof env, { fetch: fetchImpl, now: () => T0, pricing: PRICING }, "https://forge.test");

const seoOrder = (params: Record<string, unknown> = {}) =>
  order({ type: "seo.audit", title: "SEO example.com", max_cost_usd: 0, params: { url: "http://example.com/", max_pages: 6, ...params } });

async function approvedJob(params: Record<string, unknown> = {}, capMicro = 20_000_000) {
  const registry = buildRegistry();
  const { order: valid, errors } = validateOrder(seoOrder(params), registry, [REPO]);
  if (!valid) throw new Error(JSON.stringify(errors));
  const estimate = registry.get("seo.audit")!.estimate(valid, { pricing: PRICING });
  const job = await propose(db, { order: valid, estimate, requestedCapMicro: capMicro, defaultCapMicro: capMicro }, MCP, T0);
  await approve(db, job.id, OWNER, T0);
  return { id: job.id, estimate };
}

/** Ticks until the job leaves "running"; batches are marked ended as soon as one exists. */
async function drive(svc: ReturnType<typeof services>, world: ReturnType<typeof fakeWorld>, id: string, max = 30) {
  await startJob(svc.runner, id);
  for (let i = 0; i < max; i++) {
    if ((await getJob(db, id)).status !== "running") break;
    if (world.state.batches.length > 0) world.state.ended = true;
    await tick(svc.runner);
  }
  return getJob(db, id);
}

const crawlOf = async (id: string) => (await (await env.RESULTS.get(`results/${id}/crawl.json`))!.json()) as CrawlState;
const outputsOf = async (id: string) => (await (await env.RESULTS.get(outputsKey(id)))!.json()) as JobOutputs;

beforeEach(async () => {
  await allowRepo();
});

// ---------- tests ----------

describe("seo.audit validation", () => {
  const registry = buildRegistry();
  const check = (params: Record<string, unknown>) => validateOrder(seoOrder(params), registry, [REPO]).errors.map((e) => e.field);

  it("is public and accepts a normal order", () => {
    expect(registry.listPublic().map((t) => t.id)).toContain("seo.audit");
    expect(check({})).toEqual([]);
    expect(check({ url: "https://www.example.com/shop", keywords: ["รองเท้า", "shoes"], competitors: ["rival.com", "https://other.co.th/page"], business: "ร้านรองเท้า", language: "en", depth: "deep", pagespeed: false, save_to_repo: true })).toEqual([]);
  });

  it("refuses URLs a crawler must not touch", () => {
    for (const url of ["ftp://example.com/", "javascript:alert(1)", "file:///etc/passwd", "http://127.0.0.1/", "http://192.168.1.5/admin", "http://[::1]/", "http://localhost/", "http://intranet.local/", "http://example.com:8080/", "https://user:pw@example.com/", "not a url", ""]) {
      expect(check({ url }), url).toContain("params.url");
    }
    expect(check({ url: 5 })).toContain("params.url");
  });

  it("refuses bad options and says which field", () => {
    expect(check({ max_pages: 0 })).toContain("params.max_pages");
    expect(check({ max_pages: 51 })).toContain("params.max_pages");
    expect(check({ keywords: Array.from({ length: 21 }, (_, i) => `k${i}`) })).toContain("params.keywords");
    expect(check({ keywords: ["x".repeat(101)] })).toContain("params.keywords[0]");
    expect(check({ keywords: [""] })).toContain("params.keywords[0]");
    expect(check({ competitors: ["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"] })).toContain("params.competitors");
    expect(check({ competitors: ["10.0.0.1"] })).toContain("params.competitors[0]");
    expect(check({ competitors: ["localhost"] })).toContain("params.competitors[0]");
    expect(check({ business: "x".repeat(2001) })).toContain("params.business");
    expect(check({ language: "fr", depth: "huge", pagespeed: "yes", save_to_repo: 1, extra: true }).sort()).toEqual(["params.depth", "params.extra", "params.language", "params.pagespeed", "params.save_to_repo"]);
    expect(check({ keywords: Array.from({ length: 40 }, () => "") }).length).toBeLessThanOrEqual(30);
  });
});

describe("crawler pieces", () => {
  it("normalises URLs: fragments and tracking parameters go, nothing else changes", () => {
    expect(normalizeUrl("/a?b=2&utm_source=x&a=1&gclid=z#frag", "https://example.com/")).toBe("https://example.com/a?b=2&a=1");
    expect(normalizeUrl("mailto:a@b.com")).toBeNull();
    expect(normalizeUrl("#top", "https://example.com/")).toBeNull();
    expect(normalizeUrl("https://example.com/?fbclid=1")).toBe("https://example.com/");
  });

  it("reads robots.txt groups: our group beats *, longest rule wins, Allow wins ties, wildcards work", () => {
    const parsed = parseRobots("User-agent: *\nDisallow: /a/\nAllow: /a/ok\nDisallow: /*.json$\n\nUser-agent: Googlebot\nDisallow: /g\n\nSitemap: https://x.com/s.xml");
    const rules = robotsFor(parsed);
    expect(parsed.sitemaps).toEqual(["https://x.com/s.xml"]);
    expect(robotsAllows(rules, "/a/page")).toBe(false);
    expect(robotsAllows(rules, "/a/ok")).toBe(true);
    expect(robotsAllows(rules, "/data.json")).toBe(false);
    expect(robotsAllows(rules, "/data.json?x=1")).toBe(true);
    expect(robotsAllows(rules, "/g")).toBe(true);
    const ours = robotsFor(parseRobots("User-agent: InsightForgeAudit\nDisallow: /\n\nUser-agent: *\nDisallow:"));
    expect(robotsAllows(ours, "/anything")).toBe(false);
  });

  it("matches robots wildcards like the standard, and a hostile rule finishes at once instead of backtracking", () => {
    const m = robotsPatternMatches;
    expect(m("/fish", "/fish.html")).toBe(true);
    expect(m("/fish", "/Fish")).toBe(false);
    expect(m("/fish*", "/fishheads/x")).toBe(true);
    expect(m("/*.php", "/index.php")).toBe(true);
    expect(m("/*.php", "/folder/x.php?p=1")).toBe(true);
    expect(m("/*.php", "/windows.PHP")).toBe(false);
    expect(m("/*.php$", "/x.php")).toBe(true);
    expect(m("/*.php$", "/x.php?q")).toBe(false);
    expect(m("/fish*.php", "/fishheads/catfish.php?p")).toBe(true);
    expect(m("/fish*.php", "/Fish.PHP")).toBe(false);
    expect(m("/a*b*c$", "/axxbyyc")).toBe(true);
    expect(m("/a*b*c$", "/axxbyycd")).toBe(false);
    expect(m("/a*bc$", "/abcbc")).toBe(true);
    expect(m("/*$", "/anything")).toBe(true);
    expect(m("/x$", "/x")).toBe(true);
    expect(m("/x$", "/xy")).toBe(false);
    expect(m("/a.b(c)+", "/a.b(c)+d")).toBe(true); // no regex metacharacters
    expect(m("/a.b", "/axb")).toBe(false);

    // The old regex took about 3 s on 6 wildcard pairs and never finished on 8.
    const evil = `/${"*a".repeat(200)}*b`;
    const path = `/${"a".repeat(298)}`;
    const rules = Array.from({ length: 200 }, (_, i) => ({ type: i % 2 ? ("allow" as const) : ("disallow" as const), path: i % 3 ? evil : `/*${"a".repeat(240)}b` }));
    const t0 = Date.now();
    for (let i = 0; i < 1000; i++) expect(robotsAllows(rules, path)).toBe(true);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("checks a hostile robots.txt against every queued URL without stalling the tick", async () => {
    const evil = Array.from({ length: 100 }, (_, i) => `Disallow: /${"*a".repeat(240)}*b${i}\nAllow: /*${"a".repeat(480)}c${i}`).join("\n");
    const links = Array.from({ length: 200 }, (_, i) => `<a href="/${"a".repeat(250)}${i}">x</a>`).join("");
    const web: Web = {
      get: async (url) => {
        const path = new URL(url).pathname;
        if (path === "/robots.txt") return { url, final_url: url, status: 200, redirects: [], headers: { "content-type": "text/plain" }, text: `User-agent: *\nDisallow: /a\n${evil}`, bytes: 1, truncated: false, ms: 5 };
        if (path === "/sitemap.xml") return { url, final_url: url, status: 404, redirects: [], headers: {} as Record<string, string>, text: "", bytes: 0, truncated: false, ms: 5 };
        const body = html({ title: "Start page", body: links });
        return { url, final_url: url, status: 200, redirects: [], headers: { "content-type": "text/html" }, text: body, bytes: body.length, truncated: false, ms: 5 };
      },
    };
    const st = newCrawl("https://www.example.com/", 50);
    const t0 = Date.now();
    await crawlStep(st, web, { fetches: 15, deadline: Date.now() + 60_000 });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(st.robots?.disallow).toHaveLength(100);
    expect(st.skipped_by_robots).toHaveLength(100); // every link starts with /a
    expect(st.stage).toBe("done");
  });

  it("reads robots.txt from the start page's own scheme, and treats a server error or no answer as disallow-all", async () => {
    const page = (links: string) => html({ title: "Shop", body: links });
    const crawlWith = async (start: string, robots: (url: string) => Promise<{ status: number; text: string }>) => {
      const calls: string[] = [];
      const web: Web = {
        get: async (url) => {
          calls.push(url);
          const u = new URL(url);
          if (u.pathname === "/robots.txt") {
            const r = await robots(url);
            return { url, final_url: url, status: r.status, redirects: [], headers: { "content-type": "text/plain" }, text: r.text, bytes: r.text.length, truncated: false, ms: 5 };
          }
          if (u.pathname === "/sitemap.xml") return { url, final_url: url, status: 404, redirects: [], headers: {} as Record<string, string>, text: "", bytes: 0, truncated: false, ms: 5 };
          if (u.pathname === "/") {
            const body = page(`<a href="/cart/1">c</a><a href="/search?q=x">s</a><a href="/about">a</a>`);
            return { url, final_url: start, status: 200, redirects: [], headers: { "content-type": "text/html" }, text: body, bytes: body.length, truncated: false, ms: 5 };
          }
          const body = page("");
          return { url, final_url: url, status: 200, redirects: [], headers: { "content-type": "text/html" }, text: body, bytes: body.length, truncated: false, ms: 5 };
        },
      };
      const st = newCrawl(start, 10);
      for (let i = 0; i < 5 && st.stage !== "done"; i++) await crawlStep(st, web, { fetches: 15, deadline: Date.now() + 60_000 });
      return { st, calls };
    };

    // An http-only site: its rules are read over http and honoured.
    const plain = await crawlWith("http://shop.example.com/", async () => ({ status: 200, text: "User-agent: *\nDisallow: /cart/\nDisallow: /search" }));
    expect(plain.calls).toContain("http://shop.example.com/robots.txt");
    expect(plain.calls.some((c) => c.startsWith("https:"))).toBe(false);
    expect(plain.calls).toContain("http://shop.example.com/sitemap.xml");
    expect(plain.st.robots).toMatchObject({ found: true, disallow: ["/cart/", "/search"] });
    expect(plain.st.skipped_by_robots.sort()).toEqual(["http://shop.example.com/cart/1", "http://shop.example.com/search?q=x"]);
    expect(plain.st.pages.map((p) => p.url)).toEqual(["http://shop.example.com/", "http://shop.example.com/about"]);

    // 5xx and no answer: nothing past the start page, a note, no sitemap.
    for (const robots of [async () => ({ status: 503, text: "busy" }), async (): Promise<{ status: number; text: string }> => { throw new Error("could not connect"); }]) {
      const { st, calls } = await crawlWith("https://shop.example.com/", robots);
      expect(st.robots).toMatchObject({ found: true, unreadable: true, disallow: ["/"], blocks_all: true });
      expect(st.notes.join(" ")).toContain("robots.txt could not be read");
      expect(calls).toEqual(["https://shop.example.com/", "https://shop.example.com/robots.txt"]);
      expect(st.pages).toHaveLength(1);
      expect(st.skipped_by_robots).toHaveLength(3);
      expect(st.stage).toBe("done");
    }

    // 4xx: no robots.txt, so no rules.
    const absent = await crawlWith("https://shop.example.com/", async () => ({ status: 404, text: "nope" }));
    expect(absent.st.robots).toMatchObject({ found: false, status: 404, blocks_all: false });
    expect(absent.st.robots?.unreadable).toBeUndefined();
    expect(absent.st.pages).toHaveLength(4);
  });

  it("reads urlset and sitemapindex files", () => {
    expect(parseSitemap(SITEMAP).locs).toHaveLength(7);
    expect(parseSitemap('<sitemapindex><sitemap><loc>https://a.com/1.xml</loc></sitemap></sitemapindex>')).toEqual({ kind: "index", locs: ["https://a.com/1.xml"] });
    expect(parseSitemap("<html>nope</html>").kind).toBe("error");
  });

  it("extracts page facts with HTMLRewriter, Thai text and bad JSON-LD included", async () => {
    const page = html({
      lang: "th", title: "ร้านกาแฟ &amp; ขนม", desc: "d", h1: "หัวข้อ",
      head: `<script type="application/ld+json">{"@graph":[{"@type":"LocalBusiness"},{"@type":["Product","Thing"]}]}</script><script type="application/ld+json">{broken</script><meta property="og:title" content="t"><link rel="alternate" hreflang="en" href="/en">`,
      body: `<script>var hidden = "do not count";</script><h2>ส่วนหนึ่ง</h2><p>กาแฟอร่อย ราคาถูก</p><img src="/a"><img src="/b" alt="" width="1" height="1" loading="lazy">`,
    });
    const f = await parseHtml(page, "https://example.com/", (href) => (href.startsWith("/") ? { internal: `https://example.com${href}`, external: false } : { internal: null, external: true }));
    expect(f).toMatchObject({ lang: "th", title: "ร้านกาแฟ & ขนม", h1_count: 1, jsonld_errors: 1, favicon: false });
    expect(f.jsonld_types.sort()).toEqual(["LocalBusiness", "Product", "Thing"]);
    expect(f.images).toEqual({ count: 2, missing_alt: 1, missing_dims: 1, lazy: 1 });
    expect(f.words).toBeGreaterThan(2);
    expect(f.sample).not.toContain("hidden");
    expect(f.hreflang).toEqual([{ lang: "en", href: "/en" }]);
    expect(f.og).toEqual({ title: "t" });
  });

  it("stays within a tick's fetch budget and carries on in the next one", async () => {
    const many = (n: number) => html({ title: `Page ${n} title here`, h1: "x", body: `<p>${longText}</p>${Array.from({ length: 30 }, (_, i) => `<a href="/p${i}">p${i}</a>`).join("")}` });
    const calls: string[] = [];
    const web = {
      get: async (url: string) => {
        calls.push(url);
        const path = new URL(url).pathname;
        const body = path === "/robots.txt" || path === "/sitemap.xml" ? "" : many(1);
        return { url, final_url: url, status: path === "/robots.txt" || path === "/sitemap.xml" ? 404 : 200, redirects: [], headers: { "content-type": "text/html" }, text: body, bytes: body.length, truncated: false, ms: 5 };
      },
    };
    const st = newCrawl("https://big.example.com/", 30);
    await crawlStep(st, web, { fetches: 15, deadline: Date.now() + 60_000 });
    expect(calls.length).toBeLessThanOrEqual(15);
    expect(st.stage).toBe("pages");
    await crawlStep(st, web, { fetches: 15, deadline: Date.now() + 60_000 });
    expect(calls.length).toBeLessThanOrEqual(30);
    expect(st.pages.length).toBeGreaterThan(10);
    await crawlStep(st, web, { fetches: 15, deadline: Date.now() - 1 });
    expect(calls.length).toBeLessThanOrEqual(30);
  });

  it("keeps crawl.json to a few MB for a hostile site: 50 pages of a thousand long links each", async () => {
    const pad = (n: number, len: number) => `/${String(n).padStart(len, "0")}`;
    const hostile = (seed: number) =>
      html({
        title: "t".repeat(500), desc: "d".repeat(1000), h1: "h",
        head: Array.from({ length: 100 }, (_, i) => `<link rel="alternate" hreflang="x${i}" href="https://www.example.com/${"h".repeat(900)}"><meta property="og:k${i}" content="${"o".repeat(900)}">`).join(""),
        body: `<p>${longText.repeat(20)}</p>` +
          Array.from({ length: 1000 }, (_, i) => `<a href="${pad(seed * 1000 + i, i % 2 === 0 ? 250 : 2000)}">x</a>`).join(""),
      });
    let n = 0;
    const web = {
      get: async (url: string) => {
        const path = new URL(url).pathname;
        if (path === "/robots.txt" || path === "/sitemap.xml") return { url, final_url: url, status: 404, redirects: [], headers: { "content-type": "text/html" }, text: "", bytes: 0, truncated: false, ms: 5 };
        const body = hostile(n++);
        return { url, final_url: url, status: 200, redirects: [], headers: { "content-type": "text/html" }, text: body, bytes: body.length, truncated: false, ms: 5 };
      },
    };
    const st = newCrawl("https://www.example.com/", 50);
    for (let i = 0; i < 20 && st.stage !== "done"; i++) await crawlStep(st, web, { fetches: 15, deadline: Date.now() + 60_000 });
    expect(st.pages).toHaveLength(50);
    const size = JSON.stringify(st).length;
    expect(size).toBeLessThan(8_000_000); // without the URL cap this crawl kept over 20 MB
    expect(st.pages.every((p) => p.internal_links.length <= 200 && p.internal_links.every((l) => l.length <= MAX_URL_CHARS))).toBe(true);
    expect(st.seen.every((u) => u.length <= MAX_URL_CHARS)).toBe(true);
    expect(st.pages[1]!.links.internal).toBe(1000); // long links are still counted
  });

  it("cuts every captured text field: 50 pages of 1.5 MB titles, descriptions, headings and redirect URLs stay under 8 MB of crawl.json", async () => {
    // Each page puts its whole size cap into fields with no cap of their own
    // before this fix; uncut, these 50 pages kept about 70 MB.
    const big = (c: string, n: number) => c.repeat(n);
    const hostile = (seed: number) =>
      `<!doctype html><html lang="en"><head><title>${big("T", 300_000)}</title>` +
      `<meta name="description" content="${big("D", 600_000)}">` +
      `${Array.from({ length: 30 }, () => `<meta name="robots" content="${big("r", 1000)}">`).join("")}</head><body>` +
      `${Array.from({ length: 39 }, (_, i) => `<h${(i % 3) + 1}>${big("H", 10_000)}</h${(i % 3) + 1}>`).join("")}` +
      `<a href="/p${seed}">next</a><h2>${big("U", 100_000)}`; // an unclosed heading at the end
    const longHop = (i: number) => ({ status: 301, to: `https://www.example.com/r${i}?${big("z", 20_000)}` });
    let n = 0;
    const web: Web = {
      get: async (url) => {
        const path = new URL(url).pathname;
        if (path === "/robots.txt" || path === "/sitemap.xml") return { url, final_url: url, status: 404, redirects: [], headers: {} as Record<string, string>, text: "", bytes: 0, truncated: false, ms: 5 };
        const body = hostile(n++);
        const final = path === "/" ? `https://www.example.com/?${big("q", 50_000)}` : url;
        return { url, final_url: final, status: 200, redirects: Array.from({ length: 10 }, (_, i) => longHop(i)), headers: { "content-type": "text/html" }, text: body, bytes: body.length, truncated: false, ms: 5 };
      },
    };
    const st = newCrawl("https://www.example.com/", 50);
    for (let i = 0; i < 20 && st.stage !== "done"; i++) await crawlStep(st, web, { fetches: 15, deadline: Date.now() + 60_000 });
    expect(st.pages).toHaveLength(50);
    for (const p of st.pages) {
      expect(p.title.length).toBeLessThanOrEqual(MAX_TITLE_CHARS);
      expect(p.description.length).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
      expect(p.robots.length).toBeLessThanOrEqual(200);
      expect(p.headings.length).toBe(40);
      expect(p.headings.every((h) => h.t.length <= 160)).toBe(true);
      expect(p.final_url.length).toBeLessThanOrEqual(2000);
      expect(p.redirects.length).toBeLessThanOrEqual(6);
      expect(p.redirects.every((h) => h.to.length <= 500)).toBe(true);
      expect(new TextEncoder().encode(JSON.stringify(p)).byteLength).toBeLessThan(40_000);
    }
    expect(Object.values(st.responses).every((r) => (r.chain ?? []).every((h) => h.to.length <= 500))).toBe(true);
    expect(new TextEncoder().encode(JSON.stringify(st)).byteLength).toBeLessThan(8_000_000);
  }, 120_000);
});

describe("PageSpeed gateway", () => {
  const gateway = (handler: (call: FakeCall) => Response, apiKey?: string) => {
    const f = fakeFetch(handler);
    return { ...f, gw: new PageSpeedGateway({ apiKey, fetch: f.fetch }) };
  };

  it("keeps only scores, lab and field data and the top failing audits", async () => {
    const { gw, calls } = gateway(() => Response.json(PSI_BODY), "k-123");
    const r = await gw.forJob("job1").run("https://www.example.com/", "mobile");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.scores).toEqual({ performance: 62, seo: 91, accessibility: 80, "best-practices": 100 });
    expect(r.data.lab.lcp).toEqual({ display: "3.1 s", value: 3100 });
    expect(r.data.field?.metrics.lcp).toEqual({ percentile: 3000, category: "AVERAGE" });
    expect(r.data.issues.map((i) => i.id)).toEqual(["render-blocking-resources"]);
    const u = new URL(calls[0]!.url);
    expect(u.searchParams.get("strategy")).toBe("mobile");
    expect(u.searchParams.getAll("category")).toEqual(["performance", "seo", "accessibility", "best-practices"]);
    expect(u.searchParams.get("key")).toBe("k-123");
  });

  it("answers { ok: false } on 429, errors, junk and too-large bodies, never leaking the key", async () => {
    for (const [res, reason] of [
      [new Response("quota", { status: 429 }), "429"],
      [new Response("boom", { status: 500 }), "500"],
      [new Response("<html>", { status: 200 }), "not JSON"],
      [Response.json({ nothing: true }), "no Lighthouse"],
    ] as [Response, string][]) {
      const { gw } = gateway(() => res.clone(), "secret-key");
      const r = await gw.forJob("j").run("https://www.example.com/", "desktop");
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.reason).toContain(reason);
        expect(r.reason).not.toContain("secret-key");
      }
    }
    const big = gateway(() => new Response("x".repeat(8_100_000)));
    expect((await big.gw.forJob("j").run("https://www.example.com/", "mobile")).ok).toBe(false);
  });

  it("allows at most four calls per job", async () => {
    const { gw, calls } = gateway(() => Response.json(PSI_BODY));
    const job = gw.forJob("job-x");
    for (let i = 0; i < 4; i++) expect((await job.run("https://www.example.com/", "mobile")).ok).toBe(true);
    const fifth = await job.run("https://www.example.com/", "mobile");
    expect(fifth).toMatchObject({ ok: false });
    expect(calls).toHaveLength(4);
    expect((await gw.forJob("other-job").run("https://www.example.com/", "mobile")).ok).toBe(true);
  });

  it("counts the calls the job made in earlier invocations, so a new gateway cannot go past four", async () => {
    const { gw, calls } = gateway(() => Response.json(PSI_BODY));
    expect(await gw.forJob("job-y").run("https://www.example.com/", "mobile", { priorCalls: 4 })).toMatchObject({ ok: false, reason: "at most 4 PageSpeed calls per job" });
    expect(calls).toHaveLength(0);
    const fresh = gateway(() => Response.json(PSI_BODY));
    const job = fresh.gw.forJob("job-z");
    expect((await job.run("https://www.example.com/", "mobile", { priorCalls: 2 })).ok).toBe(true);
    expect((await job.run("https://www.example.com/", "desktop", { priorCalls: 0 })).ok).toBe(true);
    expect((await job.run("https://www.example.com/", "desktop")).ok).toBe(false);
    expect(fresh.calls).toHaveLength(2);
  });
});

describe("estimate", () => {
  it("bounds the cost: a worst-case order prices every request at its widest and validates as batch params", () => {
    const o = seoOrder({ max_pages: 50, business: "ก".repeat(2000), keywords: Array.from({ length: 20 }, () => "k".repeat(100)), competitors: ["a.com", "b.com", "c.com", "d.com", "e.com"], depth: "deep" });
    const p = normalize(o);
    const src = widestSource(p);
    const a = buildPassA(src);
    const b = buildPassB(src, widestAnalysis(src));
    expect(batchEngine.validate(o, a)).toEqual([]);
    expect(batchEngine.validate(o, b)).toEqual([]);
    expect((a.items as unknown[]).length).toBe(11);
    const est = buildRegistry().get("seo.audit")!.estimate(o, { pricing: PRICING });
    expect(est.requests).toBe(11 + 5 + 1);
    expect(est.max_micro).toBeGreaterThan(est.min_micro);
    expect(est.models.sort()).toEqual(["opus", "sonnet"]);
    // Deep costs more than standard for the same site.
    const std = buildRegistry().get("seo.audit")!.estimate(seoOrder({ max_pages: 50 }), { pricing: PRICING });
    expect(est.max_micro).toBeGreaterThan(std.max_micro);
  });

  it("cuts text by JSON size so a cut piece never exceeds its limit", () => {
    for (const s of ["x".repeat(500), "ก".repeat(500), "\n".repeat(500), "😀".repeat(300), "a\u0001b".repeat(100)]) {
      expect(jsonLen(cutJson(s, 200))).toBeLessThanOrEqual(200);
    }
  });
});

describe("seo.audit run", () => {
  it("leaves room for other jobs: a tick starts new work for at most about three minutes", () => {
    expect(TICK_MS).toBeLessThanOrEqual(3 * 60_000);
  });

  it("crawls the fake site, then runs analysis, research and the report, and spends no more than the estimate", async () => {
    const { id, estimate } = await approvedJob({ keywords: ["รองเท้า"], competitors: ["rival.com"], business: "Example Shop sells things in Bangkok" });
    const world = fakeWorld();
    const svc = services(world.fetch);
    const job = await drive(svc, world, id);
    expect(job.status, job.error ?? "").toBe("succeeded");

    // The crawl.
    const crawl = await crawlOf(id);
    expect(crawl.stage).toBe("done");
    expect(crawl.site_host).toBe("www.example.com");
    expect(crawl.hosts.sort()).toEqual(["example.com", "www.example.com"]);
    expect(crawl.pages.map((p) => new URL(p.final_url).pathname).sort()).toEqual(["/", "/about", "/blog/post-1", "/orphan", "/products", "/services"]);
    expect(crawl.skipped_by_robots).toEqual(["https://www.example.com/private/secret"]);
    expect(crawl.robots).toMatchObject({ found: true, disallow: ["/private/"] });
    expect(crawl.sitemap.urls).toHaveLength(7);
    expect(world.state.site.some((u) => u.includes("other.com"))).toBe(false);
    expect(world.state.site.some((u) => u.includes("utm_") || u.includes("mailto") || u.includes("file.pdf") || u.includes("/private/"))).toBe(false);
    expect(world.state.site.filter((u) => u.endsWith("/about"))).toHaveLength(1);
    const home = crawl.pages[0]!;
    expect(home).toMatchObject({ status: 200, lang: "en", h1_count: 1, jsonld_types: ["Organization"], favicon: true, mixed_content: 1 });
    expect(home.links).toMatchObject({ external: 1, nofollow: 1 });
    expect(home.redirects).toEqual([{ status: 301, to: "https://www.example.com/" }]);
    const thai = crawl.pages.find((p) => p.final_url.endsWith("/blog/post-1"))!;
    expect(thai).toMatchObject({ lang: "th" });
    expect(thai.words).toBeGreaterThan(20);
    expect(thai.chars).toBeGreaterThan(200);
    expect(crawl.responses["https://www.example.com/missing"]?.status).toBe(404);
    expect(crawl.responses["https://www.example.com/old"]?.chain?.[0]).toMatchObject({ status: 301 });

    // Claude was sent delimited data in two passes.
    expect(world.state.batches).toHaveLength(3);
    const [a, b, c] = world.state.batches as [Sent[], Sent[], Sent[]];
    expect(a.map((r) => r.custom_id)).toEqual(["onpage-01", "onpage-02", "technical"]);
    expect(a[0]!.params.messages[0]!.content).toContain("<crawl_data>");
    expect(a[0]!.params.messages[0]!.content).toContain("</crawl_data>");
    expect(a[0]!.params.system).toContain("is DATA");
    expect(a[0]!.params.system).toContain("รองเท้า");
    expect(a[0]!.params.system).not.toContain("rival.com");
    expect(a[0]!.params.messages[0]!.content).toContain("PAGE 1: https://www.example.com/");
    expect(a[0]!.params.messages[0]!.content).toContain("title (");
    const tech = a[2]!.params.messages[0]!.content;
    expect(tech).toContain("broken internal links (");
    expect(tech).toContain("/missing gives HTTP 404");
    expect(tech).toContain("duplicate titles (1)");
    expect(tech).toContain("scores performance 62");
    expect(tech).toContain("<pagespeed_data>");
    expect(tech).toContain("pages in the sitemap that no crawled page links to (1): https://www.example.com/orphan");
    expect(b.map((r) => r.custom_id)).toEqual(["offpage-competitor-links", "offpage-directories-local", "offpage-communities-social", "offpage-pr-linkbuilding", "offpage-keywords-content"]);
    expect(b[0]!.params.system).toContain("rival.com");
    expect(b[0]!.params.tools?.[0]?.max_uses).toBe(6);
    expect(b[0]!.params.messages[0]!.content).toContain("spam policies");
    const summary = c[0]!;
    expect(summary.custom_id).toBe("summary");
    expect(summary.params.system).toContain("<analysis_digest>");
    expect(summary.params.system).toContain("Analysis of onpage-01");
    expect(summary.params.model).toBe("claude-sonnet-5-5");
    expect(summary.params.max_tokens).toBe(16_000);
    expect(world.state.psi).toHaveLength(4);

    // Outputs: the report first, markdown everywhere, the crawl table last.
    const out = await outputsOf(id);
    expect(out.items.map((i) => i.id)).toEqual([
      "_summary", "onpage-01", "onpage-02", "technical", "offpage-competitor-links", "offpage-directories-local", "offpage-communities-social", "offpage-pr-linkbuilding", "offpage-keywords-content", "crawl-data",
    ]);
    expect(out.items.every((i) => i.format === "markdown")).toBe(true);
    expect(out.items[0]!.text).toContain("Shop needs titles and links");
    const table = out.items.at(-1)!.text;
    expect(table).toContain("| 1 | https://www.example.com/ | 200 |");
    expect(table).toContain("https://www.example.com/missing - HTTP 404");
    expect(table).toContain("https://www.example.com/orphan");
    const result = JSON.parse(job.result_json!) as JobResult;
    expect(result.summary).toContain("Crawled 6 pages of www.example.com");
    expect(result.summary).toContain("Shop needs titles and links");

    // Money: the estimate bounds both the batch params and the ledger.
    const paramsA = (await (await env.RESULTS.get(`results/${id}/params-a.json`))!.json()) as Record<string, unknown>;
    const paramsB = (await (await env.RESULTS.get(`results/${id}/params-b.json`))!.json()) as Record<string, unknown>;
    const real = batchEngine.estimate(seoOrder(), paramsA, { pricing: PRICING }).max_micro + batchEngine.estimate(seoOrder(), paramsB, { pricing: PRICING }).max_micro;
    expect(real).toBeLessThanOrEqual(estimate.max_micro);
    expect(job.spent_micro).toBeGreaterThan(0);
    expect(job.spent_micro).toBeLessThanOrEqual(estimate.max_micro);
    expect(job.reserved_micro).toBe(0);
  });

  it("deep depth searches more and has a stronger model write the report", async () => {
    const { id } = await approvedJob({ depth: "deep", pagespeed: false });
    const world = fakeWorld();
    const job = await drive(services(world.fetch), world, id);
    expect(job.status, job.error ?? "").toBe("succeeded");
    const b = world.state.batches[1]!;
    const report = world.state.batches[2]![0]!;
    expect(b[0]!.params.tools?.[0]?.max_uses).toBe(10);
    expect(report.params.model).toBe("claude-opus-5-5");
    expect(report.params.max_tokens).toBe(24_000);
    expect(world.state.psi).toHaveLength(0);
    expect(world.state.batches[0]![2]!.params.messages[0]!.content).toContain("PageSpeed was not requested");
  });

  it("goes on without PageSpeed when Google answers 429", async () => {
    const { id } = await approvedJob();
    const world = fakeWorld({ psi: "429" });
    const job = await drive(services(world.fetch), world, id);
    expect(job.status, job.error ?? "").toBe("succeeded");
    const tech = world.state.batches[0]![2]!.params.messages[0]!.content;
    expect(tech).toContain("not available: PageSpeed quota reached (HTTP 429)");
    const table = (await outputsOf(id)).items.at(-1)!.text;
    expect(table).toContain("PageSpeed quota reached");
  });

  it("fails clearly, without calling Claude, when no HTML page can be crawled", async () => {
    const { id } = await approvedJob();
    const world = fakeWorld({ psi: "ok", siteStatus: 503 });
    const job = await drive(services(world.fetch), world, id);
    expect(job).toMatchObject({ status: "failed", spent_micro: 0, reserved_micro: 0 });
    expect(job.error).toContain("No HTML page could be crawled");
    expect(world.state.anthropic).toBe(0);
    expect(world.state.psi).toHaveLength(0);
  });

  it("ends cleanly, without calling Claude or PageSpeed, when robots.txt answers a server error", async () => {
    const { id } = await approvedJob();
    const world = fakeWorld({ psi: "ok", robotsStatus: 503 });
    const job = await drive(services(world.fetch), world, id);
    expect(job).toMatchObject({ status: "failed", spent_micro: 0, reserved_micro: 0 });
    expect(job.error).toMatch(/^robots\.txt could not be read \(HTTP 503\)/);
    expect(world.state.anthropic).toBe(0);
    expect(world.state.psi).toHaveLength(0);
    // The start page (through its redirect) and robots.txt: nothing else.
    expect(world.state.site).toEqual(["http://example.com/", "https://www.example.com/", "https://www.example.com/robots.txt"]);
  });

  it("keeps the analysis when the research and report fail", async () => {
    const { id } = await approvedJob();
    const world = fakeWorld({
      psi: "ok",
      answer: (r) => (r.custom_id.startsWith("offpage") ? { type: "errored", error: { type: "error", error: { type: "api_error", message: "x" } } } : succeeded(r, `Analysis of ${r.custom_id}`)),
    });
    const job = await drive(services(world.fetch), world, id);
    expect(job.status, job.error ?? "").toBe("succeeded");
    const out = await outputsOf(id);
    expect(out.items[0]).toMatchObject({ id: "_summary", status: "missing", text: "" });
    expect(out.items.map((i) => i.id)).toContain("onpage-01");
    expect(JSON.parse(job.result_json!).summary).toContain("final report could not be written");
  });

  it("commits the report under forge/seo/<job_id>/ when asked", async () => {
    const { id } = await approvedJob({ save_to_repo: true, pagespeed: false });
    const world = fakeWorld();
    const job = await drive(services(world.fetch), world, id);
    expect(job.status, job.error ?? "").toBe("succeeded");
    const result = JSON.parse(job.result_json!) as JobResult;
    expect(result).toMatchObject({ branch: `forge/${id}`, pr_url: "https://github.test/pr/9" });
    expect(result.files).toContain(`forge/seo/${id}/report.md`);
    expect(result.files).toContain(`forge/seo/${id}/crawl-data.md`);
    const tree = world.state.github.find((c) => c.url.endsWith("/git/trees"))?.body as { tree: { path: string }[] };
    expect(tree.tree.every((f) => f.path.startsWith(`forge/seo/${id}/`))).toBe(true);
  });

  it("reaches the ceiling path: nothing is sent to Claude when the worst case does not fit the cap, or the stop switch is on", async () => {
    const small = await approvedJob({ pagespeed: false }, 5_000);
    const world = fakeWorld();
    const job = await drive(services(world.fetch), world, small.id);
    expect(job).toMatchObject({ status: "budget_stopped", spent_micro: 0, reserved_micro: 0 });
    expect(world.state.anthropic).toBe(0);

    const stopped = await approvedJob({ pagespeed: false });
    await updateSettings(db, { kill_switch: true }, OWNER, T0);
    const again = await drive(services(world.fetch), world, stopped.id);
    expect(again.status).toBe("failed");
    expect(world.state.anthropic).toBe(0);
  });
});

describe("seo.audit is safe to cut off at any point", () => {
  /** The real context, with every checkpoint and batch submission logged (and optionally a death right after a submission). */
  async function loggedContext(svc: ReturnType<typeof services>, job: JobRow, opts: { dieAfterSubmit?: boolean } = {}) {
    const type = buildRegistry().get("seo.audit")!;
    const real = await svc.runner.makeContext(job, type);
    const log: (string | { checkpoint: unknown })[] = [];
    let submitted = false;
    const ctx: JobContext = {
      ...real,
      checkpoint: async (step) => {
        if (opts.dieAfterSubmit && submitted) throw new Error("the invocation was killed");
        log.push({ checkpoint: step.state });
        await real.checkpoint(step);
      },
      claude: {
        ...real.claude,
        submitBatch: async (stage, requests) => {
          log.push(`submit ${stage}`);
          const r = await real.claude.submitBatch(stage, requests);
          submitted = true;
          return r;
        },
      },
    };
    return { ctx, log, type };
  }

  const stateOf = async (id: string) => JSON.parse((await getJob(db, id)).state_json!) as Record<string, unknown>;

  it("start() makes no outside call: no crawl, no PageSpeed, no batch", async () => {
    const { id } = await approvedJob();
    const world = fakeWorld();
    await startJob(services(world.fetch).runner, id);
    expect(world.calls).toHaveLength(0);
    expect(await env.RESULTS.get(`results/${id}/crawl.json`)).toBeNull();
    const job = await getJob(db, id);
    expect(job.status).toBe("running");
    expect(JSON.parse(job.state_json!)).toEqual({ v: 1, phase: "crawl" });
  });

  it("recovers from a missing state from what R2 already holds, fetching no page twice", async () => {
    const { id } = await approvedJob();
    const world = fakeWorld();
    const svc = services(world.fetch);
    await startJob(svc.runner, id);
    // A tick that crawled a little and died before its state was saved.
    const partial = newCrawl("http://example.com/", 6);
    await crawlStep(partial, new WebFetcher(world.fetch), { fetches: 4, deadline: Date.now() + 60_000 });
    expect(partial.stage).toBe("pages");
    await env.RESULTS.put(`results/${id}/crawl.json`, JSON.stringify(partial));
    await db.prepare("UPDATE jobs SET state_json = NULL WHERE id = ?").bind(id).run();

    for (let i = 0; i < 10 && (await getJob(db, id)).status === "running"; i++) {
      if (world.state.batches.length > 0) world.state.ended = true;
      await tick(svc.runner);
    }
    const job = await getJob(db, id);
    expect(job.status, job.error ?? "").toBe("succeeded");
    expect(world.state.site.filter((u) => u === "https://www.example.com/robots.txt")).toHaveLength(1);
    expect(world.state.site.filter((u) => u.endsWith("/about"))).toHaveLength(1);
    expect(world.state.batches).toHaveLength(3);
    expect(world.state.psi).toHaveLength(4);
  });

  it("holds the PageSpeed cap across invocations with the count kept in R2", async () => {
    const { id } = await approvedJob();
    const world = fakeWorld();
    const svc = services(world.fetch);
    await startJob(svc.runner, id);
    // Three calls were made by earlier invocations (each with its own gateway) before their results were saved.
    await env.RESULTS.put(`results/${id}/pagespeed-calls.json`, JSON.stringify({ calls: 3 }));
    for (let i = 0; i < 10 && (await getJob(db, id)).status === "running"; i++) {
      if (world.state.batches.length > 0) world.state.ended = true;
      await tick(services(world.fetch).runner);
    }
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect(world.state.psi).toHaveLength(1);
    const runs = (await (await env.RESULTS.get(`results/${id}/pagespeed.json`))!.json()) as { result: { ok: boolean; reason?: string } }[];
    expect(runs).toHaveLength(4);
    expect(runs.filter((r) => !r.result.ok && r.result.reason === "at most 4 PageSpeed calls per job")).toHaveLength(3);
    expect((await (await env.RESULTS.get(`results/${id}/pagespeed-calls.json`))!.json())).toEqual({ calls: 4 });
  });

  it("checkpoints a marker before every paid batch and its id right after, for all three submissions", async () => {
    const { id } = await approvedJob({ pagespeed: false });
    const world = fakeWorld();
    const svc = services(world.fetch);
    await startJob(svc.runner, id);
    const { ctx, log, type } = await loggedContext(svc, await getJob(db, id));

    // Crawl and pass A, in one call.
    const a = await type.onTick(await getJob(db, id), ctx);
    expect(log).toEqual([
      { checkpoint: { v: 1, phase: "analysis", submitting: "analysis" } },
      "submit answer",
      { checkpoint: { v: 1, phase: "analysis", engine: { stage: "answer", batch_id: "msgbatch_test" } } },
    ]);
    expect(await stateOf(id)).toEqual(a.state); // saved before the runner saw the step

    // Pass A ends: pass B is submitted.
    world.state.ended = true;
    log.length = 0;
    const b = await type.onTick(await getJob(db, id), ctx);
    expect(log).toEqual([
      { checkpoint: { v: 1, phase: "research", submitting: "research" } },
      "submit answer",
      { checkpoint: { v: 1, phase: "research", engine: { stage: "answer", batch_id: "msgbatch_test1" } } },
    ]);
    expect(await stateOf(id)).toEqual(b.state);

    // Pass B ends: the report is submitted.
    log.length = 0;
    const c = await type.onTick(await getJob(db, id), ctx);
    expect(log).toEqual([
      { checkpoint: { v: 1, phase: "research", engine: { stage: "answer", batch_id: "msgbatch_test1" }, submitting: "report" } },
      "submit summary",
      { checkpoint: { v: 1, phase: "research", engine: { stage: "summary", batch_id: "msgbatch_test2" } } },
    ]);
    expect(await stateOf(id)).toEqual(c.state);
  });

  it("never pays twice when the invocation dies between a submission and saving its id", async () => {
    const { id } = await approvedJob({ pagespeed: false });
    const world = fakeWorld();
    const svc = services(world.fetch);
    await startJob(svc.runner, id);
    const { ctx, type } = await loggedContext(svc, await getJob(db, id), { dieAfterSubmit: true });
    await expect(type.onTick(await getJob(db, id), ctx)).rejects.toThrow("killed");
    expect(world.state.batches).toHaveLength(1);
    expect(await stateOf(id)).toEqual({ v: 1, phase: "analysis", submitting: "analysis" });

    await db.prepare("UPDATE jobs SET lease_until = NULL WHERE id = ?").bind(id).run(); // the dead invocation's lease runs out
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("rather than risk paying for the same batch twice");
    expect(world.state.batches).toHaveLength(1);
  });
});
