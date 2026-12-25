import type { JobOutputs } from "../../core/registry";
import { analyse, pageIssues, type CrawlState } from "./crawl";
import type { PsiRun } from "./prompts";
import { escapeCell, oneLine } from "./text";

type Item = JobOutputs["items"][number];

const LABELS = {
  th: {
    site: "ข้อมูลเว็บไซต์", start: "URL เริ่มต้น", pages: "จำนวนหน้าที่ตรวจ", requests: "จำนวนคำขอ", https: "HTTPS", hsts: "หน้าที่มี HSTS", avgMs: "เวลาตอบสนองเฉลี่ย", avgKb: "ขนาดหน้าเฉลี่ย",
    robots: "robots.txt", sitemap: "Sitemap", found: "พบ", missing: "ไม่พบ", urls: "URL ในแผนผัง", notCrawled: "อยู่ในแผนผังแต่ไม่ได้ตรวจ",
    issues: "ปัญหาระดับเว็บไซต์", broken: "ลิงก์ภายในที่เสีย", redirects: "การเปลี่ยนเส้นทาง", dupTitle: "title ซ้ำกัน", dupDesc: "meta description ซ้ำกัน",
    noTitle: "หน้าที่ไม่มี title", noDesc: "หน้าที่ไม่มี meta description", noH1: "หน้าที่ไม่มี H1", noCanon: "หน้าที่ไม่มี canonical", canonElse: "canonical ชี้ไปที่อื่น",
    noindex: "หน้า noindex", orphans: "หน้าในแผนผังที่ไม่มีลิงก์ภายในมาถึง", none: "ไม่พบ", perPage: "รายหน้า", speed: "PageSpeed", note: "หมายเหตุ", skipped: "URL ที่ข้ามเพราะ robots.txt",
    yes: "ใช่", no: "ไม่",
  },
  en: {
    site: "Site facts", start: "Start URL", pages: "Pages audited", requests: "Requests made", https: "HTTPS", hsts: "Pages with HSTS", avgMs: "Average response time", avgKb: "Average page size",
    robots: "robots.txt", sitemap: "Sitemap", found: "found", missing: "not found", urls: "URLs in the sitemap", notCrawled: "In the sitemap but not audited",
    issues: "Site-level issues", broken: "Broken internal links", redirects: "Redirects", dupTitle: "Duplicate titles", dupDesc: "Duplicate meta descriptions",
    noTitle: "Pages without a title", noDesc: "Pages without a meta description", noH1: "Pages without an H1", noCanon: "Pages without a canonical", canonElse: "Canonical pointing elsewhere",
    noindex: "noindex pages", orphans: "Sitemap pages no audited page links to", none: "none found", perPage: "Page by page", speed: "PageSpeed", note: "Notes", skipped: "URLs skipped because of robots.txt",
    yes: "yes", no: "no",
  },
} as const;

const bullets = (items: string[], none: string): string => (items.length > 0 ? items.map((i) => `- ${i}`).join("\n") : `- ${none}`);

