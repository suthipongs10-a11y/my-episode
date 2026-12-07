// ON-02C part A: each city's face (the names and pictures of the village's
// places, its map and its house) and the hidden sect (unseen until met, an
// exam told in hints, the sealedLips price). Nothing here names a city, a
// sect or a place: the cases run over whatever world/*.json holds.
import { describe, expect, it } from "vitest";
import {
  type Action,
  canDo,
  citySects,
  citySectsFor,
  eventView,
  examChoices,
  examView,
  fillWorld,
  type GameState,
  homeWorldWords,
  mapLook,
  newGame,
  PLACE_WORDS,
  placeLook,
  placesFor,
  playerView,
  sectFaceView,
  sectView,
  step,
  travelOptions,
  WORLD,
  WORLD_PLACEHOLDERS,
  wordsOf,
  worldWords,
} from "../src/engine";
import { gameData } from "../src/data";
import { type City, LIST_FILES, migrateSectStanding, type SectProfile } from "../src/schema";
import { handle, type Deps, type Route } from "../server/api";
import { serverGameData } from "../server/data";
import { memoryStore, type MemoryStore } from "../server/store";
import { artOrHome } from "../src/ui/world/worldView";
import { MAP_PICTURE } from "../src/ui/layout/mapLayout";
import { problemsWith } from "./fixtures_data";

const data = { ...gameData, events: [] };
const world = gameData.world;
const home = world.cities.find((c) => c.id === WORLD.homeCity)!;
const others = world.cities.filter((c) => c.id !== WORLD.homeCity);
const hidden = world.sects.filter((s) => s.standing === "hidden");
const HIDDEN = hidden[0]!;
const yardId = data.locations.find((l) => l.sect !== undefined)!.id;
const houseId = data.locations.find((l) => l.levels !== undefined)!.id;
const levels = data.locations.find((l) => l.levels !== undefined)!.levels!;

function bornIn(city: string, over: Partial<GameState> = {}): GameState {
  const s = newGame(data, { seed: 7, protagonist: "p_male", city });
  return { ...s, ...over };
}

/** Strong enough for any exam, at the yard. */
function atYard(city: string, over: Partial<GameState> = {}): GameState {
  return bornIn(city, {
    day: 3,
    location: yardId,
    realm: 7,
    cultivatedQi: 999,
    coins: 500,
    stats: { body: 9, qi: 9, mind: 9, wit: 9, luck: 9 },
    ...over,
  });
}
const met = (s: GameState): GameState => ({ ...s, flags: [...s.flags, WORLD.hiddenFlag].sort() });

/** Every string in a value. */
function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (typeof v === "object" && v !== null) for (const x of Object.values(v)) strings(x, out);
  return out;
}

// ---------------------------------------------------------------------------

