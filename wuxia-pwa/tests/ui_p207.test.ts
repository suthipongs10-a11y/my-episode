// P2-07: battle feel, first-time hints, and the screens switched to the engine's own views.
// Nothing here names a damage number or a monster stat.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import type { StepEvent } from "../src/engine";
import { bannerModel } from "../src/ui/battle/banner";
import { markTipSeen, resetTips, tipSeen } from "../src/ui/battle/prefs";
import { applyEvent, shownFromView } from "../src/ui/battle/shown";
import { calmBeats, compress, planBeats, STOP_MS, totalMs, TURN_BUDGET_MS, ULTIMATE_TURN_BUDGET_MS, type PlanEnv } from "../src/ui/battle/timeline";
import { buildReport } from "../src/ui/store/fightReport";
import { BATTLE_TEXT, BESTIARY_TEXT, EVENT_TEXT, narrate, NEWS_TEXT, TIP_TEXT } from "../src/ui/text/thai";

const env: PlanEnv = { text: { data: gameData, foe: "หมาป่า" }, slotOf: () => 0, skillOf: () => null, armed: true };
const hit = (by: "player" | "foe", o: Partial<Extract<StepEvent, { type: "fight_hit" }>> = {}): StepEvent => ({
  type: "fight_hit", by, target: by === "player" ? "foe" : "player", move: null, damage: 5, crit: false, element: "none",
  advantage: "none", guarded: false, hp: 50, hpPercent: 50, ...o,
});
const holdOf = (events: StepEvent[]) => planBeats(events, env).beats.filter((b) => b.hold);

describe("a blow that lands freezes the stage, longer the heavier it is", () => {
  it("plain, heavy (critical or element in favour) and ultimate blows hold 60, 100 and 140 ms", () => {
    expect(holdOf([hit("player")]).map((b) => b.ms)).toEqual([STOP_MS.plain]);
    expect(holdOf([hit("player", { crit: true })]).map((b) => b.ms)).toEqual([STOP_MS.heavy]);
    expect(holdOf([hit("player", { advantage: "strong" })]).map((b) => b.ms)).toEqual([STOP_MS.heavy]);
    expect(holdOf([hit("foe", { crit: true })]).map((b) => b.ms)).toEqual([STOP_MS.heavy]);
    const ult: StepEvent[] = [{ type: "fight_turn", side: "foe", kind: "release", move: "howl_pack", item: null, ultimate: true }, hit("foe"), hit("foe")];
    expect(holdOf(ult).map((b) => b.ms)).toEqual([STOP_MS.ultimate, STOP_MS.ultimate]);
    expect([STOP_MS.plain, STOP_MS.heavy, STOP_MS.ultimate]).toEqual([60, 100, 140]);
  });
  it("a hold applies nothing and adds no sentence; the beat after it does", () => {
    const { beats } = planBeats([hit("player")], env);
    const i = beats.findIndex((b) => b.hold);
    expect(beats[i]?.apply).toEqual([]);
    expect(beats[i + 1]?.apply.some((e) => e.type === "fight_hit")).toBe(true);
  });
  it("only heavy blows lean the stage in", () => {
    const leans = (e: StepEvent[]) => planBeats(e, env).beats.some((b) => b.cues.some((c) => c.kind === "punch"));
    expect(leans([hit("player")])).toBe(false);
    expect(leans([hit("player", { crit: true })])).toBe(true);
    expect(leans([hit("foe")])).toBe(false);
  });
  it("squeezing never shortens a hold, and the budgets are 2.5 s and 3.2 s", () => {
    const beats = [
      { ms: 3000, apply: [], cues: [], revealed: 0 },
      { ms: 140, apply: [], cues: [], revealed: 0, hold: true },
    ];
    const out = compress(beats);
    expect(out[1]?.ms).toBe(140);
    expect(totalMs(out)).toBeLessThanOrEqual(TURN_BUDGET_MS);
    expect([TURN_BUDGET_MS, ULTIMATE_TURN_BUDGET_MS]).toEqual([2500, 3200]);
  });
  it("a status that comes on is shown by its chip, not by a rising badge", () => {
    const e: StepEvent = { type: "fight_status", target: "player", status: "poison", change: "added", turns: 3 };
    expect(planBeats([e], env).beats.flatMap((b) => b.cues).some((c) => c.kind === "icon")).toBe(false);
  });
});

describe("reduced motion", () => {
  it("drops every hold and picture but keeps numbers, words and what each beat applies", () => {
    const { beats } = planBeats([hit("player", { crit: true })], env);
    const calm = calmBeats(beats);
    expect(calm.every((b) => b.ms === 0 || !b.hold)).toBe(true);
    expect(calm.flatMap((b) => b.cues).every((c) => c.kind === "number" || c.kind === "word")).toBe(true);
    expect(calm.flatMap((b) => b.cues).some((c) => c.kind === "number")).toBe(true);
    expect(calm.flatMap((b) => b.apply)).toEqual(beats.flatMap((b) => b.apply));
  });
  it("skipping and playing out end on the same screen", () => {
    const events = [hit("player", { hp: 20, hpPercent: 40 }), hit("foe", { hp: 9 })];
    const { beats } = planBeats(events, env);
    const before = shownFromView({ round: 1, player: { hp: 30, castingQi: 5, statuses: [], mods: [] }, foe: { hp: 100, hpPercent: 100, statuses: [], mods: [], phase: 1, charging: null } } as never);
    const walk = beats.reduce((s, b) => b.apply.reduce((x, e) => applyEvent(x, e, null), s), before);
    const skip = events.reduce((s, e) => applyEvent(s, e, null), before);
    expect(walk).toEqual(skip);
  });
});

