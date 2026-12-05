// Art pack 15 (P4-09): a picture whose file is missing falls back to the older one, or to nothing.
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/data/art-manifest.json", async (orig) => {
  const real = (await orig<{ default: { version: number; files: Record<string, unknown> } }>()).default;
  const files = Object.fromEntries(Object.entries(real.files).filter(([k]) => !/cg_act_(brew_prepare|brew_fire|gather|sect_room)_/.test(k)));
  return { default: { ...real, files } };
});

import { playerView } from "../src/engine";
import type { GameState } from "../src/engine/state";
import { heroSceneArt } from "../src/ui/layout/sceneArt";
import { data, start } from "./engine_helpers";

const at = (location: string) => playerView({ ...start(), location } as GameState, data);

describe("a missing picture", () => {
  it("a brew beat falls back to the older picture of the furnace", () => {
    expect(heroSceneArt("brew_prepare", at("home"))).toBe("cg/cg_act_brew_f.webp");
    expect(heroSceneArt("brew_fire", at("apothecary"))).toBe("cg/cg_act_brew_f.webp");
  });
  it("one with no older picture gives null, and the screen keeps its own", () => {
    expect(heroSceneArt("sect_room", at("sect_yard"))).toBeNull();
    expect(heroSceneArt("gather", at("forest"))).toBeNull();
  });
  it("a walk that names the stream falls back to the usual walk", () => {
    expect(heroSceneArt("explore", at("forest"), 1, "gather")).toBe("cg/cg_act_explore_f.webp");
  });
});