describe("every city names every place of the village", () => {
  it("each city has a name for every place of locations.json and no other", () => {
    const ids = data.locations.map((l) => l.id).sort();
    for (const c of world.cities) expect(Object.keys(c.places).sort(), c.id).toEqual(ids);
    // the placeholders cover every place
    expect(Object.keys(PLACE_WORDS).sort()).toEqual(ids);
  });

  it("no place name is used twice, in one city or across cities", () => {
    const names = world.cities.flatMap((c) => Object.values(c.places).map((p) => p.name));
    expect(new Set(names).size).toBe(names.length);
  });

  it("every city but the home city gives its own map, its own house at every level, its own square and wild", () => {
    for (const c of others) {
      expect(c.homeArt, c.id).toHaveLength(levels.length);
      for (const a of [c.map, ...c.homeArt]) expect(a, c.id).not.toBe(home.map);
      for (const [i, a] of c.homeArt.entries()) expect(a).not.toBe(home.homeArt[i]);
      const own = Object.values(c.places).filter((p) => p.art !== undefined);
      expect(own.length, c.id).toBeGreaterThanOrEqual(2);
      for (const p of own) expect(Object.values(home.places).map((h) => h.art)).not.toContain(p.art);
    }
    // art pack 19: ui/ui_map_<x>, bg/bg_home_<x>_lv1..3, bg/bg_square_<x>, bg/bg_wild_<x>;
    // art pack 28: bg/bg_{inn,market,apothecary,sect_yard,tomb}_<x> and the wild at night bg/bg_wild_night_<x>
    const art = others.flatMap((c) => [
      c.map,
      ...c.homeArt,
      ...Object.values(c.places).flatMap((p) => [p.art, p.nightArt].filter((a): a is string => a !== undefined)),
    ]);
    expect(art).toHaveLength(others.length * 12);
    for (const a of art)
      expect(a).toMatch(/^(ui\/ui_map_[a-z_]+|bg\/bg_home_[a-z_]+_lv[1-3]|bg\/bg_(square|wild|wild_night|inn|market|apothecary|sect_yard|tomb)_[a-z_]+)\.webp$/);
    for (const c of others) for (const a of [c.map, ...c.homeArt]) expect(a).toContain(c.id.slice(2));
  });

  it("the validator catches a missing place, a place that is not one, a name used twice, a house short of a level and a hidden branch", () => {
    const msgs = (f: (l: any[]) => void) => problemsWith("world/cities.json", f).map((p) => p.message);
    expect(msgs((l) => delete l[0].places.tomb)).toContain('place "tomb" of locations.json has no name in this city');
    expect(msgs((l) => (l[0].places.nowhere = { name: "ที่ไหนสักแห่ง" }))).toContain('place "nowhere" is not in locations.json');
    expect(msgs((l) => (l[1].places.inn.name = l[0].places.inn.name)).join()).toMatch(/is already used by/);
    expect(msgs((l) => l[1].homeArt.pop()).join()).toMatch(/give one picture for each/);
    const city = world.cities.findIndex((c) => c.id === HIDDEN.city);
    expect(problemsWith("world/cities.json", (l) => (l[city].branchSect = HIDDEN.id)).map((p) => p.message)).toContain(
      `sect "${HIDDEN.id}" is hidden and cannot keep the village's branch`,
    );
  });
});

describe("the home city is word for word what it was", () => {
  it("its places carry the names and pictures of locations.json, its map the map of before, its house the levels' pictures", () => {
    for (const l of data.locations) {
      expect(home.places[l.id], l.id).toEqual({ name: l.name });
      const look = placeLook(data, WORLD.homeCity, l.id, 1)!;
      expect(look, l.id).toEqual({
        location: l.id,
        city: WORLD.homeCity,
        name: l.name,
        art: l.levels ? l.levels[0]!.art : l.art,
        fallbackArt: look.art,
        nightArt: null,
        intro: null,
      });
    }
    expect(home.map).toBe(MAP_PICTURE);
    expect(home.homeArt).toEqual(levels.map((l) => l.art));
    for (const l of levels) expect(placeLook(data, WORLD.homeCity, houseId, l.level)?.art).toBe(l.art);
    expect(mapLook(data, WORLD.homeCity)).toEqual({ art: MAP_PICTURE, fallbackArt: MAP_PICTURE });
  });

  it("each place word filled for the home city is the place's own name, so the text reads as before", () => {
    const words = homeWorldWords(gameData)!;
    for (const [id, word] of Object.entries(PLACE_WORDS)) expect(words[word]).toBe(data.locations.find((l) => l.id === id)!.name);
    const texts = strings(gameData.events).filter((t) => /\{(square|home|inn|market|apothecary|sectYard|forest|tomb)\}/.test(t));
    expect(texts.length).toBeGreaterThan(30);
    for (const t of texts) {
      let plain = t;
      for (const [id, word] of Object.entries(PLACE_WORDS)) plain = plain.replaceAll(`{${word}}`, data.locations.find((l) => l.id === id)!.name);
      expect(fillWorld(t, words)).toBe(fillWorld(plain, words));
    }
  });

  it("the travel options and the player's view say the places' own names and pictures", () => {
    const s = bornIn(WORLD.homeCity);
    for (const o of travelOptions(s, data)) {
      expect(o.look.name).toBe(o.location.name);
      expect(o.look.art).toBe(o.location.levels ? o.location.levels[0]!.art : o.location.art);
    }
    const v = playerView(s, data);
    expect(v.place).toMatchObject({ location: s.location, name: v.location!.name, art: v.home!.art });
  });
});

