// ON-08: the stable (many beasts, one follower), selling and letting go, the
// legend's sulk, eggs, and the regional beasts of the four other cities. Every
// number is read from rules.ts or the data files, never written here.
import { describe, expect, it } from "vitest";
import {
  type Action,
  bondFor,
  combatStats,
  fightPetView,
  type GameState,
  loadGame,
  newGame,
  PET,
  PET_GRADES,
  PET_SALE,
  petLevel,
  petPrice,
  type Reason,
  serializeGame,
  STABLE,
  stableView,
  step,
  type StepEvent,
} from "../src/engine";
import { depthReason, huntPool, inOpenForest } from "../src/engine/combat/hunting";
import { defeatNeed } from "../src/engine/conditions";
import type { GameData, Pet } from "../src/schema";
import { data as eventless } from "./engine_helpers";
import { effectEvent, withEvents } from "./events_helpers";

const data: GameData = eventless;
const HOME_CITY = "c_jade_stream";
const CITIES = ["c_iron_cliff", "c_amber_sand", "c_emerald_marsh", "c_dragon_heart"];
const DUMMY = "h05_training_dummy";

const pet = (id: string): Pet => {
  const p = data.pets.find((x) => x.id === id);
  if (!p) throw new Error(`no pet ${id}`);
  return p;
};
const byGrade = (grade: Pet["grade"]) => data.pets.filter((p) => p.grade === grade);
const LEGEND = byGrade("legend")[0] ?? pet("pet_cloud_crane");

function act(s: GameState, a: Action, d: GameData = data): { state: GameState; events: StepEvent[] } {
  const r = step(s, d, a);
  if (!r.ok) expect.fail(`${JSON.stringify(a)} refused: ${JSON.stringify(r.reason)}`);
  return { state: r.state, events: r.events };
}
const refused = (s: GameState, a: Action, d: GameData = data): Reason | null => {
  const r = step(s, d, a);
  return r.ok ? null : r.reason;
};
const ofType = <T extends StepEvent["type"]>(events: readonly StepEvent[], type: T) =>
  events.filter((e): e is Extract<StepEvent, { type: T }> => e.type === type);

/** A strong player at home in `city` keeping `ids` (the first follows), each at bond `level`. */
function keeper(ids: string[], level = 1, city = HOME_CITY, seed = 11): GameState {
  const s = newGame(data, { seed, protagonist: "p_female", city });
  s.day = 4;
  s.realm = 7;
  s.stats = { body: 9, qi: 9, mind: 8, wit: 7, luck: 6 };
  s.skills = ["s_basic_strike", "s_iron_palm"];
  s.loadout = ["s_basic_strike", "s_iron_palm", null, null];
  s.unlocked = { ...s.unlocked, pets: [...new Set(ids)] };
  s.pets = ids.map((id, i) => ({ key: i + 1, id, bond: bondFor(level) ?? 0, fedDay: s.day, grown: level >= PET.grownAt, hungry: false, sulking: false }));
  s.activePet = ids.length > 0 ? 1 : null;
  const max = combatStats(s, data);
  return { ...s, hp: max.maxHp, castingQi: max.maxCastingQi };
}

/** Plays an event that hands over the beast `id`. */
function gift(s: GameState, id: string): { state: GameState; events: StepEvent[] } {
  const ev = effectEvent(`t13_gift_${id}_test`, [{ unlock: "pet", id }]);
  const d = withEvents([ev]);
  return act(act(s, { type: "tester_trigger_event", event: ev.id }, d).state, { type: "choose", event: ev.id, choice: 0 }, d);
}

/** Plays a fight against `monster`, guarding, for at most `rounds` rounds. */
function fight(s0: GameState, monster: string, rounds: number) {
  let { state, events } = act(s0, { type: "tester_start_fight", monster });
  const all = [...events];
  for (let i = 0; i < rounds && state.fight; i++) {
    const r = act(state, { type: "fight", command: { kind: "guard" } });
    state = r.state;
    all.push(...r.events);
  }
  return { state, events: all };
}

