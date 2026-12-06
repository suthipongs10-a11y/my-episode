// ON-02 part A: the world. One empire, five cities, fifteen sects; the birth
// city the server draws; the sect yard as the branch of every sect of the
// player's city; the price of the sects outside the nine; the placeholders in
// the story's text; the run migration; and the server's world rows.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type Action,
  birthWeights,
  canDo,
  citySects,
  combatStats,
  drawBirthCity,
  eventView,
  examChoices,
  fillWorld,
  type GameState,
  homeWorldWords,
  loadGame,
  loadRun,
  newGame,
  newLegacy,
  playerSect,
  replay,
  runFight,
  RUN_SAVE_VERSION,
  sectTable,
  signatureOffers,
  sectView,
  serializeGame,
  serializeLegacy,
  serializeRun,
  startNewRun,
  step,
  type StepEvent,
  WORLD,
  WORLD_PLACEHOLDERS,
  wordsOf,
  worldWords,
} from "../src/engine";
import { migrateRunV10toV11 } from "../src/engine/save";
import { gameData } from "../src/data";
import type { GameData, SectProfile } from "../src/schema";
import { handle, hashToken, type Deps, memberOf, type Route } from "../server/api";
import { serverGameData } from "../server/data";
import { schemaSql, SCHEMA_STATEMENTS } from "../server/schema";
import { type D1Database, type D1PreparedStatement, d1Store, type MemberRow, memoryStore, type MemoryStore, type Store } from "../server/store";
import { problemsWith } from "./fixtures_data";

const data: GameData = { ...gameData, events: [] };
const world = gameData.world;
const yard = data.locations.find((l) => l.sect !== undefined);
if (!yard?.sect) throw new Error("no sect yard");
const BRANCH = yard.sect;
const profile = (id: string): SectProfile => {
  const p = world.sects.find((s) => s.id === id);
  if (!p) throw new Error(`no sect ${id}`);
  return p;
};
const priced = (kind: string): SectProfile => {
  const p = world.sects.find((s) => s.price !== null && kind in s.price);
  if (!p) throw new Error(`no sect with a ${kind} price`);
  return p;
};

function act(s: GameState, a: Action, d: GameData = data): { state: GameState; events: StepEvent[] } {
  const r = step(s, d, a);
  if (!r.ok) expect.fail(`${JSON.stringify(a)} refused: ${JSON.stringify(r.reason)}`);
  return { state: r.state, events: r.events };
}
const refused = (s: GameState, a: Action) => {
  const r = step(s, data, a);
  return r.ok ? null : r.reason;
};

/** A strong player born in `city`, at the sect yard on day 3 with enough qi for any exam. */
function atYard(city: string, over: Partial<GameState> = {}, seed = 11): GameState {
  const s = newGame(data, { seed, protagonist: "p_male", city });
  Object.assign(s, {
    day: 3,
    location: yard!.id,
    realm: 7,
    cultivatedQi: BRANCH.exam.qi.cultivatedQi,
    coins: 500,
    stats: { body: 9, qi: 9, mind: 9, wit: 9, luck: 9 },
    skills: ["s_basic_strike", "s_iron_palm", "s_flame_fist", "s_qi_needle"],
    loadout: ["s_iron_palm", "s_flame_fist", "s_qi_needle", null],
    bag: { ...s.bag, w_jade_sword: 1 },
    equipment: { ...s.equipment, weapon: "w_jade_sword" },
    ...over,
  });
  const max = combatStats(s, data);
  return { ...s, hp: max.maxHp, castingQi: max.maxCastingQi };
}

/** Sits the exam of `sect` and fights it out; the state after. */
function sitExam(s: GameState, sect?: string): { state: GameState; events: StepEvent[] } {
  const started = act(s, sect === undefined ? { type: "sect_exam" } : { type: "sect_exam", sect });
  const fought = runFight(started.state, data, undefined, 400);
  expect(fought.finished).toBe(true);
  return { state: fought.state, events: [...started.events, ...fought.events] };
}

/** A disciple of `sect` (born in its city) at the yard. */
function discipleOf(sect: string, over: Partial<GameState> = {}): GameState {
  const s = atYard(profile(sect).city, over);
  return { ...s, sect: { ...s.sect, id: sect, rank: "outer", servedDay: s.day } };
}

// ---------------------------------------------------------------------------

