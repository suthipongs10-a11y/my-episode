// Art pack 15 (P4-09): every picture of the table is used where it was drawn for, for both heroes.
import { describe, expect, it } from "vitest";
import { playerView } from "../src/engine";
import type { GameState } from "../src/engine/state";
import { heroSceneArt, placeHeroArt, SCROLL_ITEM } from "../src/ui/layout/sceneArt";
import { buildScene } from "../src/ui/scene/plan";
import { narrate, skillLearnedLine, slotOfLearned } from "../src/ui/text/thai";
import { data, start } from "./engine_helpers";

const HEROES = ["p_male", "p_female"] as const;
const at = (location: string, protagonist: (typeof HEROES)[number], over: Partial<GameState> = {}) => {
  const base = start();
  return playerView({ ...base, location, origin: { ...base.origin, protagonist }, ...over } as GameState, data);
};
const g = (p: (typeof HEROES)[number]) => (p === "p_female" ? "f" : "m");

describe("the pictures of art pack 15", () => {
  // [kind, place the picture was drawn at, file name]
  const ROWS: [string, string, string][] = [
    ["brew_prepare", "home", "brew_prepare"],
    ["brew_fire", "apothecary", "brew_fire"],
    ["brew_infuse", "home", "brew_infuse"],
    ["brew_done", "apothecary", "brew_done"],
    ["brew_fail", "apothecary", "brew_fail"],
    ["learn_recipe", "apothecary", "learn_recipe"],
    ["gather", "forest", "gather"],
    ["track", "forest", "track"],
    ["camp", "forest", "camp"],
    ["buy", "market", "buy"],
    ["sell", "market", "sell"],
    ["craft", "market", "craft"],
    ["meal", "inn", "meal"],
    ["sect_room", "sect_yard", "sect_room"],
    ["sect_exchange", "sect_yard", "sect_exchange"],
    ["sect_core", "sect_yard", "sect_core"],
    ["sect_spar", "sect_yard", "sect_spar"],
    ["read_scroll", "home", "read_scroll"],
  ];

  it("every row gives the path of its picture for each hero", () => {
    for (const hero of HEROES) {
      for (const [kind, place, file] of ROWS) {
        expect(heroSceneArt(kind, at(place, hero), 1), `${kind} ${hero}`).toBe(`cg/cg_act_${file}_${g(hero)}.webp`);
      }
    }
  });

  it("is not used at a place it was not drawn at", () => {
    expect(heroSceneArt("sect_room", at("market", "p_female"))).toBeNull();
    expect(heroSceneArt("meal", at("home", "p_female"))).toBeNull();
    expect(heroSceneArt("camp", at("village_square", "p_female"))).toBeNull();
  });

  it("a forest walk that names the stream shows the gathering, the rest the usual walk", () => {
    for (const hero of HEROES) {
      const view = at("forest", hero);
      expect(heroSceneArt("explore", view, 1, "gather")).toBe(`cg/cg_act_gather_${g(hero)}.webp`);
      expect(heroSceneArt("explore", view, 1)).toBe(`cg/cg_act_explore_${g(hero)}.webp`);
    }
    // Some explore scene at depth 1 shows the gathering and some the walk.
    const before = { ...start(), location: "forest" } as GameState;
    const seen = new Set<string | null>();
    for (let n = 0; n < 14; n++) {
      const after = { ...before, log: Array.from({ length: n }, () => ({ type: "work" })) } as unknown as GameState;
      seen.add(buildScene({ type: "explore", depth: 1 }, before, after, data)?.art ?? null);
    }
    expect([...seen].filter((a) => a?.includes("gather")).length).toBe(1);
    expect([...seen].filter((a) => a?.includes("act_explore")).length).toBe(1);
  });

  it("the forest is the camp when hurt, the inn a meal at noon and in the evening, the hut a scroll at night", () => {
    for (const hero of HEROES) {
      const hurt = at("forest", hero, { hp: 1 });
      expect(placeHeroArt(hurt, false)).toBe(`cg/cg_act_camp_${g(hero)}.webp`);
      expect(placeHeroArt(at("forest", hero), false)).toBeNull();
      expect(placeHeroArt(at("inn", hero, { slot: 2 }), false)).toBe(`cg/cg_act_meal_${g(hero)}.webp`);
      expect(placeHeroArt(at("inn", hero, { slot: 0 }), false)).toBeNull();
      const night = at("home", hero, { slot: 5 });
      expect(placeHeroArt(night, true)).toBe(`cg/cg_act_read_scroll_${g(hero)}.webp`);
      expect(placeHeroArt(night, false)).toBeNull();
      expect(SCROLL_ITEM).toBe("it_ancient_scroll");
    }
  });
});

describe("a skill learned is told in one sentence", () => {
  const ev = (...e: object[]) => e as never;
  it("with the slot the engine used", () => {
    const events = ev({ type: "skill_learned", skill: "sk_a" }, { type: "loadout_set", slot: 1, skill: "sk_a" });
    expect(slotOfLearned(events, "sk_a")).toBe(1);
    const lines = narrate({ type: "sect_exchange", offer: "x" }, events, { data });
    expect(lines.filter((l) => l.includes("เรียนรู้"))).toHaveLength(1);
    expect(lines.join("")).not.toContain("ไว้ในช่องที่ 2");
    expect(skillLearnedLine("วิชา", 1)).toContain("ช่องวิชาที่ 2");
  });
  it("and where to arrange them when the slots are full", () => {
    const events = ev({ type: "skill_learned", skill: "sk_a" });
    expect(slotOfLearned(events, "sk_a")).toBeNull();
    expect(skillLearnedLine("วิชา", null)).toContain("หน้าตัวละคร");
    expect(narrate({ type: "sect_exchange", offer: "x" }, events, { data }).join("")).toContain("หน้าตัวละคร");
  });
});
