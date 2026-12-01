// P1-01 acceptance 11: src/engine/ imports nothing from src/data/, src/ui/ or
// src/platform/, and never uses Date. (tests/architecture.test.ts guards
// React, the DOM and Math.random.)
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const engineDir = join(root, "src/engine");
const FORBIDDEN = ["src/data", "src/ui", "src/platform"].map((d) => join(root, d));

function listCode(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return listCode(full);
    return /\.tsx?$/.test(e.name) ? [full] : [];
  });
}

const stripComments = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

/** Every module specifier in import/export/import()/require. */
export function specifiers(source: string): string[] {
  const re = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g;
  return [...stripComments(source).matchAll(re)].map((m) => m[1] ?? "");
}

export function usesDate(source: string): boolean {
  return /(?<![\w$.])Date\b/.test(stripComments(source));
}

describe("the checkers", () => {
  it("find specifiers and Date", () => {
    expect(specifiers(`import a from "../data/items.json";\nexport * from './x';\nconst m = await import("../ui/App");`)).toEqual([
      "../data/items.json",
      "./x",
      "../ui/App",
    ]);
    expect(usesDate("const t = Date.now();")).toBe(true);
    expect(usesDate("const d = new Date();")).toBe(true);
    expect(usesDate("const updatedAt = 1; // Date in a comment\nconst x = obj.Date;")).toBe(false);
  });
});

describe("acceptance 11: src/engine/ boundaries", () => {
  const files = listCode(engineDir);

  it("has code to check", () => expect(files.length).toBeGreaterThan(5));

  it("imports nothing from src/data, src/ui or src/platform", () => {
    const bad: string[] = [];
    for (const file of files) {
      for (const spec of specifiers(readFileSync(file, "utf8"))) {
        const target = spec.startsWith(".") ? resolve(dirname(file), spec) : spec;
        if (FORBIDDEN.some((d) => target === d || target.startsWith(`${d}/`)) || /^(?:src\/)?(?:data|ui|platform)\b/.test(spec)) {
          bad.push(`${relative(root, file)}: ${spec}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("does not use Date", () => {
    const bad = files.filter((f) => usesDate(readFileSync(f, "utf8"))).map((f) => relative(root, f));
    expect(bad).toEqual([]);
  });
});