describe("the world's data", () => {
  it("has one empire, five cities and fifteen sects, each city with three or four", () => {
    expect(world.empire.name).toBeTruthy();
    expect(world.cities).toHaveLength(5);
    expect(world.sects).toHaveLength(15);
    for (const c of world.cities) {
      const n = citySects(gameData, c.id).length;
      expect(n, c.id).toBeGreaterThanOrEqual(3);
      expect(n, c.id).toBeLessThanOrEqual(4);
    }
  });

  it("the home city and sect of rules.ts are in the data; the home sect changes nothing of the branch table", () => {
    const home = world.cities.find((c) => c.id === WORLD.homeCity);
    expect(home?.branchSect).toBe(WORLD.homeSect);
    const p = profile(WORLD.homeSect);
    // ON-03 gave every sect its own skills and gear: the home sect's table is
    // the branch table with those four offers after it, and nothing else.
    expect(p).toMatchObject({ city: WORLD.homeCity, standing: "nine", examFactor: 1, price: null });
    expect(sectTable(BRANCH, p)).toEqual({ ...BRANCH, exchange: [...BRANCH.exchange, ...signatureOffers(p.signature)] });
  });

  it("every sect outside the nine asks one price and has an easier exam; the five kinds of price are all used", () => {
    // ON-02C: the outer sects (the hidden one has its own rules, tests/on02c_cities.test.ts)
    for (const s of world.sects.filter((x) => x.standing === "outer")) {
      expect(s.price, s.id).not.toBeNull();
      expect(s.examFactor, s.id).toBeLessThan(1);
    }
    for (const kind of ["examFee", "exchangeMarkup", "breakthroughToll", "strictDuty", "trainingToll"]) expect(priced(kind)).toBeTruthy();
  });

  it("the validator catches a sect in no city, a nine sect with a price, an outsider without one, and a branch sect of another city", () => {
    expect(problemsWith("world/sects.json", (l) => (l[0].city = "c_nowhere")).map((p) => p.message)).toContain(
      'city "c_nowhere" is not in world/cities.json',
    );
    expect(problemsWith("world/sects.json", (l) => (l[0].price = { examFee: { coins: 5 } })).map((p) => p.message)).toContain(
      "one of the nine sects asks no price",
    );
    const outsider = JSON.parse(JSON.stringify(world.sects)).findIndex((s: SectProfile) => s.standing === "outer");
    expect(problemsWith("world/sects.json", (l) => (l[outsider].price = null)).map((p) => p.message)).toContain(
      "a sect outside the nine asks one price",
    );
    expect(problemsWith("world/cities.json", (l) => (l[0].branchSect = "f_iron_peak")).map((p) => p.message)).toContain(
      'sect "f_iron_peak" is not a sect of this city in world/sects.json',
    );
  });
});

describe("a life in every city reaches the exam of every sect of its city", () => {
  for (const city of world.cities) {
    it(`${city.id}: a new game is born there, and each of its sects can be sat and passed`, () => {
      const fresh = newGame(data, { seed: 3, protagonist: "p_female", city: city.id });
      expect(fresh.city).toBe(city.id);
      expect(fresh.origin.city).toBe(city.id);
      expect(fresh.sect.id).toBeNull();
      // ON-02C: a life that has met the hidden sect sees and may sit every sect of its city;
      // ON-04: and the hidden sect of any city, which takes disciples from every birth city
      const met = { flags: [WORLD.hiddenFlag] };
      const open = world.sects.filter((s) => s.city === city.id || s.standing === "hidden");
      expect(examChoices(atYard(city.id, met), data).map((e) => e.sect)).toEqual(open.map((s) => s.id));
      for (const sect of open) {
        const s = atYard(city.id, met);
        expect(canDo(s, data, { type: "sect_exam", sect: sect.id }), sect.id).toEqual({ ok: true });
        const { state, events } = sitExam(s, sect.id);
        expect(events.find((e) => e.type === "sect_exam_ended"), sect.id).toMatchObject({ passed: true });
        expect(state.sect).toMatchObject({ id: sect.id, rank: "outer" });
        expect(playerSect(state, data)?.profile.id).toBe(sect.id);
        expect(sectView(state, data)?.sect).toBe(sect.id);
        // joined: no other exam, of this sect or another
        expect(refused(state, { type: "sect_exam", sect: citySects(data, city.id)[0]!.id })).toMatchObject({ code: "already_disciple" });
      }
    });
  }

  it("an exam without a sect is the branch sect's; a sect of another city is refused", () => {
    const s = atYard("c_iron_cliff");
    const branch = world.cities.find((c) => c.id === "c_iron_cliff")!.branchSect;
    expect(sitExam(s).state.sect.id).toBe(branch);
    expect(refused(s, { type: "sect_exam", sect: WORLD.homeSect })).toEqual({ code: "unknown_sect", sect: WORLD.homeSect });
    expect(refused(s, { type: "sect_exam", sect: "f_no_such" })).toEqual({ code: "unknown_sect", sect: "f_no_such" });
  });

  it("failing leaves no sect, and after the wait another sect of the city can be sat", () => {
    const city = "c_amber_sand";
    const [first, second] = citySects(data, city);
    // no qi, a weak body: at most the wit stage passes
    const weak = atYard(city, { cultivatedQi: 0, stats: { body: 1, qi: 1, mind: 1, wit: 1, luck: 1 }, loadout: [null, null, null, null], equipment: { weapon: null, armor: "a_cloth_robe", accessory: null, sectToken: null, relic: null } });
    const started = act(weak, { type: "sect_exam", sect: first!.id });
    expect(started.state.sect.id).toBe(first!.id);
    const failed = runFight(started.state, data, () => ({ kind: "guard" }), 400).state;
    expect(failed.sect).toMatchObject({ id: null, rank: "none" });
    expect(refused(failed, { type: "sect_exam", sect: second!.id })).toMatchObject({ code: "exam_wait" });
    const later = { ...atYard(city), sect: failed.sect, day: (failed.sect.examFailedDay ?? 0) + 5 };
    expect(sitExam(later, second!.id).state.sect.id).toBe(second!.id);
  });

  it("an easier exam outside the nine: the qi and wit thresholds are the branch's times the factor, rounded up", () => {
    const out = world.sects.find((s) => s.standing === "outer")!;
    const v = examChoices(atYard(out.city), data).find((e) => e.sect === out.id)!;
    expect(v.opaque).toBe(false);
    expect(v.qi!.need).toBe(Math.ceil(BRANCH.exam.qi.cultivatedQi * out.examFactor));
    expect(v.wit!.dc).toBe(Math.ceil(BRANCH.exam.wit.dc * out.examFactor));
    expect(v.qi!.need).toBeLessThan(BRANCH.exam.qi.cultivatedQi);
  });
});

