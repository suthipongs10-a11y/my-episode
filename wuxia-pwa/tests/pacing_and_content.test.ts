// P3-02 criterion 12 (the pacing table agrees with the rules) and criterion
// 13 (no content ids written into the engine).
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { pacingMarkdown, pacingRows } from "../scripts/pacing/rows";
import { gameData } from "../src/data";
import { BREAKTHROUGH } from "../src/engine";
import { homeLevels } from "../src/engine/derived";

describe("criterion 12: the pacing table", () => {
  const rows = pacingRows(gameData);
  const realms = [...gameData.realms].sort((a, b) => a.order - b.order);
  const pillValue = gameData.items.flatMap((i) => (i.kind === "pill" && i.effect.type === "breakthroughBonus" ? [i.effect.value] : []))[0] ?? 0;

  /** Expected attempts, by playing the rule out: chance p_k = min(cap, first + k x perFailure). */
  const attempts = (first: number) => {
    let e = 0;
    let all = 1;
    for (let k = 0; k < 200; k++) {
      e += all;
      all *= 1 - Math.min(BREAKTHROUGH.cap, first + k * BREAKTHROUGH.perFailure) / 100;
    }
    return e;
  };

  it("has a row for every realm after the first", () => {
    expect(rows.map((r) => r.realm.order)).toEqual(realms.slice(1).map((r) => r.order));
  });

  for (const order of [2, 7]) {
    it(`row ${order} agrees with the rules computed here`, () => {
      const row = rows.find((r) => r.realm.order === order);
      const realm = realms.find((r) => r.order === order);
      const prev = realms.find((r) => r.order === order - 1);
      if (!row || !realm || !prev) expect.fail("missing");
      expect(row.qiGain).toBe(realm.qiRequired - prev.qiRequired);
      expect(row.slots.map((s) => s.slots)).toEqual(homeLevels(gameData).map((l) => Math.ceil((realm.qiRequired - prev.qiRequired) / l.qiPerSlot)));
      const base = realm.major ? BREAKTHROUGH.baseMajor : BREAKTHROUGH.baseMinor;
      for (const p of row.profiles) {
        const first = Math.min(BREAKTHROUGH.cap, base + p.mind * BREAKTHROUGH.perMind + (p.pill ? Math.round(pillValue * 100) : 0));
        expect(p.first, `${order} mind ${p.mind} pill ${p.pill}`).toBe(first);
        expect(p.attempts).toBeCloseTo(attempts(first), 9);
        expect(p.qiLost).toBeCloseTo((attempts(first) - 1) * Math.floor((realm.qiRequired - prev.qiRequired) * 0.3), 6);
      }
      expect(row.profiles.map((p) => [p.mind, p.pill])).toEqual([[5, false], [5, true], [8, false], [8, true]]);
    });
  }

  it("prints as Markdown with both tables", () => {
    const md = pacingMarkdown(gameData);
    expect(md).toContain("## ปราณและเวลา");
    expect(md).toContain("## โอกาสและความเสี่ยง");
    expect(md.split("\n").filter((l) => /^\| \d /.test(l))).toHaveLength(2 * rows.length);
  });
});

describe("criterion 13: no content in the engine", () => {
  const engineDir = fileURLToPath(new URL("../src/engine", import.meta.url));
  const list = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? list(join(dir, e.name)) : /\.ts$/.test(e.name) ? [join(dir, e.name)] : [],
    );
  const sources = list(engineDir).map((f) => [f, readFileSync(f, "utf8")] as const);
  /** Ids rules.ts held before P3-02 (the starting robe, skill and the hunter's notes). */
  const BEFORE = ["a_cloth_robe", "s_basic_strike", "it_hunter_notes"];

  it("names no item, pill or realm of the data, nor a foundation quality, outside what was there before", () => {
    const itemIds = gameData.items.map((i) => i.id);
    const realmNames = gameData.realms.map((r) => r.name);
    const qualityIds = gameData.realms.flatMap((r) => r.qualities ?? []).map((q) => `"${q.id}"`);
    for (const [file, text] of sources) {
      for (const id of itemIds) {
        if (BEFORE.includes(id) && file.endsWith(`${sep}rules.ts`)) continue;
        expect(new RegExp(`\\b${id}\\b`).test(text), `${file} names ${id}`).toBe(false);
      }
      for (const name of realmNames) expect(text.includes(name), `${file} names ${name}`).toBe(false);
      // "strong" is also the name of an element advantage in fights (P2-01), so a quoted
      // "strong" is allowed where that rule lives; every other quality id nowhere.
      const advantage = /\b(?:Advantage|elementStrong|advantage)\b/.test(text);
      for (const q of qualityIds) {
        if (q === '"strong"' && advantage) continue;
        expect(text.includes(q), `${file} names ${q}`).toBe(false);
      }
    }
  });

  it("pill effects are mechanisms the data picks: the engine reads effect types, not ids", () => {
    const text = sources.map(([, t]) => t).join("\n");
    for (const type of ["breakthroughBonus", "foundation", "cultivate", "statUp"]) expect(text).toContain(`"${type}"`);
  });
});
