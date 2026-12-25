/**
 * Text helpers for everything a crawl puts into a prompt. Page text is data
 * from a stranger's site: it is cleaned so it cannot close a delimiter or add
 * characters JSON would escape, and every piece is cut to a byte limit that is
 * measured the way the request is measured (as JSON), so a prompt built from
 * cut pieces can never be wider than the same prompt built from full pieces.
 */

const enc = new TextEncoder();

/** Bytes the string takes inside a JSON document, without its quotes. */
export const jsonLen = (s: string): number => enc.encode(JSON.stringify(s)).byteLength - 2;

/** The longest prefix of `s` (plus a cut marker) that takes at most `max` JSON bytes. */
export function cutJson(s: string, max: number): string {
  if (jsonLen(s) <= max) return s;
  const marker = " [cut]";
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (jsonLen(s.slice(0, mid) + marker) <= max) lo = mid;
    else hi = mid - 1;
  }
  let head = s.slice(0, lo);
  if (/[\ud800-\udbff]$/.test(head)) head = head.slice(0, -1);
  return head + marker;
}

/** A string of exactly `max` JSON bytes: what a piece cut at `max` can at most be. */
export const filler = (max: number): string => "x".repeat(max);

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", hellip: "..." };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

/** One line of plain text: entities decoded, whitespace collapsed. For titles, headings, descriptions. */
export const oneLine = (s: string): string => decodeEntities(s).replace(/\s+/g, " ").trim();

/**
 * Makes text safe to place in a prompt as data: no control characters, no
 * lone surrogates, no quotes, backslashes or angle brackets (which JSON would
 * escape or a delimiter could use). Newlines survive when `multiline`.
 */
export function clean(s: string, multiline = false): string {
  const t = s
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd")
    .replace(/"/g, "'")
    .replace(/\\/g, "/")
    .replace(/</g, "\u2039")
    .replace(/>/g, "\u203a");
  return multiline ? t.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim() : t.replace(/\s+/g, " ").trim();
}

/** Same, then cut. */
export const safe = (s: string, max: number, multiline = false): string => cutJson(clean(s, multiline), max);

export const escapeCell = (s: string): string => s.replace(/\|/g, "/").replace(/\s+/g, " ").trim();
