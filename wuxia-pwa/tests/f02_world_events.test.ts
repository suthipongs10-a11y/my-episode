// F02-import: the 56 events Forge drafted for the cities, the sects, the
// hidden sect and the stigma, the four conditions they need (when.city,
// when.sect, when.sectMember, when.stigmaMin), and the text pools.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { canHappen, DAY_SLOTS, findSectProfile, type GameState, newGame, sectFaceView, sectSeen, step, worldConditionHolds } from "../src/engine";
import { drawPool } from "../src/engine/events/happen";
import { WORLD } from "../src/engine/rules";
import { eventWhenSchema, type GameEvent, type Outcome, POOL_FILES, validateData } from "../src/schema";
import { makeEvent, withEvents } from "./events_helpers";
import { realData } from "./fixtures_data";

const data = gameData;
const F02: GameEvent[] = JSON.parse(readFileSync(new URL("../src/data/events/f02_world.json", import.meta.url), "utf8")) as GameEvent[];
const draft = JSON.parse(readFileSync(new URL("../docs/events/F02_forge_draft.json", import.meta.url), "utf8")) as {
  events: Record<string, { id: string; artPrompt: string }>;
};
const ids = new Set(F02.map((e) => e.id));
const older = data.events.filter((e) => !ids.has(e.id));
const byId = (id: string) => data.events.find((e) => e.id === id)!;
const outcomes = (ev: GameEvent): Outcome[] => ev.choices.flatMap((c) => ("check" in c ? [c.onSuccess, c.onFail] : [c.result]));
const cities = data.world.cities.map((c) => c.id);
const sects = data.world.sects;

const HIDDEN = ["t12_hidden_star_marks_1", "t12_hidden_star_marks_2", "t12_hidden_star_marks_3"] as const;
const STIGMA = ["t03_stigma_old_brother", "t13_stigma_closed_door", "t10_stigma_child_asks", "t08_stigma_outlaw_offer", "t13_stigma_atonement"];
const FAREWELL = "t03_leave_farewell";

/** A life in `city` on `day`, at `location` in `slot`, with no event waiting. */
function at(city: string, location: string, slot: (typeof DAY_SLOTS)[number], day = 20): GameState {
  const s = newGame(data, { seed: 5150, protagonist: "p_male", city });
  return { ...s, day, location, slot: DAY_SLOTS.indexOf(slot), pendingEvent: null };
}
/** The life as a disciple of `sect` (its city's life), at the given rank. */
function disciple(s: GameState, sect: string, rank: "outer" | "inner" = "outer"): GameState {
  return { ...s, sect: { ...s.sect, id: sect, rank, servedDay: s.day } };
}
/** `s` placed where and when `ev` may happen (its place, its first slot, a day it allows). */
function placedFor(s: GameState, ev: GameEvent): GameState {
  const slot = ev.when.slots[0] === "any" ? "morning" : ev.when.slots[0]!;
  return { ...s, location: ev.when.location, slot: DAY_SLOTS.indexOf(slot as (typeof DAY_SLOTS)[number]), day: Math.max(s.day, ev.when.dayMin ?? 1) };
}
const cityOfSect = (id: string) => findSectProfile(data, id)!.city;
/** Choose `choice` (1-based) of `id`, as if it had just happened. */
function choose(s: GameState, id: string, choice: number): GameState {
  const r = step({ ...s, pendingEvent: { id, via: "tester", depth: null } }, data, { type: "choose", event: id, choice: choice - 1 });
  if (!r.ok) throw new Error(`choose ${id} ${choice} refused: ${JSON.stringify(r.reason)}`);
  return r.state;
}

// ---------------------------------------------------------------------------

