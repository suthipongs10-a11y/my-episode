// ON-03a part B: the screens of a sect's own pieces, of leaving and betraying a
// sect, of the token slot and of the stigma. Nothing here names a sect: every
// case runs over whatever world/sects.json holds.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { departureView, newGame, stigmaView, WORLD, type GameState } from "../src/engine";
import { sectEffectOf } from "../src/ui/battle/fx";
import { planBeats, type PlanEnv } from "../src/ui/battle/timeline";
import { DepartureEntry, DepartureSheetView } from "../src/ui/components/DepartureSheet";
import { SectPieceStrip } from "../src/ui/components/SectGear";
import { StatusBar } from "../src/ui/components/StatusBar";
import { stigmaCosts } from "../src/ui/components/StigmaMark";
import { CharacterScreen } from "../src/ui/screens/CharacterScreen";
import { MapScreen } from "../src/ui/screens/MapScreen";
import { PlayScreen } from "../src/ui/screens/PlayScreen";
import { SectScreen } from "../src/ui/screens/SectScreen";
import { gameStore } from "../src/ui/store/instance";
import { bonusLine, GEAR_UI, LEAVE_UI, STIGMA_UI, TOKEN_UI } from "../src/ui/text/sectgear";
import { sectPieces } from "../src/ui/world/worldView";

const data = { ...gameData, events: [] };
const sects = gameData.world.sects;
const THAI = /[฀-๿]/;
const LATIN = /[A-Za-z]/;

gameStore.getInitialState = () => gameStore.getState();
function render(state: GameState, el: () => React.ReactElement): string {
  gameStore.setState({ game: state, screen: "play", panel: null });
  return renderToStaticMarkup(el());
}
const text = (html: string): string => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

const base = (city: string): GameState => ({ ...newGame(data, { seed: 5, protagonist: "p_male", city }), day: 4 });

/** A disciple of `sect` with its token worn, and what else `extra` says. */
function disciple(sectId: string, extra: { weapon?: boolean; robe?: boolean; bagWeapon?: boolean; attack?: boolean; sealedGuard?: boolean; stigma?: number } = {}): GameState {
  const p = sects.find((s) => s.id === sectId)!;
  const g = base(p.city);
  const sig = p.signature;
  const bag = { ...g.bag, [sig.token]: 1 };
  const equipment = { ...g.equipment, sectToken: sig.token };
  if (extra.weapon) {
    bag[sig.weapon] = 1;
    equipment.weapon = sig.weapon;
  }
  if (extra.robe) {
    bag[sig.robe] = 1;
    equipment.armor = sig.robe;
  }
  if (extra.bagWeapon) bag[sig.weapon] = 1;
  const skills = [...g.skills, ...(extra.attack ? [sig.attack] : []), ...(extra.sealedGuard ? [sig.guard] : [])];
  return {
    ...g,
    location: "sect_yard",
    bag,
    equipment,
    skills,
    contribution: 120,
    stigma: extra.stigma ?? 0,
    sect: { ...g.sect, id: sectId, rank: "outer", earned: 120, servedDay: g.day, sealed: extra.sealedGuard ? [sig.guard] : [] },
  };
}

const name = (kind: "items" | "skills", id: string): string => (gameData[kind] as { id: string; name: string }[]).find((x) => x.id === id)!.name;