describe("another city shows its own face", () => {
  it("the travel options, the places and the player's view carry the city's names and pictures", () => {
    for (const c of others) {
      const s = bornIn(c.id);
      const options = travelOptions(s, data);
      expect(options.map((o) => o.look.name), c.id).toEqual(data.locations.map((l) => c.places[l.id]!.name));
      expect(placesFor(s, data).map((p) => p.name)).toEqual(options.map((o) => o.look.name));
      for (const o of options) {
        const own = c.places[o.location.id]!.art;
        if (own) expect(o.look.art).toBe(own);
        if (o.location.levels) expect(o.look.art).toBe(c.homeArt[0]);
      }
      const v = playerView(s, data);
      expect(v.place?.name).toBe(c.places[s.location]!.name);
      expect(v.map).toEqual({ art: c.map, fallbackArt: home.map });
      // the house is drawn at its current level
      expect(playerView({ ...s, homeLevel: levels.length }, data).place?.art).toBe(c.homeArt[levels.length - 1]);
      // the place's workings are the data's own
      expect(options.map((o) => o.location)).toEqual(data.locations);
    }
  });

  it("a picture not drawn yet falls back to the home city's picture of the same place", () => {
    const none = () => false;
    for (const c of others) {
      for (const look of placesFor({ ...bornIn(c.id), homeLevel: 2 }, data)) {
        const homeLook = placeLook(data, WORLD.homeCity, look.location, 2)!;
        expect(look.fallbackArt, `${c.id}/${look.location}`).toBe(homeLook.art);
        expect(artOrHome(look.art, look.fallbackArt, none)).toBe(homeLook.art);
        expect(artOrHome(look.art, look.fallbackArt, () => true)).toBe(look.art);
      }
      const map = mapLook(data, c.id)!;
      expect(artOrHome(map.art, map.fallbackArt, none)).toBe(MAP_PICTURE);
    }
  });

  it("the story's text names the city's own places, and no text keeps a brace in any city", () => {
    const { artManifest, ...rest } = gameData;
    void artManifest;
    const texts = strings(rest).filter((t) => t.includes("{"));
    for (const c of world.cities) {
      for (const sect of citySects(gameData, c.id)) {
        const words = wordsOf(world.empire, c, sect, gameData.locations)!;
        for (const word of WORLD_PLACEHOLDERS) expect(words[word], `${c.id}/${word}`).toBeTruthy();
        for (const t of texts) expect(fillWorld(t, words), `${c.id}/${sect.id}`).not.toMatch(/[{}]/);
      }
    }
    // an event that names a place says the city's name for it
    const ev = gameData.events.find((e) => e.text.includes("{forest}"))!;
    for (const c of others) {
      const s: GameState = { ...newGame(gameData, { seed: 2, protagonist: "p_male", city: c.id }), pendingEvent: { id: ev.id, via: "tester", depth: null } };
      const v = eventView(s, gameData)!;
      expect(v.text).toContain(c.places.forest!.name);
      expect(v.text).not.toContain(home.places.forest!.name);
      expect(worldWords(s, gameData)?.forest).toBe(c.places.forest!.name);
    }
  });
});

// ---------------------------------------------------------------------------
// The hidden sect

