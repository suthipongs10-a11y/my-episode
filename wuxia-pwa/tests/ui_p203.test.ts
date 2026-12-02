// P2-03: the store around a fight, the screens' text, and the rule that the
// screens hold no game rule.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { fightView, loadGame, serializeGame } from "../src/engine";
import { createMemoryStore } from "../src/platform/saveStore";
import { createGameStore } from "../src/ui/store/gameStore";
import {
  BATTLE_TEXT,
  depthLockText,
  ELEMENT_NAME,
  ENDED_LINE,
  HUNT_TEXT,
  LOADOUT_TEXT,
  REPORT_TEXT,
  TESTER_FIGHT_TEXT,
  TIER_TAG,
} from "../src/ui/text/thai";

const THAI = /[฀-๿]/;
const LATIN = /[A-Za-z]/;
const BAD = /undefined|NaN|null|\[object|_/;

async function started(saves = createMemoryStore()) {
  const store = createGameStore({ data: gameData, saves, newSeed: () => 42, dev: true });
  await store.getState().boot();
  await store.getState().startNew("p_male");
  const s = () => store.getState();
  return { store, saves, s };
}

describe("the store around a fight", () => {
  it("a fight begun by the tester holds the game; each command is recorded for the screen to play, then finished", async () => {
    const { s } = await started();
    s().perform({ type: "tester_set_realm", realm: 4 });
    expect(s().perform({ type: "tester_start_fight", monster: "m01_rat_ironfang" })).toBe(true);
    expect(s().game?.fight).not.toBeNull();
    expect(s().fightNo).toBe(1);
    expect(s().lastStep).toBeNull();
    expect(s().fightEvents.map((e) => e.type)).toContain("fight_started");
    // Nothing but a fight command is allowed now, and the screen is told why.
    expect(s().perform({ type: "travel", to: "village_square" })).toBe(false);
    expect(s().narration?.tone).toBe("warn");

    const before = s().game;
    expect(s().perform({ type: "fight", command: { kind: "attack" } })).toBe(true);
    const step = s().lastStep;
    expect(step?.seq).toBe(1);
    expect(step?.before).toBe(before);
    expect(step?.events.some((e) => e.type === "fight_round")).toBe(true);
    // The events of the command are in the fight's own record too.
    expect(s().fightEvents.length).toBeGreaterThan(step?.events.length ?? 0);
    s().finishStep(99); // a stale answer from a screen that is gone does nothing
    expect(s().lastStep).not.toBeNull();
    s().finishStep(step?.seq ?? 0);
    expect(s().lastStep).toBeNull();
  });

  it("when the fight ends the store holds its sheet and the view the stage had, and closing it goes home or to the hunt", async () => {
    const { s } = await started();
    s().perform({ type: "tester_set_realm", realm: 6 });
    s().perform({ type: "tester_start_fight", monster: "m01_rat_ironfang" });
    for (let n = 0; s().game?.fight && n < 100; n++) {
      s().perform({ type: "fight", command: { kind: "attack" } });
      s().finishStep(s().lastStep?.seq ?? 0);
    }
    expect(s().game?.fight).toBeNull();
    const ended = s().ended;
    expect(ended?.report.kind).toMatch(/won|lost|fled|foe_fled/);
    expect(ended?.stage).not.toBeNull();
    s().closeEnded();
    expect(s().ended).toBeNull();
    expect(s().screen).toBe("play");
    expect(s().narration?.lines).toHaveLength(1);
    expect(THAI.test(s().narration?.lines[0] ?? "")).toBe(true);
  });

  it("after a win in the forest, closing the sheet goes back to the hunting screen", async () => {
    const { s } = await started();
    s().perform({ type: "tester_set_realm", realm: 6 });
    s().perform({ type: "travel", to: "forest" });
    s().perform({ type: "tester_start_fight", monster: "m01_rat_ironfang" });
    for (let n = 0; s().game?.fight && n < 100; n++) {
      s().perform({ type: "fight", command: { kind: "attack" } });
      s().finishStep(s().lastStep?.seq ?? 0);
    }
    expect(s().ended?.report.kind).toBe("won");
    s().closeEnded();
    expect(s().screen).toBe("panel");
    expect(s().panel?.id).toBe("hunt");
  });

  it("a streak gives its sheet at once and no stage", async () => {
    const { s } = await started();
    s().perform({ type: "tester_set_realm", realm: 6 });
    s().perform({ type: "travel", to: "forest" });
    for (let i = 0; i < 3; i++) {
      s().perform({ type: "tester_start_fight", monster: "m01_rat_ironfang" });
      for (let n = 0; s().game?.fight && n < 100; n++) {
        s().perform({ type: "fight", command: { kind: "attack" } });
        s().finishStep(s().lastStep?.seq ?? 0);
      }
    }
    s().closeEnded();
    if (!s().perform({ type: "hunt_streak", monster: "m01_rat_ironfang" })) return; // not roaming at this hour
    expect(s().game?.fight).toBeNull();
    expect(s().ended?.report.kind).toBe("streak");
    expect(s().ended?.stage).toBeNull();
  });

  it("a game saved in the middle of a fight loads back into that fight, the same round", async () => {
    const { s, saves, store } = await started();
    s().perform({ type: "tester_set_realm", realm: 3 });
    s().perform({ type: "tester_start_fight", monster: "m05_wolf_silverfur" });
    s().perform({ type: "fight", command: { kind: "attack" } });
    await store.getState().whenSaved();
    const loaded = loadGame((await saves.load()) ?? "");
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const was = fightView(s().game as never, gameData);
    const now = fightView(loaded.state, gameData);
    expect(now).toEqual(was);
    const reopened = createGameStore({ data: gameData, saves, newSeed: () => 1, dev: true });
    await reopened.getState().boot();
    reopened.getState().continueGame();
    expect(reopened.getState().game?.fight).not.toBeNull();
    expect(reopened.getState().fightEvents).toEqual([]);
    void serializeGame;
  });

  it("remembers where a screen was opened from", async () => {
    const { s } = await started();
    s().go("character");
    s().go("loadout");
    expect(s().previous).toBe("character");
    s().go("loadout");
    expect(s().previous).toBe("character");
    s().openPanel({ id: "hunt", title: HUNT_TEXT.title });
    expect(s().screen).toBe("panel");
  });

  it("the forest's hunt button opens the hunting screen", async () => {
    const { s } = await started();
    s().perform({ type: "travel", to: "forest" });
    const { placeActions } = await import("../src/engine");
    const hunt = placeActions(s().game as never, gameData).find((a) => a.id === "hunt");
    expect(hunt?.kind).toBe("panel");
    expect(hunt?.panel).toBe("hunt");
  });
});

describe("the screens' text", () => {
  // A function of the tables is called with a few shapes of arguments; at least one must give clean text.
  const SHAPES: unknown[][] = [[1, 2, 3, 4], ["ฝ่ามือเหล็กกล้า", 2, 3], ["ฝ่ามือเหล็กกล้า", true, 3], [3, "ฝ่ามือเหล็กกล้า"]];
  function strings(value: unknown, out: string[] = []): string[] {
    if (typeof value === "string") out.push(value);
    else if (typeof value === "function") {
      const results = SHAPES.flatMap((args) => {
        try {
          const r = (value as (...a: unknown[]) => unknown)(...args);
          return typeof r === "string" ? [r] : [];
        } catch {
          return [];
        }
      });
      // The first shape that fits the function gives text with nothing missing from it.
      const fits = results.find((r) => !/undefined|NaN|\btrue\b|\bfalse\b/.test(r));
      expect(fits, String(value)).toBeDefined();
      if (fits !== undefined) out.push(fits);
    } else if (value && typeof value === "object") for (const v of Object.values(value)) strings(v, out);
    return out;
  }

  it("every sentence of the new tables is Thai, with no code, no Latin letter and no undefined", () => {
    const all = [BATTLE_TEXT, HUNT_TEXT, LOADOUT_TEXT, REPORT_TEXT, TESTER_FIGHT_TEXT, ENDED_LINE, ELEMENT_NAME, ...Object.values(TIER_TAG)].flatMap((t) => strings(t));
    expect(all.length).toBeGreaterThan(100);
    for (const text of all) {
      if (text === "") continue;
      // "???" is the screen's mark for what the player does not know.
      const t = text.replaceAll("?", "");
      if (t.trim() === "" || /^[\d\s/+%·×]+$/.test(t)) continue;
      expect(t, text).toMatch(THAI);
      expect(t, text).not.toMatch(LATIN);
      expect(t, text).not.toMatch(BAD);
    }
  });

  it("a locked depth says how far the player is, in Thai, with names", () => {
    const text = depthLockText({ defeat: { location: "forest", depth: 1, tier: "normal", distinct: 4 } }, 2, { data: gameData });
    expect(text).toContain("ชั้นนอก");
    expect(text).toContain("2 จาก 4");
    expect(THAI.test(text)).toBe(true);
    const elite = depthLockText({ defeat: { location: "forest", depth: 2, tier: "elite", count: 1 } }, 0, { data: gameData });
    expect(elite).toContain("จ่าฝูง");
    expect(elite).toContain("0 จาก 1");
  });
});

describe("the screens hold no game rule (acceptance 13)", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const UI = resolve(here, "../src/ui");
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name)] : []));
  const code = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

  // Formulas, the element table and the interrupt threshold are the engine's; a screen that named any of them would be computing.
  const FORBIDDEN: [string, RegExp][] = [
    ["a damage formula", /\b(baseDamage|hitDamage|skillMult|critChance|dropChance|monsterPoison|resistChance)\b/],
    ["an element multiplier", /\b(elementMult|elementAdvantage|ELEMENT_BEATS|elementStrong|elementWeak)\b/],
    ["an interrupt threshold", /\b(interruptThreshold|interruptStun)\b/],
    ["a dodge or run formula", /\b(dodgeCommandChance|capDodge|runChance)\b/],
    ["the COMBAT table", /\bCOMBAT\b/],
    ["a random draw", /Math\s*\.\s*random|\.chance\(|createRng/],
    // P3-03: the chance of an event check and of a breakthrough, and the tables behind them, are the engine's.
    ["an event check chance", /\b(checkChance|checkValue|checkBase|checkPerPoint|checkPerFamePoint|luckPerPoint|luckPivot)\b/],
    ["a breakthrough chance", /\b(chanceOf|chanceParts|pillPercent|failureQiLoss|baseMinor|baseMajor|perMind|perFailure|failQiLoss)\b/],
    ["the EVENTS and BREAKTHROUGH tables", /\b(EVENTS|BREAKTHROUGH|RELATION)\b/],
    // P4-04: the brewing chance and its parts, the ingredients and yield, the craft, the shop price, the sect's
    // points and its exam chance, and the bond of a beast are the engine's.
    ["a brewing formula", /\b(brewChance|brewChanceParts|ingredientsFor|pillsMade|productOf|xpFor|alchemyLevel|levelStartXp|nextLevelXp|ALCHEMY|CRAFT|FIRES|BREW_SIZES)\b/],
    ["a price", /\b(SELL_DIVISOR|newsPrice|craftLack|spareCount)\b|price\s*\/\s*2|price\s*\*\s*0\.5/],
    ["sect points", /\b(offeringPoints|sectChanceParts|examChance|examRetryDay|daysWithoutDuty|findOffer|SECT)\b/],
    // (a view field of the same name, read as `view.feedLeft`, is not the function: it is what the screen draws)
    ["a beast's bond", /(?<![.\w])(bondFor|petLevel|foodPoints|feedOutcome|abilityAt|nextActRound|hungryOn|feedLeft|maxBond|PET|PET_LEVELS|daysUnfed)\b/],
    // P4-08: the training formula (threshold, cap, points a session gives) is the engine's, and so are the three
    // numbers P4-04's screens worked out themselves: rounds left, which shops buy a thing, and the verdict of another
    // foundation pill (now breakthroughView's own `foundation`).
    ["stat training", /\b(trainThreshold|trainCap|trainPoints|trainStatReason|trainPlaceReason|sessionsTo|thresholdOffset|thresholdMin|capBase|pointsPerSlot|TRAINING|statTraining)\b/],
    ["a stand-in of P4-04", /roundLimit\s*-|-\s*shown\.round|\.buys\b|canDo\([^)]*actionWith/],
  ];

  for (const f of files(UI)) {
    it(f.slice(UI.length + 1), () => {
      const text = code(f);
      for (const [name, pattern] of FORBIDDEN) expect(text, name).not.toMatch(pattern);
    });
  }
});
