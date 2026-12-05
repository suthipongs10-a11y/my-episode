// P4-05: the 26 events of src/data/events/p4_05_chains.json, which turn the
// sect, the tournament, the companion beast and the crafts into stories. These
// read the real file: every event is there with the conditions of the work
// order, an event locked to a disciple, a tournament result or a beast cannot
// happen without it and can with it, the flags one event sets reach the event
// that reads them, and every choice runs through the engine.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { type FightCommand, canDo, canHappen, choiceShown, DAY_SLOTS, fightView, type GameState, newGame, PET, step, type StepEvent } from "../src/engine";
import { gearEffects } from "../src/engine/combat/numbers";
import { POLICIES, type Seen } from "../scripts/sim/policies";
import { entrant } from "../scripts/sim/tournament";
import type { EventChoice, GameEvent, Outcome } from "../src/schema";
import { eventFileSchema } from "../src/schema";

const data = gameData;
const file = eventFileSchema.parse(JSON.parse(readFileSync(new URL("../src/data/events/p4_05_chains.json", import.meta.url), "utf8")));
const byId = new Map(file.map((e) => [e.id, e]));
const ev = (id: string): GameEvent => {
  const e = byId.get(id);
  if (!e) throw new Error(`no event ${id}`);
  return e;
};
const outcomes = (e: GameEvent): Outcome[] => e.choices.flatMap((c) => ("check" in c ? [c.onSuccess, c.onFail] : [c.result]));
const effectsOf = (e: GameEvent) => outcomes(e).flatMap((o) => o.effects);
const setFlags = (e: GameEvent): string[] => effectsOf(e).flatMap((x) => ("setFlag" in x ? [x.setFlag] : []));

// ---------------------------------------------------------------------------
// The outline: each event's id, and the conditions that lock it (work order table)

interface Lock {
  location: string;
  slots?: string[];
  sectRankMin?: string;
  sectRankMax?: string;
  tournament?: string[];
  hasPet?: boolean;
  petIs?: string[];
  petLevelMin?: number;
  realmMin?: number;
  flags?: string[];
  repeatable?: boolean;
  restDays?: number;
  priority?: boolean;
}

const OUTLINE: Record<string, Lock> = {
  // A. life in the sect
  t11_senior_water: { location: "sect_yard", sectRankMin: "outer", priority: true },
  t04_dropped_manual: { location: "sect_yard", sectRankMin: "outer" },
  t10_friend_loan: { location: "sect_yard", sectRankMin: "outer" },
  t13_yard_drill: { location: "sect_yard", sectRankMin: "outer", repeatable: true, restDays: 15 },
  t07_rival_at_gate: { location: "sect_yard", sectRankMin: "outer", realmMin: 4 },
  t12_night_store_thief: { location: "sect_yard", sectRankMin: "outer", slots: ["evening", "night"] },
  t10_friend_returns: { location: "sect_yard", sectRankMin: "outer", flags: ["friend_loan_seen"] },
  t08_master_asks_mentor: { location: "sect_yard", sectRankMin: "inner" },
  // B. before and after the tournament
  t13_tournament_notice: { location: "sect_yard", sectRankMin: "outer", tournament: ["none"], realmMin: 4 },
  t04_forbidden_pill: { location: "inn", sectRankMin: "outer", tournament: ["none"], realmMin: 4 },
  t10_lady_weak_point: { location: "home", sectRankMin: "outer", tournament: ["none"], realmMin: 4 },
  t13_champion_feast: { location: "village_square", tournament: ["champion"], priority: true },
  t13_defeat_consolation: { location: "sect_yard", tournament: ["runner_up", "out"], priority: true },
  t04_fence_watching: { location: "sect_yard", sectRankMax: "none", realmMin: 4 },
  // C. the companion beast
  t13_pet_first_night: { location: "home", hasPet: true, petLevelMin: 1, slots: ["evening", "night"], priority: true },
  t13_pet_gift: { location: "home", hasPet: true, petLevelMin: 2, repeatable: true, restDays: 15 },
  t13_kid_pet_care: { location: "forest", hasPet: true },
  t10_peddler_pet_offer: { location: "market", hasPet: true, petLevelMin: 3 },
  t04_wolf_howl: { location: "forest", petIs: ["pet_wolf"], slots: ["evening", "night"] },
  t10_turtle_well: { location: "village_square", petIs: ["pet_turtle"] },
  t13_bird_inn_fire: { location: "inn", petIs: ["pet_bird"] },
  t12_pet_guards: { location: "forest", hasPet: true, petLevelMin: 5 },
  // D. crafts and the short road
  t05_apothecary_scolds: { location: "apothecary", flags: ["apothecary_deal"] },
  t02_smith_rare_materials: { location: "market" },
  t07_caravan_raid_offer: { location: "inn", realmMin: 4, slots: ["evening", "night"] },
  t07_merchant_recalls: { location: "market", flags: ["caravan_raid_involved"] },
};

