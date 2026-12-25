import type { ReactNode } from "react";

/**
 * A small, safe Markdown renderer for reports (SEO audits, trend reports).
 * It builds React elements and never sets HTML, so model text cannot inject
 * markup. Supports headings, paragraphs, bullet and numbered lists, tables,
 * block quotes, code blocks, horizontal rules, **bold**, *italic*, `code`
 * and links (http/https only; anything else is shown as text).
 */

const SAFE_URL = /^https?:\/\//i;

/**
 * A bare URL found in text, with what follows it that is not part of it:
 * trailing punctuation ("see https://x.com.") and a ')' with no '(' to match
 * ("(https://x.com)"). The match already stops at the first non-ASCII
 * character, since Thai prose runs straight on after a URL with no space.
 */
export function trimAutolink(url: string): string {
  let u = url;
  for (;;) {
    if (/[.,;:!?'"]$/.test(u)) u = u.slice(0, -1);
    else if (u.endsWith(")") && (u.match(/\(/g)?.length ?? 0) < (u.match(/\)/g)?.length ?? 0)) u = u.slice(0, -1);
    else return u;
  }
}

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  // Link targets allow one level of balanced parentheses (".../Foo_(bar)").
  // Bare URLs are ASCII only, and are trimmed by trimAutolink below.
  const re = /(\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|\*([^*\s][^*]*)\*|(https?:\/\/[!#-'*-;=?-~()]+))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${n++}`;
    if (m[2] !== undefined) out.push(<strong key={k}>{inline(m[2], k)}</strong>);
    else if (m[3] !== undefined) out.push(<code key={k}>{m[3]}</code>);
    else if (m[4] !== undefined) {
      out.push(SAFE_URL.test(m[5]!) ? <a key={k} href={m[5]} target="_blank" rel="noreferrer noopener">{m[4]}</a> : `${m[4]} (${m[5]})`);
    } else if (m[6] !== undefined) out.push(<em key={k}>{m[6]}</em>);
    else if (m[7] !== undefined) {
      const url = trimAutolink(m[7]);
      if (/^https?:\/\/./i.test(url)) out.push(<a key={k} href={url} target="_blank" rel="noreferrer noopener">{url}</a>);
      else out.push(url);
      // The trimmed tail is plain text: scan on from the end of the URL.
      last = m.index + url.length;
      re.lastIndex = last;
      continue;
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const cells = (row: string) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const isRule = (row: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(row);
const HR = /^\s*(?:-\s*){3,}$|^\s*(?:\*\s*){3,}$|^\s*(?:_\s*){3,}$/;
/** A table starts at a line with '|' followed by a rule line. */
const isTableStart = (lines: string[], i: number) => lines[i]!.includes("|") && i + 1 < lines.length && isRule(lines[i + 1]!);

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let b = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const key = `b${b++}`;
    if (line.trim() === "") { i++; continue; }
    if (line.startsWith("```")) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.startsWith("```")) body.push(lines[i++]!);
      i++;
      blocks.push(<pre key={key}>{body.join("\n")}</pre>);
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const level = Math.min(h[1]!.length + 1, 6);
      const Tag = `h${level}` as "h2";
      blocks.push(<Tag key={key}>{inline(h[2]!, key)}</Tag>);
      i++;
      continue;
    }
    if (HR.test(line)) { blocks.push(<hr key={key} />); i++; continue; }
    if (isTableStart(lines, i)) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim() !== "") rows.push(cells(lines[i++]!));
      blocks.push(
        <div key={key} className="md-table">
          <table>
            <thead><tr>{head.map((c, j) => <th key={j}>{inline(c, `${key}h${j}`)}</th>)}</tr></thead>
            <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j}>{inline(c, `${key}r${ri}c${j}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i]!)) body.push(lines[i++]!.replace(/^\s*>\s?/, ""));
      blocks.push(<blockquote key={key}>{inline(body.join(" "), key)}</blockquote>);
      continue;
    }
    const ordered = /^\s*\d+[.)]\s+/;
    const bullet = /^\s*[-*+]\s+/;
    if (ordered.test(line) || bullet.test(line)) {
      const isOrdered = ordered.test(line);
      const re = isOrdered ? ordered : bullet;
      const items: string[] = [];
      while (i < lines.length && (re.test(lines[i]!) || (/^\s{2,}\S/.test(lines[i]!) && items.length > 0))) {
        const l = lines[i++]!;
        if (re.test(l)) items.push(l.replace(re, ""));
        else items[items.length - 1] += " " + l.trim();
      }
      const lis = items.map((t, j) => <li key={j}>{inline(t.replace(/^\[( |x)\]\s*/i, (_, x: string) => (x.trim() ? "☑ " : "☐ ")), `${key}i${j}`)}</li>);
      blocks.push(isOrdered ? <ol key={key}>{lis}</ol> : <ul key={key}>{lis}</ul>);
      continue;
    }
    const para: string[] = [];
    // A heading, fence, quote, list, rule or table ends a paragraph even without a blank line before it.
    while (
      i < lines.length && lines[i]!.trim() !== ""
      && !/^(#{1,6}\s|```|\s*>|\s*[-*+]\s|\s*\d+[.)]\s)/.test(lines[i]!)
      && !(para.length > 0 && (HR.test(lines[i]!) || isTableStart(lines, i)))
    ) para.push(lines[i++]!);
    if (para.length === 0) para.push(lines[i++]!);
    blocks.push(<p key={key}>{inline(para.join(" "), key)}</p>);
  }
  return <div className="md">{blocks}</div>;
}