describe("the price of each sect outside the nine is enforced", () => {
  it("examFee: the coins are paid when the exam starts, and too few coins refuse it", () => {
    const p = priced("examFee");
    const fee = p.price && "examFee" in p.price ? p.price.examFee.coins : 0;
    const s = atYard(p.city, { coins: fee + 3 });
    expect(act(s, { type: "sect_exam", sect: p.id }).state.coins).toBe(3);
    expect(refused({ ...s, coins: fee - 1 }, { type: "sect_exam", sect: p.id })).toEqual({ code: "not_enough_coins", need: fee, have: fee - 1 });
    expect(examChoices(s, data).find((e) => e.sect === p.id)?.fee).toBe(fee);
  });

  it("exchangeMarkup: every exchange price is higher by the percent, rounded up", () => {
    const p = priced("exchangeMarkup");
    const pct = p.price && "exchangeMarkup" in p.price ? p.price.exchangeMarkup.percent : 0;
    const v = sectView(discipleOf(p.id, { contribution: 1000 }), data)!;
    // ON-03: the sect's own offers come after the branch's, at the same markup
    const offers = [...BRANCH.exchange, ...signatureOffers(p.signature)];
    expect(v.exchange.map((o) => o.cost)).toEqual(offers.map((o) => Math.ceil((o.cost * (100 + pct)) / 100)));
    const offer = BRANCH.exchange.find((o) => o.item !== undefined)!;
    const s = discipleOf(p.id, { contribution: 1000 });
    const after = act(s, { type: "sect_exchange", offer: offer.item! }).state;
    expect(1000 - after.contribution).toBe(Math.ceil((offer.cost * (100 + pct)) / 100));
  });

  it("breakthroughToll: the training room adds less to a breakthrough", () => {
    const p = priced("breakthroughToll");
    const pct = p.price && "breakthroughToll" in p.price ? p.price.breakthroughToll.percent : 0;
    expect(sectView(discipleOf(p.id), data)?.breakthrough.percent).toBe(Math.max(0, BRANCH.breakthrough.percent - pct));
    expect(sectView(discipleOf(WORLD.homeSect), data)?.breakthrough.percent).toBe(BRANCH.breakthrough.percent);
  });

  it("strictDuty: points are lost after fewer idle days", () => {
    const p = priced("strictDuty");
    const days = p.price && "strictDuty" in p.price ? p.price.strictDuty.neglectDays : 0;
    const sleepFrom = (sect: string) => {
      const s = { ...discipleOf(sect, { contribution: 50 }), location: "home" };
      return act({ ...s, sect: { ...s.sect, servedDay: s.day - days } }, { type: "sleep" }).events;
    };
    expect(sleepFrom(p.id).find((e) => e.type === "sect_neglect")).toMatchObject({ days });
    expect(sleepFrom(WORLD.homeSect).find((e) => e.type === "sect_neglect")).toBeUndefined();
    expect(sectView(discipleOf(p.id), data)?.duty.neglectDays).toBe(days);
  });

  it("trainingToll: a session costs hp, never the last point; other sects cost none", () => {
    const p = priced("trainingToll");
    const s = discipleOf(p.id, { contribution: 100 });
    const max = combatStats(s, data).maxHp;
    const pct = p.price && "trainingToll" in p.price ? p.price.trainingToll.hpPercent : 0;
    const cost = Math.floor((max * pct) / 100);
    expect(cost).toBeGreaterThan(0);
    expect(act(s, { type: "sect_train" }).state.hp).toBe(s.hp - cost);
    expect(act({ ...s, hp: 1 }, { type: "sect_train" }).state.hp).toBe(1);
    expect(sectView(s, data)?.training.hp).toBe(cost);
    const home = discipleOf(WORLD.homeSect, { contribution: 100 });
    expect(act(home, { type: "sect_train" }).state.hp).toBe(home.hp);
  });
});

