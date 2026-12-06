// P4-07: the two words (ลมปราณ for the casting bar, ปราณสะสม for the breakthrough
// qi; ขั้น for a realm's level) and the scenes told after an action that takes time.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { type Action, newGame, step } from "../src/engine";
import { fitDelays, SCENE_MS, sceneMs, splitMs } from "../src/ui/scene/pace";
import { buildScene, sceneKindOf } from "../src/ui/scene/plan";
import { SCENE_KINDS, SCENE_WORDS } from "../src/ui/text/scenes";
import { describeCondition, reasonSentence, STATUS_UI } from "../src/ui/text/thai";

const here = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(here, "../src");

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name), ext) : ext.test(e.name) ? [join(dir, e.name)] : [],
  );
}

/** Every file a player's text can come from: the screens' text and the game's data. */
const TEXT_FILES = [...files(join(SRC, "ui"), /\.(ts|tsx|json)$/), ...files(join(SRC, "data"), /\.json$/)];

/** The only places the bare word ปราณ may appear: proper names, and the two words built on it. */
const ALLOWED = [
  "ลมปราณ", // the casting bar (and ลมปราณพฤกษา, a skill)
  "ปราณสะสม", // the qi gathered for breakthroughs
  "ยาฟื้นปราณ",
  "ยาเร่งปราณ",
  "หินปราณ",
  "รวมปราณ", // a realm
  "น้ำเต้าปราณ",
  "สมุนไพรปราณ",
  "หญ้าปราณ",
  "เข็มปราณ",
  "แหวนกลืนปราณ", // ON-07a: a relic, named by the ON-07 work order
];

const REALM = "(?:ฝึกกาย|รวมปราณ|สร้างฐาน)";

describe("the two words", () => {
  it("no bare ปราณ outside the allowed names, in any text a player reads", () => {
    const bad: string[] = [];
    for (const f of TEXT_FILES) {
      let text = readFileSync(f, "utf8");
      for (const a of ALLOWED) text = text.replaceAll(a, "\u0000");
      for (const line of text.split("\n")) if (line.includes("ปราณ")) bad.push(`${f.replace(SRC, "src")}: ${line.trim().slice(0, 80)}`);
    }
    expect(bad).toEqual([]);
  });

  it("no ชั้น after the name of a realm, and no realm called by a ขั้น that holds another ขั้น", () => {
    const bad: string[] = [];
    const re = [new RegExp(`${REALM}\\s?ชั้น`), new RegExp(`ขั้น\\s?${REALM}\\s?ขั้น`), new RegExp(`${REALM}\\s?ขั้น\\s?\\d[^\\n"]{0,6}ขั้น`)];
    for (const f of TEXT_FILES) {
      for (const line of readFileSync(f, "utf8").split("\n")) if (re.some((r) => r.test(line))) bad.push(`${f.replace(SRC, "src")}: ${line.trim().slice(0, 80)}`);
    }
    expect(bad).toEqual([]);
  });

  it("realms are named by ขั้น, and every sentence that names one reads once", () => {
    expect(gameData.realms.slice(0, 3).map((r) => r.name)).toEqual(["ฝึกกาย ขั้น 1", "ฝึกกาย ขั้น 2", "ฝึกกาย ขั้น 3"]);
    const ctx = { data: gameData };
    for (const r of gameData.realms) {
      const texts = [
        describeCondition({ realmMin: r.order }, ctx),
        describeCondition({ realmMax: r.order }, ctx),
        reasonSentence({ code: "realm_too_low", need: r.order, have: 1 } as never, ctx),
      ];
      for (const t of texts) expect(t, t).not.toMatch(new RegExp(`ขั้น\\s?${REALM}|ชั้น`));
    }
  });

  it("the top bar's gold bar reads as the gathered qi, with its target, and none at the last step", () => {
    // P4-08: the bar takes the engine's readiness; qi alone is no longer "ready".
    expect(STATUS_UI.cultivation(255, 300, "gathering")).toBe("ปราณสะสม 255/300");
    expect(STATUS_UI.cultivation(300, 300, "ready")).toContain("พร้อมทะลวงขั้น");
    expect(STATUS_UI.cultivation(520, 500, "qi_only")).not.toContain("พร้อม");
    expect(STATUS_UI.cultivation(3200, null, "top")).not.toContain("/");
  });
});

