// Guards two rules from CLAUDE.md that a machine can check:
//   - src/engine/ must not import React or touch the DOM
//   - src/engine/ must not call Math.random (the RNG is passed in, so a replay
//     from the same seed always gives the same result)
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

export interface Violation {
  line: number;
  rule: string;
  text: string;
}

const RULES: { rule: string; pattern: RegExp }[] = [
  { rule: "Math.random", pattern: /(?<![\w$.])Math\s*\.\s*random\b/ },
  {
    rule: "react import",
    pattern:
      /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'](?:react|react-dom)(?:\/[^"']*)?["']/,
  },
  { rule: "document access", pattern: /(?<![\w$.])(?:globalThis\.)?document\s*\./ },
  { rule: "window access", pattern: /(?<![\w$.])(?:globalThis\.)?window\s*\./ },
];

// Blank out comments, keeping every newline so line numbers stay correct.
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

export function findViolations(source: string): Violation[] {
  const found: Violation[] = [];
  const lines = stripComments(source).split("\n");
  lines.forEach((text, i) => {
    for (const { rule, pattern } of RULES) {
      if (pattern.test(text)) found.push({ line: i + 1, rule, text: text.trim() });
    }
  });
  return found;
}

function listCode(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listCode(full));
    else if (entry.isFile() && /\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe("findViolations (the checker itself)", () => {
  it("catches Math.random", () => {
    const v = findViolations("const a = 1;\nconst r = Math.random();\n");
    expect(v.map((x) => [x.line, x.rule])).toEqual([[2, "Math.random"]]);
  });

  it("catches imports of react and react-dom, including subpaths", () => {
    expect(findViolations(`import { useState } from "react";`)).toHaveLength(1);
    expect(findViolations(`import * as R from 'react-dom/client';`)).toHaveLength(1);
    expect(findViolations(`import "react";`)).toHaveLength(1);
    expect(findViolations(`const r = require("react");`)).toHaveLength(1);
  });

  it("catches document. and window.", () => {
    expect(findViolations("document.title = 'x';")[0]?.rule).toBe("document access");
    expect(findViolations("const w = window.innerWidth;")[0]?.rule).toBe("window access");
    expect(findViolations("globalThis.window.focus();")).toHaveLength(1);
  });

  it("reports the right line number", () => {
    const v = findViolations("a\nb\nc\nwindow.alert(1)\n");
    expect(v[0]?.line).toBe(4);
  });

  it("lets ordinary engine code through", () => {
    const ok = [
      `import { z } from "zod";`,
      `import type { Rng } from "./rng";`,
      `export function roll(rng: () => number, sides: number): number {`,
      `  return Math.floor(rng() * sides) + 1;`,
      `}`,
      `const reactor = "reactive"; // not an import of react`,
      `const documentCount = 3; const windowSize = 4;`,
      `// Math.random is mentioned only in a comment`,
      `/* window.alert and document.title in a block comment */`,
    ].join("\n");
    expect(findViolations(ok)).toEqual([]);
  });
});

describe("src/engine/ obeys the architecture rules", () => {
  const engineDir = fileURLToPath(new URL("../src/engine", import.meta.url));
  const root = fileURLToPath(new URL("..", import.meta.url));
  const files = listCode(engineDir);

  it("has no violations (passes when there are no code files yet)", () => {
    const report: string[] = [];
    for (const file of files) {
      for (const v of findViolations(readFileSync(file, "utf8"))) {
        report.push(`${relative(root, file)}:${v.line} ${v.rule}: ${v.text}`);
      }
    }
    expect(report, report.join("\n")).toEqual([]);
  });
});
