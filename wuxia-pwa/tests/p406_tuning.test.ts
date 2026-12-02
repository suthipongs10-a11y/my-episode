// P4-06: what the tuning of phase 4 added to the rules.
import { describe, expect, it } from "vitest";
import type { StepEvent } from "../src/engine";
import { ALCHEMY } from "../src/engine";
import { brewQi, doBrew } from "../src/engine/alchemy";
import type { StepContext } from "../src/engine/handler";
import type { GameState } from "../src/engine/state";
import { seqRng } from "./combat_helpers";
import { data, start } from "./engine_helpers";

const HEAL = "pill_heal";
const xpAt = (level: number) => (level <= 1 ? 0 : (ALCHEMY.xpFor[level - 2] ?? 0));

function brew(s: GameState, roll: number): { state: GameState; events: StepEvent[] } {
  const draft = structuredClone(s);
  const events: StepEvent[] = [];
  const ctx: StepContext = { rng: seqRng([roll], roll), emit: (e) => events.push(e) };
  doBrew(draft, data, { recipe: HEAL, fire: "mid", size: "small", choice: null }, ctx);
  return { state: draft, events };
}

describe("a successful brew is practice too", () => {
  const at = (level: number): GameState => {
    const s = start();
    return {
      ...s,
      day: 2,
      location: "apothecary",
      alchemyXp: xpAt(level),
      unlocked: { ...s.unlocked, recipes: [HEAL] },
      bag: { ...s.bag, mat_spirit_herb: 5, mat_snake_gall: 5 },
    };
  };

  it("gives stored qi of the base plus a share for each alchemy level, by the level before the brew", () => {
    for (let level = 1; level <= 5; level++) {
      const s = at(level);
      const won = brew(s, 0);
      expect(brewQi(level)).toBe(ALCHEMY.qiBase + ALCHEMY.qiPerLevel * level);
      expect(won.state.cultivatedQi - s.cultivatedQi, `level ${level}`).toBe(brewQi(level));
      expect(won.events.filter((e) => e.type === "cultivated_qi")).toEqual([
        { type: "cultivated_qi", delta: brewQi(level), total: won.state.cultivatedQi },
      ]);
    }
  });

  it("a failed brew gives none", () => {
    const s = at(3);
    const lost = brew(s, 0.999);
    expect(lost.state.cultivatedQi).toBe(s.cultivatedQi);
    expect(lost.events.some((e) => e.type === "cultivated_qi")).toBe(false);
  });

  it("is worth no more than a slot of sitting in the best house", () => {
    const best = Math.max(...(data.locations.find((l) => l.levels)?.levels ?? []).map((l) => l.qiPerSlot));
    expect(brewQi(5)).toBeLessThanOrEqual(best);
  });
});
