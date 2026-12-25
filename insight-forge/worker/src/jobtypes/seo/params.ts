import { checkPublicUrl } from "../../web/fetcher";
import type { FieldError, JobOrder } from "../../core/registry";

export interface SeoParams {
  url: string;
  max_pages: number;
  business?: string;
  keywords: string[];
  /** Normalised https/http URLs, never crawled. */
  competitors: string[];
  language: "th" | "en";
  pagespeed: boolean;
  depth: "standard" | "deep";
  save_to_repo: boolean;
}

export const MAX_PAGES_LIMIT = 50;
export const DEFAULT_PAGES = 25;
export const MAX_KEYWORDS = 20;
export const MAX_KEYWORD_CHARS = 100;
export const MAX_COMPETITORS = 5;
export const MAX_BUSINESS_CHARS = 2000;
const KNOWN = ["url", "max_pages", "business", "keywords", "competitors", "language", "pagespeed", "depth", "save_to_repo"];

/** Competitors may be given as bare domains: "example.com" becomes https://example.com/. */
export function competitorUrl(raw: string): string {
  const t = raw.trim();
  return checkPublicUrl(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`).toString();
}

export function validateParams(order: JobOrder): FieldError[] {
  const errors: FieldError[] = [];
  const add = (field: string, message: string) => void (errors.length < 30 && errors.push({ field: `params.${field}`, message }));
  const p = order.params as Record<string, unknown>;
  for (const k of Object.keys(p)) if (!KNOWN.includes(k)) add(k, "unknown field");

  if (typeof p.url !== "string" || p.url.trim() === "") add("url", "required: the site's start URL");
  else if (p.url.length > 2000) add("url", "at most 2000 characters");
  else {
    try {
      checkPublicUrl(p.url.trim());
    } catch (e) {
      add("url", e instanceof Error ? e.message : "not a public URL");
    }
  }
  if (p.max_pages !== undefined && (typeof p.max_pages !== "number" || !Number.isInteger(p.max_pages) || p.max_pages < 1 || p.max_pages > MAX_PAGES_LIMIT)) {
    add("max_pages", `must be an integer from 1 to ${MAX_PAGES_LIMIT}`);
  }
  if (p.business !== undefined && (typeof p.business !== "string" || p.business.length > MAX_BUSINESS_CHARS)) add("business", `must be a string of at most ${MAX_BUSINESS_CHARS} characters`);
  if (p.keywords !== undefined) {
    if (!Array.isArray(p.keywords) || p.keywords.length > MAX_KEYWORDS) add("keywords", `must be a list of at most ${MAX_KEYWORDS} keywords`);
    else {
      p.keywords.forEach((k, i) => {
        if (typeof k !== "string" || k.trim() === "" || k.length > MAX_KEYWORD_CHARS) add(`keywords[${i}]`, `must be 1 to ${MAX_KEYWORD_CHARS} characters`);
      });
    }
  }
  if (p.competitors !== undefined) {
    if (!Array.isArray(p.competitors) || p.competitors.length > MAX_COMPETITORS) add("competitors", `must be a list of at most ${MAX_COMPETITORS} domains or URLs`);
    else {
      p.competitors.forEach((c, i) => {
        if (typeof c !== "string" || c.trim() === "" || c.length > 2000) return add(`competitors[${i}]`, "must be a domain or URL");
        try {
          competitorUrl(c);
        } catch (e) {
          add(`competitors[${i}]`, e instanceof Error ? e.message : "not a public URL");
        }
      });
    }
  }
  if (p.language !== undefined && p.language !== "th" && p.language !== "en") add("language", 'must be "th" or "en"');
  if (p.depth !== undefined && p.depth !== "standard" && p.depth !== "deep") add("depth", 'must be "standard" or "deep"');
  for (const k of ["pagespeed", "save_to_repo"]) if (p[k] !== undefined && typeof p[k] !== "boolean") add(k, "must be true or false");
  return errors;
}

/** Defaults applied to params that passed validateParams. */
export function normalize(order: JobOrder): SeoParams {
  const p = order.params as Record<string, unknown>;
  const business = typeof p.business === "string" && p.business.trim() !== "" ? p.business.trim() : undefined;
  return {
    url: checkPublicUrl((p.url as string).trim()).toString(),
    max_pages: typeof p.max_pages === "number" ? p.max_pages : DEFAULT_PAGES,
    ...(business ? { business } : {}),
    keywords: [...new Set(((p.keywords as string[] | undefined) ?? []).map((k) => k.trim()).filter(Boolean))],
    competitors: [...new Set(((p.competitors as string[] | undefined) ?? []).map(competitorUrl))],
    language: p.language === "en" ? "en" : "th",
    pagespeed: p.pagespeed !== false,
    depth: p.depth === "deep" ? "deep" : "standard",
    save_to_repo: p.save_to_repo === true,
  };
}