describe("the file", () => {
  it("holds the 56 drafted events, once each, under the drafted ids, with no art prompt", () => {
    expect(F02).toHaveLength(56);
    expect([...ids].sort()).toEqual(Object.values(draft.events).map((e) => e.id).sort());
    expect(readFileSync(new URL("../src/data/events/f02_world.json", import.meta.url), "utf8")).not.toContain("artPrompt");
    for (const e of F02) expect(e.id.slice(0, 3), e.id).toBe(e.template.toLowerCase());
  });

  it("keeps every drafted art prompt in docs/events/F02_art_prompts.md, by event id", () => {
    const doc = readFileSync(new URL("../docs/events/F02_art_prompts.md", import.meta.url), "utf8");
    for (const e of Object.values(draft.events)) {
      const row = doc.split("\n").find((l) => l.includes(`\`${e.id}\``));
      expect(row, e.id).toBeDefined();
      expect(row, e.id).toContain(e.artPrompt);
    }
  });

  it("has 32 city events (8 for each city but the home city), 15 sect events and 9 others", () => {
    const perCity = cities.map((c) => F02.filter((e) => e.when.city === c && e.when.sect === undefined).length);
    expect(perCity).toEqual(cities.map((c) => (c === WORLD.homeCity ? 0 : 8)));
    const perSect = sects.map((p) => F02.filter((e) => e.when.sect === p.id).length);
    expect(perSect).toEqual(sects.map(() => 1));
    for (const e of F02.filter((x) => x.when.sect !== undefined)) expect(e.when.location, e.id).toBe("sect_yard");
  });

  it("keeps the drafted effects within the order's bands: coins ±60, qi 3 to 8, hp -15 to -5, fame and virtue ±2", () => {
    for (const e of F02) {
      for (const o of outcomes(e)) {
        for (const x of o.effects) {
          if ("coins" in x) expect(Math.abs(x.coins), e.id).toBeLessThanOrEqual(60);
          if ("qi" in x) expect(x.qi, e.id).toBeGreaterThanOrEqual(3);
          if ("qi" in x) expect(x.qi, e.id).toBeLessThanOrEqual(8);
          if ("hp" in x) expect(x.hp, e.id).toBeGreaterThanOrEqual(-15);
          if ("hp" in x) expect(x.hp, e.id).toBeLessThanOrEqual(-5);
          if ("fame" in x) expect(Math.abs(x.fame), e.id).toBeLessThanOrEqual(2);
          if ("virtue" in x) expect(Math.abs(x.virtue), e.id).toBeLessThanOrEqual(2);
        }
      }
      // A cost is paid on choosing; the result must not take the same coins again.
      for (const c of e.choices) {
        if ("cost" in c && c.cost.coins !== undefined) expect(c.result.effects.some((x) => "coins" in x && x.coins < 0), e.id).toBe(false);
      }
    }
  });
});

// ---------------------------------------------------------------------------