describe("the sect's own pieces, on the sect screen", () => {
  for (const s of sects) {
    it(`${s.id}: five pieces with their names, kinds and states`, () => {
      const html = render(disciple(s.id, { weapon: true, attack: true }), () => createElement(SectScreen, { focus: "sect_exam" }));
      const t = text(html);
      expect(html).toContain(`data-sect="${s.id}"`);
      expect(t).toContain(GEAR_UI.title);
      const sig = s.signature;
      for (const n of [name("skills", sig.attack), name("skills", sig.guard), name("items", sig.weapon), name("items", sig.robe), name("items", sig.token)]) expect(t, n).toContain(n);
      for (const piece of ["attack", "guard", "weapon", "robe", "token"] as const) {
        expect(html).toContain(`data-piece="${piece}"`);
        expect(t).toContain(GEAR_UI.kind[piece]);
      }
      // What the player has: the skill known, the weapon worn, the robe not owned, the token worn.
      expect(html).toMatch(/data-part="state-attack">เจ้ารู้วิชานี้แล้ว/);
      expect(html).toMatch(/data-part="state-weapon">เจ้าสวมอยู่/);
      expect(html).toMatch(/data-part="state-robe">ยังไม่มี แลกที่หอแลกได้ \d+ แต้ม/);
      expect(html).toMatch(/data-part="state-guard">ยังไม่รู้ แลกที่หอแลกได้ \d+ แต้ม/);
      expect(html).toContain(`data-part="state-token">${GEAR_UI.tokenWorn}`);
    });
  }

  it("the set bonus is told with its numbers, and is on only when weapon, robe and token are all worn", () => {
    const s = sects[0]!;
    const partial = text(render(disciple(s.id, { weapon: true }), () => createElement(SectScreen, { focus: "sect_exam" })));
    expect(partial).toContain(GEAR_UI.setLine(bonusLine(s.signature.setBonus)));
    expect(partial).toContain(GEAR_UI.setOff(2));
    expect(partial).not.toContain(GEAR_UI.setOn);
    const whole = text(render(disciple(s.id, { weapon: true, robe: true }), () => createElement(SectScreen, { focus: "sect_exam" })));
    expect(whole).toContain(GEAR_UI.setOn);
  });

  it("an owned but unworn piece says so, and a sealed skill says it is sealed", () => {
    const s = sects[1]!;
    const html = render(disciple(s.id, { bagWeapon: true, sealedGuard: true }), () => createElement(SectScreen, { focus: "sect_exam" }));
    expect(html).toContain(`data-part="state-weapon">${GEAR_UI.owned}`);
    expect(html).toContain(`data-part="state-guard">${GEAR_UI.skillSealed}`);
  });

  it("a piece whose picture is not drawn falls back to the sect's own pictures, never to a blank", () => {
    const s = sects[0]!;
    const none = () => false;
    const pieces = sectPieces(data, s.id, none);
    expect(pieces.map((p) => p.kind)).toEqual(["weapon", "robe", "token"]);
    for (const p of pieces) expect(p.art, p.kind).toBe(s.art[p.kind] ?? s.art.emblem);
    const some = sectPieces(data, s.id, () => true);
    for (const p of some) expect(p.art).toBe(gameData.items.find((i) => i.id === p.item)!.art);
  });
});

describe("before joining, every sect's card shows its weapon, robe and token", () => {
  it("each sect's strip has the three pictures with names, and the cards of a city differ", () => {
    const seen = new Set<string>();
    for (const s of sects) {
      const html = renderToStaticMarkup(createElement(SectPieceStrip, { sect: s.id }));
      for (const kind of ["weapon", "robe", "token"]) expect(html, `${s.id} ${kind}`).toContain(`data-piece="${kind}"`);
      for (const id of [s.signature.weapon, s.signature.robe, s.signature.token]) expect(text(html)).toContain(name("items", id));
      seen.add(html);
    }
    expect(seen.size).toBe(sects.length);
  });

  it("the chooser of a city draws a strip on every card", () => {
    const city = gameData.world.cities.find((c) => sects.filter((s) => s.city === c.id && s.standing !== "hidden").length >= 2)!;
    const html = render(base(city.id), () => createElement(SectScreen, { focus: "sect_exam" }));
    const cards = html.split('class="sect-card"').length - 1;
    expect(cards).toBeGreaterThanOrEqual(2);
    expect(html.split('data-part="card-gear"').length - 1).toBe(cards);
  });
});

describe("the token slot on the character page", () => {
  it("shows the token with its picture and says it cannot be taken off, with no button to do it", () => {
    for (const s of sects) {
      const html = render(disciple(s.id), () => createElement(CharacterScreen));
      const tok = html.slice(html.indexOf('data-part="sect-token"'));
      const row = tok.slice(0, tok.indexOf("</li>"));
      expect(row, s.id).toContain(name("items", s.signature.token));
      expect(row).toContain(TOKEN_UI.fixed);
      expect(row).toContain("<img");
      expect(row).not.toContain("<button");
    }
  });

  it("a life with no sect has no token row, and the page reads as before", () => {
    const html = render(base(WORLD.homeCity), () => createElement(CharacterScreen));
    expect(html).not.toContain('data-part="sect-token"');
    expect(html).not.toContain("stigma");
  });
});

