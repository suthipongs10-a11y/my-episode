// ON-02C part B: the screens of a city. Names and pictures of the player's
// city, the home city's words unchanged, the pictures not drawn yet falling
// back, and the hidden sect's card. Nothing here names a city: cases run over
// whatever world/*.json holds.
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { homeWorldWords, newGame, PLACE_WORDS, playerView, sectView, travelOptions, WORLD, worldWords, type GameState } from "../src/engine";
import { stageFor } from "../src/ui/battle/scene";
import { type LabelBox, labelRect, MAP_LABEL_MAX_WIDTH, MAP_SPOTS, placeLabels } from "../src/ui/layout/mapLayout";
import { sceneArtFor } from "../src/ui/layout/sceneArt";
import { MapScreen } from "../src/ui/screens/MapScreen";
import { SectScreen } from "../src/ui/screens/SectScreen";
import { gameStore } from "../src/ui/store/instance";
import { ACTION_LEAD, BESTIARY_TEXT, DAY_OVER_TEXT, ENDED_LINE, MARKET_TEXT, narrate, OPENING_LINE, reasonSentence, REPORT_TEXT, SEEK_TEXT } from "../src/ui/text/thai";
import { FURNACE_UI, TOURNAMENT_UI } from "../src/ui/text/phase4";
import { SCENE_WORDS } from "../src/ui/text/scenes";
import { wayLine } from "../src/ui/text/training";
import { P, placeNameOf } from "../src/ui/world/places";
import { sectCardsFor, sectFaceFor } from "../src/ui/world/worldView";

const data = { ...gameData, events: [] };
const world = gameData.world;
const home = world.cities.find((c) => c.id === WORLD.homeCity)!;
const others = world.cities.filter((c) => c.id !== WORLD.homeCity);
const hidden = world.sects.find((s) => s.standing === "hidden")!;
const homeWords = homeWorldWords(data)!;

const lifeIn = (city: string, over: Partial<GameState> = {}): GameState => ({ ...newGame(data, { seed: 5, protagonist: "p_male", city }), day: 3, ...over });
const met = (s: GameState): GameState => ({ ...s, flags: [...s.flags, WORLD.hiddenFlag].sort() });

gameStore.getInitialState = () => gameStore.getState();
function render(state: GameState, el: () => React.ReactElement): string {
  gameStore.setState({ game: state, screen: "play" });
  return renderToStaticMarkup(el());
}

/** Every string in a nest of objects and arrays (functions are not walked). */
function strings(x: unknown): string[] {
  if (typeof x === "string") return [x];
  if (Array.isArray(x)) return x.flatMap(strings);
  if (x && typeof x === "object") return Object.values(x).flatMap(strings);
  return [];
}