describe("scene lengths", () => {
  it("full about 5 s, sleep up to 6 s, fast about 2 s, off none, reduced 1.5 s at most, never over 10 s", () => {
    expect(sceneMs("normal", "full", false)).toBe(5000);
    expect(sceneMs("long", "full", false)).toBe(6000);
    // The reviewer shortened walking: it costs no slot and is the most frequent action.
    expect(sceneMs("short", "full", false)).toBe(2500);
    expect(sceneMs("short", "fast", false)).toBe(2000);
    expect(sceneMs("normal", "fast", false)).toBe(2000);
    expect(sceneMs("long", "off", false)).toBe(0);
    for (const length of ["normal", "long"] as const) {
      expect(sceneMs(length, "full", true)).toBeLessThanOrEqual(1500);
      expect(sceneMs(length, "fast", true)).toBeLessThanOrEqual(1500);
      expect(sceneMs(length, "full", false)).toBeLessThanOrEqual(SCENE_MS.limit);
    }
  });

  it("the steps of a scene add up to its length", () => {
    for (const total of [800, 1200, 2000, 5000, 6000]) for (const n of [2, 3]) expect(splitMs(total, n).reduce((a, b) => a + b, 0)).toBe(total);
  });

  it("the screens that always had their own beats keep their proportions and take the scene's time", () => {
    const own = fitDelays([1200, 500, 300, 300], "full", false);
    expect(own.instant).toBe(false);
    expect(own.delays.reduce((a, b) => a + b, 0)).toBeGreaterThan(4800);
    expect(own.delays.reduce((a, b) => a + b, 0)).toBeLessThan(5200);
    expect(fitDelays([1200, 500], "off", false).instant).toBe(true);
    expect(fitDelays([1200, 500], "full", true).instant).toBe(true);
  });
});

describe("scene text", () => {
  const LATIN = /[A-Za-z_{}]/;
  it("every kind has at least three alternating sets and a lead for each part of the day", () => {
    for (const kind of SCENE_KINDS) {
      const w = SCENE_WORDS[kind];
      expect(w.sets.length, kind).toBeGreaterThanOrEqual(3);
      expect(new Set(w.sets.map((s) => s.join("|"))).size).toBe(w.sets.length);
      expect(Object.keys(w.leads).length, kind).toBeGreaterThanOrEqual(3);
    }
  });

  const actions: Action[] = [
    { type: "meditate" },
    { type: "work" },
    { type: "sleep" },
    { type: "travel", to: "inn" },
    { type: "travel", to: "forest" },
    { type: "talk" },
    { type: "rumors" },
    { type: "explore", depth: 1 },
    { type: "sect_duty" },
    { type: "sect_train" },
  ];

  it("a plan reads as Thai: three lines, no English, no ids, no leftover placeholders, nothing about the result", () => {
    const state = newGame(gameData, { seed: 7, protagonist: "male" } as never);
    for (const action of actions) {
      const plan = buildScene(action, state, state, gameData);
      expect(plan, action.type).not.toBeNull();
      if (!plan) continue;
      expect(plan.lines).toHaveLength(3);
      for (const t of [...plan.lines, plan.title, plan.from, plan.to, plan.place]) {
        expect(t, t).not.toMatch(LATIN);
        expect(t).not.toMatch(/undefined|NaN|null/);
      }
    }
  });

  it("the same button read three times in a row reads three ways", () => {
    let state = newGame(gameData, { seed: 7, protagonist: "male" } as never);
    const seen = new Set<string>();
    for (let i = 0; i < 3; i += 1) {
      const r = step(state, gameData, { type: "meditate" });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const plan = buildScene({ type: "meditate" }, state, r.state, gameData);
      seen.add((plan?.lines ?? []).join("|"));
      state = r.state;
    }
    expect(seen.size).toBe(3);
  });

  it("only actions that take time have a scene", () => {
    for (const t of ["hunt", "fight", "buy", "equip", "brew", "breakthrough", "sect_exam", "choose", "craft"] as const) {
      expect(sceneKindOf({ type: t } as unknown as Action), t).toBeNull();
    }
    for (const a of actions) expect(sceneKindOf(a), a.type).not.toBeNull();
  });
});
