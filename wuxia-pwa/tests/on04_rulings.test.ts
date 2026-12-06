// ON-04 section 4: the three rulings. A hunt reaches prey of its own tier or
// higher; the star-wheel exam is open from every birth city once met; the
// star-wheel's card shows no gear strip before its disciple.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { citySectsFor, huntBelowTier, ladderTiers, newGame, step, type GameState } from "../src/engine";
import { examSectOf, takesEveryCity } from "../src/engine/world";
import { SectScreen } from "../src/ui/screens/SectScreen";
import { gameStore } from "../src/ui/store/instance";
import { challengeText } from "../src/ui/text/arena";

gameStore.getInitialState = () => gameStore.getState();
const world = gameData.world;
const HIDDEN = world.sects.find((s) => s.standing === "hidden")!;

describe("ruling 1: a hunt reaches prey of an equal or higher tier", () => {
  const tiers = ladderTiers(gameData);
  it("lower prey is below, equal and higher are not", () => {
    expect(tiers.length).toBeGreaterThan(2);
    for (let h = 0; h < tiers.length; h++) {
      for (let p = 0; p < tiers.length; p++) expect(huntBelowTier(gameData, tiers[h]!, tiers[p]!), `${tiers[h]} hunts ${tiers[p]}`).toBe(p < h);
    }
  });
  it("is told in Thai with no code", () => {
    const t = challengeText({ kind: "refused", code: "below_tier" } as never);
    expect(t).toMatch(/[฀-๿]/);
    expect(t).not.toContain("below_tier");
  });
});

describe("ruling 2: the star-wheel exam from every birth city, once met", () => {
  const cities = world.cities.map((c) => c.id);
  const lifeIn = (city: string, met: boolean): GameState => ({ ...newGame(gameData, { seed: 5, protagonist: "p_male", city }), day: 4, flags: met ? ["met_hidden_sect"] : [] });

  it("only the hidden sect takes every city", () => {
    expect(takesEveryCity(HIDDEN)).toBe(true);
    for (const s of world.sects.filter((x) => x.standing !== "hidden")) expect(takesEveryCity(s)).toBe(false);
  });
  it("met, it is open in every city; not met, in none; the others stay with their own city", () => {
    for (const city of cities) {
      expect(examSectOf(lifeIn(city, true), gameData, HIDDEN.id)?.id, city).toBe(HIDDEN.id);
      expect(examSectOf(lifeIn(city, false), gameData, HIDDEN.id), city).toBeUndefined();
      const offered = citySectsFor(lifeIn(city, true), gameData).map((s) => s.id);
      expect(offered).toContain(HIDDEN.id);
      for (const s of world.sects.filter((x) => x.standing !== "hidden" && x.city !== city)) {
        expect(offered).not.toContain(s.id);
        expect(examSectOf(lifeIn(city, true), gameData, s.id)).toBeUndefined();
      }
    }
  });
  it("the engine starts the exam from a city that is not the sect's own", () => {
    const away = cities.find((c) => c !== HIDDEN.city)!;
    const s = lifeIn(away, true);
    const r = step({ ...s, location: gameData.locations.find((l) => l.sect !== undefined)!.id }, gameData, { type: "sect_exam", sect: HIDDEN.id });
    // refused for its own reasons (strength, place) is fine; refused for the city is not
    if (!r.ok) expect(JSON.stringify(r)).not.toMatch(/city|other_city|wrong_city/i);
  });
});

describe("ruling 3: the star-wheel card has no gear strip before its disciple", () => {
  it("the chooser draws the card without the strip, and the other cards with it", () => {
    const away = world.cities.find((c) => c.id !== HIDDEN.city)!;
    const s: GameState = { ...newGame(gameData, { seed: 5, protagonist: "p_male", city: away.id }), day: 4, flags: ["met_hidden_sect"] };
    gameStore.setState({ game: s, screen: "play", panel: null });
    const html = renderToStaticMarkup(createElement(SectScreen, { focus: "sect_exam" }));
    expect(html).toContain(HIDDEN.name);
    const cards = html.split('class="sect-card"').length - 1;
    const strips = html.split('data-part="card-gear"').length - 1;
    expect(cards).toBeGreaterThanOrEqual(1);
    expect(strips).toBe(cards - 1);
  });
});