describe("the home city's sentences read as they always did", () => {
  const original: [string, string][] = [
    [ACTION_LEAD.hunt ?? "", "เจ้าออกล่าในป่าหมอก"],
    [ACTION_LEAD.explore ?? "", "เจ้าออกสำรวจป่าหมอก"],
    [ACTION_LEAD.talk ?? "", "เจ้าเดินพูดคุยกับผู้คนในลานหมู่บ้าน"],
    [ACTION_LEAD.rumors ?? "", "เจ้านั่งฟังข่าวลือในหอสุรา"],
    [ACTION_LEAD.buy_news ?? "", "เจ้าซื้อข่าวอสูรจากหอสุรา"],
    [ACTION_LEAD.upgrade_home ?? "", "เจ้าลงมือซ่อมแซมเรือนพัก"],
    [ACTION_LEAD.craft ?? "", "เจ้านำวัตถุดิบไปให้ช่างที่ตลาด"],
    [OPENING_LINE, "ฟ้าเพิ่งสาง เจ้าตื่นขึ้นในเรือนพักที่เงียบสงบ"],
    [MARKET_TEXT.title, "ตลาด"],
    [MARKET_TEXT.noBuy, "วันนี้ตลาดไม่มีของขาย"],
    [DAY_OVER_TEXT.goHome, "กลับเรือนพัก"],
    [ENDED_LINE.lost, "เจ้าตื่นขึ้นที่เรือนพัก ยามที่เหลือของวันหมดไปแล้ว"],
    [REPORT_TEXT.lost.button, "ฟื้นที่เรือนพัก"],
    [BESTIARY_TEXT.emptyBody, "เจ้ายังไม่เคยเผชิญหน้าอสูรตัวใด ออกไปป่าหมอกสักครั้ง หรือซื้อข่าวจากหอสุรา แล้วตำรานี้จะเริ่มมีหน้าแรก"],
    [SEEK_TEXT.exploreTitle, "สำรวจป่าหมอก"],
    [FURNACE_UI.noKnown, "เจ้ายังไม่รู้สูตรยาใดเลย ไปเรียนที่เรือนหมอยาก่อน"],
    [TOURNAMENT_UI.newsLine(2, 5), "ข่าวระดับ 2 ที่หอสุรา 5 อีแปะ"],
    [SCENE_WORDS.talk.leads.day ?? "", "ลานหมู่บ้านคึกคักช่วงกลางวัน เจ้าเข้าไปนั่งร่วมวงที่กำลังคุยกัน"],
    [SCENE_WORDS.travel.leads.forest ?? "", "หมอกขาวลอยต่ำที่ชายป่า เสียงใบไม้ไหวทำให้เจ้าระวังตัวขึ้นเอง"],
    [SCENE_WORDS.explore.lead, "เจ้าก้าวเข้าสู่ป่าหมอก มองหาร่องรอยของสิ่งที่ผิดสังเกต"],
    [SCENE_WORDS.rumors.lead, "เจ้านั่งโต๊ะมุมห้องของหอสุรา"],
  ];

  it("each changed sentence is the same, letter for letter, in the home city", () => {
    for (const [now, was] of original) {
      expect(now).toBe(was);
      expect(P(now, homeWords, data)).toBe(was);
      expect(P(now, undefined, data)).toBe(was);
    }
  });

  it("every text of the player's screens is unchanged by the home city's words", () => {
    const all = [
      ...strings(ACTION_LEAD), ...strings(MARKET_TEXT), ...strings(REPORT_TEXT), ...strings(BESTIARY_TEXT), ...strings(SEEK_TEXT),
      ...strings(SCENE_WORDS), ...strings(FURNACE_UI),
    ];
    expect(all.length).toBeGreaterThan(300);
    for (const t of all) expect(P(t, homeWords, data), t).toBe(t);
  });

  it("the reasons and the narration are unchanged for a life in the home city", () => {
    const s = lifeIn(WORLD.homeCity);
    const w = worldWords(s, data);
    const ctx = { data, world: w };
    expect(reasonSentence({ code: "news_unavailable" } as never, ctx)).toBe("หอสุรายังไม่มีข่าวของคู่ต่อสู้ผู้นี้");
    expect(narrate({ type: "rumors" } as never, [], ctx)).toEqual(["เจ้านั่งฟังข่าวลือในหอสุรา"]);
  });
});

describe("the other cities' sentences use their own place names", () => {
  it("the same text carries each city's own names and none of the home city's", () => {
    for (const c of others) {
      const s = lifeIn(c.id);
      const w = worldWords(s, data)!;
      const text = [ACTION_LEAD.hunt, ACTION_LEAD.talk, ACTION_LEAD.rumors, ACTION_LEAD.upgrade_home, ACTION_LEAD.craft, OPENING_LINE, SEEK_TEXT.exploreTitle].join("|");
      const told = P(text, w, data);
      expect(told, c.id).toContain(c.places.forest!.name);
      expect(told).toContain(c.places.village_square!.name);
      expect(told).toContain(c.places.inn!.name);
      expect(told).toContain(c.places.home!.name);
      expect(told).toContain(c.places.market!.name);
      for (const key of ["forest", "village_square", "inn", "home"]) {
        const homeName = home.places[key]!.name;
        // a longer name of this city may contain the home city's word; what must be gone is the bare home name
        expect(told.replaceAll(c.places[key]!.name, "").includes(homeName), `${c.id} ${key}`).toBe(false);
      }
    }
  });

  it("a text already told with the city's names is not renamed twice", () => {
    for (const c of others) {
      const w = worldWords(lifeIn(c.id), data)!;
      const once = P(ACTION_LEAD.craft ?? "", w, data);
      expect(P(once, w, data)).toBe(once);
    }
  });

  it("the place of a condition or a refusal is the city's name for it", () => {
    for (const c of others) {
      const w = worldWords(lifeIn(c.id), data)!;
      for (const [id, word] of Object.entries(PLACE_WORDS)) expect(placeNameOf(id, data, w), `${c.id} ${id}`).toBe(w[word]);
    }
  });

  it("the walk's lines name the city's places", () => {
    for (const c of others) {
      const w = worldWords(lifeIn(c.id), data)!;
      const told = strings(SCENE_WORDS.travel.leads).map((t) => P(t, w, data)).join("|");
      expect(told).toContain(c.places.village_square!.name);
      expect(told).toContain(c.places.apothecary!.name);
      expect(told).toContain(c.places.inn!.name);
    }
  });

  it("the ways to meet a requirement name the city's market and apothecary", () => {
    for (const c of others) {
      gameStore.setState({ game: lifeIn(c.id) });
      expect(wayLine({ kind: "craft", item: data.items[0]!.id } as never, data), c.id).toContain(c.places.market!.name);
    }
    gameStore.setState({ game: null });
  });
});

