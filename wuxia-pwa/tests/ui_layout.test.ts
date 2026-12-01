// The layout tables of the screens, checked against the data and the work order.
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { newGame, playerView, step } from "../src/engine";
import { MAP_SPOTS } from "../src/ui/layout/mapLayout";
import { sceneArtFor } from "../src/ui/layout/sceneArt";

describe("map dots", () => {
  it("every place of the data has a dot, and the positions are the measured ones", () => {
    const expected: Record<string, [number, number]> = {
      village_square: [48, 45],
      home: [40, 75],
      inn: [17, 47],
      market: [80, 46],
      apothecary: [70, 67],
      sect_yard: [50, 14],
      forest: [13, 18],
      tomb: [85, 18],
    };
    expect(gameData.locations.map((l) => l.id).sort()).toEqual(Object.keys(expected).sort());
    for (const [id, [x, y]] of Object.entries(expected)) {
      expect([MAP_SPOTS[id]?.x, MAP_SPOTS[id]?.y]).toEqual([x, y]);
    }
  });
});

describe("scene picture", () => {
  const start = () => newGame(gameData, { seed: 1, protagonist: "p_male" });
  const at = (location: string, slot: number) => ({ ...start(), location, slot });
  const art = (s: ReturnType<typeof start>) => sceneArtFor(playerView(s, gameData));

  it("the house shows the picture of its level", () => {
    expect(art(start())).toBe("bg/bg_home_lv1.webp");
    expect(art({ ...start(), homeLevel: 3 })).toBe("bg/bg_home_lv3.webp");
  });

  it("the misty forest uses its night picture in the evening, at night and when the day is over, not before", () => {
    expect(art(at("forest", 0))).toBe("bg/bg_forest_outer.webp");
    expect(art(at("forest", 3))).toBe("bg/bg_forest_outer.webp");
    expect(art(at("forest", 4))).toBe("bg/bg_forest_night.webp");
    expect(art(at("forest", 5))).toBe("bg/bg_forest_night.webp");
    expect(art(at("forest", 6))).toBe("bg/bg_forest_night.webp");
  });

  it("other places use their own picture at any hour", () => {
    expect(art(at("village_square", 5))).toBe("bg/bg_village_square.webp");
  });

  it("a state that went through step() still has a picture", () => {
    const r = step(start(), gameData, { type: "meditate" });
    expect(r.ok && art(r.state)).toBe("bg/bg_home_lv1.webp");
  });
});