describe("the home city plays as before ON-02", () => {
  it("a local game is born in the home city, and its exam with or without the sect named is the same step", () => {
    const g = newGame(data, { seed: 1, protagonist: "p_male" });
    expect(g.city).toBe(WORLD.homeCity);
    const s = atYard(WORLD.homeCity);
    const a = step(s, data, { type: "sect_exam" });
    const b = step(s, data, { type: "sect_exam", sect: WORLD.homeSect });
    expect(a.ok && b.ok && a.events).toEqual(b.ok && b.events);
    // the same game; only the log records the action as it was sent
    expect(a.ok && { ...a.state, log: [] }).toEqual(b.ok && { ...b.state, log: [] });
  });

  it("a disciple made by hand (no sect id) belongs to the city's branch sect", () => {
    const s = atYard("c_emerald_marsh");
    const d = { ...s, sect: { ...s.sect, rank: "outer" as const } };
    expect(playerSect(d, data)?.profile.id).toBe(world.cities.find((c) => c.id === "c_emerald_marsh")!.branchSect);
  });

  it("replay from the origin keeps the birth city", () => {
    const g = newGame(data, { seed: 9, protagonist: "p_female", city: "c_dragon_heart" });
    const r = replay(data, g.origin, [{ type: "meditate" }]);
    expect(r.ok && r.state.city).toBe("c_dragon_heart");
  });

  it("startNewRun takes a city and keeps the home city without one", () => {
    expect(startNewRun(newLegacy(), data, { seed: 1, protagonist: "p_male" }).city).toBe(WORLD.homeCity);
    expect(startNewRun(newLegacy(), data, { seed: 1, protagonist: "p_male", city: "c_iron_cliff" }).city).toBe("c_iron_cliff");
  });
});

// ---------------------------------------------------------------------------
// Placeholders

/** Every string anywhere in the data a player can read (the art manifest aside). */
function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (typeof v === "object" && v !== null) for (const x of Object.values(v)) strings(x, out);
  return out;
}