describe("leaving and betraying", () => {
  const s = sects[0]!;
  const game = disciple(s.id);
  const view = departureView(game, data)!;
  const leave = view.options.find((o) => o.how === "left")!;
  const betray = view.options.find((o) => o.how === "betrayed")!;
  const props = { sectName: s.name, step: 1 as const, ticked: false, onTick: () => {}, onStep: () => {}, onGo: () => {}, onClose: () => {} };

  it("the sheet lists every consequence the engine gives before it asks, for both ways", () => {
    for (const option of [leave, betray]) {
      const t = text(renderToStaticMarkup(createElement(DepartureSheetView, { ...props, option })));
      expect(option.lines.length).toBeGreaterThan(3);
      for (const line of option.lines) expect(t).toContain(line);
      expect(t).not.toMatch(/%[a-zA-Z]+%/);
    }
  });

  it("leaving is one button; betraying is not: step one only leads on, step two needs a ticked box", () => {
    const l = renderToStaticMarkup(createElement(DepartureSheetView, { ...props, option: leave }));
    expect(l).toContain('data-act="leave-confirm"');
    expect(l).not.toContain("is-grave");
    const b1 = renderToStaticMarkup(createElement(DepartureSheetView, { ...props, option: betray }));
    expect(b1).toContain("is-grave");
    expect(b1).toContain(LEAVE_UI.graveMark);
    expect(b1).not.toContain('data-act="betray-final"');
    expect(b1).not.toContain('data-act="leave-confirm"');
    expect(b1).toContain('data-act="betray-next"');
    const b2 = renderToStaticMarkup(createElement(DepartureSheetView, { ...props, option: betray, step: 2 }));
    expect(b2).toContain('type="checkbox"');
    expect(b2).toMatch(/data-act="betray-final" aria-disabled="true"/);
    expect(b2).toContain(LEAVE_UI.needTick);
    const b3 = renderToStaticMarkup(createElement(DepartureSheetView, { ...props, option: betray, step: 2, ticked: true }));
    expect(b3).toMatch(/data-act="betray-final" aria-disabled="false"/);
  });

  it("the entry on the sect screen offers both, the grave one marked, and a shut one says why", () => {
    const html = render(game, () => createElement(SectScreen, { focus: "sect_exam" }));
    expect(html).toContain('data-act="leave-left"');
    expect(html).toContain('data-act="leave-betrayed"');
    expect(html).toContain(LEAVE_UI.graveMark);
    // In a tournament neither can be done; each button carries the engine's short reason.
    const busy: GameState = { ...game, sect: { ...game.sect, tournament: { round: 1, fighting: false } } };
    const shut = departureView(busy, data)!;
    expect(shut.options.every((o) => !o.verdict.ok)).toBe(true);
    gameStore.setState({ game: busy });
    const entry = text(renderToStaticMarkup(createElement(DepartureEntry, { view: shut, onOpen: () => {} })));
    expect(entry).toMatch(/is-blocked|ประลอง/);
    const blocked = renderToStaticMarkup(createElement(DepartureEntry, { view: shut, onOpen: () => {} }));
    expect(blocked.split('aria-disabled="true"').length - 1).toBe(2);
    expect(blocked).toContain("trade-why");
  });

  it("a life with no sect has no way out to show", () => {
    const html = render(base(WORLD.homeCity), () => createElement(SectScreen, { focus: "sect_exam" }));
    expect(html).not.toContain('data-act="leave-left"');
    expect(html).not.toContain(GEAR_UI.title + "</span>");
  });
});

describe("the stigma", () => {
  const s = sects[0]!;
  const marked = disciple(s.id, { stigma: 3 });

  it("shows on the character page with its level and what it costs, and in the header", () => {
    const left: GameState = { ...marked, sect: { ...marked.sect, id: null, rank: "none", past: [{ id: s.id, how: "betrayed", day: 3 }] } };
    const v = stigmaView(left, data);
    expect(v.stigma).toBe(3);
    const html = render(left, () => createElement(CharacterScreen));
    const t = text(html);
    expect(t).toContain(STIGMA_UI.level(3));
    for (const line of stigmaCosts(v)) expect(t, line).toContain(line);
    expect(stigmaCosts(v)).toContain(STIGMA_UI.market(v.markupPercent));
    expect(stigmaCosts(v)).toContain(STIGMA_UI.nine);
    expect(stigmaCosts(v).some((l) => l.includes(s.name))).toBe(true);
    const bar = render(left, () => createElement(StatusBar));
    expect(bar).toContain('data-part="stigma-badge"');
    expect(text(bar)).toContain(STIGMA_UI.badge(3));
  });

  it("is nowhere for a life without one", () => {
    const clean = base(WORLD.homeCity);
    expect(render(clean, () => createElement(CharacterScreen))).not.toContain("stigma-panel");
    expect(render(clean, () => createElement(StatusBar))).not.toContain("stigma-badge");
  });

  it("the nine's cards say why they are shut to someone with a stigma", () => {
    const nine = sects.find((x) => x.standing === "nine")!;
    const g: GameState = { ...base(nine.city), stigma: 2, location: "sect_yard" };
    const t = text(render(g, () => createElement(SectScreen, { focus: "sect_exam" })));
    expect(t).toContain("ไม่รับคนที่มีตราบาปติดตัว");
  });
});