describe("where the sects stand", () => {
  it("nine of the nine, five outer sects and one hidden", () => {
    const count = (k: string) => world.sects.filter((s) => s.standing === k).length;
    expect([count("nine"), count("outer"), count("hidden")]).toEqual([9, 5, 1]);
  });

  it("the hidden sect asks sealedLips, and only it does; it keeps no village's branch", () => {
    for (const s of world.sects) expect(s.price !== null && "sealedLips" in s.price, s.id).toBe(s.standing === "hidden");
    for (const c of world.cities) expect(hidden.map((h) => h.id)).not.toContain(c.branchSect);
  });

  it("the validator holds the rules of each standing", () => {
    const at = world.sects.findIndex((s) => s.id === HIDDEN.id);
    const outer = world.sects.findIndex((s) => s.standing === "outer");
    const msgs = (f: (l: any[]) => void) => problemsWith("world/sects.json", f).map((p) => p.message);
    expect(msgs((l) => (l[at].price = null))).toContain("the hidden sect's price is sealedLips");
    expect(msgs((l) => (l[outer].price = { sealedLips: {} }))).toContain("only the hidden sect's price is sealedLips");
    expect(msgs((l) => (l[0].standing = "ninth")).length).toBeGreaterThan(0);
  });

  it("the data migration turns the old `nine` into `standing`, and leaves the new shape alone", () => {
    // the file as it was written before: `nine` where `standing` now is
    const old = world.sects.map((s) =>
      Object.fromEntries(Object.entries(s).map(([k, v]) => (k === "standing" ? ["nine", v !== "outer"] : [k, v]))),
    );
    const moved = old.map(migrateSectStanding) as SectProfile[];
    // nine: true -> "nine", false -> "outer"; the hidden sect is chosen by hand after it
    expect(moved.map((s) => s.standing)).toEqual(world.sects.map((s) => (s.standing === "outer" ? "outer" : "nine")));
    // the key keeps its place, so a migrated file diffs on that one line
    expect(Object.keys(moved[0]!)).toEqual(Object.keys(world.sects[0]!));
    expect(world.sects.map(migrateSectStanding)).toEqual(world.sects);
    expect([null, 3, "x", [1]].map(migrateSectStanding)).toEqual([null, 3, "x", [1]]);
    // the old shape no longer passes the schema
    expect(LIST_FILES["world/sects.json"].safeParse(old[0]).success).toBe(false);
    expect(LIST_FILES["world/sects.json"].safeParse(moved[0]).success).toBe(true);
  });
});