// ---------------------------------------------------------------------------
// The save

describe("the save: a run of version 12 keeps its beast as the follower", () => {
  it("the old pet is the first in the stable and follows; no pet stays none", () => {
    const s = keeper(["pet_wolf"], 3);
    const env = JSON.parse(serializeGame(s)) as { run: { version: number; state: Record<string, unknown> } };
    const { pets, activePet: _a, nest: _n, petArrivals: _w, ...rest } = env.run.state;
    void [_a, _n, _w];
    const old = (pets as Record<string, unknown>[])[0] ?? {};
    const { key: _k, sulking: _s, ...v12pet } = old;
    void [_k, _s];
    env.run = { version: 12, state: { ...rest, pet: v12pet } };
    const r = loadGame(JSON.stringify(env));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.fromVersion).toBe(12);
    expect(r.state.pets).toEqual([{ key: 1, ...v12pet, sulking: false }]);
    expect(r.state.activePet).toBe(1);
    expect(r.state.nest).toBeNull();
    expect(r.state.petArrivals).toEqual([]);
    expect(fightPetView(act(r.state, { type: "tester_start_fight", monster: DUMMY }).state, data)?.id).toBe("pet_wolf");

    env.run = { version: 12, state: { ...rest, pet: null } };
    const none = loadGame(JSON.stringify(env));
    expect(none.ok && none.state.pets).toEqual([]);
    expect(none.ok && none.state.activePet).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The stable

describe("the stable", () => {
  it("its places follow the house level, as rules.ts says", () => {
    const s = keeper([]);
    for (let level = 1; level <= STABLE.capacity.length; level++) {
      expect(stableView({ ...s, homeLevel: level }, data).capacity).toBe(STABLE.capacity[level - 1]);
    }
  });

  it("a second beast goes into the stable; the follower stays the one that fights", () => {
    const s = keeper(["pet_wolf"]);
    const r = gift(s, "pet_turtle");
    expect(ofType(r.events, "pet_stabled")).toEqual([{ type: "pet_stabled", pet: "pet_turtle", key: 2 }]);
    expect(r.state.pets.map((p) => p.id)).toEqual(["pet_wolf", "pet_turtle"]);
    expect(r.state.activePet).toBe(1);
    const v = stableView(r.state, data);
    expect(v).toMatchObject({ used: 2, follower: 1, arrivals: [] });
    expect(v.pets.map((p) => [p.id, p.following])).toEqual([["pet_wolf", true], ["pet_turtle", false]]);
  });

  it("the same kind twice is two beasts, with their own keys", () => {
    const r = gift(keeper(["pet_wolf"]), "pet_wolf");
    expect(r.state.pets.map((p) => [p.key, p.id])).toEqual([[1, "pet_wolf"], [2, "pet_wolf"]]);
  });

  it("a full stable never loses a beast silently: it waits until the player keeps it, swaps it in or lets it go", () => {
    const cap = STABLE.capacity[0] ?? 2;
    const ids = ["pet_wolf", "pet_turtle", "pet_bird", "pet_ram", "pet_tiger"].slice(0, cap);
    const full = keeper(ids);
    const r = gift(full, "pet_sand_fox");
    expect(ofType(r.events, "pet_waiting")).toEqual([{ type: "pet_waiting", pet: "pet_sand_fox", capacity: cap }]);
    expect(r.state.pets).toEqual(full.pets);
    expect(r.state.petArrivals).toEqual(["pet_sand_fox"]);
    expect(stableView(r.state, data).arrival?.keep).toMatchObject({ ok: false, reason: { code: "stable_full", capacity: cap } });
    // the rest of the game goes on while it waits
    expect(refused(r.state, { type: "sleep" })).toBeNull();
    // keep it in place of the second beast
    const swap = act(r.state, { type: "pet_arrival", keep: true, release: 2 });
    expect(ofType(swap.events, "pet_released")).toEqual([{ type: "pet_released", pet: ids[1], key: 2 }]);
    expect(ofType(swap.events, "pet_stabled")).toHaveLength(1);
    expect(swap.state.pets.map((p) => p.id)).toEqual([ids[0], "pet_sand_fox"]);
    expect(swap.state.petArrivals).toEqual([]);
    // or let it go
    const gone = act(r.state, { type: "pet_arrival", keep: false, release: null });
    expect(ofType(gone.events, "pet_let_go")).toEqual([{ type: "pet_let_go", pet: "pet_sand_fox" }]);
    expect(gone.state.pets).toEqual(full.pets);
    expect(refused(gone.state, { type: "pet_arrival", keep: false, release: null })).toEqual({ code: "no_arrival" });
    // or, with a bigger house, keep it outright
    const room = act({ ...r.state, homeLevel: 2 }, { type: "pet_arrival", keep: true, release: null });
    expect(room.state.pets.map((p) => p.id)).toEqual([...ids, "pet_sand_fox"]);
  });

  it("the follower is changed at home, and the fight takes the new one", () => {
    const s = keeper(["pet_wolf", "pet_turtle"]);
    expect(fightPetView(act(s, { type: "tester_start_fight", monster: DUMMY }).state, data)?.id).toBe("pet_wolf");
    const r = act(s, { type: "pet_follow", pet: 2 });
    expect(ofType(r.events, "pet_follows")).toEqual([{ type: "pet_follows", pet: "pet_turtle", key: 2, from: 1 }]);
    expect(r.state.activePet).toBe(2);
    const f = fight(r.state, DUMMY, 12);
    expect(ofType(f.events, "pet_act").every((e) => e.pet === "pet_turtle")).toBe(true);
    expect(ofType(f.events, "pet_act").length).toBeGreaterThan(0);
    expect(refused(r.state, { type: "pet_follow", pet: 2 })).toEqual({ code: "already_following", key: 2 });
    expect(refused(r.state, { type: "pet_follow", pet: 9 })).toEqual({ code: "unknown_beast", key: 9 });
    const away = act(s, { type: "travel", to: "market" }).state;
    expect(refused(away, { type: "pet_follow", pet: 2 })?.code).toBe("wrong_location");
  });

  it("feeding names its beast; each beast has its own daily limit", () => {
    const s = keeper(["pet_wolf", "pet_turtle"]);
    const food = data.items.find((i) => (i.kind === "material" || i.kind === "misc") && i.petFood !== undefined)?.id ?? "";
    const withFood = { ...s, bag: { ...s.bag, [food]: 4 } };
    const r = act(withFood, { type: "feed_pet", item: food, pet: 2 });
    expect(ofType(r.events, "pet_fed")[0]?.pet).toBe("pet_turtle");
    expect(r.state.pets[0]?.bond).toBe(s.pets[0]?.bond);
    expect((r.state.pets[1]?.bond ?? 0) > (s.pets[1]?.bond ?? 0)).toBe(true);
    expect(refused(withFood, { type: "feed_pet", item: food, pet: 7 })).toEqual({ code: "unknown_beast", key: 7 });
  });
});

// ---------------------------------------------------------------------------
// Selling and letting go

describe("selling and letting go", () => {
  it("the market pays by grade and level, as rules.ts says; the follower cannot be sold", () => {
    const s = act(keeper(["pet_wolf", "pet_bird", "pet_snow_leopard"], 3), { type: "travel", to: "market" }).state;
    for (const p of s.pets) {
      const grade = pet(p.id).grade;
      expect(petPrice(data, p), p.id).toBe(Math.floor(PET_SALE.base * PET_GRADES[grade].sellMult * (1 + PET_SALE.perLevel * (petLevel(p.bond) - 1))));
    }
    expect(refused(s, { type: "pet_sell", pet: 1 })).toEqual({ code: "pet_is_follower", key: 1 });
    const leopard = s.pets[2];
    if (!leopard) throw new Error("no leopard");
    const r = act(s, { type: "pet_sell", pet: 3 });
    expect(ofType(r.events, "pet_sold")).toEqual([{ type: "pet_sold", pet: "pet_snow_leopard", key: 3, price: petPrice(data, leopard) }]);
    expect(r.state.coins).toBe(s.coins + petPrice(data, leopard));
    expect(r.state.pets.map((p) => p.key)).toEqual([1, 2]);
    // a better grade fetches more at the same level
    expect(petPrice(data, { ...leopard, id: "pet_wolf" })).toBeLessThan(petPrice(data, leopard));
    const atHome = keeper(["pet_wolf", "pet_bird"]);
    expect(refused(atHome, { type: "pet_sell", pet: 2 })?.code).toBe("wrong_location");
  });

  it("letting a beast go at home frees its place; letting the follower go leaves no follower", () => {
    const s = keeper(["pet_wolf", "pet_bird"]);
    const r = act(s, { type: "pet_release", pet: 1 });
    expect(ofType(r.events, "pet_released")).toEqual([{ type: "pet_released", pet: "pet_wolf", key: 1 }]);
    expect(r.state.activePet).toBeNull();
    expect(stableView(r.state, data).room).toBe(stableView(s, data).room + 1);
    expect(fightPetView(act(r.state, { type: "tester_start_fight", monster: DUMMY }).state, data)).toBeNull();
    // a new beast after that becomes the follower
    const back = gift(r.state, "pet_turtle");
    expect(ofType(back.events, "pet_joined")).toHaveLength(1);
    expect(back.state.pets.find((p) => p.key === back.state.activePet)?.id).toBe("pet_turtle");
  });
});

// ---------------------------------------------------------------------------
// The legend

describe("the legend beast sulks when it goes hungry", () => {
  it("hungry, it will not fight; fed back to its grade's level, it fights again", () => {
    const until = PET_GRADES[LEGEND.grade].sulkUntil ?? 0;
    expect(until).toBeGreaterThan(0);
    const hungryAfter = LEGEND.care?.hungryAfterDays ?? PET.hungryAfterDays;
    let s = keeper([LEGEND.id], until);
    const sulks: StepEvent[] = [];
    for (let i = 0; i <= hungryAfter; i++) {
      const r = act(s, { type: "sleep" });
      sulks.push(...r.events);
      s = r.state;
    }
    expect(ofType(sulks, "pet_sulking")).toEqual([{ type: "pet_sulking", pet: LEGEND.id, until }]);
    expect(s.pets[0]).toMatchObject({ hungry: true, sulking: true });
    expect(petLevel(s.pets[0]?.bond ?? 0)).toBeLessThan(until);
    expect(ofType(fight(s, DUMMY, 12).events, "pet_act")).toEqual([]);
    expect(stableView(s, data).pets[0]?.fights).toBe(false);
    // fed once: no longer hungry, but still below its level: still sulking
    const liked = LEGEND.likes[0]?.item ?? "";
    let fed = act({ ...s, bag: { ...s.bag, [liked]: 20 } }, { type: "feed_pet", item: liked }).state;
    expect(fed.pets[0]).toMatchObject({ hungry: false, sulking: true });
    expect(ofType(fight(fed, DUMMY, 12).events, "pet_act")).toEqual([]);
    // fed day after day until its bond is back at the grade's level
    const over: StepEvent[] = [];
    for (let day = 0; day < 20 && fed.pets[0]?.sulking; day++) {
      fed = act(fed, { type: "sleep" }).state;
      const r = act(fed, { type: "feed_pet", item: liked });
      over.push(...r.events);
      fed = r.state;
    }
    expect(ofType(over, "pet_sulk_over")).toEqual([{ type: "pet_sulk_over", pet: LEGEND.id }]);
    expect(petLevel(fed.pets[0]?.bond ?? 0)).toBeGreaterThanOrEqual(until);
    expect(ofType(fight(fed, DUMMY, 12).events, "pet_act").length).toBeGreaterThan(0);
  });

  it("only the legend grade sulks", () => {
    for (const [grade, g] of Object.entries(PET_GRADES)) expect(g.sulkUntil !== null, grade).toBe(grade === "legend");
  });
});

// ---------------------------------------------------------------------------
// Eggs

describe("eggs", () => {
  const EGG = "egg_forest";
  const egg = data.items.find((i) => i.id === EGG);
  const hatchDays = egg?.kind === "egg" ? egg.hatchDays : 0;

  /** Lays the egg and sleeps until it hatches; returns the state and every event of the nights. */
  function hatch(seed: number) {
    let s = keeper(["pet_wolf"], 1, HOME_CITY, seed);
    s = { ...s, bag: { ...s.bag, [EGG]: 1 } };
    const laid = act(s, { type: "egg_incubate", item: EGG });
    expect(ofType(laid.events, "egg_laid")).toEqual([{ type: "egg_laid", egg: EGG, hatchDay: s.day + hatchDays }]);
    s = laid.state;
    expect(stableView(s, data).used).toBe(2); // the egg holds a place
    const nights: StepEvent[][] = [];
    for (let i = 0; i < hatchDays; i++) {
      const r = act(s, { type: "sleep" });
      nights.push(r.events);
      s = r.state;
    }
    return { state: s, nights };
  }

  it("hatches on the waking of its hatch day, not before, into one of its beasts", () => {
    const { state, nights } = hatch(11);
    for (const n of nights.slice(0, -1)) expect(ofType(n, "egg_hatched")).toEqual([]);
    const born = ofType(nights[nights.length - 1] ?? [], "egg_hatched");
    expect(born).toHaveLength(1);
    const kinds = egg?.kind === "egg" ? egg.hatches.map((h) => h.pet) : [];
    expect(kinds).toContain(born[0]?.pet);
    expect(state.nest).toBeNull();
    expect(state.pets.map((p) => p.id)).toEqual(["pet_wolf", born[0]?.pet]);
    expect(state.activePet).toBe(1);
  });

  it("the same seed hatches the same beast; seeds differ in what hatches", () => {
    const pick = (seed: number) => ofType(hatch(seed).nights.flat(), "egg_hatched")[0]?.pet;
    expect(pick(11)).toBe(pick(11));
    expect(new Set(Array.from({ length: 30 }, (_, i) => pick(100 + i))).size).toBeGreaterThan(1);
  });

  it("one egg at a time, at home, with a free place; only eggs", () => {
    const s = { ...keeper(["pet_wolf"]), bag: { [EGG]: 2, mat_beast_core_low: 1 } };
    const laid = act(s, { type: "egg_incubate", item: EGG }).state;
    expect(refused(laid, { type: "egg_incubate", item: EGG })).toEqual({ code: "nest_taken", egg: EGG });
    expect(refused(s, { type: "egg_incubate", item: "mat_beast_core_low" })).toEqual({ code: "not_an_egg", item: "mat_beast_core_low" });
    const full = { ...keeper(["pet_wolf", "pet_bird"]), bag: { [EGG]: 1 } };
    expect(refused(full, { type: "egg_incubate", item: EGG })).toEqual({ code: "stable_full", capacity: STABLE.capacity[0] });
    const away = act(s, { type: "travel", to: "market" }).state;
    expect(refused(away, { type: "egg_incubate", item: EGG })?.code).toBe("wrong_location");
  });

  it("every city's ground hides its own egg, and only there; the elites and kings drop them", () => {
    for (const it of data.items) {
      if (it.kind !== "egg") continue;
      expect(it.find, it.id).toBeDefined();
      const droppers = data.monsters.filter((m) => m.drops.some((d) => d.item === it.id));
      expect(droppers.length, it.id).toBeGreaterThan(0);
      for (const m of droppers) {
        expect(["elite", "king"], m.id).toContain(m.tier);
        expect(m.habitats.filter((h) => h.location === "forest").every((h) => h.city === it.find?.city), m.id).toBe(true);
      }
    }
    expect(new Set(data.items.flatMap((i) => (i.kind === "egg" ? [i.find?.city] : []))).size).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// The regional beasts

describe("each city meets only its own beasts", () => {
  const cityOf = (id: string) => data.monsters.find((m) => m.id === id)?.habitats.map((h) => h.city);

  it("the hunting pool of every depth of every city holds only that city's beasts, and is never empty", () => {
    for (const city of [HOME_CITY, ...CITIES]) {
      for (const slot of [0, 1, 2, 3]) {
        const s = { ...keeper([], 1, city), slot };
        for (const depth of [1, 2, 3]) {
          const pool = huntPool(s, data, depth);
          if (slot === 0) expect(pool.length, `${city} depth ${depth}`).toBeGreaterThan(0);
          for (const m of pool) expect(cityOf(m.id), `${city} ${m.id}`).toEqual([city]);
        }
      }
    }
  });

  it("the elites and the king of a city are met only there", () => {
    for (const city of CITIES) {
      const s = keeper([], 1, city);
      const open = { ...s, defeats: Object.fromEntries(data.monsters.map((m) => [m.id, 1])) };
      const met = data.monsters.filter((m) => m.spawn === "wild" && m.tier !== "normal" && inOpenForest(open, data, m)).map((m) => m.id);
      expect(met.length, city).toBe(3);
      for (const id of met) expect(cityOf(id), id).toEqual([city]);
    }
  });

  it("every city can open its next depth by its own beasts; another city's wins do not count", () => {
    for (const city of [HOME_CITY, ...CITIES]) {
      const s = keeper([], 1, city);
      expect(depthReason(s, data, 2)?.code, city).toBe("depth_locked");
      const own = (depth: number, tier: string) =>
        data.monsters.filter((m) => m.spawn === "wild" && m.tier === tier && m.habitats.some((h) => h.location === "forest" && h.city === city && h.depth === depth));
      const d1 = { ...s, defeats: Object.fromEntries(own(1, "normal").map((m) => [m.id, 1])) };
      expect(depthReason(d1, data, 2), city).toBeNull();
      const d2 = { ...d1, defeats: { ...d1.defeats, ...Object.fromEntries(own(2, "elite").map((m) => [m.id, 1])) } };
      expect(depthReason(d2, data, 3), city).toBeNull();
      // the same wins in another city open nothing there (ON-09: the city the player stands in)
      const elsewhere = [HOME_CITY, ...CITIES].find((c) => c !== city) ?? HOME_CITY;
      expect(depthReason({ ...d2, cityNow: elsewhere }, data, 2)?.code, `${city} wins in ${elsewhere}`).toBe("depth_locked");
    }
  });

  it("the home forest still asks its four distinct beasts; a city with fewer asks for all of them", () => {
    const cond = { location: "forest", depth: 1, tier: "normal" as const, distinct: 4 };
    expect(defeatNeed(cond, keeper([], 1, HOME_CITY), data)).toBe(4);
    for (const city of CITIES) expect(defeatNeed(cond, keeper([], 1, city), data), city).toBe(2);
  });

  it("every regional beast can be fought to the end without an error", () => {
    for (const m of data.monsters.filter((x) => x.habitats.some((h) => h.city !== undefined && h.city !== HOME_CITY))) {
      const city = m.habitats[0]?.city ?? HOME_CITY;
      const s = keeper(["pet_tiger"], 3, city);
      let st = act(s, { type: "tester_start_fight", monster: m.id }).state;
      for (let i = 0; i < 200 && st.fight; i++) {
        const r = step(st, data, { type: "fight", command: { kind: "skill", skill: "s_iron_palm" } });
        st = r.ok ? r.state : act(st, { type: "fight", command: { kind: "attack" } }).state;
      }
      expect(st.fight, m.id).toBeNull();
    }
  });
});
