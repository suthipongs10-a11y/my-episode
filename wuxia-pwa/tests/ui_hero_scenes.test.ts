// Art packs 12 and 14: a scene shows the hero doing the very thing the text says.
import { describe, expect, it } from "vitest";
import { playerView } from "../src/engine";
import type { GameState } from "../src/engine/state";
import { heroSceneArt } from "../src/ui/layout/sceneArt";
import { buildScene } from "../src/ui/scene/plan";
import { SCENE_WORDS } from "../src/ui/text/scenes";
import { data, start } from "./engine_helpers";

const at = (location: string, over: Partial<GameState> = {}) => playerView({ ...start(), location, ...over } as GameState, data);

describe("the hero's picture for a scene", () => {
  it("every core stat trained at the hut has a picture of its own, for each hero", () => {
    for (const protagonist of ["p_male", "p_female"] as const) {
      const g = protagonist === "p_male" ? "m" : "f";
      const base = start();
      const view = at("home", { origin: { ...base.origin, protagonist } });
      const seen = (["body", "qi", "mind", "wit", "luck"] as const).map((s) => heroSceneArt("stat", view, undefined, s));
      expect(seen).toEqual([
        `cg/cg_act_stat_${g}.webp`, // lifting the rock is the body's
        `cg/cg_act_stat_qi_${g}.webp`,
        `cg/cg_act_stat_mind_${g}.webp`,
        `cg/cg_act_stat_wit_${g}.webp`,
        `cg/cg_act_stat_luck_${g}.webp`,
      ]);
    }
  });

  it("every job a work or duty text names has a picture, and a text without one keeps the usual picture", () => {
    for (const [kind, place] of [["work", "village_square"], ["duty", "sect_yard"]] as const) {
      const view = at(place);
      const g = view.protagonist === "p_female" ? "f" : "m";
      const jobs = new Set(SCENE_WORDS[kind].sets.map((p) => p[2]).filter((j): j is string => j !== undefined));
      expect(jobs.size, kind).toBe(4);
      for (const job of jobs) expect(heroSceneArt(kind, view, undefined, job), `${kind} ${job}`).toBe(`cg/cg_act_${kind}_${job}_${g}.webp`);
      expect(heroSceneArt(kind, view)).toBe(`cg/cg_act_${kind}_${g}.webp`);
      expect(heroSceneArt(kind, view, undefined, "no_such_job")).toBe(`cg/cg_act_${kind}_${g}.webp`);
    }
  });

  it("is not used away from the place it was drawn at", () => {
    expect(heroSceneArt("stat", at("sect_yard"), undefined, "mind")).toBeNull();
    expect(heroSceneArt("work", at("inn"), undefined, "chop")).toBeNull();
  });

  it("a training scene built from the action shows the stat being trained", () => {
    const before = { ...start(), location: "home" } as GameState;
    const g = before.origin.protagonist === "p_female" ? "f" : "m";
    const plan = buildScene({ type: "train_stat", stat: "mind" }, before, before, data);
    expect(plan?.art).toBe(`cg/cg_act_stat_mind_${g}.webp`);
  });
});