const LOCK_KEYS = ["sectRankMin", "sectRankMax", "tournament", "hasPet", "petIs", "petLevelMin"] as const;

describe("the file and its outline", () => {
  it("has the 26 events of the work order, once each, in the right files and templates", () => {
    expect(file.map((e) => e.id)).toEqual(Object.keys(OUTLINE));
    expect(new Set(file.map((e) => e.id)).size).toBe(26);
    for (const e of file) expect(e.id.slice(0, 3), e.id).toBe(e.template.toLowerCase());
    expect(data.events.filter((e) => byId.has(e.id))).toHaveLength(26);
    expect(data.events).toHaveLength(163); // F01 brought 36 more, F02 56
  });

  it.each(Object.entries(OUTLINE))("%s has the conditions of the outline", (id, lock) => {
    const e = ev(id);
    expect(e.when.location).toBe(lock.location);
    if (lock.slots) expect(e.when.slots).toEqual(lock.slots);
    for (const k of LOCK_KEYS) expect(e.when[k], `${id} ${k}`).toEqual(lock[k]);
    if (lock.realmMin !== undefined) expect(e.when.realmMin).toBe(lock.realmMin);
    for (const f of lock.flags ?? []) expect(e.when.flags ?? []).toContain(f);
    expect(e.repeatable).toBe(lock.repeatable ?? false);
    expect(e.restDays).toBe(lock.restDays);
    expect(e.priority === true).toBe(lock.priority ?? false);
  });

  it("gives every choice a real price: 2 to 4 choices, 2 or more open, and a once-only event sets its seen flag in every outcome", () => {
    for (const e of file) {
      expect(e.choices.length, e.id).toBeGreaterThanOrEqual(2);
      expect(e.choices.length, e.id).toBeLessThanOrEqual(4);
      expect(e.choices.filter((c) => c.requires === undefined).length, e.id).toBeGreaterThanOrEqual(2);
      for (const o of outcomes(e)) expect(o.effects.length, `${e.id}: "${o.text.slice(0, 14)}" does something`).toBeGreaterThan(0);
      if (!e.repeatable) {
        const seen = `${e.id.replace(/^t\d\d_/, "")}_seen`;
        expect(e.when.flagsNot, e.id).toContain(seen);
        for (const o of outcomes(e)) expect(o.effects.some((x) => "setFlag" in x && x.setFlag === seen), `${e.id} outcome "${o.text.slice(0, 14)}" sets ${seen}`).toBe(true);
      }
    }
  });

  it("raises no core stat (the cap of 4 is spent) and writes no digit in a label or an outcome", () => {
    for (const x of file.flatMap(effectsOf)) expect("stat" in x && x.delta > 0).toBe(false);
    for (const e of file) {
      for (const c of e.choices) expect(/[0-9๐-๙]/.test(c.label), `${e.id} ${c.label}`).toBe(false);
      for (const o of outcomes(e)) expect(/[0-9๐-๙]/.test(o.text), `${e.id} ${o.text.slice(0, 12)}`).toBe(false);
    }
  });

  it("names no beast in an event that does not lock one, and says เจ้าตัวเล็ก instead", () => {
    const names = ["หมาป่า", "เต่า", "นกเพลิง"];
    for (const e of file.filter((x) => OUTLINE[x.id]?.hasPet !== undefined || OUTLINE[x.id]?.petIs !== undefined)) {
      if (e.when.petIs) continue;
      const all = [e.title, e.text, ...e.choices.map((c) => c.label), ...outcomes(e).map((o) => o.text)].join("\n");
      for (const n of names) expect(all.includes(n), `${e.id} names ${n} but fits every beast`).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// Locked events cannot happen without their condition and can with it

const start = (): GameState => newGame(data, { seed: 405, protagonist: "p_male" });

/** A state in which `e` can happen: the place, the hour, the realm, the flags, the rank, the result, the beast. */
function satisfying(e: GameEvent): GameState {
  const w = e.when;
  const s = start();
  const slot = w.slots.includes("any") ? 0 : DAY_SLOTS.indexOf(w.slots[0] as (typeof DAY_SLOTS)[number]);
  const level = w.petLevelMin ?? 1;
  const hasBeast = w.hasPet === true || w.petIs !== undefined || w.petLevelMin !== undefined;
  return {
    ...s,
    location: w.location,
    slot,
    day: Math.max(w.dayMin ?? 1, 12),
    realm: w.realmMin ?? 1,
    flags: [...(w.flags ?? [])].sort(),
    bag: { ...s.bag, ...(w.hasItem ? { [w.hasItem]: 1 } : {}) },
    sect: { ...s.sect, rank: w.sectRankMin ?? "none", result: (w.tournament?.[0] as GameState["sect"]["result"] | undefined) ?? "none" },
    pets: hasBeast ? [{ key: 1, id: w.petIs?.[0] ?? "pet_bird", bond: PET.levelAt[level - 1] ?? 0, fedDay: 12, grown: level >= PET.grownAt, hungry: false, sulking: false }] : [],
    activePet: hasBeast ? 1 : null,
  };
}

/** ON-08: the follower, and a copy of the state with the follower changed. */
const beast = (s: GameState) => s.pets.find((p) => p.key === s.activePet) ?? null;
const reBeast = (s: GameState, change: Partial<GameState["pets"][number]>): GameState => ({
  ...s,
  pets: s.pets.map((p) => (p.key === s.activePet ? { ...p, ...change } : p)),
});

const can = (s: GameState, e: GameEvent) => canHappen(s, data, e, e.when.depth ?? null);

describe("a locked event happens only when its lock holds", () => {
  it.each(Object.keys(OUTLINE))("%s happens with everything it asks for", (id) => {
    expect(can(satisfying(ev(id)), ev(id))).toBe(true);
  });

  it("an event for disciples does not happen to someone who is not one, and an inner one needs the inner rank", () => {
    for (const e of file.filter((x) => x.when.sectRankMin !== undefined)) {
      const s = satisfying(e);
      expect(can({ ...s, sect: { ...s.sect, rank: "none" } }, e), `${e.id} without a rank`).toBe(false);
      if (e.when.sectRankMin === "inner") {
        expect(can({ ...s, sect: { ...s.sect, rank: "outer" } }, e), `${e.id} as an outer disciple`).toBe(false);
        expect(can({ ...s, sect: { ...s.sect, rank: "inner" } }, e)).toBe(true);
      } else {
        for (const rank of ["outer", "inner"] as const) expect(can({ ...s, sect: { ...s.sect, rank } }, e), `${e.id} as ${rank}`).toBe(true);
      }
    }
  });

  it("the event for those who are not disciples is closed to a disciple", () => {
    const e = ev("t04_fence_watching");
    const s = satisfying(e);
    expect(can(s, e)).toBe(true);
    for (const rank of ["outer", "inner"] as const) expect(can({ ...s, sect: { ...s.sect, rank } }, e), rank).toBe(false);
  });

  it("an event of a tournament result happens for those results and no others", () => {
    const results = ["none", "champion", "runner_up", "out"] as const;
    for (const e of file.filter((x) => x.when.tournament !== undefined)) {
      const allowed = e.when.tournament ?? [];
      const s = satisfying(e);
      for (const result of results) {
        const open = can({ ...s, sect: { ...s.sect, result } }, e);
        expect(open, `${e.id} with result ${result}`).toBe((allowed as readonly string[]).includes(result));
      }
    }
  });

  it("the champion's feast and the defeat's comfort are the two sides of one result", () => {
    const feast = ev("t13_champion_feast");
    const comfort = ev("t13_defeat_consolation");
    for (const result of ["champion", "runner_up", "out"] as const) {
      const at = (e: GameEvent) => can({ ...satisfying(e), sect: { ...satisfying(e).sect, result, rank: "outer" } }, e);
      expect(at(feast), `feast after ${result}`).toBe(result === "champion");
      expect(at(comfort), `comfort after ${result}`).toBe(result !== "champion");
    }
  });

  it("an event of the companion beast does not happen without one, nor with the wrong kind or too little bond", () => {
    for (const e of file.filter((x) => x.when.hasPet || x.when.petIs || x.when.petLevelMin)) {
      const s = satisfying(e);
      expect(can({ ...s, pets: [], activePet: null }, e), `${e.id} without a beast`).toBe(false);
      for (const id of ["pet_wolf", "pet_turtle", "pet_bird"]) {
        if (e.when.petIs) expect(can(reBeast(s, { id }), e), `${e.id} with ${id}`).toBe(e.when.petIs.includes(id));
        else expect(can(reBeast(s, { id }), e), `${e.id} with ${id}`).toBe(true);
      }
      const level = e.when.petLevelMin ?? 1;
      if (level > 1) {
        const below = (PET.levelAt[level - 2] ?? 0) + 0;
        expect(can(reBeast(s, { bond: below }), e), `${e.id} one level short`).toBe(false);
      }
    }
  });

  it("the locked events of the beasts cover all three kinds", () => {
    for (const [id, kind] of [
      ["t04_wolf_howl", "pet_wolf"],
      ["t10_turtle_well", "pet_turtle"],
      ["t13_bird_inn_fire", "pet_bird"],
    ] as const) expect(ev(id).when.petIs).toEqual([kind]);
    for (const e of file.filter((x) => x.when.hasPet && x.when.petIs === undefined)) {
      const s = satisfying(e);
      for (const id of ["pet_wolf", "pet_turtle", "pet_bird"]) expect(can(reBeast(s, { id }), e), `${e.id} for ${id}`).toBe(true);
    }
  });

  it("the events that need flags, a realm or the right hour do not happen without them", () => {
    for (const e of file) {
      const s = satisfying(e);
      for (const f of e.when.flags ?? []) expect(can({ ...s, flags: s.flags.filter((x) => x !== f) }, e), `${e.id} without ${f}`).toBe(false);
      for (const f of e.when.flagsNot ?? []) expect(can({ ...s, flags: [...s.flags, f].sort() }, e), `${e.id} with ${f}`).toBe(false);
      if (e.when.realmMin !== undefined && e.when.realmMin > 1) expect(can({ ...s, realm: e.when.realmMin - 1 }, e), `${e.id} one realm short`).toBe(false);
      if (e.when.hasItem) expect(can({ ...s, bag: {} }, e), `${e.id} without ${e.when.hasItem}`).toBe(false);
      expect(can({ ...s, location: s.location === "home" ? "inn" : "home" }, e), `${e.id} elsewhere`).toBe(false);
      if (!e.when.slots.includes("any")) {
        const off = DAY_SLOTS.findIndex((x) => !(e.when.slots as string[]).includes(x));
        expect(can({ ...s, slot: off }, e), `${e.id} at ${DAY_SLOTS[off]}`).toBe(false);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// The flags: every one an event reads can be set, every one set is read or kept

describe("the flags between the events", () => {
  const allEvents = data.events;
  const outcomesAll = (e: GameEvent) => outcomes(e);
  const setAll = new Set(allEvents.flatMap((e) => outcomesAll(e).flatMap((o) => o.effects.flatMap((x) => ("setFlag" in x ? [x.setFlag] : [])))));
  const readBy = (flag: string) =>
    allEvents.filter(
      (e) =>
        (e.when.flags ?? []).includes(flag) ||
        (e.when.flagsNot ?? []).includes(flag) ||
        e.choices.some((c) => (c.requires?.flags ?? []).includes(flag) || (c.requires?.flagsNot ?? []).includes(flag)),
    );

  it("every flag the 26 events read, in the event or in a choice, is set by some event", () => {
    const read = new Set(
      file.flatMap((e) => [
        ...(e.when.flags ?? []),
        ...(e.when.flagsNot ?? []),
        ...e.choices.flatMap((c) => [...(c.requires?.flags ?? []), ...(c.requires?.flagsNot ?? [])]),
      ]),
    );
    for (const f of read) expect(setAll.has(f), `${f} is read and never set`).toBe(true);
  });

  const readme = readFileSync(new URL("../docs/events/README.md", import.meta.url), "utf8");
  it("every flag the 26 events set is read by some event, or is listed in the registry as kept for a later chapter", () => {
    const kept: string[] = [];
    for (const f of new Set(file.flatMap(setFlags))) {
      if (readBy(f).length === 0) {
        kept.push(f);
        expect(readme.includes(`\`${f}\``), `${f} is set, read by nobody, and not in the README`).toBe(true);
      }
    }
    // The flags that wait for a later chapter are few, and each is written down.
    expect(kept.sort()).toEqual(["mentoring_outer_disciple"]);
  });

  it("the continued threads of the work order are read at least twice after they are set: the senior, the rival, the master and the friend", () => {
    const readers = (flags: string[]) => new Set(flags.flatMap((f) => readBy(f).map((e) => e.id)));
    // The arrogant senior: set by the water buckets, read by the notice, the feast and the comfort.
    expect([...readers(["defied_senior", "outwitted_senior", "yielded_to_senior", "vowed_against_senior"])].sort()).toEqual(
      ["t13_champion_feast", "t13_defeat_consolation", "t13_tournament_notice"].sort(),
    );
    // The rival of the other sect: set at the gate, read by the comfort; and the flags of earlier events it reads.
    expect(readers(["rival_shamed", "hunted_with_rival"]).size).toBeGreaterThanOrEqual(2);
    // The master: set by the store at night and the manual, read by the drill and the mentor.
    expect([...readers(["raised_alarm", "took_bribe", "sold_master_manual", "read_dropped_manual"])].sort()).toEqual(["t08_master_asks_mentor", "t13_yard_drill"].sort());
    // The friend: set by the loan, read by the return.
    expect(readers(["lent_to_friend", "refused_friend_loan", "friend_loan_seen"]).size).toBeGreaterThanOrEqual(1);
    expect(readers(["abandoned_friend", "apologized_to_friend"]).has("t10_friend_loan")).toBe(true);
    // The caravan: set by the offer, read by the merchant.
    expect(readers(["joined_caravan_raid", "warned_caravan", "caravan_raid_involved"]).has("t07_merchant_recalls")).toBe(true);
  });

  it("each flag set to carry the story is set in the choice the story says it is", () => {
    const flagsOf = (id: string, i: number) => {
      const c = ev(id).choices[i] as EventChoice;
      return ("check" in c ? [c.onSuccess, c.onFail] : [c.result]).flatMap((o) => o.effects.flatMap((x) => ("setFlag" in x ? [x.setFlag] : [])));
    };
    expect(flagsOf("t11_senior_water", 0)).toContain("yielded_to_senior");
    expect(flagsOf("t11_senior_water", 1)).toContain("defied_senior");
    expect(flagsOf("t11_senior_water", 2)).toEqual(expect.arrayContaining(["outwitted_senior", "yielded_to_senior"]));
    expect(flagsOf("t10_friend_loan", 0)).toContain("lent_to_friend");
    expect(flagsOf("t10_friend_loan", 1)).toContain("lent_to_friend");
    expect(flagsOf("t10_friend_loan", 2)).toContain("refused_friend_loan");
    expect(flagsOf("t12_night_store_thief", 1)).toContain("raised_alarm");
    expect(flagsOf("t12_night_store_thief", 2)).toContain("took_bribe");
    expect(flagsOf("t07_caravan_raid_offer", 0)).toEqual(expect.arrayContaining(["joined_caravan_raid", "caravan_raid_involved"]));
    expect(flagsOf("t07_caravan_raid_offer", 1)).not.toContain("caravan_raid_involved");
    expect(flagsOf("t07_caravan_raid_offer", 2)).toEqual(expect.arrayContaining(["warned_caravan", "caravan_raid_involved"]));
  });
});

// ---------------------------------------------------------------------------
// Playing: the choices run, the special ones show only to those who earned them

const act = (s: GameState, action: Parameters<typeof step>[2]): GameState => {
  const r = step(s, data, action);
  if (!r.ok) throw new Error(`${JSON.stringify(action)} refused: ${JSON.stringify(r.reason)}`);
  return r.state;
};
/** The state with `id` waiting, paid for: coins and the things a choice may cost. */
const ready = (e: GameEvent): GameState => {
  const s = satisfying(e);
  return { ...s, coins: 500, cultivatedQi: 999, hp: 9999, bag: { ...s.bag, mat_beast_core_low: 3, mat_flame_fur: 2, pill_antidote: 2 }, pendingEvent: { id: e.id, via: "story", depth: e.when.depth ?? null } };
};

describe("every choice runs through the engine", () => {
  const cases = file.flatMap((e) => e.choices.map((c, i) => [e.id, i, c.label] as const));
  it.each(cases)("%s choice %i (%s)", (id, index) => {
    const e = ev(id);
    const choice = e.choices[index] as EventChoice;
    let s = ready(e);
    // A choice the event hides until a flag holds: give it the flags (and take away the ones it must not have).
    s = { ...s, flags: [...new Set([...s.flags, ...(choice.requires?.flags ?? [])])].filter((f) => !(choice.requires?.flagsNot ?? []).includes(f)).sort() };
    s = { ...s, bag: { ...s.bag, ...(choice.requires?.hasItem ? { [choice.requires.hasItem]: 1 } : {}) } };
    expect(choiceShown(s, data, choice), `${id} choice ${index} is shown to someone who earned it`).toBe(true);
    expect(canDo(s, data, { type: "choose", event: id, choice: index }).ok, `${id} choice ${index} can be paid`).toBe(true);
    const r = step(s, data, { type: "choose", event: id, choice: index });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const shown = r.events.find((x) => x.type === "event_outcome");
    expect(shown && "text" in shown ? shown.text : "").toMatch(/[฀-๿]/);
    expect(r.events.some((x) => x.type === "event_ended")).toBe(true);
  });

  it("a special choice is hidden from someone without its flag", () => {
    for (const e of file) {
      e.choices.forEach((c, i) => {
        if (c.requires === undefined) return;
        const s = ready(e);
        const without = { ...s, flags: s.flags.filter((f) => !(c.requires?.flags ?? []).includes(f)), bag: c.requires.hasItem ? { ...s.bag, [c.requires.hasItem]: 0 } : s.bag };
        // a flagsNot-only requirement is hidden by having the flag instead
        const hidden = (c.requires.flagsNot ?? []).length > 0 && (c.requires.flags ?? []).length === 0 ? { ...s, flags: [...s.flags, ...(c.requires.flagsNot ?? [])] } : without;
        expect(choiceShown(hidden, data, c), `${e.id} choice ${i} shown without its requirement`).toBe(false);
        expect(canDo(hidden, data, { type: "choose", event: e.id, choice: i }).ok, `${e.id} choice ${i} chosen without its requirement`).toBe(false);
      });
    }
  });
});

describe("the chains, played", () => {
  /** Chooses `index` in `id` for a state in which it can happen, with extra flags/bag first. */
  function play(id: string, index: number, over: Partial<GameState> = {}): GameState {
    const e = ev(id);
    const base = ready(e);
    const s = { ...base, ...over, flags: [...new Set([...(over.flags ?? base.flags), ...(base.flags ?? [])])].sort() };
    return act(s, { type: "choose", event: id, choice: index });
  }
  const sees = (s: GameState, id: string, choiceIndex: number) => {
    const e = ev(id);
    return choiceShown({ ...s, location: e.when.location }, data, e.choices[choiceIndex] as EventChoice);
  };

  it("the senior's buckets: each way leaves a different mark, and the notice reads the one the player left", () => {
    const yielded = play("t11_senior_water", 0);
    const defied = play("t11_senior_water", 1);
    expect(yielded.flags).toContain("yielded_to_senior");
    expect(defied.flags).toContain("defied_senior");
    expect(sees(defied, "t13_tournament_notice", 2)).toBe(true);
    expect(sees(yielded, "t13_tournament_notice", 2)).toBe(false);
    expect(sees(yielded, "t13_tournament_notice", 3)).toBe(false);
    // Whoever defied and swore, hears of it at the feast; whoever only yielded, does not.
    const sworn = play("t13_tournament_notice", 2, { flags: ["defied_senior"] });
    expect(sworn.flags).toContain("vowed_against_senior");
    expect(sees(sworn, "t13_champion_feast", 3)).toBe(true);
    expect(sees(defied, "t13_champion_feast", 3)).toBe(false);
  });

  it("the loan and its return: whoever gave is paid back, whoever refused is shown another way", () => {
    const gave = play("t10_friend_loan", 0);
    const refused = play("t10_friend_loan", 2);
    expect(gave.coins).toBeLessThan(500);
    expect(refused.flags).toContain("refused_friend_loan");
    expect(sees(gave, "t10_friend_returns", 2)).toBe(true);
    expect(sees(gave, "t10_friend_returns", 3)).toBe(false);
    expect(sees(refused, "t10_friend_returns", 2)).toBe(false);
    expect(sees(refused, "t10_friend_returns", 3)).toBe(true);
    // Both can see the return: it waits on the flag the loan sets in every way.
    for (const s of [gave, refused]) expect(can({ ...s, slot: 3, sect: { ...s.sect, rank: "outer" } }, ev("t10_friend_returns"))).toBe(true);
  });

  it("the night at the store: the bell leads to the master's offer, the bribe closes it", () => {
    const bell = play("t12_night_store_thief", 1);
    const bribe = play("t12_night_store_thief", 2);
    const inner = (s: GameState): GameState => ({ ...s, location: "sect_yard", slot: 0, sect: { ...s.sect, rank: "inner" } });
    expect(can(inner(bell), ev("t08_master_asks_mentor"))).toBe(true);
    expect(can(inner(bribe), ev("t08_master_asks_mentor"))).toBe(false);
    expect(sees(inner(bell), "t08_master_asks_mentor", 2)).toBe(true);
    expect(sees(inner(play("t12_night_store_thief", 0)), "t08_master_asks_mentor", 2)).toBe(false);
  });

  it("the manual: reading it leaves the flag the drill reads, selling it closes the master's offer", () => {
    const read = (() => {
      // the check can fail; take the success branch by the one that sets the flag
      for (let seed = 1; seed < 60; seed++) {
        const s = play("t04_dropped_manual", 1, { rng: seed * 7919 });
        if (s.flags.includes("read_dropped_manual")) return s;
      }
      throw new Error("the check never succeeded in 60 tries");
    })();
    expect(sees(read, "t13_yard_drill", 3)).toBe(true);
    expect(sees(start(), "t13_yard_drill", 3)).toBe(false);
    const sold = play("t04_dropped_manual", 2);
    expect(sold.flags).toContain("sold_master_manual");
    expect(can({ ...sold, location: "sect_yard", slot: 0, sect: { ...sold.sect, rank: "inner" } }, ev("t08_master_asks_mentor"))).toBe(false);
  });

  it("the caravan: joining and warning lead to the same merchant and to different things to do", () => {
    const joined = play("t07_caravan_raid_offer", 0);
    const warned = play("t07_caravan_raid_offer", 2);
    const refused = play("t07_caravan_raid_offer", 1);
    expect(can({ ...joined, location: "market", slot: 0 }, ev("t07_merchant_recalls"))).toBe(true);
    expect(can({ ...warned, location: "market", slot: 0 }, ev("t07_merchant_recalls"))).toBe(true);
    expect(can({ ...refused, location: "market", slot: 0 }, ev("t07_merchant_recalls"))).toBe(false);
    expect(sees(joined, "t07_merchant_recalls", 2)).toBe(true);
    expect(sees(joined, "t07_merchant_recalls", 3)).toBe(false);
    expect(sees(warned, "t07_merchant_recalls", 2)).toBe(false);
    expect(sees(warned, "t07_merchant_recalls", 3)).toBe(true);
    expect(joined.virtue).toBeLessThan(refused.virtue);
    expect(joined.coins).toBeGreaterThan(refused.coins);
  });

  it("the forbidden pill: buying gives real pills and the flag that the feast reads", () => {
    const bought = play("t04_forbidden_pill", 0);
    expect(bought.bag["pill_boost"]).toBe(2);
    expect(bought.flags).toContain("bought_forbidden_pill");
    expect(sees(bought, "t13_champion_feast", 2)).toBe(true);
    expect(sees(play("t04_forbidden_pill", 1), "t13_champion_feast", 2)).toBe(false);
  });

  it("the riddle gives the senior's weakness (level 3), the notice gives level 1, the sect's yard hides nothing else", () => {
    const asked = play("t10_lady_weak_point", 0);
    expect(asked.legacy.knowledge["h03_senior_arrogant"]).toBe(3);
    expect(play("t13_tournament_notice", 0).legacy.knowledge["h03_senior_arrogant"]).toBe(1);
  });

  it("a beast's bond moves as the story says, and never when there is no beast", () => {
    const bonded = play("t13_pet_first_night", 0);
    expect(beast(bonded)?.bond).toBe((beast(ready(ev("t13_pet_first_night")))?.bond ?? 0) + 6);
    const hurt = play("t13_pet_first_night", 1);
    expect(beast(hurt)?.bond).toBe(Math.max(0, (beast(ready(ev("t13_pet_first_night")))?.bond ?? 0) - 3));
    // the greedy road of the peddler costs bond
    const base = ready(ev("t10_peddler_pet_offer"));
    const greedy = act(base, { type: "choose", event: "t10_peddler_pet_offer", choice: 1 });
    expect(beast(greedy)?.bond).toBeLessThan(beast(base)?.bond ?? 0);
    expect(greedy.coins).toBe(base.coins + 40);
  });

  it("the wolf's howl, the turtle's well and the bird's fire each lead somewhere", () => {
    const wolf = play("t04_wolf_howl", 0);
    expect(wolf.fight).not.toBeNull();
    expect(play("t10_turtle_well", 0).coins).toBe(ready(ev("t10_turtle_well")).coins + 30);
    expect(play("t13_bird_inn_fire", 0).coins).toBe(ready(ev("t13_bird_inn_fire")).coins - 40);
  });

  it("the outsider's road gives what the disciples buy: the fence teaches a step only when the check holds", () => {
    let learned = false;
    let missed = false;
    for (let seed = 1; seed < 80 && !(learned && missed); seed++) {
      const s = play("t04_fence_watching", 0, { rng: seed * 104729 });
      if (s.skills.includes("s_flow_step")) learned = true;
      else missed = true;
    }
    expect(learned).toBe(true);
    expect(missed).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The tournament itself, played through the engine, and the day after

/** One whole tournament of the balance simulator's entrant (the real rounds and opponents), played to its end. */
function playTournament(key: "R4" | "R5" | "R6", seed: number, pills: number): GameState {
  let s = entrant(data, key, seed, pills);
  const policy = POLICIES.aware;
  let log: StepEvent[] = [];
  const go = (a: Parameters<typeof step>[2]) => {
    const r = step(s, data, a);
    if (!r.ok) throw new Error(`${JSON.stringify(a)} refused: ${JSON.stringify(r.reason)}`);
    s = r.state;
    log = [...log, ...r.events];
  };
  go({ type: "tournament_enter" });
  for (let guard = 0; guard < 200 && s.sect.result === "none"; guard++) {
    if (s.fight) {
      const view = fightView(s, data);
      if (!view) break;
      const seen: Seen = { view, log, self: { weaponElement: gearEffects(s, data).weaponElement, qiStat: s.stats.qi } };
      let cmd: FightCommand = policy(seen);
      const tried = step(s, data, { type: "fight", command: cmd });
      if (!tried.ok) cmd = { kind: "attack" };
      go({ type: "fight", command: cmd });
    } else if (s.sect.tournament && !s.sect.tournament.fighting) {
      while ((s.bag["pill_qi"] ?? 0) > 0) {
        const before = s.castingQi;
        const r = step(s, data, { type: "use_item", item: "pill_qi" });
        if (!r.ok || r.state.castingQi === before) break;
        s = r.state;
      }
      go({ type: "tournament_next" });
    } else break;
  }
  return s;
}

/** The day after: home, sleep, then to `place`; every event that waits there is answered with its first open choice. */
function dayAfter(s0: GameState, place: string): { state: GameState; met: string[] } {
  let s = s0;
  const met: string[] = [];
  if (s.location !== "home") s = act(s, { type: "travel", to: "home" });
  s = act(s, { type: "sleep" });
  const settle = () => {
    for (let guard = 0; guard < 12 && s.pendingEvent !== null; guard++) {
      const id = s.pendingEvent.id;
      met.push(id);
      const e = data.events.find((x) => x.id === id) as GameEvent;
      const open = e.choices.findIndex((_, i) => canDo(s, data, { type: "choose", event: id, choice: i }).ok && !JSON.stringify(e.choices[i]).includes('"fight"'));
      s = act(s, { type: "choose", event: id, choice: open });
      // a fight started by a choice is fought out
      for (let g = 0; g < 80 && s.fight; g++) s = act(s, { type: "fight", command: { kind: "attack" } });
    }
  };
  settle();
  if (s.location !== place) s = act(s, { type: "travel", to: place });
  settle();
  return { state: s, met };
}

describe("the tournament and the day after it", () => {
  it("a champion of the real tournament finds the feast waiting in the village square, and only once", () => {
    let found = false;
    for (let seed = 1; seed <= 12 && !found; seed++) {
      const end = playTournament("R6", seed, 6);
      if (end.sect.result !== "champion") continue;
      found = true;
      const { state, met } = dayAfter(end, "village_square");
      expect(met, "the feast came").toContain("t13_champion_feast");
      expect(state.flags).toContain("champion_feast_seen");
      expect(state.flags).toContain("tournament_champion");
      // not the comfort, which is for those who lost
      expect(met).not.toContain("t13_defeat_consolation");
      // it does not come again
      const again = dayAfter({ ...state, location: "home" }, "village_square");
      expect(again.met).not.toContain("t13_champion_feast");
    }
    expect(found, "the prepared realm-6 entrant won the tournament in 12 tries").toBe(true);
  });

  it("someone who lost the final or an earlier round finds the comfort waiting at the yard, and no feast", () => {
    const results = new Set<string>();
    for (let seed = 1; seed <= 24 && results.size < 2; seed++) {
      const end = playTournament("R4", seed, 0);
      if (end.sect.result === "champion" || end.sect.result === "none") continue;
      results.add(end.sect.result);
      const { state, met } = dayAfter(end, "sect_yard");
      expect(met, `the comfort came after ${end.sect.result}`).toContain("t13_defeat_consolation");
      expect(state.flags).toContain("defeat_consolation_seen");
      expect(met).not.toContain("t13_champion_feast");
      // the player is not punished: no choice of it takes a thing from anyone, apart from time
      const e = data.events.find((x) => x.id === "t13_defeat_consolation") as GameEvent;
      for (const o of outcomes(e)) {
        for (const x of o.effects) {
          expect("fame" in x && x.fame < 0).toBe(false);
          expect("coins" in x && x.coins < 0).toBe(false);
          expect("virtue" in x && x.virtue < 0).toBe(false);
          expect("hp" in x && x.hp < 0).toBe(false);
          expect("relation" in x && x.delta < 0).toBe(false);
        }
      }
    }
    expect(results.size, "at least one way of losing was played").toBeGreaterThanOrEqual(1);
  });
});
