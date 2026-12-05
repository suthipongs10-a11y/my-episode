// ON-02 part B: the world's screens. The view logic (what each card, scene and
// strip says, from the data alone) and the pages drawn from it, rendered to
// markup against the real store. Nothing here names a city or a sect: the
// cases run over whatever world/*.json holds.
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { citySects, citySectsFor, examChoices, newGame, type GameState, sectView, WORLD } from "../src/engine";
import { createMemoryStore } from "../src/platform/saveStore";
import { StatusBar } from "../src/ui/components/StatusBar";
import { BirthScreen } from "../src/ui/screens/BirthScreen";
import { CharacterScreen } from "../src/ui/screens/CharacterScreen";
import { SectScreen } from "../src/ui/screens/SectScreen";
import { gameStore } from "../src/ui/store/instance";
import { createGameStore } from "../src/ui/store/gameStore";
import { PRICE_TEXT, priceText } from "../src/ui/text/world";
import { artOrHome, birthView, memberFace, placeView, sectCards, sectFace } from "../src/ui/world/worldView";

const data = { ...gameData, events: [] };
const world = gameData.world;
const yardId = data.locations.find((l) => l.sect !== undefined)?.id ?? "";
const THAI = /[฀-๿]/;

/** A fresh life in `city`, standing at the sect yard. */
function atYard(city: string, over: Partial<GameState> = {}): GameState {
  const s = newGame(data, { seed: 5, protagonist: "p_male", city });
  return { ...s, day: 3, location: yardId, ...over };
}

// Server rendering reads a store's initial state; the pages here are drawn from the state a case sets.
gameStore.getInitialState = () => gameStore.getState();

function render(state: GameState, el: () => React.ReactElement, extra: Record<string, unknown> = {}): string {
  gameStore.setState({ game: state, screen: "play", ...extra });
  return renderToStaticMarkup(el());
}

describe("the view logic", () => {
  it("a sect's face is its data: name, colours, crest, gate, stat, style, kind", () => {
    for (const p of world.sects) {
      const f = sectFace(data, p.id, () => true);
      expect(f, p.id).toMatchObject({ id: p.id, name: p.name, colors: p.colors, robe: p.robe, style: p.style, nine: p.standing === "nine", standing: p.standing, emblem: p.art.emblem, gate: p.art.gate });
      expect(THAI.test(f?.stat ?? ""), p.id).toBe(true);
      expect(THAI.test(f?.kindLabel ?? "")).toBe(true);
      // the price is stated for every sect outside the nine, and for no other
      expect(f?.price === null, p.id).toBe(p.price === null);
    }
  });

  it("every price says its own numbers, in Thai", () => {
    for (const p of world.sects.filter((s) => s.price !== null)) {
      const text = priceText(p.price!);
      const numbers = JSON.stringify(p.price!).match(/\d+/g) ?? [];
      // ON-02C: sealedLips (the hidden sect's price) is the one kind with no number in it
      expect(numbers.length > 0, p.id).toBe(!("sealedLips" in p.price!));
      for (const n of numbers) expect(text, p.id).toContain(n);
      expect(THAI.test(text), p.id).toBe(true);
      expect(text, p.id).not.toMatch(/[A-Za-z_{}]/);
    }
    expect(PRICE_TEXT.examFee(7)).toContain("7");
  });

  it("a picture that is not drawn falls back to the home city's and the home sect's", () => {
    const none = () => false;
    const homeCity = world.cities.find((c) => c.id === WORLD.homeCity)!;
    const homeSect = world.sects.find((s) => s.id === WORLD.homeSect)!;
    for (const c of world.cities) {
      expect(birthView(atYard(c.id), data, none)?.art, c.id).toBe(homeCity.art);
      expect(birthView(atYard(c.id), data, () => true)?.art, c.id).toBe(c.art);
    }
    for (const p of world.sects) {
      expect(sectFace(data, p.id, none)).toMatchObject({ gate: homeSect.art.gate, emblem: homeSect.art.emblem });
    }
    expect(artOrHome("x.webp", undefined, none)).toBe("x.webp");
  });

  it("the birth scene is the city's name, village and two lines", () => {
    for (const c of world.cities) {
      expect(birthView(atYard(c.id), data)).toMatchObject({ city: c.name, village: c.village, intro: c.intro });
      expect(c.intro).toHaveLength(2);
    }
  });

  it("one card per sect of the city, in data order, each with the exam of that sect", () => {
    for (const c of world.cities) {
      const s = atYard(c.id);
      const cards = sectCards(sectView(s, data)!, data);
      // ON-02C: the sects this life sees (the hidden one only once met)
      expect(cards.map((x) => x.face.id), c.id).toEqual(citySectsFor(s, data).map((p) => p.id));
      expect(cards.map((x) => x.exam.sect)).toEqual(examChoices(s, data).map((e) => e.sect));
      for (const card of cards) expect(card.exam.fee).toBe(card.face.price && card.face.price.kind === "examFee" ? card.exam.fee : 0);
    }
  });

  it("the place is the city for someone in no sect, and city and crest for a disciple", () => {
    const outsider = world.sects.find((p) => p.standing === "outer")!;
    const born = atYard(outsider.city);
    expect(placeView(born, data)).toMatchObject({ city: world.cities.find((c) => c.id === outsider.city)!.name, sect: null });
    expect(memberFace(born, data)).toBeNull();
    const joined: GameState = { ...born, sect: { ...born.sect, id: outsider.id, rank: "outer" } };
    expect(memberFace(joined, data)?.id).toBe(outsider.id);
    expect(placeView(joined, data)?.sect?.name).toBe(outsider.name);
  });
});