describe("the hidden sect is unseen until met", () => {
  const city = HIDDEN.city;

  it("is not among the exam choices nor the city's sects before the flag, and is after it", () => {
    const before = atYard(city);
    expect(examChoices(before, data).map((e) => e.sect)).not.toContain(HIDDEN.id);
    expect(citySectsFor(before, data).map((s) => s.id)).not.toContain(HIDDEN.id);
    expect(sectView(before, data)!.examChoices.map((e) => e.sect)).not.toContain(HIDDEN.id);
    const after = met(before);
    expect(examChoices(after, data).map((e) => e.sect)).toContain(HIDDEN.id);
    expect(citySectsFor(after, data).map((s) => s.id)).toEqual(citySects(data, city).map((s) => s.id));
  });

  it("its exam is refused as an unknown sect before the flag, and can be sat after it", () => {
    const before = atYard(city);
    const a: Action = { type: "sect_exam", sect: HIDDEN.id };
    expect(canDo(before, data, a)).toEqual({ ok: false, reason: { code: "unknown_sect", sect: HIDDEN.id } });
    expect(examView(before, data, HIDDEN.id)).toBeNull();
    expect(canDo(met(before), data, a)).toEqual({ ok: true });
    const r = step(met(before), data, a);
    expect(r.ok && r.state.sect.id).toBe(HIDDEN.id);
  });

  it("before the flag its face leaks no name, colour, crest, style, price or exam", () => {
    const v = sectFaceView(atYard(city), data, HIDDEN.id)!;
    expect(v).toMatchObject({ known: false, opaque: true, name: WORLD.unknownName, colors: null, style: null, emblem: null, gate: null, robe: null, seat: null, intro: null, price: null, stat: null });
    const json = JSON.stringify(v);
    for (const secret of [HIDDEN.name, HIDDEN.robe, HIDDEN.seat, HIDDEN.style, HIDDEN.intro, HIDDEN.colors.main, HIDDEN.colors.trim, HIDDEN.art.emblem, HIDDEN.art.gate]) {
      expect(json.includes(secret), secret).toBe(false);
    }
    // the screens built before ON-02C see no trace of it either
    expect(JSON.stringify(sectView(atYard(city), data))).not.toContain(HIDDEN.id);
  });

  it("after the flag its face is whole, its intro a hint, and its exam opaque: no threshold, chance, foe or round", () => {
    const s = met(atYard(city));
    expect(sectFaceView(s, data, HIDDEN.id)).toMatchObject({ known: true, opaque: true, name: HIDDEN.name, colors: HIDDEN.colors, intro: HIDDEN.intro, price: { sealedLips: {} } });
    const e = examView(s, data, HIDDEN.id)!;
    expect(e).toMatchObject({ sect: HIDDEN.id, opaque: true, qi: null, wit: null, body: null, fee: 0 });
    expect(JSON.stringify(e)).not.toMatch(/"(need|dc|chance|rounds|monster)"/);
    // the hint says no number
    expect(HIDDEN.intro).not.toMatch(/[0-9๐-๙]/);
    // every other sect's exam is told in full, and its face is known
    for (const p of world.sects.filter((x) => x.standing !== "hidden")) {
      const f = sectFaceView(bornIn(p.city), data, p.id)!;
      expect(f).toMatchObject({ known: true, opaque: false, name: p.name });
      const x = examView(atYard(p.city), data, p.id)!;
      expect(x.opaque, p.id).toBe(false);
      expect(x.qi?.need, p.id).toBeGreaterThan(0);
    }
  });

  it("a disciple of it keeps seeing it, even without the flag", () => {
    const s = atYard(city);
    const d: GameState = { ...s, sect: { ...s.sect, id: HIDDEN.id, rank: "outer", servedDay: s.day } };
    expect(sectFaceView(d, data, HIDDEN.id)?.known).toBe(true);
    expect(sectView(d, data)?.sect).toBe(HIDDEN.id);
  });
});

// ---------------------------------------------------------------------------
// The server runs the same rule

function counterBytes(start: number): Deps["randomBytes"] {
  let c = start >>> 0;
  return (n) => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      c = (Math.imul(c, 1103515245) + 12345) >>> 0;
      out[i] = c >>> 24;
    }
    return out;
  };
}
const PATHS: Partial<Record<Route, string>> = { health: "/api/health", session: "/api/session", run_new: "/api/run/new", act: "/api/act", not_found: "/api/x" };
async function call(deps: Deps, route: Route, opts: { body?: unknown; token?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const res = await handle(
    route,
    new Request(`https://example.test${PATHS[route]}`, { method: route === "health" ? "GET" : "POST", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }),
    deps,
  );
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

describe("the server", () => {
  it("refuses the hidden sect's exam to a life that has not met it, whatever the client sends", async () => {
    // Find a start whose life is born in the hidden sect's city.
    for (let start = 1; start <= 40; start++) {
      const store: MemoryStore = memoryStore();
      const deps: Deps = { store, data: serverGameData, now: () => 1_700_000_000_000, randomBytes: counterBytes(start) };
      const acc = await call(deps, "session");
      const made = await call(deps, "run_new", { token: acc.body.token, body: { protagonist: "p_male", name: "ศิษย์" } });
      if (made.body.city !== HIDDEN.city) continue;
      const r = await call(deps, "act", { token: acc.body.token, body: { rev: made.body.rev, action: { type: "sect_exam", sect: HIDDEN.id } } });
      expect(r.body.ok).toBe(false);
      expect(JSON.stringify(r.body)).not.toContain(HIDDEN.name);
      return;
    }
    expect.fail("no start was born in the hidden sect's city");
  });

  it("the data the server plays by is the client's: the cities' faces and the standings", () => {
    expect(serverGameData.world).toEqual(gameData.world);
    const c: City = serverGameData.world.cities[0]!;
    expect(Object.keys(c.places).length).toBe(data.locations.length);
  });
});
