import { decodeEntities, oneLine } from "./text";

/** What the crawl keeps from one HTML page. All of it deterministic; nothing here calls a model. */
export interface PageFacts {
  url: string;
  final_url: string;
  status: number;
  redirects: { status: number; to: string }[];
  ms: number;
  bytes: number;
  truncated: boolean;
  content_type: string;
  headers: { x_robots_tag: string; cache_control: string; content_encoding: string; hsts: boolean; csp: boolean };
  lang: string;
  title: string;
  title_len: number;
  description: string;
  description_len: number;
  robots: string;
  canonical: string;
  hreflang: { lang: string; href: string }[];
  viewport: string;
  charset: string;
  og: Record<string, string>;
  twitter: Record<string, string>;
  jsonld_types: string[];
  jsonld_errors: number;
  headings: { l: number; t: string }[];
  h1_count: number;
  words: number;
  chars: number;
  images: { count: number; missing_alt: number; missing_dims: number; lazy: number };
  links: { internal: number; external: number; nofollow: number };
  internal_links: string[];
  mixed_content: number;
  mixed_samples: string[];
  favicon: boolean;
  sample: string;
}

export type ParsedHtml = Omit<PageFacts, "url" | "final_url" | "status" | "redirects" | "ms" | "bytes" | "truncated" | "content_type" | "headers">;

const MAX_TEXT_CHARS = 300_000;
/**
 * Text fields are cut as they are captured, not only when they are used:
 * PageFacts lands in crawl.json, which is read and written whole every tick,
 * and a hostile page may put a 1.5 MB string in any of them.
 */
export const MAX_TITLE_CHARS = 2000;
export const MAX_DESCRIPTION_CHARS = 1000;
const MAX_HEADING_RAW_CHARS = 1000;
const MAX_HEADING_CHARS = 160;
const MAX_HEADINGS = 40;
const MAX_INTERNAL_LINKS = 200;
const SAMPLE_CHARS = 1500;
const THAI = /[\u0e00-\u0e7f]/;

function countWords(text: string): number {
  if (text === "") return 0;
  if (THAI.test(text)) {
    try {
      const seg = new Intl.Segmenter("th", { granularity: "word" });
      let n = 0;
      for (const s of seg.segment(text.slice(0, 100_000))) if (s.isWordLike) n++;
      if (text.length > 100_000) n = Math.round((n * text.length) / 100_000);
      return n;
    } catch {
      return Math.round(text.replace(/\s+/g, "").length / 5);
    }
  }
  return text.split(" ").filter(Boolean).length;
}

function jsonLdTypes(value: unknown, out: Set<string>, depth = 0): void {
  if (depth > 6 || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const v of value.slice(0, 50)) jsonLdTypes(v, out, depth + 1);
    return;
  }
  const o = value as Record<string, unknown>;
  const t = o["@type"];
  if (typeof t === "string") out.add(t.slice(0, 60));
  else if (Array.isArray(t)) for (const x of t.slice(0, 5)) if (typeof x === "string") out.add(x.slice(0, 60));
  if (Array.isArray(o["@graph"])) jsonLdTypes(o["@graph"], out, depth + 1);
  for (const k of ["mainEntity", "itemListElement", "publisher", "author", "offers"]) if (k in o) jsonLdTypes(o[k], out, depth + 1);
}

/**
 * Reads one page with HTMLRewriter. `resolve` turns a link's href into a
 * normalised same-site URL, or null for off-site and unusable links.
 */