/** The deterministic part of the audit, made by code and not by Claude. */
export function crawlDataMarkdown(crawl: CrawlState, psi: PsiRun[], language: "th" | "en"): string {
  const L = LABELS[language];
  const f = analyse(crawl);
  const out: string[] = [];
  out.push(`## ${L.site}`);
  out.push(
    bullets(
      [
        `${L.start}: ${f.start_url}`,
        `${L.pages}: ${f.pages_crawled}`,
        `${L.requests}: ${f.fetches}`,
        `${L.https}: ${f.https ? L.yes : L.no}; ${L.hsts}: ${f.hsts_pages}/${f.pages_crawled}`,
        `${L.avgMs}: ${f.avg_ms} ms; ${L.avgKb}: ${f.avg_kb} KB`,
        `${L.robots}: ${f.robots.found ? `${L.found} (HTTP ${f.robots.status})` : L.missing}${f.robots.blocks_all ? " - blocks everything" : ""}`,
        `${L.sitemap}: ${f.sitemap.found ? L.found : L.missing}; ${L.urls}: ${f.sitemap.urls}; ${L.notCrawled}: ${f.sitemap.not_crawled}`,
        ...f.notes.map((n) => `${L.note}: ${oneLine(n)}`),
      ],
      L.none,
    ),
  );

  out.push(`\n## ${L.issues}`);
  const u = (s: string) => escapeCell(s);
  out.push(`\n### ${L.broken}\n${bullets(f.broken_links.map((b) => `${u(b.url)} - HTTP ${b.status} - ${b.from.map(u).join(", ")}`), L.none)}`);
  out.push(`\n### ${L.redirects}\n${bullets(f.redirects.map((r) => `${u(r.url)} - ${r.hops} hop(s): ${r.chain.map(u).join(" > ")}`), L.none)}`);
  out.push(`\n### ${L.dupTitle}\n${bullets(f.duplicate_titles.map((d) => `${u(d.title)}: ${d.urls.map(u).join(", ")}`), L.none)}`);
  out.push(`\n### ${L.dupDesc}\n${bullets(f.duplicate_descriptions.map((d) => `${u(d.description)}: ${d.urls.map(u).join(", ")}`), L.none)}`);
  out.push(`\n### ${L.noTitle}\n${bullets(f.missing.title.map(u), L.none)}`);
  out.push(`\n### ${L.noDesc}\n${bullets(f.missing.description.map(u), L.none)}`);
  out.push(`\n### ${L.noH1}\n${bullets(f.missing.h1.map(u), L.none)}`);
  out.push(`\n### ${L.noCanon}\n${bullets(f.missing.canonical.map(u), L.none)}`);
  out.push(`\n### ${L.canonElse}\n${bullets(f.canonical_elsewhere.map((c) => `${u(c.url)} -> ${u(c.canonical)}`), L.none)}`);
  out.push(`\n### ${L.noindex}\n${bullets(f.noindex.map(u), L.none)}`);
  out.push(`\n### ${L.orphans}\n${bullets(f.orphans.map(u), L.none)}`);
  out.push(`\n### ${L.skipped}\n${bullets(f.robots.skipped_by_robots.map(u), L.none)}`);

  if (psi.length > 0) {
    out.push(`\n## ${L.speed}`);
    out.push("\n| URL | Device | Performance | SEO | Accessibility | Best practices | LCP | CLS | TBT |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const r of psi) {
      if (!r.result.ok) {
        out.push(`| ${u(r.url)} | ${r.strategy} | ${u(r.result.reason)} | | | | | | |`);
        continue;
      }
      const d = r.result.data;
      out.push(
        `| ${u(r.url)} | ${r.strategy} | ${d.scores.performance ?? "-"} | ${d.scores.seo ?? "-"} | ${d.scores.accessibility ?? "-"} | ${d.scores["best-practices"] ?? "-"} | ${u(d.lab.lcp?.display ?? "-")} | ${u(d.lab.cls?.display ?? "-")} | ${u(d.lab.tbt?.display ?? "-")} |`,
      );
    }
  }

  out.push(`\n## ${L.perPage}`);
  out.push("\n| # | URL | HTTP | ms | Title | Description | H1 | Words | Issues |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  crawl.pages.forEach((p, i) => {
    out.push(
      `| ${i + 1} | ${u(p.final_url)} | ${p.status} | ${p.ms} | ${p.title_len} | ${p.description_len} | ${p.h1_count} | ${p.words} | ${u(pageIssues(p).join("; ") || "-")} |`,
    );
  });
  return out.join("\n");
}

export function headlineOf(report: string): string {
  for (const raw of report.split("\n")) {
    const t = raw.replace(/^[\s#>*_`\-0-9.)]+/, "").replace(/[*_`]/g, "").trim();
    if (t !== "") return t.slice(0, 200);
  }
  return "";
}

export function asMarkdown(items: Item[]): Item[] {
  return items.map((i) => ({ ...i, format: "markdown" as const }));
}