describe("the first-time hints are remembered per device and survive blocked storage", () => {
  const real = globalThis.localStorage;
  afterEach(() => {
    Object.defineProperty(globalThis, "localStorage", { value: real, configurable: true });
    resetTips();
  });
  it("seen once, seen until reset", () => {
    resetTips();
    expect(tipSeen("fight")).toBe(false);
    markTipSeen("fight");
    expect(tipSeen("fight")).toBe(true);
    expect(tipSeen("ultimate")).toBe(false);
    resetTips();
    expect(tipSeen("fight")).toBe(false);
  });
  it("with storage that throws, nothing throws and the hint is told once per visit", () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } },
    });
    expect(() => resetTips()).not.toThrow();
    expect(tipSeen("defeat")).toBe(false);
    expect(() => markTipSeen("defeat")).not.toThrow();
    expect(tipSeen("defeat")).toBe(true);
  });
  it("hint words are Thai, in the player's voice, and avoid the banned words", () => {
    const all = JSON.stringify([TIP_TEXT, BATTLE_TEXT.banner]);
    expect(all).not.toMatch(/บทสอน|กดปุ่ม/);
    expect(TIP_TEXT.fight.lines).toHaveLength(3);
    expect(all).toMatch(/เจ้า/);
  });
});

describe("the warning band tells what a copying move copied", () => {
  const card = gameData.monsters.find((m) => m.id === "k01_ape_whitemist");
  const charge = { move: "mimic_skill", name: "ลอกวิชา", ultimate: false, landsNext: true, interruptible: false, need: null };
  it("names the skill with its element, or says the copy failed", () => {
    const a = bannerModel({ ...charge, copied: { kind: "skill", skill: "s_flame_fist", name: "หมัดเพลิงผลาญ", element: "fire" } }, [], { id: card?.id } as never);
    expect(a.title).toContain("หมัดเพลิงผลาญ");
    expect(a.copy).toEqual({ element: "fire" });
    const b = bannerModel({ ...charge, copied: { kind: "wasted" } }, [], { id: card?.id } as never);
    expect(b.copy).toBe("wasted");
    expect(b.sub).toContain("เสียตา");
  });
});

describe("the defeat sheet reads the engine's outing_lost", () => {
  it("takes the lost loot from the event, not from the order of the other events", () => {
    const events: StepEvent[] = [
      { type: "fight_started", foe: "m01_rat_ironfang", kind: "hunt", night: false },
      { type: "fight_ended", outcome: "lost", foe: "m01_rat_ironfang" },
      { type: "outing_lost", items: [{ item: "mat_iron_fang", qty: 2 }] },
      { type: "carried_home", coinsLost: 3 },
    ] as StepEvent[];
    const r = buildReport(events);
    expect(r?.itemsTaken).toEqual([{ item: "mat_iron_fang", qty: 2 }]);
    expect(r?.coinsLost).toBe(3);
  });
  it("an empty outing_lost adds no narration line", () => {
    const e = { type: "outing_lost", items: [] } as StepEvent;
    expect(EVENT_TEXT.outing_lost(e as never, { data: gameData })).toBe("");
    expect(narrate({ type: "hunt_streak", monster: "m01_rat_ironfang" } as never, [e], { data: gameData })).not.toContain("");
  });
});

describe("bestiary and news words", () => {
  it("say whether an ultimate can be interrupted and how", () => {
    expect(BESTIARY_TEXT.canInterrupt).toBe("ขัดจังหวะได้");
    expect(BESTIARY_TEXT.cannotInterrupt).toBe("ขัดไม่ได้");
    expect(BESTIARY_TEXT.interruptHow).toContain("ป้ายขัดจังหวะ");
  });
  it("offer another road to knowledge beside the price, and never call bought news wasted", () => {
    expect(NEWS_TEXT.orFights(1)).toBe("หรือสู้กับมัน 1 ครั้ง");
    expect(BESTIARY_TEXT.nextAfterNews(2, 2)).toContain("พาเจ้ามาถึงขั้นนี้แล้ว");
  });
});

describe("no way round the engine's views (acceptance 12)", () => {
  const UI = resolve(dirname(fileURLToPath(import.meta.url)), "../src/ui");
  const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));
  const code = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  it("no screen calls evaluateCondition or reads lost loot out of the event order", () => {
    for (const f of files(UI)) {
      const t = code(f);
      expect(t, f).not.toMatch(/evaluateCondition/);
      expect(t, f).not.toMatch(/\bfell\b/);
    }
  });
});