export async function parseHtml(html: string, finalUrl: string, resolve: (href: string) => { internal: string | null; external: boolean; list?: boolean }): Promise<ParsedHtml> {
  let lang = "";
  let title: string | null = null;
  let titleOpen = false;
  let description = "";
  let robots = "";
  let canonical = "";
  let viewport = "";
  let charset = "";
  let favicon = false;
  const hreflang: { lang: string; href: string }[] = [];
  const og: Record<string, string> = {};
  const twitter: Record<string, string> = {};
  const types = new Set<string>();
  let jsonldErrors = 0;
  let ldBuf = "";
  let ldActive = false;
  const headings: { l: number; t: string }[] = [];
  let h1Count = 0;
  let cur: { l: number; t: string } | null = null;
  const images = { count: 0, missing_alt: 0, missing_dims: 0, lazy: 0 };
  const links = { internal: 0, external: 0, nofollow: 0 };
  const internal = new Set<string>();
  let mixed = 0;
  const mixedSamples: string[] = [];
  let skip = 0;
  let visible = "";
  const httpsPage = finalUrl.startsWith("https:");

  const mixedCheck = (value: string | null) => {
    if (!httpsPage || value === null) return;
    if (/^http:\/\//i.test(value.trim())) {
      mixed++;
      if (mixedSamples.length < 5) mixedSamples.push(value.trim().slice(0, 200));
    }
  };

  const rewriter = new HTMLRewriter()
    .on("html", { element: (el) => void (lang = (el.getAttribute("lang") ?? "").trim().slice(0, 20)) })
    .on("title", {
      element(el) {
        if (title === null) {
          title = "";
          titleOpen = true;
          el.onEndTag(() => void (titleOpen = false));
        }
      },
      text(t) {
        if (titleOpen && title !== null && title.length < MAX_TITLE_CHARS) title = (title + t.text).slice(0, MAX_TITLE_CHARS);
      },
    })
    .on("meta", {
      element(el) {
        const name = (el.getAttribute("name") ?? "").toLowerCase();
        const prop = (el.getAttribute("property") ?? "").toLowerCase();
        const content = el.getAttribute("content");
        const cs = el.getAttribute("charset");
        if (cs) charset = cs.trim().slice(0, 40);
        if ((el.getAttribute("http-equiv") ?? "").toLowerCase() === "content-type" && content) {
          const m = /charset=([\w-]+)/i.exec(content);
          if (m && !charset) charset = m[1]!;
        }
        if (content === null) return;
        if (name === "description" && description === "") description = content.slice(0, MAX_DESCRIPTION_CHARS);
        else if (name === "robots" || name === "googlebot") robots = (robots ? `${robots}, ${content}` : content).slice(0, 200);
        else if (name === "viewport") viewport = content.slice(0, 200);
        else if (prop.startsWith("og:") && Object.keys(og).length < 30) og[prop.slice(3, 40)] = oneLine(content).slice(0, 300);
        else if ((name.startsWith("twitter:") || prop.startsWith("twitter:")) && Object.keys(twitter).length < 30) twitter[(name || prop).slice(8, 48)] = oneLine(content).slice(0, 300);
      },
    })
    .on("link", {
      element(el) {
        const rel = (el.getAttribute("rel") ?? "").toLowerCase().split(/\s+/);
        const href = el.getAttribute("href");
        if (rel.includes("canonical") && href && canonical === "") canonical = href.trim().slice(0, 500);
        else if (rel.includes("alternate") && el.getAttribute("hreflang") && href && hreflang.length < 60) {
          hreflang.push({ lang: el.getAttribute("hreflang")!.trim().slice(0, 20), href: href.trim().slice(0, 200) });
        } else if (rel.includes("icon")) favicon = true;
        if (rel.includes("stylesheet")) mixedCheck(href);
      },
    })
    // One handler for every element whose text is not visible: a second one on the
    // same element would replace this one's end-tag callback.
    .on("script, style, noscript, template, svg", {
      element(el) {
        skip++;
        const ld = el.tagName === "script" && (el.getAttribute("type") ?? "").toLowerCase().trim() === "application/ld+json";
        ldActive = ld;
        if (ld) ldBuf = "";
        el.onEndTag(() => {
          skip--;
          if (ld) {
            try {
              jsonLdTypes(JSON.parse(ldBuf), types);
            } catch {
              jsonldErrors++;
            }
            ldBuf = "";
            ldActive = false;
          }
        });
      },
      text(t) {
        if (ldActive && ldBuf.length < 200_000) ldBuf += t.text;
      },
    })
    .on("script[src], iframe[src], source[src], video[src], audio[src], img[src]", { element: (el) => mixedCheck(el.getAttribute("src")) })
    .on("h1, h2, h3", {
      element(el) {
        const l = Number(el.tagName[1]);
        if (l === 1) h1Count++;
        cur = { l, t: "" };
        const mine = cur;
        if (headings.length < MAX_HEADINGS) headings.push(mine);
        el.onEndTag(() => {
          mine.t = oneLine(mine.t).slice(0, MAX_HEADING_CHARS);
          if (cur === mine) cur = null;
        });
      },
      text(t) {
        if (cur && cur.t.length < MAX_HEADING_RAW_CHARS) cur.t = (cur.t + t.text).slice(0, MAX_HEADING_RAW_CHARS);
      },
    })
    .on("img", {
      element(el) {
        images.count++;
        if (el.getAttribute("alt") === null) images.missing_alt++;
        if (!el.getAttribute("width") || !el.getAttribute("height")) images.missing_dims++;
        if ((el.getAttribute("loading") ?? "").toLowerCase() === "lazy") images.lazy++;
      },
    })
    .on("a[href]", {
      element(el) {
        const href = el.getAttribute("href") ?? "";
        const r = resolve(href);
        const nofollow = (el.getAttribute("rel") ?? "").toLowerCase().split(/\s+/).includes("nofollow");
        if (r.internal !== null) {
          links.internal++;
          if (r.list !== false && internal.size < MAX_INTERNAL_LINKS) internal.add(r.internal);
        } else if (r.external) links.external++;
        else return;
        if (nofollow) links.nofollow++;
      },
    })
    .on("body", {
      text(t) {
        if (skip === 0 && visible.length < MAX_TEXT_CHARS) visible += t.text;
      },
    });

  await rewriter.transform(new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } })).text();

  const text = decodeEntities(visible).replace(/\s+/g, " ").trim();
  const t = oneLine((title as string | null) ?? "").slice(0, MAX_TITLE_CHARS);
  const d = oneLine(description).slice(0, MAX_DESCRIPTION_CHARS);
  return {
    lang,
    title: t,
    title_len: [...t].length,
    description: d,
    description_len: [...d].length,
    robots: robots.slice(0, 200),
    canonical,
    hreflang,
    viewport,
    charset,
    og,
    twitter,
    jsonld_types: [...types].slice(0, 20),
    jsonld_errors: jsonldErrors,
    // A heading whose end tag never came was not tidied by its end-tag handler.
    headings: headings.map((h) => ({ l: h.l, t: oneLine(h.t).slice(0, MAX_HEADING_CHARS) })),
    h1_count: h1Count,
    words: countWords(text),
    chars: [...text].length,
    images,
    links,
    internal_links: [...internal],
    mixed_content: mixed,
    mixed_samples: mixedSamples,
    favicon,
    sample: text.slice(0, SAMPLE_CHARS),
  };
}