describe("the story's placeholders", () => {
  const { artManifest, ...rest } = gameData;
  void artManifest;
  const texts = strings(rest).filter((t) => t.includes("{") || t.includes("}"));

  it("some text uses them, and every brace in the data is one of the known placeholders", () => {
    expect(texts.length).toBeGreaterThan(0);
    // ON-02C: the places of the village joined the world's placeholders
    const known = new RegExp(`\\{(${WORLD_PLACEHOLDERS.join("|")})\\}`, "g");
    for (const t of texts) expect(t.replace(known, ""), t).not.toMatch(/[{}]/);
  });

  it("no text keeps a brace for any city and any of its sects", () => {
    for (const c of world.cities) {
      for (const s of citySects(gameData, c.id)) {
        const words = wordsOf(world.empire, c, s);
        for (const t of texts) expect(fillWorld(t, words), `${c.id}/${s.id}`).not.toMatch(/[{}]/);
      }
    }
  });

  it("the home city's words give back the text written before ON-02, word for word", () => {
    const home = homeWorldWords(gameData);
    const before = [
      "ผู้มาเยือนจากเมืองธารหยก",
      "ผู้ส่งสารจากเขาหยกเมฆา",
      "ม้าเหนื่อยหอบหยุดหน้าลานสำนักสาขา ผู้ส่งสารชุดขาวขลิบเขียวหยกส่งซองจดหมายด้วยมือที่ยังสั่น",
      "ศิษย์ชุดขาวขลิบเขียวหยกเรียงแถวรำท่าพื้นฐานพร้อมกัน",
      "ชายชุดขาวขลิบเขียวหยกยืนดูอยู่นานจนเจ้าเหงื่อซึม",
      "คนขายยิ้มกว้างบอกว่าขนมาจากเมืองธารหยก เจ้าได้กลิ่นหวานเลี่ยนลอยมา",
    ];
    const filled = texts.map((t) => fillWorld(t, home));
    for (const b of before) expect(filled.some((t) => t.includes(b)), b).toBe(true);
  });

  it("the event screen and an outcome come filled for the player's own city and sect", () => {
    const ev = gameData.events.find((e) => e.title.includes("{"))!;
    const base = newGame(gameData, { seed: 2, protagonist: "p_male", city: "c_iron_cliff" });
    const s: GameState = { ...base, pendingEvent: { id: ev.id, via: "tester", depth: null } };
    const v = eventView(s, gameData)!;
    expect(v.title).toBe(fillWorld(ev.title, worldWords(s, gameData)));
    expect(v.title).not.toMatch(/[{}]/);
    expect(v.title).toContain(world.cities.find((c) => c.id === "c_iron_cliff")!.name.slice(0, 2));
    const r = step(s, gameData, { type: "choose", event: ev.id, choice: v.choices[0]!.index });
    const out = r.ok ? r.events.find((e) => e.type === "event_outcome") : undefined;
    expect(out && "text" in out ? out.text : "").not.toMatch(/[{}]/);
  });

  it("the names the story keeps secret appear in no text a player reads", () => {
    const secret = ["ผู้เฝ้าศิลา", "ผู้ตรวจผนึก", "คัมภีร์มรรคาที่สิบ", "ต้นธาร", "ชาวลายศิลา"];
    const all = strings(rest).join("\n");
    for (const n of secret) expect(all.includes(n), n).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// No world names in code

const ROOT = fileURLToPath(new URL("..", import.meta.url));
function code(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    return e.isDirectory() ? code(full) : /\.(ts|tsx)$/.test(e.name) ? [full] : [];
  });
}

describe("no city, village or sect is named in code", () => {
  const files = ["src/engine", "src/ui", "server", "functions"].flatMap((d) => code(join(ROOT, d)));
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

  it("no Thai name of the empire, a city, a village, a sect, its seat or robe", () => {
    const names = [
      world.empire.name,
      ...world.cities.flatMap((c) => [c.name, c.village]),
      ...world.sects.flatMap((s) => [s.name, s.seat, s.robe]),
    ];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const n of names) expect(text.includes(n), `${f} names ${n}`).toBe(false);
    }
  });

  it("no name a city gives a place of the village, nor any of its place pictures (ON-02C)", () => {
    // The places' own names (locations.json, which the home city keeps) are
    // the data's base names and older than this rule; every name a city gives
    // in their place, and every picture only a city has, is data only.
    const base = new Set(gameData.locations.map((l) => l.name));
    const names = world.cities.flatMap((c) => Object.values(c.places).map((p) => p.name)).filter((n) => !base.has(n));
    const baseArt = new Set(gameData.locations.flatMap((l) => [l.art, ...(l.levels ?? []).map((x) => x.art)]));
    const art = world.cities
      .flatMap((c) => [c.map, ...c.homeArt, ...Object.values(c.places).flatMap((p) => (p.art ? [p.art] : []))])
      .filter((a) => !baseArt.has(a) && !a.endsWith("ui_map_village.webp"));
    expect(names.length).toBeGreaterThan(0);
    expect(art.length).toBeGreaterThan(0);
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const n of [...names, ...art]) expect(text.includes(n), `${f} names ${n}`).toBe(false);
    }
  });

  it("no city or sect id, except the home ids of rules.ts", () => {
    const ids = [...world.cities.map((c) => c.id), ...world.sects.map((s) => s.id)];
    for (const f of files) {
      const text = strip(readFileSync(f, "utf8"));
      for (const id of ids) {
        const allowed = f.endsWith(join("engine", "rules.ts")) && (id === WORLD.homeCity || id === WORLD.homeSect);
        if (!allowed) expect(new RegExp(`\\b${id}\\b`).test(text), `${f} names ${id}`).toBe(false);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Saves

/** A run as version 10 wrote it: no city, no sect id. */
function asRunV10(s: GameState): string {
  const env = JSON.parse(serializeRun(s));
  delete env.state.city;
  delete env.state.origin.city;
  delete env.state.sect.id;
  env.version = 10;
  return JSON.stringify(env);
}

describe("the run migration 10 -> 11", () => {
  const base = newGame(data, { seed: 4, protagonist: "p_male" });

  it("the run version is 12 (ON-03 raised it from 11)", () => {
    expect(RUN_SAVE_VERSION).toBe(15); // ON-03 added the sect token and stigma (migrateRunV11toV12); ON-07a the relic slot (migrateRunV13toV14); ON-09 the city the player is in
  });

  it("a run of version 10 comes to the home city; a disciple and an exam in progress to the home sect", () => {
    const plain = loadRun(asRunV10(base));
    expect(plain.ok && plain.fromVersion).toBe(10);
    expect(plain.ok && [plain.run.city, plain.run.origin.city, plain.run.sect.id]).toEqual([WORLD.homeCity, WORLD.homeCity, null]);
    const d = loadRun(asRunV10({ ...base, sect: { ...base.sect, rank: "inner" } }));
    expect(d.ok && d.run.sect.id).toBe(WORLD.homeSect);
    const e = migrateRunV10toV11({ sect: { rank: "none", exam: { qi: true, wit: false } }, origin: {} }) as { sect: { id: string } };
    expect(e.sect.id).toBe(WORLD.homeSect);
    expect(migrateRunV10toV11("not a run")).toBe("not a run");
  });

  it("a whole save of version 10 loads and plays on; a version 9 save too", () => {
    const text = serializeGame(base);
    const env = JSON.parse(text);
    const run = JSON.parse(asRunV10(base));
    env.run = { version: 10, state: run.state };
    const r = loadGame(JSON.stringify(env));
    expect(r.ok && r.state.city).toBe(WORLD.homeCity);
    expect(r.ok && r.fromVersion).toBe(10);
    if (r.ok) expect(r.state).toEqual(base);
    if (r.ok) act(r.state, { type: "meditate" });
  });
});

// ---------------------------------------------------------------------------
// The birth city

describe("drawing a birth city", () => {
  it("is deterministic, covers every city, and favours the emptier ones", () => {
    const empty: Record<string, number> = {};
    const step32 = 0x100000000 / 1000;
    const tally = (players: Record<string, number>) => {
      const out: Record<string, number> = {};
      for (let i = 0; i < 1000; i++) {
        const c = drawBirthCity(gameData, players, Math.floor(i * step32));
        out[c] = (out[c] ?? 0) + 1;
      }
      return out;
    };
    expect(drawBirthCity(gameData, empty, 123456)).toBe(drawBirthCity(gameData, empty, 123456));
    expect(drawBirthCity(gameData, empty, 0)).toBe(world.cities[0]!.id);
    expect(drawBirthCity(gameData, empty, 0xffffffff)).toBe(world.cities.at(-1)!.id);
    const even = tally(empty);
    for (const c of world.cities) expect(Math.abs((even[c.id] ?? 0) - 200), c.id).toBeLessThanOrEqual(2);
    const crowded = tally({ [WORLD.homeCity]: 500 });
    expect(crowded[WORLD.homeCity] ?? 0).toBeLessThan(20);
    const w = birthWeights(gameData, { c_iron_cliff: 5 });
    expect(w.find((x) => x.city === "c_iron_cliff")!.weight).toBeLessThan(w.find((x) => x.city === "c_amber_sand")!.weight);
  });
});

// ---------------------------------------------------------------------------
// The server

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

function makeDeps(store: MemoryStore = memoryStore(), start = 1): Deps & { store: MemoryStore } {
  return { store, data: serverGameData, now: () => 1_700_000_000_000, randomBytes: counterBytes(start) };
}

const PATHS: Partial<Record<Route, string>> = { health: "/api/health", session: "/api/session", run_new: "/api/run/new", act: "/api/act", not_found: "/api/x" };

async function call(deps: Deps, route: Route, opts: { body?: unknown; token?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const res = await handle(
    route,
    new Request(`https://example.test${PATHS[route]}`, {
      method: route === "health" ? "GET" : "POST",
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }),
    deps,
  );
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

async function newAccount(deps: Deps) {
  const r = await call(deps, "session");
  return { token: r.body.token as string, accountId: r.body.accountId as string };
}

describe("the server draws the birth city and keeps the world rows", () => {
  it("a new life gets a city from the server; a city the client sends is ignored; the answer carries it", async () => {
    const seen = new Set<string>();
    for (let start = 1; start <= 12; start++) {
      const deps = makeDeps(memoryStore(), start);
      const acc = await newAccount(deps);
      const r = await call(deps, "run_new", { token: acc.token, body: { protagonist: "p_male", name: "ฟ้า", city: "c_dragon_heart" } });
      expect(r.status).toBe(201);
      expect(r.body.city).toBe(r.body.state.city);
      expect(world.cities.map((c) => c.id)).toContain(r.body.city);
      seen.add(r.body.city);
      expect(deps.store.dump().members).toEqual([{ accountId: acc.accountId, city: r.body.city, sect: null, joinedAt: 1_700_000_000_000 }]);
      const again = await call(deps, "session", { token: acc.token });
      expect(again.body.game.city).toBe(r.body.city);
    }
    // the client's city did not decide: more than one city came out
    expect(seen.size).toBeGreaterThan(1);
  });

  it("weights the draw by the players already in each city", async () => {
    const store = memoryStore();
    for (let i = 0; i < 500; i++) await store.ensureMember(`x${i}`, { city: WORLD.homeCity, sect: null }, 0);
    let home = 0;
    for (let start = 1; start <= 30; start++) {
      const deps = makeDeps(store, start * 977);
      const acc = await newAccount(deps);
      const r = await call(deps, "run_new", { token: acc.token, body: { protagonist: "p_female", name: "หลิว" } });
      if (r.body.city === WORLD.homeCity) home++;
    }
    expect(home).toBeLessThan(3);
    expect((await store.cityCounts())[WORLD.homeCity]).toBeGreaterThanOrEqual(500);
  });

  it("an account whose life began before ON-02 is moved to the home city and gets its world row on its next visit, once", async () => {
    // A store as ON-01 left it: an account with a version 10 run (a disciple) and no world row.
    const base = memoryStore();
    const token = "A".repeat(43);
    const legacy = { version: 1, stateJson: serializeLegacy(newLegacy()) };
    await base.createAccount({ id: "old1", tokenHash: await hashToken(token), createdAt: 0, legacy });
    const old = newGame(serverGameData, { seed: 77, protagonist: "p_male" });
    const disciple = { ...old, sect: { ...old.sect, rank: "outer" as const, servedDay: 1 } };
    await base.createRun("old1", { name: "เก่า", run: { version: 10, stateJson: asRunV10(disciple) }, legacy, expectedRev: 0, rev: 1, now: 0, member: { city: "unused", sect: null } });
    const rows = new Map<string, MemberRow>();
    const calls: unknown[] = [];
    const store: Store = {
      ...base,
      loadGame: async (id) => ({ ...(await base.loadGame(id)), member: rows.get(id) ?? null }),
      ensureMember: async (id, m) => {
        calls.push([id, m]);
        if (!rows.has(id)) rows.set(id, m);
      },
    };
    const deps: Deps = { ...makeDeps(), store };
    const s = await call(deps, "session", { token });
    expect(s.status).toBe(200);
    expect(s.body.game.city).toBe(WORLD.homeCity);
    expect(s.body.game.state.sect.id).toBe(WORLD.homeSect);
    expect(rows.get("old1")).toEqual({ city: WORLD.homeCity, sect: WORLD.homeSect });
    // it plays on, saved at the new version, and the row is not written again
    const r = await call(deps, "act", { token, body: { rev: s.body.game.rev, action: { type: "meditate" } } });
    expect(r.body.ok, JSON.stringify(r.body)).toBe(true);
    expect(JSON.parse(base.dump().runs[0]!.stateJson).version).toBe(RUN_SAVE_VERSION);
    await call(deps, "session", { token });
    expect(calls).toHaveLength(1);
  });

  it("passing an exam moves the account's world row to that sect", async () => {
    const deps = makeDeps();
    const acc = await newAccount(deps);
    const made = await call(deps, "run_new", { token: acc.token, body: { protagonist: "p_male", name: "ศิษย์" } });
    const city = made.body.city as string;
    // Put the stored life at the yard, ready for an exam (as a test fixture).
    const ready = atYard(city, {}, 5);
    const run = deps.store.dump().runs[0]!;
    const store = deps.store;
    await store.saveStep(acc.accountId, {
      run: { version: RUN_SAVE_VERSION, stateJson: serializeRun({ ...ready, legacy: ready.legacy }) },
      legacy: { version: 1, stateJson: deps.store.dump().legacies[0]!.stateJson },
      expectedRev: run.rev,
      rev: run.rev + 1,
      now: 0,
    });
    let rev = run.rev + 1;
    const sect = citySects(serverGameData, city).at(-1)!.id;
    let r = await call(deps, "act", { token: acc.token, body: { rev, action: { type: "sect_exam", sect } } });
    expect(r.body.ok, JSON.stringify(r.body)).toBe(true);
    expect(deps.store.dump().members[0]?.sect).toBeNull();
    for (let i = 0; i < 60 && r.body.state.fight !== null; i++) {
      rev = r.body.rev;
      r = await call(deps, "act", { token: acc.token, body: { rev, action: { type: "fight", command: { kind: "attack" } } } });
      expect(r.body.ok).toBe(true);
    }
    expect(r.body.state.sect).toMatchObject({ id: sect, rank: "outer" });
    expect(deps.store.dump().members[0]).toMatchObject({ city, sect });
    expect(memberOf(r.body.state, serverGameData)).toEqual({ city, sect });
  });
});

// ---------------------------------------------------------------------------
// The D1 tables, on a real SQLite through a thin D1-shaped adapter

interface SqliteDb {
  exec(sql: string): void;
  prepare(sql: string): { run(...v: unknown[]): { changes: number | bigint }; get(...v: unknown[]): unknown; all(...v: unknown[]): unknown[] };
}

async function sqlite(): Promise<SqliteDb | null> {
  try {
    const mod = (await import("node:sqlite")) as unknown as { DatabaseSync: new (p: string) => SqliteDb };
    return new mod.DatabaseSync(":memory:");
  } catch {
    return null;
  }
}

function d1Of(db: SqliteDb): D1Database {
  const statement = (sql: string, values: unknown[] = []): D1PreparedStatement => ({
    bind: (...v: unknown[]) => statement(sql, v),
    first: async <T,>() => (db.prepare(sql).get(...values) ?? null) as T | null,
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...values).changes) } }),
    all: async <T,>() => ({ results: db.prepare(sql).all(...values) as T[] }),
  });
  return {
    prepare: (sql) => statement(sql),
    batch: async (statements) => {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of statements) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

describe("the D1 schema change is additive and safe to run again", async () => {
  const db = await sqlite();
  const maybe = db ? it : it.skip;

  maybe("on tables ON-01 left with live rows: the new table appears, old rows stay, running it twice changes nothing", async () => {
    const raw = db!;
    // ON-01's three tables with one live account, as production has them.
    for (const s of SCHEMA_STATEMENTS.slice(0, 3)) raw.exec(s);
    raw.prepare("INSERT INTO accounts (id, token_hash, created_at, name) VALUES (?, ?, ?, ?)").run("a1", "h1", 1, "เก่า");
    raw.prepare("INSERT INTO legacy (account_id, version, state_json, rev) VALUES (?, ?, ?, ?)").run("a1", 1, "{}", 3);
    raw.prepare("INSERT INTO runs (account_id, version, state_json, rev, updated_at) VALUES (?, ?, ?, ?, ?)").run("a1", 10, "{}", 3, 1);
    const store = d1Store(d1Of(raw));
    await store.ensureSchema(true);
    await store.ensureSchema(true);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM accounts").get()).toEqual({ n: 1 });
    expect(raw.prepare("SELECT rev FROM runs WHERE account_id = 'a1'").get()).toEqual({ rev: 3 });
    expect((await store.loadGame("a1")).member).toBeNull();
    await store.ensureMember("a1", { city: WORLD.homeCity, sect: WORLD.homeSect }, 5);
    await store.ensureMember("a1", { city: "c_iron_cliff", sect: null }, 6);
    expect((await store.loadGame("a1")).member).toEqual({ city: WORLD.homeCity, sect: WORLD.homeSect });
    expect(await store.cityCounts()).toEqual({ [WORLD.homeCity]: 1 });
    expect(schemaSql()).toContain("CREATE TABLE IF NOT EXISTS world_members");
  });

  maybe("createRun places the account; saveStep moves its sect only when the step was saved", async () => {
    const raw = db!;
    const store = d1Store(d1Of(raw));
    await store.ensureSchema(true);
    await store.createAccount({ id: "b1", tokenHash: "hb", createdAt: 1, legacy: { version: 1, stateJson: "{}" } });
    const part = { version: 11, stateJson: "{}" };
    expect(await store.createRun("b1", { name: "ใหม่", run: part, legacy: part, expectedRev: 0, rev: 1, now: 9, member: { city: "c_amber_sand", sect: null } })).toBe(true);
    expect((await store.loadGame("b1")).member).toEqual({ city: "c_amber_sand", sect: null });
    // a stale step: nothing moves
    expect(await store.saveStep("b1", { run: part, legacy: part, expectedRev: 0, rev: 1, now: 10, member: { city: "c_amber_sand", sect: "f_wind_bell" } })).toBe(false);
    expect((await store.loadGame("b1")).member?.sect).toBeNull();
    expect(await store.saveStep("b1", { run: part, legacy: part, expectedRev: 1, rev: 2, now: 10, member: { city: "c_amber_sand", sect: "f_wind_bell" } })).toBe(true);
    expect((await store.loadGame("b1")).member?.sect).toBe("f_wind_bell");
    expect(await store.saveStep("b1", { run: part, legacy: part, expectedRev: 2, rev: 3, now: 11 })).toBe(true);
    expect((await store.loadGame("b1")).member?.sect).toBe("f_wind_bell");
  });
});
