// P4-03: companion beasts. The data and its checks, the save, the three
// abilities and their second ones in real fights, how they sit with the old
// fight mechanisms, feeding, levels, hunger, one pet only, the new conditions
// and effect, and no content in the engine. Every pet number is read from
// pets.json, items.json or rules.ts, never written here.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import {
  type Action,
  abilityAt,
  bondFor,
  canHappen,
  COMBAT,
  combatStats,
  conditionParts,
  conditionProgress,
  evaluateCondition,
  type FightCommand,
  fightView,
  type GameState,
  loadGame,
  newGame,
  PET,
  PET_LEVELS,
  petLevel,
  petView,
  type Reason,
  replay,
  SAVE_VERSION,
  serializeGame,
  step,
  type StepEvent,
} from "../src/engine";
import { baseDamage, hitDamage } from "../src/engine/combat/formulas";
import { migrateV7toV8 } from "../src/engine/save";
import type { GameData, Pet } from "../src/schema";
import { problemsWith } from "./fixtures_data";
import { effectEvent, makeEvent, withEvents } from "./events_helpers";
import { data as eventless, start as startGame } from "./engine_helpers";
import { singleStateOf } from "./engine_helpers";

const data: GameData = eventless;
const pet = (id: string): Pet => {
  const p = data.pets.find((x) => x.id === id);
  if (!p) throw new Error(`no pet ${id}`);
  return p;
};
const byKind = (kind: Pet["ability"]["kind"]): Pet => {
  const p = data.pets.find((x) => x.ability.kind === kind);
  if (!p) throw new Error(`no ${kind} pet`);
  return p;
};
const WOLF = byKind("strike");
/** The three P4-03 beasts: no care of their own, so the P4-03 numbers hold for them as written (ON-08 added seven more). */
const P403_PETS = data.pets.filter((p) => ["pet_wolf", "pet_turtle", "pet_bird"].includes(p.id));
const TURTLE = byKind("shield");
const BIRD = byKind("kindle");
const food = (id: string) => {
  const it = data.items.find((i) => i.id === id);
  return it && (it.kind === "material" || it.kind === "misc") ? it.petFood : undefined;
};
/** Items every pet eats, from items.json. */
const COMMON_FOODS = data.items.filter((i) => (i.kind === "material" || i.kind === "misc") && i.petFood !== undefined).map((i) => i.id);
/** The food worth the fewest points. */
const CHEAPEST = COMMON_FOODS.reduce((a, b) => ((food(a) ?? 0) <= (food(b) ?? 0) ? a : b));
const monsterSkillHits = (id: string): number => {
  const k = data.skills.find((x) => x.id === id);
  return k?.owner === "monster" ? (k.hits ?? 1) : 1;
};
const DUMMY = "h05_training_dummy"; // no skills, no dodge: every pet blow lands
const RAT = "m01_rat_ironfang"; // its only skill hits twice
const PACK = "m05_wolf_silverfur"; // comes in a pack
const ELITE = "e01_alpha_silverwolf"; // an ultimate that hits three times

const STRONG = {
  realm: 7,
  stats: { body: 9, qi: 9, mind: 8, wit: 7, luck: 6 },
  skills: ["s_basic_strike", "s_iron_palm"],
  loadout: ["s_basic_strike", "s_iron_palm", null, null],
  equipment: { weapon: "w_jade_sword", armor: "a_sect_robe", accessory: null as string | null, sectToken: null as string | null, relic: null as string | null },
};

/** ON-08: the follower (the beast that fights), or null. */
const petOf = (s: GameState) => s.pets.find((p) => p.key === s.activePet) ?? null;

/** A strong player at home with `petId` at bond `level` (null: no pet), hp and qi full. */
function withPet(petId: string | null, level = 1, over: Partial<GameState> = {}, seed = 11): GameState {
  const s = startGame(seed);
  s.day = 4;
  s.realm = STRONG.realm;
  s.stats = { ...STRONG.stats };
  s.skills = [...STRONG.skills];
  s.loadout = [...STRONG.loadout];
  s.bag = { ...s.bag, w_jade_sword: 1, a_sect_robe: 1 };
  s.equipment = { ...STRONG.equipment };
  if (petId !== null) {
    s.unlocked = { ...s.unlocked, pets: [petId] };
    const bond = bondFor(level) ?? 0;
    s.pets = [{ key: 1, id: petId, bond, fedDay: s.day, grown: level >= PET.grownAt, hungry: false, sulking: false }];
    s.activePet = 1;
  }
  Object.assign(s, over);
  const max = combatStats(s, data);
  return { ...s, hp: over.hp ?? max.maxHp, castingQi: over.castingQi ?? max.maxCastingQi };
}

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

/** Starts a fight against `monster` and plays `cmds(round)` until it ends or `rounds` rounds are played. */
function fight(s0: GameState, monster: string, rounds: number, cmd: (s: GameState) => FightCommand = () => ({ kind: "guard" }), d: GameData = data) {
  let { state, events } = act(s0, { type: "tester_start_fight", monster }, d);
  const all = [...events];
  for (let i = 0; i < rounds && state.fight; i++) {
    const r = act(state, { type: "fight", command: cmd(state) }, d);
    state = r.state;
    all.push(...r.events);
  }
  return { state, events: all };
}