describe("the birth scene belongs to a new life", () => {
  it("a new local life shows it once; continuing a save does not", async () => {
    const saves = createMemoryStore();
    const store = createGameStore({ data, saves, newSeed: () => 9 });
    await store.getState().boot();
    await store.getState().startNew("p_female");
    expect(store.getState().birthReveal).toBe(true);
    store.getState().dismissBirth();
    expect(store.getState().birthReveal).toBe(false);
    const again = createGameStore({ data, saves, newSeed: () => 9 });
    await again.getState().boot();
    again.getState().continueGame();
    expect(again.getState().birthReveal).toBe(false);
  });

  it("is drawn with the city's name, both lines and the village, and the way on", () => {
    for (const c of world.cities) {
      const html = render(atYard(c.id), () => createElement(BirthScreen), { birthReveal: true });
      expect(html, c.id).toContain(c.name);
      expect(html).toContain(c.village);
      for (const line of c.intro) expect(html).toContain(line);
      expect(html).toContain('data-act="birth-go"');
    }
  });
});

describe("the sect choice", () => {
  it("shows every sect of the city as a card with kind, robe, speciality and, for an outer sect, its price", () => {
    for (const c of world.cities) {
      const s = atYard(c.id);
      const html = render(s, () => createElement(SectScreen, { focus: "sect_exam" }));
      // ON-02C: the sects this life sees; the hidden one is no card before it is met
      for (const p of citySects(data, c.id).filter((x) => !citySectsFor(s, data).includes(x))) expect(html, p.id).not.toContain(`data-sect="${p.id}"`);
      for (const p of citySectsFor(s, data)) {
        expect(html, p.id).toContain(`data-sect="${p.id}"`);
        expect(html).toContain(p.name);
        expect(html).toContain(p.robe);
        expect(html).toContain(p.style);
        expect(html).toContain(p.standing === "nine" ? 'data-nine="1"' : 'data-nine="0"');
        if (p.price) expect(html, p.id).toContain(priceText(p.price));
      }
      expect(html.match(/data-act="pick-sect"/g)?.length).toBe(citySectsFor(s, data).length);
    }
  });
});

describe("the sect page of a member", () => {
  const outsider = (kind: string) => world.sects.find((s) => s.price && kind in s.price)!;
  const member = (id: string): GameState => {
    const p = world.sects.find((s) => s.id === id)!;
    const s = atYard(p.city, { coins: 500 });
    return { ...s, sect: { ...s.sect, id, rank: "outer", servedDay: s.day } };
  };

  it("heads the page with the crest, the name, the yard and the price", () => {
    for (const p of world.sects) {
      const html = render(member(p.id), () => createElement(SectScreen, { focus: "sect_exam" }));
      expect(html, p.id).toContain(p.name);
      expect(html).toContain('data-part="sect-yard"');
      expect(html).toContain(`--sect-main:${p.colors.main}`);
      if (p.price) expect(html, p.id).toContain(priceText(p.price));
    }
  });

  it("states the toll where it bites: the training button, the exchange, the breakthrough, the duty", () => {
    const toll = outsider("trainingToll");
    const hp = sectView(member(toll.id), data)!.training.hp;
    expect(hp).toBeGreaterThan(0);
    expect(render(member(toll.id), () => createElement(SectScreen, { focus: "sect_train" }))).toContain(`เสียเลือด ${hp}`);
    const mark = outsider("exchangeMarkup");
    const html = render(member(mark.id), () => createElement(SectScreen, { focus: "sect_exchange" }));
    expect(html).toContain('data-part="markup"');
    expect(html).toContain(`+${"exchangeMarkup" in mark.price! ? mark.price.exchangeMarkup.percent : 0}%`);
    for (const kind of ["breakthroughToll", "strictDuty"] as const) {
      const p = outsider(kind);
      expect(render(member(p.id), () => createElement(SectScreen, { focus: "sect_exam" })), kind).toContain(`data-price="${kind}"`);
    }
  });
});

describe("the status bar and the character page", () => {
  it("shows the crest of the sect, labelled with city and sect, and no taller bar", () => {
    const p = world.sects.find((s) => s.standing === "outer")!;
    const born = atYard(p.city);
    const city = world.cities.find((c) => c.id === p.city)!;
    const before = render(born, () => createElement(StatusBar));
    expect(before).not.toContain("status-crest");
    const joined: GameState = { ...born, sect: { ...born.sect, id: p.id, rank: "outer" } };
    const html = render(joined, () => createElement(StatusBar));
    expect(html).toContain("status-crest");
    expect(html).toContain(`${city.name} · ${p.name}`);
    // still the three rows of before
    expect(html.match(/class="status-row/g)?.length).toBe(before.match(/class="status-row/g)?.length);
  });

  it("the character page names the city, the village and the sect", () => {
    const p = world.sects.find((s) => s.standing === "outer")!;
    const city = world.cities.find((c) => c.id === p.city)!;
    const s = atYard(p.city);
    const html = render({ ...s, sect: { ...s.sect, id: p.id, rank: "outer" } }, () => createElement(CharacterScreen));
    expect(html).toContain(city.name);
    expect(html).toContain(city.village);
    expect(html).toContain(p.name);
  });
});