describe("the new conditions, each both ways", () => {
  const ev = (id: string, when: Partial<GameEvent["when"]>) => makeEvent(id, { when: { location: "home", slots: ["any"], ...when } });
  const home = (city: string = WORLD.homeCity) => at(city, "home", "morning");
  const can = (s: GameState, e: GameEvent) => canHappen(s, withEvents([e]), e, null);

  it("city: holds in that city only", () => {
    const e = ev("t13_test_city", { city: "c_iron_cliff" });
    expect(can(home("c_iron_cliff"), e)).toBe(true);
    expect(can(home("c_jade_stream"), e)).toBe(false);
    expect(can(home("c_amber_sand"), e)).toBe(false);
  });

  it("sect: holds for a disciple of that sect, not for one of another, not during its exam, not for an outsider", () => {
    const e = ev("t13_test_sect", { sect: "f_iron_peak" });
    const s = home("c_iron_cliff");
    expect(can(disciple(s, "f_iron_peak"), e)).toBe(true);
    expect(can(disciple(s, "f_iron_peak", "inner"), e)).toBe(true);
    expect(can(disciple(s, "f_silent_snow"), e)).toBe(false);
    expect(can(s, e)).toBe(false);
    expect(can({ ...s, sect: { ...s.sect, id: "f_iron_peak", rank: "none", exam: { qi: true, wit: true } } }, e)).toBe(false);
    // A disciple made by hand (no id) belongs to the branch sect of the city.
    expect(can({ ...s, sect: { ...s.sect, id: null, rank: "outer", servedDay: s.day } }, e)).toBe(true);
  });

  it("sect: a sect left is no longer the player's sect", () => {
    const e = ev("t13_test_sect_left", { sect: "f_iron_peak" });
    const s = home("c_iron_cliff");
    const left: GameState = { ...s, sect: { ...s.sect, id: null, rank: "none", past: [{ id: "f_iron_peak", how: "left", day: 10 }] } };
    expect(can(left, e)).toBe(false);
  });

  it("sectMember: true for any disciple, false for someone who is none", () => {
    const yes = ev("t13_test_member", { sectMember: true });
    const no = ev("t13_test_outsider", { sectMember: false });
    const s = home();
    const d = disciple(s, "f_jade_cloud");
    expect([can(d, yes), can(s, yes)]).toEqual([true, false]);
    expect([can(d, no), can(s, no)]).toEqual([false, true]);
  });

  it("stigmaMin: holds from that much stigma up", () => {
    const e = ev("t13_test_stigma", { stigmaMin: 2 });
    const s = home();
    expect([0, 1, 2, 5].map((n) => can({ ...s, stigma: n }, e))).toEqual([false, false, true, true]);
  });

  it("the schema refuses sect with sectMember false, and a stigmaMin of 0", () => {
    const base = { location: "home", slots: ["any"], weight: 1 };
    expect(eventWhenSchema.safeParse({ ...base, sect: "f_iron_peak", sectMember: false }).success).toBe(false);
    expect(eventWhenSchema.safeParse({ ...base, sect: "f_iron_peak", sectMember: true }).success).toBe(true);
    expect(eventWhenSchema.safeParse({ ...base, stigmaMin: 0 }).success).toBe(false);
  });

  it("the validator refuses a city or sect that does not exist, and a sect of another city than when.city", () => {
    const file = (when: Record<string, unknown>) => ({
      ...realData,
      "events/f02_test.json": JSON.stringify([{ ...makeEvent("t13_test_refs"), when: { location: "home", slots: ["any"], weight: 1, ...when } }]),
    });
    expect(validateData(file({ city: "c_iron_cliff", sect: "f_iron_peak" })).problems).toEqual([]);
    const city = validateData(file({ city: "c_atlantis" })).problems;
    expect(city.map((p) => [p.path, p.message.includes("c_atlantis")])).toEqual([["[0].when.city", true]]);
    const sect = validateData(file({ sect: "f_nowhere" })).problems;
    expect(sect.map((p) => p.path)).toEqual(["[0].when.sect"]);
    const other = validateData(file({ city: "c_jade_stream", sect: "f_iron_peak" })).problems;
    expect(other.map((p) => p.path)).toEqual(["[0].when.sect"]);
  });

  it("every event written before F02 names none of the new keys, so it behaves exactly as before", () => {
    expect(older).toHaveLength(107);
    const s = home("c_amber_sand");
    const states = [s, disciple(s, "f_amber_sun"), { ...s, stigma: 3 }];
    for (const e of older) {
      for (const k of ["city", "sect", "sectMember", "stigmaMin"]) expect(Object.hasOwn(e.when, k), `${e.id} ${k}`).toBe(false);
      for (const st of states) expect(worldConditionHolds(e.when, st, data), e.id).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------

describe("city events", () => {
  const cityEvents = F02.filter((e) => e.when.city !== undefined && e.when.sect === undefined);

  it.each(cityEvents.map((e) => [e.id, e] as const))("%s happens in its own city and in no other", (_id, ev) => {
    for (const city of cities) {
      const s = placedFor(at(city, ev.when.location, "morning"), ev);
      expect(canHappen(s, data, ev, null), `${ev.id} in ${city}`).toBe(city === ev.when.city);
    }
  });

  it("is never drawn in another city, at any place and hour, over a stretch of days", () => {
    for (const city of cities) {
      for (const loc of data.locations.map((l) => l.id)) {
        for (const slot of DAY_SLOTS) {
          const s = at(city, loc, slot, 30);
          for (const depth of [null, 1, 2, 3]) {
            for (const e of drawPool(s, data, depth)) if (e.when.city !== undefined) expect(e.when.city, e.id).toBe(city);
          }
        }
      }
    }
  });

  it("uses only its own city's place names", () => {
    for (const e of cityEvents) {
      const all = [e.title, e.text, ...e.choices.map((c) => c.label), ...outcomes(e).map((o) => o.text)].join("\n");
      for (const c of data.world.cities.filter((x) => x.id !== e.when.city)) {
        for (const face of Object.values(c.places)) {
          // Two generic words are also place names of the home city; they are not a slip into another city.
          if (["ตลาด", "หอสุรา"].includes(face.name)) continue;
          expect(all.includes(face.name), `${e.id} names "${face.name}" of ${c.id}`).toBe(false);
        }
      }
    }
  });
});

describe("sect events", () => {
  it.each(sects.map((p) => [p.id, p] as const))("the event of %s happens to its disciples only", (id) => {
    const ev = F02.find((e) => e.when.sect === id)!;
    const s = placedFor(at(cityOfSect(id), "sect_yard", "morning"), ev);
    const other = sects.find((p) => p.city === cityOfSect(id) && p.id !== id)!.id;
    expect(canHappen(disciple(s, id), data, ev, null)).toBe(true);
    expect(canHappen(disciple(s, other), data, ev, null)).toBe(false);
    expect(canHappen(s, data, ev, null)).toBe(false);
  });
});

describe("stigma and leaving", () => {
  it.each(STIGMA)("%s needs stigma", (id) => {
    const ev = byId(id);
    expect(ev.when.stigmaMin).toBe(1);
    const s = placedFor(at(WORLD.homeCity, ev.when.location, "morning"), ev);
    expect(canHappen(s, data, ev, null)).toBe(false);
    expect(canHappen({ ...s, stigma: 1 }, data, ev, null)).toBe(true);
  });

  it("the atonement sets its flag and does not come again; the flag changes nothing else", () => {
    const id = "t13_stigma_atonement";
    const s = placedFor({ ...at(WORLD.homeCity, "apothecary", "morning"), stigma: 2 }, byId(id));
    const after = choose(s, id, 1);
    expect(after.flags).toContain("began_atonement");
    expect(after.stigma).toBe(2);
    expect(canHappen({ ...after, pendingEvent: null, day: after.day + 60 }, data, byId(id), null)).toBe(false);
  });

  it("the farewell needs a disciple, and weighs least", () => {
    const ev = byId(FAREWELL);
    expect(ev.when.sectMember).toBe(true);
    expect(ev.when.weight).toBe(1);
    const s = placedFor(at(WORLD.homeCity, "sect_yard", "morning"), ev);
    expect(canHappen(s, data, ev, null)).toBe(false);
    expect(canHappen(disciple(s, WORLD.homeSect), data, ev, null)).toBe(true);
  });
});

// ---------------------------------------------------------------------------

describe("the hidden sect", () => {
  const [h1, h2, h3] = HIDDEN.map(byId) as [GameEvent, GameEvent, GameEvent];
  const star = findSectProfile(data, "f_star_wheel")!;
  const ready = (ev: GameEvent, s: GameState) => canHappen(placedFor({ ...s, pendingEvent: null }, ev), data, ev, 1);

  it("is the hidden sect of the data, and its flag is the engine's", () => {
    expect(star.standing).toBe("hidden");
    expect(outcomes(h3).some((o) => o.effects.some((x) => "setFlag" in x && x.setFlag === WORLD.hiddenFlag))).toBe(true);
  });

  it("cannot be met out of order", () => {
    const s = at(WORLD.homeCity, "home", "night", 30);
    expect([ready(h1, s), ready(h2, s), ready(h3, s)]).toEqual([true, false, false]);
    const one = { ...s, flags: ["saw_wheel_mark"] };
    expect([ready(h1, one), ready(h2, one), ready(h3, one)]).toEqual([false, true, false]);
    const skipped = { ...s, flags: ["answered_star_question"] };
    expect(ready(h3, skipped)).toBe(true); // the third reads only the second's flag ...
    expect(ready(h2, skipped)).toBe(false); // ... and the second needs the first's
  });

  it("is reached in order by choosing, and ends with the sect seen through sectSeen and sectFaceView", () => {
    let s = at("c_dragon_heart", "village_square", "evening", 30);
    expect(sectSeen(s, star)).toBe(false);
    expect(sectFaceView(s, data, star.id)).toMatchObject({ known: false, name: WORLD.unknownName });

    expect(ready(h1, s)).toBe(true);
    s = choose(placedFor(s, h1), h1.id, 1);
    expect(s.flags).toContain("saw_wheel_mark");
    expect([ready(h1, s), ready(h2, s), ready(h3, s)]).toEqual([false, true, false]);

    s = choose(placedFor({ ...s, pendingEvent: null }, h2), h2.id, 1);
    expect(s.flags).toContain("answered_star_question");
    expect([ready(h1, s), ready(h2, s), ready(h3, s)]).toEqual([false, false, true]);
    expect(sectSeen(s, star)).toBe(false);

    s = choose(placedFor({ ...s, pendingEvent: null }, h3), h3.id, 1);
    expect(s.flags).toContain(WORLD.hiddenFlag);
    expect([ready(h1, s), ready(h2, s), ready(h3, s)]).toEqual([false, false, false]);
    expect(sectSeen(s, star)).toBe(true);
    expect(sectFaceView(s, data, star.id)).toMatchObject({ known: true, name: star.name });
  });

  it("a choice that does not take the step leaves the event to come again later", () => {
    const s = placedFor(at(WORLD.homeCity, "village_square", "evening", 30), h1);
    const after = choose(s, h1.id, 2);
    expect(after.flags).not.toContain("saw_wheel_mark");
    expect(ready(h1, { ...after, day: after.day + 11 })).toBe(true);
  });

  it("does not name the sect before the last outcome", () => {
    const name = star.name.replace("สำนัก", "");
    for (const ev of [h1, h2, h3]) {
      const told = [ev.title, ev.text, ...ev.choices.map((c) => c.label)];
      for (const t of told) expect(t.includes(name), `${ev.id}: ${t}`).toBe(false);
    }
    for (const ev of [h1, h2]) for (const o of outcomes(ev)) expect(o.text.includes(name), ev.id).toBe(false);
    const naming = outcomes(h3).filter((o) => o.text.includes(name));
    expect(naming).toHaveLength(1);
    expect(naming[0]!.effects.some((x) => "setFlag" in x && x.setFlag === WORLD.hiddenFlag)).toBe(true);
  });
});

// ---------------------------------------------------------------------------

/** Every string in a parsed JSON value. */
function strings(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(strings);
  if (v !== null && typeof v === "object") return Object.values(v).flatMap(strings);
  return [];
}
const POOLS = Object.keys(POOL_FILES).flatMap((f) => {
  try {
    return [[f, JSON.parse(readFileSync(new URL(`../src/data/${f}`, import.meta.url), "utf8")) as unknown] as const];
  } catch {
    return []; // a slot not filled yet
  }
});
const SECRET = ["ผู้เฝ้าศิลา", "ผู้ตรวจผนึก", "ต้นธาร", "ลายศิลา", "มรรคาที่สิบ"];
const LATIN = /[A-Za-z]/;

describe("what a player reads, in every event and every pool", () => {
  it("keeps every event within its lengths: title 30, text 320, label 40, outcome 220", () => {
    for (const e of data.events) {
      expect(e.title.length, `${e.id} title`).toBeLessThanOrEqual(30);
      expect(e.text.length, `${e.id} text`).toBeLessThanOrEqual(320);
      for (const c of e.choices) expect(c.label.length, `${e.id} label ${c.label}`).toBeLessThanOrEqual(40);
      for (const o of outcomes(e)) expect(o.text.length, `${e.id} outcome`).toBeLessThanOrEqual(220);
    }
  });

  it("has no Latin letter and none of the story's secret names in any event", () => {
    for (const e of data.events) {
      const all = [e.title, e.text, ...e.choices.map((c) => c.label), ...outcomes(e).map((o) => o.text)];
      for (const t of all) {
        expect(LATIN.test(t.replace(/\{[a-zA-Z]+\}/g, "")), `${e.id}: ${t}`).toBe(false);
        for (const w of SECRET) expect(t.includes(w), `${e.id} uses ${w}`).toBe(false);
      }
    }
  });

  it("has the four pools the order asks for, and no Latin letter, secret name or overlong line in any pool", () => {
    // ON-03 added the male names and the aliases (from docs/events/F02_forge_draft.json).
    expect(POOLS.map(([f]) => f).sort()).toEqual(["pools/alias.json", "pools/announce.json", "pools/challenge.json", "pools/names_f.json", "pools/names_m.json", "pools/place_intros.json"]);
    for (const [f, v] of POOLS) {
      const texts = f === "pools/place_intros.json" ? strings(v) : strings(v).filter((t) => !/^[a-z_]+$/.test(t));
      expect(texts.length, f).toBeGreaterThan(0);
      for (const t of texts) {
        expect(LATIN.test(t.replace(/\{[a-z]+\}/g, "")), `${f}: ${t}`).toBe(false);
        expect(t.length, `${f}: ${t}`).toBeLessThanOrEqual(120);
        for (const w of SECRET) expect(t.includes(w), `${f} uses ${w}`).toBe(false);
      }
    }
  });
});

describe("the pools and their validator", () => {
  const withPool = (file: string, value: unknown) => validateData({ ...realData, [file]: JSON.stringify(value) }).problems;
  const announce = JSON.parse(realData["pools/announce.json"]!) as { kind: string; text: string }[];

  it("are required files, and an unknown pool file has no schema", () => {
    for (const f of ["pools/names_f.json", "pools/announce.json", "pools/challenge.json", "pools/place_intros.json"]) {
      const copy: Record<string, string> = { ...realData };
      delete copy[f];
      expect(validateData(copy).problems.map((p) => [p.file, p.message])).toEqual([[f, "required data file is missing"]]);
    }
    expect(withPool("pools/names_x.json", ["ซูหลิง"]).map((p) => p.file)).toEqual(["pools/names_x.json"]);
  });

  it("accepts the six placeholders and no other", () => {
    expect(withPool("pools/announce.json", [...announce, { kind: "rare_pill", text: "{name} {sect} {city} {realm} {rank} {boss} ได้ยาวิเศษ" }])).toEqual([]);
    const bad = withPool("pools/announce.json", [...announce, { kind: "rare_pill", text: "{hero}ได้ยาวิเศษ" }]);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.message).toContain("{hero}");
    const open = withPool("pools/announce.json", [...announce, { kind: "rare_pill", text: "{name ได้ยาวิเศษ" }]);
    expect(open.map((p) => p.message)).toContain("a brace that opens no whole placeholder");
  });

  it("refuses a placeholder whose kind is written again before it", () => {
    for (const text of ["{name}เข้าสำนัก{sect}", "ศึกเมือง{city}", "{name}ถึงขั้น{realm}"]) {
      expect(withPool("pools/announce.json", [...announce, { kind: "join_sect", text }]), text).toHaveLength(1);
    }
  });

  it("checks the place intros against the cities and the places", () => {
    const intros = JSON.parse(realData["pools/place_intros.json"]!) as Record<string, Record<string, string>>;
    const dragon = intros["c_dragon_heart"]!;
    const { tomb: _tomb, ...noTomb } = dragon;
    expect(withPool("pools/place_intros.json", { ...intros, c_dragon_heart: noTomb }).map((p) => p.message)).toEqual([
      'place "tomb" of locations.json has no intro in this city',
    ]);
    expect(withPool("pools/place_intros.json", { ...intros, c_atlantis: dragon }).map((p) => p.path)).toEqual(["c_atlantis"]);
    expect(withPool("pools/place_intros.json", { ...intros, c_dragon_heart: { ...dragon, palace: "วังหลวง" } }).map((p) => p.path)).toEqual([
      "c_dragon_heart.palace",
    ]);
    // The pool's cities are the four that are not the home city.
    expect(Object.keys(intros).sort()).toEqual(cities.filter((c) => c !== WORLD.homeCity).sort());
  });

  it("keeps a slot for the male names and the sobriquets, checked like the rest when they come", () => {
    expect(withPool("pools/names_m.json", ["เหวยเหิง", "จวินซาน"])).toEqual([]);
    expect(withPool("pools/alias.json", ["ดาวเหนือวูบ"])).toEqual([]);
    expect(withPool("pools/names_m.json", ["เหวยเหิง", "เหวยเหิง"])).toHaveLength(1);
    expect(withPool("pools/alias.json", ["Wei"]).map((p) => p.file)).toContain("pools/alias.json");
  });
});
