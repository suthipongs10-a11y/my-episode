// P1-02: the screens import from the engine, the data and the save store only,
// and only through their front doors (the work order's last section). A screen
// that reached deeper would be a screen holding a game rule.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const UI = resolve(here, "../src/ui");
const SRC = resolve(here, "../src");

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name)] : [],
  );
}

function importsOf(source: string): string[] {
  const out: string[] = [];
  const re = /(?:^|\n)\s*(?:import|export)\b[^;'"]*?from\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']/g;
  for (let m = re.exec(source); m; m = re.exec(source)) out.push((m[1] ?? m[2]) as string);
  return out;
}

/** What each file of src/ui may import that is not inside src/ui. */
const OUTSIDE_OK = [
  /^react(\/.*)?$/,
  /^react-dom(\/.*)?$/,
  /^zustand(\/.*)?$/,
  /^@fontsource\//,
  /^src\/engine$/,
  /^src\/data$/,
  /^src\/data\/art-manifest\.json$/, // the registry <Art> reads
  /^src\/platform\/saveStore$/,
  /^src\/platform\/arenaApi$/, // ON-03: the arena routes
  /^src\/platform\/marketApi$/, // ON-07c: the market, the auction house and the mailbox
  /^src\/platform\/feedApi$/, // ON-04: the feed and chat routes
];

describe("src/ui imports", () => {
  const all = files(UI);

  it("there are screens to check", () => {
    expect(all.length).toBeGreaterThan(10);
  });

  it.each(all.map((f) => [relative(SRC, f), f] as const))("%s", (_name, file) => {
    for (const spec of importsOf(readFileSync(file, "utf8"))) {
      if (spec.endsWith(".css")) continue;
      if (!spec.startsWith(".")) {
        expect(OUTSIDE_OK.some((re) => re.test(spec)), `${spec} is not an allowed package`).toBe(true);
        continue;
      }
      const target = relative(SRC, resolve(dirname(file), spec)).replaceAll("\\", "/");
      if (target.startsWith("ui/") || target === "ui") continue;
      const key = `src/${target}`;
      expect(OUTSIDE_OK.some((re) => re.test(key)), `${key} is not a front door`).toBe(true);
    }
  });
});