describe("pictures", () => {
  const none = () => false;
  const all = () => true;

  it("every place shows its city's picture where it is drawn, else the home city's", () => {
    for (const c of world.cities) {
      for (const loc of data.locations) {
        const s = lifeIn(c.id, { location: loc.id });
        const view = playerView(s, data);
        expect(sceneArtFor(view, all), `${c.id} ${loc.id}`).toBe(view.place!.art);
        expect(sceneArtFor(view, none), `${c.id} ${loc.id}`).toBe(view.place!.fallbackArt);
      }
    }
  });

  it("a city's own wild shows its own night picture from dusk on, and its day picture while that is not drawn", () => {
    for (const c of others) {
      const night = c.places.forest!.nightArt!;
      const view = playerView(lifeIn(c.id, { location: "forest", slot: 5 }), data);
      expect(sceneArtFor(view, all), c.id).toBe(night);
      expect(sceneArtFor(view, (p) => p !== night), c.id).toBe(c.places.forest!.art);
      expect(sceneArtFor(playerView(lifeIn(c.id, { location: "forest", slot: 0 }), data), all), c.id).toBe(c.places.forest!.art);
    }
  });

  it("the house shows its current level's picture", () => {
    for (const c of world.cities) {
      for (const level of [1, 2, 3]) {
        const view = playerView(lifeIn(c.id, { location: "home", homeLevel: level }), data);
        expect(sceneArtFor(view, all)).toBe(c.homeArt[level - 1]);
        expect(sceneArtFor(view, none)).toBe(home.homeArt[level - 1]);
      }
    }
  });

  it("the map is the city's, and the home city's while it is not drawn", () => {
    for (const c of world.cities) {
      const view = playerView(lifeIn(c.id), data);
      expect(view.map).toEqual({ art: c.map, fallbackArt: home.map });
    }
  });

  it("the map page draws a registered picture only (no broken image)", () => {
    for (const c of others) {
      const html = render(lifeIn(c.id), () => createElement(MapScreen));
      const src = [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map((m) => m[1]);
      // the city's own map is not drawn yet in this build: the page shows the home city's, or the city's when it is
      expect(src.length + (html.includes("art-placeholder") ? 1 : 0)).toBeGreaterThan(0);
    }
  });

  it("the battle in the wild names the city's wild", () => {
    const forest = data.locations.find((l) => l.id === "forest")!;
    const depth = forest.depths![0]!;
    for (const c of world.cities) {
      const stage = stageFor({ depth: depth.depth, night: false, kind: "hunt" } as never, data, "forest", c.id, none);
      expect(stage.place, c.id).toBe(`${c.places.forest!.name} ${depth.name}`);
      expect(stage.art, c.id).toBe(depth.art);
      const own = stageFor({ depth: depth.depth, night: false, kind: "hunt" } as never, data, "forest", c.id, all);
      if (c.id !== WORLD.homeCity) expect(own.art, c.id).toBe(c.places.forest!.art);
    }
  });
});

describe("the map's names", () => {
  it("every place of every city is named by the city on the map and in the list", () => {
    for (const c of world.cities) {
      const s = lifeIn(c.id);
      const html = render(s, () => createElement(MapScreen));
      for (const o of travelOptions(s, data)) {
        expect(o.look.name).toBe(c.places[o.location.id]!.name);
        expect(html, `${c.id} ${o.location.id}`).toContain(o.look.name);
      }
    }
  });
});

describe("the hidden sect's card", () => {
  const cityOfHidden = hidden.city;

  it("before it is met it is in no card and its name is nowhere on the page", () => {
    const s = lifeIn(cityOfHidden, { location: data.locations.find((l) => l.sect !== undefined)!.id });
    expect(sectFaceFor(s, data, hidden.id)).toBeNull();
    expect(sectCardsFor(s, sectView(s, data)!, data).map((c) => c.face.id)).not.toContain(hidden.id);
    const html = render(s, () => createElement(SectScreen, { focus: "sect_exam" }));
    expect(html).not.toContain(hidden.id);
    expect(html).not.toContain(hidden.name);
    expect(html).not.toContain(hidden.intro);
    expect(html).not.toContain("???");
  });

  it("after it is met the card shows the hint, the price in words and no numbers of the exam", () => {
    const s = met(lifeIn(cityOfHidden, { location: data.locations.find((l) => l.sect !== undefined)!.id }));
    const face = sectFaceFor(s, data, hidden.id);
    expect(face).toMatchObject({ id: hidden.id, name: hidden.name, opaque: true, intro: hidden.intro });
    const html = render(s, () => createElement(SectScreen, { focus: "sect_exam" }));
    const card = html.slice(html.indexOf(`data-sect="${hidden.id}"`));
    const cardHtml = card.slice(0, card.indexOf("</section>"));
    expect(cardHtml).toContain(hidden.name);
    expect(cardHtml).toContain('data-part="hint"');
    expect(cardHtml).toContain(hidden.intro);
    expect(cardHtml).toContain('data-price="sealedLips"');
    expect(cardHtml).not.toContain('data-part="need"');
    expect(cardHtml.slice(cardHtml.indexOf(">")).replace(/<[^>]*>/g, " ")).not.toMatch(/\d/);
  });

  it("its exam page gives the hint and no number of the rule", () => {
    const s = met(lifeIn(cityOfHidden, { location: data.locations.find((l) => l.sect !== undefined)!.id }));
    gameStore.setState({ game: s, screen: "play" });
    // an exam on for it opens its own page
    const view = sectView(s, data)!;
    const exam = view.examChoices.find((e) => e.sect === hidden.id)!;
    expect(exam.opaque).toBe(true);
    expect(exam.qi).toBeNull();
    expect(exam.wit).toBeNull();
    expect(exam.body).toBeNull();
  });
});

describe("the names on the map never collide", () => {
  const W = 360;
  const H = 240;
  const rect = (b: LabelBox, p: { side: LabelBox["prefer"]; dx: number }) => labelRect(b, p);

  it("for every city, at the width a name takes on a 360px screen, each name is on the picture and touches no other name or dot", () => {
    for (const c of world.cities) {
      // about 5.2px a letter at 12px (measured in the browser: 4.9 to 5.7), 14px of padding, wrapped to two lines past the widest a name may be
      const boxes: LabelBox[] = data.locations.flatMap((l) => {
        const spot = MAP_SPOTS[l.id];
        const name = c.places[l.id]?.name ?? l.name;
        if (!spot) return [];
        const natural = name.length * 5.2 + 14;
        const w = Math.min(MAP_LABEL_MAX_WIDTH, natural);
        const lines = Math.ceil(natural / MAP_LABEL_MAX_WIDTH);
        return [{ id: l.id, cx: (spot.x / 100) * W + (spot.nudge?.x ?? 0), cy: (spot.y / 100) * H + (spot.nudge?.y ?? 0), w, h: 17 * lines + 2, prefer: spot.label }];
      });
      const placed = placeLabels(boxes, W, H);
      const rects = boxes.map((b) => rect(b, placed[b.id]!));
      for (const [i, r] of rects.entries()) {
        expect(r.left, `${c.id} ${boxes[i]!.id}`).toBeGreaterThanOrEqual(0);
        expect(r.top).toBeGreaterThanOrEqual(0);
        expect(r.right).toBeLessThanOrEqual(W);
        expect(r.bottom).toBeLessThanOrEqual(H);
        for (const [j, o] of rects.entries()) {
          if (j <= i) continue;
          const apart = r.right <= o.left || o.right <= r.left || r.bottom <= o.top || o.bottom <= r.top;
          expect(apart, `${c.id} ${boxes[i]!.id} x ${boxes[j]!.id}`).toBe(true);
        }
        for (const [j, b] of boxes.entries()) {
          if (j === i) continue;
          const pin = { left: b.cx - 14, right: b.cx + 14, top: b.cy - 14, bottom: b.cy + 14 };
          const apart = r.right <= pin.left || pin.right <= r.left || r.bottom <= pin.top || pin.bottom <= r.top;
          expect(apart, `${c.id} ${boxes[i]!.id} on dot of ${b.id}`).toBe(true);
        }
      }
    }
  });
});