describe("the home level wording and the map title", () => {
  const home = gameData.world.cities.find((c) => c.id === WORLD.homeCity)!;
  const others = gameData.world.cities.filter((c) => c.id !== WORLD.homeCity);
  const houseName = gameData.locations.find((l) => l.id === "home")!.levels![0]!.name;

  it("every city's map is titled with its own village; the home city's unchanged in kind", () => {
    for (const c of gameData.world.cities) {
      const t = text(render({ ...base(c.id), location: "village_square" }, () => createElement(MapScreen)));
      expect(t, c.id).toContain(`แผนที่${c.village}`);
    }
    expect(home.village.length).toBeGreaterThan(0);
  });

  it("another city's house shows its own name and no level subtitle from the home city", () => {
    for (const c of others) {
      const html = render({ ...base(c.id), location: "home", homeLevel: 1 }, () => createElement(PlayScreen));
      expect(html, c.id).not.toContain(houseName);
      expect(html).toContain(c.places.home!.name);
    }
    const mine = render({ ...base(home.id), location: "home", homeLevel: 1 }, () => createElement(PlayScreen));
    expect(mine).toContain(houseName);
  });
});

describe("a sect's skill throws the sect's own effect", () => {
  const env = (skillOf: PlanEnv["skillOf"]): PlanEnv => ({ text: { data }, slotOf: () => 0, skillOf, armed: false });
  const hit = (move: string) =>
    [{ type: "fight_hit", by: "player", target: "foe", move, damage: 12, crit: false, element: "water", advantage: "none", guarded: false, hp: 5, hpPercent: 50 }] as const;
  const fxOf = (move: string, skillOf: PlanEnv["skillOf"]) =>
    planBeats(hit(move) as never, env(skillOf)).beats.flatMap((b) => b.cues).filter((c) => c.kind === "fx");

  it("each sect's two skills map to its effect picture, and no other skill does", () => {
    for (const s of sects) {
      expect(sectEffectOf(sects, s.signature.attack)).toBe(s.signature.effect);
      expect(sectEffectOf(sects, s.signature.guard)).toBe(s.signature.effect);
    }
    expect(sectEffectOf(sects, "s_iron_palm")).toBeUndefined();
  });

  it("the blow of a sect skill carries the picture; a stock skill's blow carries none", () => {
    const s = sects[0]!;
    const withEffect = fxOf(s.signature.attack, () => ({ element: "water", interrupt: false, effect: s.signature.effect }));
    expect(withEffect).toHaveLength(1);
    expect(withEffect[0]).toMatchObject({ kind: "fx", art: s.signature.effect });
    const stock = fxOf("s_iron_palm", () => ({ element: "metal", interrupt: false }));
    expect(stock).toHaveLength(1);
    expect(stock[0]).not.toHaveProperty("art");
  });

  it("every sect's effect picture is named by the data in the art pack's file form", () => {
    for (const s of sects) expect(s.signature.effect).toMatch(/^ui\/fx_sect_[a-z_]+\.webp$/);
  });
});

describe("the new words are Thai", () => {
  it("no player text of the new screens has Latin letters or placeholders", () => {
    const all: string[] = [];
    const walk = (x: unknown): void => {
      if (typeof x === "string") all.push(x);
      else if (typeof x === "function") {
        try {
          const out = (x as (...a: unknown[]) => unknown)(3, "ศิษย์นอก", "ก", 1);
          if (typeof out === "string") all.push(out);
        } catch {
          /* a function that wants other arguments */
        }
      } else if (x && typeof x === "object") Object.values(x).forEach(walk);
    };
    for (const t of [GEAR_UI, TOKEN_UI, LEAVE_UI, STIGMA_UI]) walk(t);
    expect(all.length).toBeGreaterThan(40);
    for (const line of all) {
      expect(line, line).toMatch(THAI);
      expect(line, line).not.toMatch(LATIN);
      expect(line, line).not.toMatch(/undefined|NaN|\[object|%[a-zA-Z]+%/);
    }
  });

  it("leaving a sect no longer reads as being 'a not-yet-disciple'", async () => {
    const { EVENT_TEXT } = await import("../src/ui/text/thai");
    const line = (EVENT_TEXT.sect_rank as (e: unknown, c: unknown) => string)({ type: "sect_rank", rank: "none" }, { data });
    expect(line).not.toContain("เป็นยังไม่ใช่");
    expect(line).toMatch(THAI);
  });
});