/** The round each pet_act came in, read from the fight_round events before it. */
function actRounds(events: readonly StepEvent[]): number[] {
  let round = 0;
  const out: number[] = [];
  for (const e of events) {
    if (e.type === "fight_round") round = e.round;
    if (e.type === "pet_act") out.push(round);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Task 1: data and schema

describe("criterion 1 / task 1: data, schema and the validator", () => {
  it("three pets, one ability mechanism each, a value for every bond level, two images", () => {
    expect(P403_PETS.map((p) => p.ability.kind).sort()).toEqual(["kindle", "shield", "strike"]);
    expect(P403_PETS.every((p) => p.care === undefined)).toBe(true);
    for (const p of data.pets) {
      expect(p.ability.levels).toHaveLength(PET_LEVELS);
      expect(p.art).toHaveLength(2);
      expect(p.likes.length).toBeGreaterThan(0);
    }
    expect(PET.levelAt).toHaveLength(PET_LEVELS);
    expect([...PET.levelAt]).toEqual([...PET.levelAt].sort((a, b) => a - b));
  });

  it("checks what a pet likes and the pets a condition names", () => {
    const at = (p: { path: string; message: string }[]) => p.map((x) => x.message).join(" | ");
    expect(at(problemsWith("pets.json", (d) => d[0].likes.push({ item: "mat_nothing" })))).toMatch(/not in items.json/);
    const nonFood = data.items.find((i) => (i.kind === "material" || i.kind === "misc") && i.petFood === undefined && !data.pets.some((p) => p.likes.some((l) => l.item === i.id)));
    expect(at(problemsWith("pets.json", (d) => d[0].likes.push({ item: nonFood?.id })))).toMatch(/has no petFood/);
    expect(at(problemsWith("pets.json", (d) => d[0].likes.push({ item: COMMON_FOODS[0], points: 5 })))).toMatch(/leave points out|likes must name each item once/);
    expect(at(problemsWith("pets.json", (d) => d[0].ability.levels.pop()))).toMatch(/one entry per bond level/);
    expect(at(problemsWith("pets.json", (d) => (d[1].ability.kind = "roar")))).not.toBe("");
    expect(at(problemsWith("realms.json", (d) => (d[1].requires = { petIs: ["pet_dragon"] })))).toMatch(/pet "pet_dragon" is not in pets.json/);
    expect(at(problemsWith("realms.json", (d) => (d[1].requires = { petLevelMin: PET_LEVELS + 1 })))).not.toBe("");
    expect(problemsWith("realms.json", (d) => (d[1].requires = { ...d[1].requires, hasPet: true, petIs: [WOLF.id], petLevelMin: 2 }))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Criterion 3: saves and replays

describe("criterion 3: saves and replays", () => {
  it("version 8; a version 7 save with pets unlocked gets the first one as its companion, fed that day", () => {
    expect(SAVE_VERSION).toBe(15); // P4-08 added the training points; A0 split the save; ON-02 the world (city, sect id); ON-03 the sect token and stigma; ON-08 the stable; ON-07a the relic slot; ON-09 the city the player is in
    const s = withPet(null);
    const { pets: _pet, activePet: _a, nest: _n, petArrivals: _w, ...v7 } = singleStateOf(s) as ReturnType<typeof singleStateOf> & { unlocked: { pets: string[] } };
    void [_pet, _a, _n, _w];
    const r = loadGame(JSON.stringify({ game: "wuxia-pwa", version: 7, state: { ...v7, unlocked: { ...v7.unlocked, pets: [BIRD.id, WOLF.id] } } }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(petOf(r.state)).toEqual({ key: 1, id: BIRD.id, bond: PET.levelAt[0], fedDay: s.day, grown: false, hungry: false, sulking: false });
    expect(r.state.pets).toHaveLength(1);
    const none = loadGame(JSON.stringify({ game: "wuxia-pwa", version: 7, state: v7 }));
    expect(none.ok && petOf(none.state)).toBeNull();
  });

  it("a version 7 save taken mid-fight loads; the fight goes on without the beast, which fights the next one", () => {
    const s = act(withPet(null), { type: "tester_start_fight", monster: DUMMY }).state;
    const { pets: _pet, activePet: _a, nest: _n, petArrivals: _w, ...v7 } = singleStateOf(s) as ReturnType<typeof singleStateOf> & { unlocked: { pets: string[] } };
    void [_pet, _a, _n, _w];
    const fightV7 = { ...(v7.fight as object) } as Record<string, unknown>;
    delete fightV7.pet;
    const migrated = migrateV7toV8({ ...v7, fight: fightV7, unlocked: { ...v7.unlocked, pets: [WOLF.id] } }) as Record<string, unknown>;
    expect((migrated.fight as { pet: unknown }).pet).toBeNull();
    const r = loadGame(JSON.stringify({ game: "wuxia-pwa", version: 7, state: { ...v7, fight: fightV7, unlocked: { ...v7.unlocked, pets: [WOLF.id] } } }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    let st = r.state;
    const evs: StepEvent[] = [];
    for (let i = 0; i < 6 && st.fight; i++) {
      const x = act(st, { type: "fight", command: { kind: "guard" } });
      st = x.state;
      evs.push(...x.events);
    }
    expect(ofType(evs, "pet_act")).toEqual([]);
  });

  it("every older version still loads (1 to 7)", () => {
    const s = withPet(null);
    const { pets: _p, activePet: _ap, nest: _n, petArrivals: _w, sect: _s, alchemyXp: _a, ...v6 } = singleStateOf(s);
    void [_p, _ap, _n, _w, _s, _a];
    for (const [version, state] of [[7, { ...v6, sect: s.sect, alchemyXp: 0 }], [6, { ...v6, alchemyXp: 0 }], [5, v6]] as const) {
      const r = loadGame(JSON.stringify({ game: "wuxia-pwa", version, state }));
      expect(r.ok, `version ${version}`).toBe(true);
      expect(r.ok && petOf(r.state)).toBeNull();
    }
  });

  it("a log with a pet gained, fed, fighting, levelling up and down through hunger replays to the same bytes", () => {
    const d = withEvents([effectEvent("t13_pet_gift_test", [{ unlock: "pet", id: TURTLE.id }])]);
    let s = newGame(d, { seed: 99, protagonist: "p_male" });
    const run = (a: Action) => {
      const r = step(s, d, a);
      if (!r.ok) expect.fail(`${JSON.stringify(a)} refused: ${JSON.stringify(r.reason)}`);
      s = r.state;
      return r.events;
    };
    run({ type: "tester_trigger_event", event: "t13_pet_gift_test" });
    run({ type: "choose", event: "t13_pet_gift_test", choice: 0 });
    run({ type: "tester_give_item", item: CHEAPEST, qty: 20 });
    run({ type: "tester_set_realm", realm: 4 });
    while (step(s, d, { type: "feed_pet", item: CHEAPEST }).ok) run({ type: "feed_pet", item: CHEAPEST });
    run({ type: "tester_start_fight", monster: DUMMY });
    for (let i = 0; i < 40 && s.fight; i++) run({ type: "fight", command: { kind: "attack" } });
    run({ type: "sleep" });
    run({ type: "feed_pet", item: CHEAPEST });
    const seen: StepEvent[] = [];
    for (let i = 0; i < 6; i++) seen.push(...run({ type: "sleep" }));
    expect(ofType(seen, "pet_hungry")).toHaveLength(1);
    expect(ofType(seen, "pet_level").length).toBeGreaterThan(0);
    const r = replay(d, s.origin, s.log);
    expect(r.ok).toBe(true);
    expect(r.ok && serializeGame(r.state)).toBe(serializeGame(s));
    const loaded = loadGame(serializeGame(s));
    expect(loaded.ok && serializeGame(loaded.state)).toBe(serializeGame(s));
  });
});

// ---------------------------------------------------------------------------
// Criterion 4: the abilities in real fights

describe("criterion 4: each ability acts in its rounds, with the data's numbers at every level", () => {
  it("acts every `everyTurns` rounds from the first, at each level", () => {
    for (const p of data.pets) {
      for (let level = 1; level <= PET_LEVELS; level++) {
        const every = abilityAt(p, level).everyTurns;
        const { events } = fight(withPet(p.id, level), DUMMY, 12);
        const played = ofType(events, "fight_round").length;
        const expected = Array.from({ length: Math.floor(played / every) }, (_, i) => (i + 1) * every);
        expect(actRounds(events), `${p.id} level ${level}`).toEqual(expected);
        expect(ofType(events, "pet_act").every((e) => e.ability === p.ability.kind && e.pet === p.id)).toBe(true);
      }
    }
  });

  it("strike: the player's attack x the level's mult against the foe's defence by the usual formula, no element, no crit", () => {
    for (let level = 1; level <= PET_LEVELS; level++) {
      const s0 = withPet(WOLF.id, level);
      // P4-06: the wolf's cadence is per level (5/5/5/4/4); play exactly up to its first strike
      const { state, events } = fight(s0, DUMMY, abilityAt(WOLF, level).everyTurns);
      const view = fightView(state, data);
      const atk = view?.player.atk ?? 0;
      const def = data.monsters.find((m) => m.id === DUMMY)?.stats.def ?? 0;
      const lv = WOLF.ability.levels[level - 1];
      const mult = lv && "mult" in lv ? lv.mult : 0;
      const p = combatStats(s0, data);
      const base = baseDamage(p.atk, mult, def);
      const lo = hitDamage(base, 1, { variance: COMBAT.varianceMin, crit: false });
      const hi = hitDamage(base, 1, { variance: COMBAT.varianceMax, crit: false });
      const hits = ofType(events, "pet_hit");
      expect(hits).toHaveLength(1);
      const dmg = hits[0]?.damage ?? 0;
      expect(dmg, `level ${level}`).toBeGreaterThanOrEqual(lo);
      expect(dmg, `level ${level}`).toBeLessThanOrEqual(hi);
      expect(Math.round(atk)).toBe(Math.round(p.atk));
      // the second ability, from its level only
      const mods = ofType(events, "fight_mod").filter((m) => m.target === "foe");
      if (level >= PET.secondAt) {
        const e = WOLF.ability.kind === "strike" ? WOLF.ability.second.effects[0] : undefined;
        expect(mods).toEqual([{ type: "fight_mod", target: "foe", stat: e && "stat" in e ? e.stat : "", value: e && "value" in e ? e.value : 0, turns: e && "turns" in e ? e.turns : 0 }]);
      } else expect(mods).toEqual([]);
    }
  });

  it("shield: takes its share of the next blow that would land, once per guard; reflects only from the second ability", () => {
    for (const level of [1, PET.secondAt - 1, PET.secondAt]) {
      let found = 0;
      for (let seed = 1; seed < 40 && found < 3; seed++) {
        const s0 = withPet(TURTLE.id, level, {}, seed);
        const { events } = fight(s0, RAT, 12);
        let guard = false;
        let hpBefore: number | null = null;
        for (const e of events) {
          if (e.type === "pet_act") guard = true;
          if (e.type === "pet_block") {
            expect(guard, "a block needs a guard first").toBe(true);
            guard = false;
            found++;
            expect(e.absorbed).toBeGreaterThan(0);
            // P4-06: reflect is a share of what the beast took, which is now only part of the blow
            const reflect = TURTLE.ability.kind === "shield" ? TURTLE.ability.second.reflect : 0;
            if (level >= PET.secondAt) expect(e.reflected).toBe(Math.max(COMBAT.minDamage, Math.round(e.absorbed * reflect)));
            else expect(e.reflected).toBe(0);
          }
          if (e.type === "fight_hit" && e.by === "foe") {
            expect(guard, "a guard is used by the first blow that lands").toBe(false);
            hpBefore = e.hp;
          }
        }
        void hpBefore;
      }
      expect(found, `level ${level}`).toBeGreaterThan(0);
    }
  });

  it("shield: a guard not used by the next cycle does not stack", () => {
    // The foe is stunned through two of the turtle's cycles; when it strikes again, one blow is taken and the next lands.
    const every = abilityAt(TURTLE, 1).everyTurns;
    let { state } = fight(withPet(TURTLE.id, 1), DUMMY, every - 1);
    const f = state.fight;
    if (!f) throw new Error("no fight");
    state = { ...state, fight: { ...f, foe: { ...f.foe, statuses: [{ status: "stun", turns: every + 1, fresh: false, perTurn: 0 }] } } };
    const evs: StepEvent[] = [];
    for (let i = 0; i < every + 3 && state.fight; i++) {
      const r = act(state, { type: "fight", command: { kind: "guard" } });
      state = r.state;
      evs.push(...r.events);
    }
    expect(ofType(evs, "pet_act")).toHaveLength(2);
    expect(ofType(evs, "pet_block")).toHaveLength(1);
    const block = evs.findIndex((e) => e.type === "pet_block");
    expect(evs.slice(block).some((e) => e.type === "fight_hit" && e.by === "foe")).toBe(true);
  });

  it("kindle: casting qi back, never above the maximum, and a burn of the level's turns; the second ability's qi from its level", () => {
    for (let level = 1; level <= PET_LEVELS; level++) {
      const s0 = withPet(BIRD.id, level);
      const first = abilityAt(BIRD, level).everyTurns; // P4-06: 6 rounds at every level now
      const max = combatStats(s0, data).maxCastingQi;
      // nearly full: capped at the maximum
      const full = fight({ ...s0, castingQi: max - 1 }, DUMMY, first);
      const qiFull = ofType(full.events, "fight_qi");
      expect(qiFull).toEqual([{ type: "fight_qi", delta: 1, castingQi: max }]);
      // empty: the whole amount
      const empty = fight({ ...s0, castingQi: 0 }, DUMMY, first);
      const a = abilityAt(BIRD, level);
      const want = a.kind === "kindle" ? a.qi : 0;
      expect(ofType(empty.events, "fight_qi").map((e) => e.delta)).toEqual([want]);
      if (level >= PET.secondAt) expect(want).toBe(BIRD.ability.kind === "kindle" ? BIRD.ability.second.qi : -1);
      else expect(want).toBe((BIRD.ability.levels[level - 1] as { qi: number }).qi);
      const burns = ofType(empty.events, "fight_status").filter((e) => e.target === "foe" && e.status === "burn" && e.change === "added");
      expect(burns.map((e) => e.turns)).toEqual([a.kind === "kindle" ? a.burnTurns : 0]);
    }
  });
});

// ---------------------------------------------------------------------------
// Criterion 5: with the old mechanisms

describe("criterion 5: the beast and the old fight mechanisms", () => {
  it("the strike is not the player's action: no interrupt, no crit, not what a mimic copies", () => {
    let checked = 0;
    for (let seed = 1; seed < 60 && checked < 5; seed++) {
      const { events, state } = fight(withPet(WOLF.id, PET_LEVELS, {}, seed), ELITE, 9);
      // every pet_hit stands alone: the next event is never an interrupt
      events.forEach((e, i) => {
        if (e.type === "pet_hit") {
          checked++;
          expect(events[i + 1]?.type).not.toBe("fight_interrupt");
        }
      });
      if (state.fight) expect(state.fight.lastSkill).toBeNull();
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("the shield takes only the first blow of a move that strikes several times", () => {
    let seen = 0;
    for (let seed = 1; seed < 200 && seen < 2; seed++) {
      const { events } = fight(withPet(TURTLE.id, 1, {}, seed), ELITE, 14, (st) => ((st.fight?.round ?? 0) % 2 === 0 ? { kind: "attack" } : { kind: "guard" }));
      events.forEach((e, i) => {
        if (e.type !== "pet_block" || e.move === null) return;
        const hits = data.monsters.flatMap((m) => m.ultimates).find((u) => u.id === e.move)?.hits ?? monsterSkillHits(e.move);
        if (hits < 2) return;
        seen++;
        const rest = events.slice(i + 1, i + hits).filter((x) => x.type === "fight_hit" && x.by === "foe" && x.move === e.move);
        expect(rest.length, `${e.move} hits ${hits}`).toBe(hits - 1);
      });
    }
    expect(seen).toBeGreaterThan(0);
  });

  /** The pets with every shield's `absorb` set to `absorb`, as a copy of the data. */
  const withAbsorb = (absorb: number): GameData => ({
    ...data,
    pets: data.pets.map((p) =>
      p.ability.kind === "shield" ? ({ ...p, ability: { ...p.ability, levels: p.ability.levels.map((l) => ({ ...l, absorb })) } } as Pet) : p,
    ),
  });
  /** How many times a monster move strikes: an ultimate's `hits`, else its skill's. */
  const hitsOf = (move: string): number => data.monsters.flatMap((m) => m.ultimates).find((u) => u.id === move)?.hits ?? monsterSkillHits(move);
  /** Events from the one after index `i` up to the next round. */
  const sameRound = (events: readonly StepEvent[], i: number): StepEvent[] => {
    const rest = events.slice(i + 1);
    const next = rest.findIndex((x) => x.type === "fight_round");
    return next < 0 ? rest : rest.slice(0, next);
  };

  it("with absorb below 1 the player takes exactly the blow minus the share the shield took (P4-06)", () => {
    const TIGER = "e03_elder_flametiger";
    let seen = 0;
    for (const level of [1, PET_LEVELS]) {
      const ability = abilityAt(TURTLE, level);
      const absorb = ability.kind === "shield" ? ability.absorb : 1;
      expect(absorb, `level ${level}`).toBeLessThan(1);
      for (let seed = 1; seed < 80; seed++) {
        const { events } = fight(withPet(TURTLE.id, level, {}, seed), TIGER, 14);
        events.forEach((e, i) => {
          if (e.type !== "pet_block" || e.move === null || hitsOf(e.move) > 1) return; // a later blow of a multi-hit move would be mistaken for the remainder
          const hit = sameRound(events, i).find((x) => x.type === "fight_hit" && x.by === "foe" && x.move === e.move);
          if (!hit || hit.type !== "fight_hit") return;
          seen++;
          // the blow was absorbed + what landed; the share is round(blow x absorb), within [minDamage, blow]
          const blow = e.absorbed + hit.damage;
          expect(e.absorbed, `level ${level} seed ${seed}`).toBe(Math.min(blow, Math.max(COMBAT.minDamage, Math.round(blow * absorb))));
          expect(hit.damage).toBeGreaterThan(0);
        });
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it("with absorb 1 the shield still takes the whole blow: nothing lands and on-hit effects do not apply", () => {
    const TIGER = "e03_elder_flametiger";
    const whole = withAbsorb(1);
    let seen = 0;
    for (let seed = 1; seed < 60 && seen < 3; seed++) {
      const { events } = fight(withPet(TURTLE.id, 1, {}, seed), TIGER, 9, () => ({ kind: "guard" }), whole);
      events.forEach((e, i) => {
        if (e.type !== "pet_block") return;
        const next = events.slice(i + 1).findIndex((x) => x.type === "fight_turn" || x.type === "fight_round" || x.type === "fight_hit");
        const between = events.slice(i + 1, next < 0 ? undefined : i + 1 + next);
        if (events[i + 1 + next]?.type === "fight_hit") return; // a later blow of the same move landed
        seen++;
        expect(between.filter((x) => x.type === "fight_status" && x.target === "player" && x.change === "added")).toEqual([]);
      });
    }
    expect(seen).toBeGreaterThan(0);
  });

  it("the turtle's absorbed share plus what lands equals what the blow would have dealt without it, at two levels (P4-06)", () => {
    for (const level of [1, PET_LEVELS]) {
      let compared = 0;
      for (let seed = 1; seed < 40 && compared < 3; seed++) {
        const withTurtle = fight(withPet(TURTLE.id, level, {}, seed), "e03_elder_flametiger", 14).events;
        const without = fight(withPet(null, level, {}, seed), "e03_elder_flametiger", 14).events;
        const k = withTurtle.findIndex((e) => e.type === "pet_block");
        if (k < 0) continue;
        const block = withTurtle[k];
        // single-hit moves only: after a multi-hit move's first blow, the next fight_hit may be its second blow
        if (block?.type !== "pet_block" || block.move === null || hitsOf(block.move) > 1) continue;
        const roundOf = (evs: readonly StepEvent[], at: number) => evs.slice(0, at + 1).filter((x) => x.type === "fight_round").length;
        const round = roundOf(withTurtle, k);
        const landed = sameRound(withTurtle, k).find((x) => x.type === "fight_hit" && x.by === "foe" && x.move === block.move);
        const firstHit = (evs: readonly StepEvent[]) => {
          const at = evs.findIndex((x, i) => x.type === "fight_hit" && x.by === "foe" && x.move === block.move && roundOf(evs, i) === round);
          const e = evs[at];
          return e?.type === "fight_hit" ? e.damage : null;
        };
        const baseline = firstHit(without);
        if (baseline === null) continue;
        compared++;
        expect(block.absorbed + (landed?.type === "fight_hit" ? landed.damage : 0), `level ${level} seed ${seed}`).toBe(baseline);
      }
      expect(compared, `level ${level}`).toBeGreaterThan(0);
    }
  });

  it("acts when the player guards, dodges or is stunned, and after a failed run", () => {
    const every = abilityAt(BIRD, 1).everyTurns; // P4-06: read from the data, not 3
    for (const cmd of [{ kind: "guard" }, { kind: "dodge" }] as FightCommand[]) {
      expect(actRounds(fight(withPet(BIRD.id), DUMMY, every, () => cmd).events)).toEqual([every]);
    }
    let { state } = fight(withPet(BIRD.id), DUMMY, every - 1);
    const f = state.fight;
    if (!f) throw new Error("no fight");
    state = { ...state, fight: { ...f, player: { ...f.player, statuses: [{ status: "stun", turns: 1, fresh: false, perTurn: 0 }] } } };
    const r = act(state, { type: "fight", command: { kind: "attack" } });
    expect(ofType(r.events, "fight_turn").some((e) => e.side === "player" && e.kind === "stunned")).toBe(true);
    expect(ofType(r.events, "pet_act")).toHaveLength(1);
  });

  it("does not act once the fight is over", () => {
    let { state } = fight(withPet(WOLF.id), DUMMY, 2);
    const f = state.fight;
    if (!f) throw new Error("no fight");
    state = { ...state, fight: { ...f, foe: { ...f.foe, hp: 1 } } };
    const r = act(state, { type: "fight", command: { kind: "attack" } });
    expect(ofType(r.events, "fight_ended")).toHaveLength(1);
    const end = r.events.findIndex((e) => e.type === "fight_ended");
    expect(r.events.slice(end).some((e) => e.type === "pet_act" || e.type === "pet_hit")).toBe(false);
  });

  it("counts rounds on when the next opponent of a pack steps in", () => {
    for (let seed = 1; seed < 30; seed++) {
      const { events } = fight(withPet(BIRD.id, 1, {}, seed), PACK, 30, () => ({ kind: "skill", skill: "s_iron_palm" }));
      if (ofType(events, "foe_entered").length === 0) continue;
      const rounds = actRounds(events);
      const every = abilityAt(BIRD, 1).everyTurns;
      expect(rounds.every((r) => r % every === 0)).toBe(true);
      expect(rounds).toEqual(rounds.map((_, i) => (i + 1) * every));
      return;
    }
    expect.fail("no pack fight reached its second opponent");
  });

  it("fights beside the player in the sect's exam (round limit) and in the tournament", () => {
    const yard = data.locations.find((l) => l.sect !== undefined);
    if (!yard?.sect) throw new Error("no sect");
    const exam = act(withPet(BIRD.id, 1, { location: yard.id, slot: 0 }), { type: "sect_exam" });
    let st = exam.state;
    const evs = [...exam.events];
    for (let i = 0; i < 10 && st.fight; i++) {
      const r = act(st, { type: "fight", command: { kind: "guard" } });
      st = r.state;
      evs.push(...r.events);
    }
    expect(ofType(evs, "fight_time_up").length + ofType(evs, "fight_ended").length).toBeGreaterThan(0);
    const limit = yard.sect.exam.body.rounds;
    const every = abilityAt(BIRD, 1).everyTurns;
    expect(actRounds(evs)).toEqual(Array.from({ length: Math.floor(limit / every) }, (_, i) => (i + 1) * every).filter((r) => r <= ofType(evs, "fight_round").length));
    expect(actRounds(evs).length).toBeGreaterThan(0);
    const disciple = withPet(WOLF.id, 1, { location: yard.id, slot: 0, sect: { ...st.sect, rank: "outer", servedDay: 4, exam: null } });
    const t = act(disciple, { type: "tournament_enter" });
    st = t.state;
    const tev = [...t.events];
    const wolfEvery = abilityAt(WOLF, 1).everyTurns; // P4-06: play until the wolf's first act
    for (let i = 0; i < wolfEvery && st.fight; i++) {
      const r = act(st, { type: "fight", command: { kind: "guard" } });
      st = r.state;
      tev.push(...r.events);
    }
    expect(ofType(tev, "tournament_started")).toHaveLength(1);
    expect(ofType(tev, "pet_act").length).toBeGreaterThan(0);
  });

  it("fights in a streak, and a won fight it acted in strengthens the bond, at most PET.winsPerDay a day", () => {
    const s0 = withPet(BIRD.id, 1, { location: "forest", slot: 1, defeats: { [RAT]: 3 } });
    const r = act(s0, { type: "hunt_streak", monster: RAT });
    const won = ofType(r.events, "fight_ended").filter((e) => e.outcome === "won").length;
    const bonds = ofType(r.events, "pet_bond").filter((e) => e.source === "fight");
    expect(bonds.reduce((t, e) => t + e.delta, 0)).toBeLessThanOrEqual(PET.winsPerDay * PET.winBond);
    // a rat dies in fewer rounds than the beast waits: no act, no bond
    const acted = ofType(r.events, "pet_act").length;
    if (acted === 0) expect(bonds).toEqual([]);
    expect(won).toBeGreaterThan(0);
    // a long fight it acts in gives the bond, up to the day's limit
    let s = withPet(WOLF.id);
    let total = 0;
    for (let i = 0; i < PET.winsPerDay + 2; i++) {
      const f = fight(s, DUMMY, 60, (st) => ((st.fight?.round ?? 0) <= 3 ? { kind: "guard" } : { kind: "attack" }));
      s = f.state;
      expect(ofType(f.events, "fight_ended")[0]?.outcome).toBe("won");
      total += ofType(f.events, "pet_bond").reduce((t, e) => t + e.delta, 0);
      s = { ...s, hp: combatStats(s, data).maxHp, castingQi: combatStats(s, data).maxCastingQi };
    }
    expect(total).toBe(PET.winsPerDay * PET.winBond);
  });

  it("the fight view shows the beast, its form, the rounds until it acts, and its hunger", () => {
    const s = act(withPet(WOLF.id, PET.grownAt), { type: "tester_start_fight", monster: DUMMY }).state;
    const v = fightView(s, data)?.pet;
    const every = abilityAt(WOLF, PET.grownAt).everyTurns;
    expect(v).toMatchObject({ id: WOLF.id, art: WOLF.art[1], level: PET.grownAt, hungry: false, inFight: true, nextRound: every, roundsLeft: every - 1 });
    const hungry = act(withPet(WOLF.id, 1, {}), { type: "tester_start_fight", monster: DUMMY }).state;
    const hv = fightView({ ...hungry, pets: hungry.pets.map((p) => ({ ...p, hungry: true })), fight: hungry.fight ? { ...hungry.fight, pet: null } : null }, data)?.pet;
    expect(hv).toMatchObject({ hungry: true, inFight: false, nextRound: null, roundsLeft: null });
    expect(fightView(act(withPet(null), { type: "tester_start_fight", monster: DUMMY }).state, data)?.pet).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Criterion 6: feeding

describe("criterion 6: feeding", () => {
  const liked = (p: Pet, item: string) => p.likes.find((l) => l.item === item);

  it("every food is worth its points to every pet, a liked one more, an own-points like its own", () => {
    for (const p of P403_PETS) {
      for (const item of COMMON_FOODS) {
        const base = food(item) ?? 0;
        const want = liked(p, item) ? base + Math.floor(base * PET.likedBonus) : base;
        const s = withPet(p.id, 1, { bag: { [item]: 1 } });
        const r = act(s, { type: "feed_pet", item });
        expect(ofType(r.events, "pet_fed")[0], `${p.id} ${item}`).toMatchObject({ points: want, liked: Boolean(liked(p, item)), counted: Math.min(want, PET.feedPerDay) });
        expect(r.state.bag[item]).toBeUndefined();
      }
      for (const l of p.likes.filter((x) => x.points !== undefined)) {
        const s = withPet(p.id, 1, { bag: { [l.item]: 1 } });
        expect(ofType(act(s, { type: "feed_pet", item: l.item }).events, "pet_fed")[0]).toMatchObject({ points: l.points, liked: true });
        for (const other of data.pets.filter((o) => o.id !== p.id && !liked(o, l.item))) {
          expect(refused(withPet(other.id, 1, { bag: { [l.item]: 1 } }), { type: "feed_pet", item: l.item })).toEqual({ code: "pet_wont_eat", pet: other.id, item: l.item });
        }
      }
    }
  });

  it("the day's limit stops feeding before food is lost; a new day gives it back", () => {
    const item = COMMON_FOODS.reduce((a, b) => ((food(a) ?? 0) <= (food(b) ?? 0) ? a : b));
    const pts = food(item) ?? 1;
    let s = withPet(TURTLE.id, 1, { bag: { [item]: 50 } });
    let counted = 0;
    while (step(s, data, { type: "feed_pet", item }).ok) {
      const r = act(s, { type: "feed_pet", item });
      counted += ofType(r.events, "pet_fed")[0]?.counted ?? 0;
      s = r.state;
    }
    expect(counted).toBe(PET.feedPerDay);
    expect(refused(s, { type: "feed_pet", item })).toEqual({ code: "pet_feed_limit", limit: PET.feedPerDay });
    expect(s.bag[item]).toBe(50 - Math.ceil(PET.feedPerDay / pts));
    s = act(s, { type: "sleep" }).state;
    expect(step(s, data, { type: "feed_pet", item }).ok).toBe(true);
  });

  it("each reason not to feed has its own code", () => {
    const item = COMMON_FOODS[0] ?? "";
    expect(refused(withPet(null, 1, { bag: { [item]: 1 } }), { type: "feed_pet", item })).toEqual({ code: "no_pet" });
    expect(refused(withPet(WOLF.id), { type: "feed_pet", item: "it_nothing" })).toEqual({ code: "unknown_item", item: "it_nothing" });
    expect(refused(withPet(WOLF.id), { type: "feed_pet", item: "w_jade_sword" })).toEqual({ code: "pet_wont_eat", pet: WOLF.id, item: "w_jade_sword" });
    expect(refused(withPet(WOLF.id, 1, { bag: {} }), { type: "feed_pet", item })).toEqual({ code: "not_enough_items", item, need: 1, have: 0 });
    expect(refused(withPet(WOLF.id, 1, { bag: { [item]: 1 }, daily: { pet_feed_1: PET.feedPerDay } }), { type: "feed_pet", item })).toEqual({ code: "pet_feed_limit", limit: PET.feedPerDay });
  });

  it("the pet page lists what it eats, the points, the liked mark, the gain and today's limit", () => {
    const item = WOLF.likes[0]?.item ?? "";
    const v = petView(withPet(WOLF.id, 1, { bag: { [item]: 2 } }), data);
    const row = v?.foods.find((f) => f.item === item);
    expect(row).toMatchObject({ have: 2, liked: true, verdict: { ok: true } });
    expect(row?.gain).toBe(Math.min(row?.points ?? 0, PET.feedPerDay));
    expect(v).toMatchObject({ level: 1, maxLevel: PET_LEVELS, feedLeft: PET.feedPerDay, feedLimit: PET.feedPerDay, hungry: false, art: WOLF.art[0] });
    expect(v?.hungryIn).toBe(PET.hungryAfterDays + 1);
    expect(petView(withPet(null), data)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Criteria 7 and 8: levels and hunger

describe("criterion 7: levels", () => {
  it("each level at its points; the grown form at PET.grownAt stays when the level drops; the top is PET_LEVELS", () => {
    for (let level = 1; level <= PET_LEVELS; level++) {
      const at = bondFor(level) ?? 0;
      expect(petLevel(at)).toBe(level);
      if (at > 0) expect(petLevel(at - 1)).toBe(level - 1);
    }
    const ev = effectEvent("t13_bond_test", [{ petBond: (bondFor(PET.grownAt) ?? 0) + 1000 }]);
    const down = effectEvent("t13_bond_down_test", [{ petBond: -1000 }]);
    const d = withEvents([ev, down]);
    let s = withPet(BIRD.id);
    const up = act(act(s, { type: "tester_trigger_event", event: ev.id }, d).state, { type: "choose", event: ev.id, choice: 0 }, d);
    s = up.state;
    expect(petOf(s)?.bond).toBe(PET.levelAt[PET.levelAt.length - 1]);
    expect(petLevel(petOf(s)?.bond ?? 0)).toBe(PET_LEVELS);
    expect(ofType(up.events, "pet_grown")).toHaveLength(1);
    expect(ofType(up.events, "pet_level")).toEqual([{ type: "pet_level", pet: BIRD.id, level: PET_LEVELS, from: 1 }]);
    const dn = act(act(s, { type: "tester_trigger_event", event: down.id }, d).state, { type: "choose", event: down.id, choice: 0 }, d);
    expect(petOf(dn.state)).toMatchObject({ bond: PET.levelAt[0], grown: true });
    expect(petView(dn.state, data)?.art).toBe(BIRD.art[1]);
  });
});

describe("criterion 8: hunger", () => {
  it("unfed for PET.hungryAfterDays whole days it wakes hungry, loses bond each day, sits fights out; fed, it fights again", () => {
    let s = withPet(WOLF.id, 3);
    for (let i = 0; i < PET.hungryAfterDays; i++) {
      const night = act(s, { type: "sleep" });
      expect(ofType(night.events, "pet_hungry")).toEqual([]);
      s = night.state;
    }
    expect(petOf(s)?.hungry).toBe(false);
    const turn = act(s, { type: "sleep" });
    s = turn.state;
    expect(ofType(turn.events, "pet_hungry")).toEqual([{ type: "pet_hungry", pet: WOLF.id, days: PET.hungryAfterDays }]);
    expect(ofType(turn.events, "pet_bond")).toEqual([
      { type: "pet_bond", pet: WOLF.id, delta: -PET.hungerLoss, bond: (bondFor(3) ?? 0) - PET.hungerLoss, level: 2, source: "hunger" },
    ]);
    expect(ofType(turn.events, "pet_level")).toEqual([{ type: "pet_level", pet: WOLF.id, level: 2, from: 3 }]);
    const again = act(s, { type: "sleep" });
    s = again.state;
    expect(ofType(again.events, "pet_bond")[0]?.delta).toBe(-PET.hungerLoss);
    expect(ofType(again.events, "pet_hungry")).toEqual([]);
    expect(actRounds(fight(s, DUMMY, 6).events)).toEqual([]);
    const item = COMMON_FOODS[0] ?? "";
    const fed = act({ ...s, bag: { ...s.bag, [item]: 1 } }, { type: "feed_pet", item });
    expect(ofType(fed.events, "pet_sated")).toEqual([{ type: "pet_sated", pet: WOLF.id }]);
    expect(actRounds(fight(fed.state, DUMMY, 6).events).length).toBeGreaterThan(0);
    // never below level 1's points
    let low = withPet(WOLF.id, 1);
    for (let i = 0; i < PET.hungryAfterDays + 3; i++) low = act(low, { type: "sleep" }).state;
    expect(petOf(low)?.bond).toBe(PET.levelAt[0]);
  });
});

// ---------------------------------------------------------------------------
// Criterion 9: a second beast (ON-08: the stable keeps it), and the real fire chick event

describe("criterion 9: a second beast goes to the stable, and the real event", () => {
  it("a second beast joins the stable; the follower stays the one that fights", () => {
    const d = withEvents([effectEvent("t13_second_pet_test", [{ unlock: "pet", id: WOLF.id }])]);
    const s = withPet(BIRD.id);
    const r = act(act(s, { type: "tester_trigger_event", event: "t13_second_pet_test" }, d).state, { type: "choose", event: "t13_second_pet_test", choice: 0 }, d);
    expect(ofType(r.events, "pet_stabled")).toEqual([{ type: "pet_stabled", pet: WOLF.id, key: 2 }]);
    expect(petOf(r.state)).toEqual(petOf(s));
    expect(r.state.pets.map((p) => p.id)).toEqual([BIRD.id, WOLF.id]);
    expect(r.state.unlocked.pets).toEqual([BIRD.id, WOLF.id]);
  });

  it("t13_fire_chick_night from the data file gives the bird, which acts in the next fight", () => {
    const ev = gameData.events.find((e) => e.id === "t13_fire_chick_night");
    if (!ev) throw new Error("no fire chick event");
    const choice = ev.choices.findIndex((c) => ("result" in c ? c.result.effects : []).some((e) => "unlock" in e && e.unlock === "pet"));
    let s = newGame(gameData, { seed: 5, protagonist: "p_female" });
    const run = (a: Action) => {
      const r = step(s, gameData, a);
      if (!r.ok) expect.fail(`${JSON.stringify(a)} refused: ${JSON.stringify(r.reason)}`);
      s = r.state;
      return r.events;
    };
    run({ type: "tester_trigger_event", event: ev.id });
    const got = run({ type: "choose", event: ev.id, choice });
    const petId = petOf(s)?.id ?? "";
    expect(ofType(got, "pet_joined")).toEqual([{ type: "pet_joined", pet: petId }]);
    expect(s.unlocked.pets).toEqual([petId]);
    run({ type: "tester_set_realm", realm: 3 });
    run({ type: "tester_start_fight", monster: DUMMY });
    const evs: StepEvent[] = [];
    const every = abilityAt(pet(petId), 1).everyTurns; // P4-06: read from the data, not 3
    for (let i = 0; i < every && s.fight; i++) evs.push(...run({ type: "fight", command: { kind: "guard" } }));
    expect(ofType(evs, "pet_act")).toEqual([{ type: "pet_act", pet: petId, ability: pet(petId).ability.kind, round: every }]);
  });
});

// ---------------------------------------------------------------------------
// Criterion 10: conditions and the effect

describe("criterion 10: the new conditions and effect", () => {
  it("hasPet, petIs and petLevelMin hold for exactly the right states, with progress like the others", () => {
    const none = withPet(null);
    const wolf3 = withPet(WOLF.id, 3);
    expect(evaluateCondition({ hasPet: true }, none, data)).toBe(false);
    expect(evaluateCondition({ hasPet: false }, none, data)).toBe(true);
    expect(evaluateCondition({ hasPet: true }, wolf3, data)).toBe(true);
    expect(evaluateCondition({ petIs: [WOLF.id] }, wolf3, data)).toBe(true);
    expect(evaluateCondition({ petIs: [BIRD.id, TURTLE.id] }, wolf3, data)).toBe(false);
    expect(evaluateCondition({ petIs: [WOLF.id] }, none, data)).toBe(false);
    expect(evaluateCondition({ petLevelMin: 3 }, wolf3, data)).toBe(true);
    expect(evaluateCondition({ petLevelMin: 4 }, wolf3, data)).toBe(false);
    expect(evaluateCondition({ petLevelMin: 1 }, none, data)).toBe(false);
    expect(conditionProgress({ petLevelMin: 4 }, wolf3, data)).toEqual([
      { kind: "petLevelMin", pet: WOLF.id, level: 3, needLevel: 4, have: bondFor(3), need: bondFor(4) },
    ]);
    expect(conditionParts({ hasPet: true, petIs: [WOLF.id] }, wolf3, data).every((p) => p.met)).toBe(true);
  });

  it("gate an event and a choice", () => {
    const ev = makeEvent("t13_pet_gate_test", {
      when: { petIs: [TURTLE.id], petLevelMin: 2 },
      choices: [
        { label: "ทางแรก", result: { text: "ผลแรกของการทดสอบ", effects: [] } },
        { label: "ทางที่สอง", result: { text: "ผลที่สองของการทดสอบ", effects: [] } },
        { label: "ทางของคนมีสัตว์", requires: { hasPet: true }, result: { text: "ผลของคนมีสัตว์", effects: [{ petBond: 2 }] } },
      ] as never,
    });
    const d = withEvents([ev]);
    expect(canHappen(withPet(TURTLE.id, 2), d, ev, null)).toBe(true);
    expect(canHappen(withPet(TURTLE.id, 1), d, ev, null)).toBe(false);
    expect(canHappen(withPet(WOLF.id, 5), d, ev, null)).toBe(false);
    expect(canHappen(withPet(null), d, ev, null)).toBe(false);
    const s = act(withPet(TURTLE.id, 2), { type: "tester_trigger_event", event: ev.id }, d).state;
    const r = act(s, { type: "choose", event: ev.id, choice: 2 }, d);
    expect(ofType(r.events, "pet_bond")).toEqual([{ type: "pet_bond", pet: TURTLE.id, delta: 2, bond: (bondFor(2) ?? 0) + 2, level: 2, source: "event" }]);
    const noPet = act(withPet(null), { type: "tester_trigger_event", event: ev.id }, d).state;
    expect(refused(noPet, { type: "choose", event: ev.id, choice: 2 }, d)).toEqual({ code: "choice_hidden", event: ev.id, choice: 2 });
  });

  it("petBond without a pet does nothing; the validator checks the values", () => {
    const d = withEvents([effectEvent("t13_bond_nopet_test", [{ petBond: 5 }])]);
    const s = act(withPet(null), { type: "tester_trigger_event", event: "t13_bond_nopet_test" }, d).state;
    const r = act(s, { type: "choose", event: "t13_bond_nopet_test", choice: 0 }, d);
    expect(ofType(r.events, "pet_bond")).toEqual([]);
    expect(petOf(r.state)).toBeNull();
    expect(problemsWith("realms.json", (x) => (x[1].requires = { petLevelMin: 0 })).length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Criterion 11: no content in the engine

describe("criterion 11: no pet, liked item or ability value in src/engine/", () => {
  const dir = fileURLToPath(new URL("../src/engine", import.meta.url));
  const list = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(join(d, e.name)) : /\.ts$/.test(e.name) ? [join(d, e.name)] : []));
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  const sources = list(dir).map((f) => [f, strip(readFileSync(f, "utf8"))] as const);

  it("names no pet or liked item, and the pet code has no number but 0 and 1", () => {
    const ids = [...data.pets.map((p) => p.id), ...data.pets.flatMap((p) => p.likes.map((l) => l.item))];
    for (const [file, text] of sources) for (const id of ids) expect(new RegExp(`\\b${id}\\b`).test(text), `${file} names ${id}`).toBe(false);
    for (const [file, text] of sources.filter(([f]) => /[\\/]pet(View)?\.ts$/.test(f))) {
      const code = text.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');
      const found = [...code.matchAll(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g)].map((m) => m[0]).filter((n) => n !== "0" && n !== "1");
      expect(found, file).toEqual([]);
    }
  });
});
