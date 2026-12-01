// P2-01 acceptance 2: the formulas, with the random generator pinned and the
// numbers checked exactly.
import { describe, expect, it } from "vitest";
import {
  baseDamage,
  capDodge,
  combatStats,
  critChance,
  dodgeCommandChance,
  dropChance,
  elementAdvantage,
  elementMult,
  hitDamage,
  resistChance,
  runChance,
  skillMult,
} from "../src/engine";
import { dataWith, dummy, fightWith, ofType, player, round, seqRng } from "./combat_helpers";

const d = dataWith([dummy()]);
const hits = (events: Parameters<typeof ofType>[0]) => ofType(events, "fight_hit");

describe("acceptance 2: damage", () => {
  it("base damage: max(1, atk x mult - def x 0.5), x element x variance", () => {
    expect(baseDamage(10, 1, 10)).toBe(5);
    expect(hitDamage(baseDamage(10, 1, 10), 1, { variance: 1, crit: false })).toBe(5);
    expect(hitDamage(baseDamage(20, 1.5, 4), 1, { variance: 1.1, crit: false })).toBe(31); // 28 x 1.1 = 30.8
    expect(hitDamage(baseDamage(20, 1.5, 4), 1, { variance: 0.9, crit: false })).toBe(25); // 25.2
  });

  it("never below 1, before and after every factor", () => {
    expect(baseDamage(5, 1, 40)).toBe(1);
    expect(hitDamage(1, 0.75, { variance: 0.9, crit: false }, [0.4, 0.5])).toBe(1);
  });

  it("elements: winning x1.3, losing x0.75, otherwise x1, in the five-way cycle", () => {
    const cycle = [["metal", "wood"], ["wood", "earth"], ["earth", "water"], ["water", "fire"], ["fire", "metal"]] as const;
    for (const [a, b] of cycle) {
      expect(elementMult(a, b)).toBe(1.3);
      expect(elementAdvantage(a, b)).toBe("strong");
      expect(elementMult(b, a)).toBe(0.75);
      expect(elementAdvantage(b, a)).toBe("weak");
    }
    expect(elementMult("metal", "earth")).toBe(1);
    expect(elementMult("none", "fire")).toBe(1);
    expect(elementMult("fire", "none")).toBe(1);
    expect(hitDamage(10, 1.3, { variance: 1, crit: false })).toBe(13);
    expect(hitDamage(10, 0.75, { variance: 1, crit: false })).toBe(8); // 7.5 rounds up
  });

  it("critical: 5% + mind x 0.5%, x1.5", () => {
    expect(critChance(5)).toBeCloseTo(0.075);
    expect(critChance(0)).toBeCloseTo(0.05);
    expect(hitDamage(10, 1, { variance: 1, crit: true })).toBe(15);
  });
});

describe("acceptance 2: in a real round", () => {
  it("the attack command: realm 1 (atk 10) on def 10 deals 5; the dummy (atk 30) on def 6 deals 27", () => {
    const s = fightWith(player({}, d), "x_dummy", seqRng(), d).state;
    const r = round(s, { kind: "attack" }, seqRng(), d);
    expect(hits(r.events).map((h) => [h.by, h.damage])).toEqual([["player", 5], ["foe", 27]]);
    expect(r.state.fight?.foe.hp).toBe(995);
    expect(r.state.hp).toBe(73);
  });

  it("a critical hit (draw below the crit chance) is x1.5", () => {
    const s = fightWith(player({}, d), "x_dummy", seqRng(), d).state;
    // player: variance 0.5 -> x1.0, crit draw 0.01 -> crit
    const r = round(s, { kind: "attack" }, seqRng([0.5, 0.01]), d);
    expect(hits(r.events)[0]).toMatchObject({ by: "player", damage: 8, crit: true }); // 7.5 -> 8
  });

  it("guard takes 60% off: 27 becomes 11", () => {
    const s = fightWith(player({}, d), "x_dummy", seqRng(), d).state;
    const r = round(s, { kind: "guard" }, seqRng(), d);
    expect(hits(r.events)).toEqual([expect.objectContaining({ by: "foe", damage: 11, guarded: true })]);
  });

  it("dodge: 30% + wit x 2% (40% at wit 5); a success takes nothing, a failure takes it all", () => {
    expect(dodgeCommandChance(5)).toBeCloseTo(0.4);
    expect(capDodge(0.3 + 30 * 0.02)).toBe(0.8);
    const s = fightWith(player({}, d), "x_dummy", seqRng(), d).state;
    const ok = round(s, { kind: "dodge" }, seqRng([0.39]), d);
    expect(hits(ok.events)).toEqual([]);
    expect(ofType(ok.events, "fight_miss")).toEqual([expect.objectContaining({ by: "foe", cause: "dodged" })]);
    expect(ok.state.hp).toBe(s.hp);
    const fail = round(s, { kind: "dodge" }, seqRng([0.41]), d);
    expect(hits(fail.events)[0]?.damage).toBe(27);
  });

  it("order by speed: the faster acts first, the player on a tie", () => {
    const slow = fightWith(player({}, d), "x_dummy", seqRng(), d).state;
    expect(round(slow, { kind: "attack" }, seqRng(), d).events.filter((e) => e.type === "fight_turn").map((e) => e.type === "fight_turn" && e.side)).toEqual(["player", "foe"]);
    const fastData = dataWith([dummy({ stats: { hp: 1000, atk: 30, def: 10, spd: 14 } })]);
    const fast = fightWith(player({}, fastData), "x_dummy", seqRng(), fastData).state;
    expect(round(fast, { kind: "attack" }, seqRng(), fastData).events.filter((e) => e.type === "fight_turn").map((e) => e.type === "fight_turn" && e.side)).toEqual(["foe", "player"]);
    const tieData = dataWith([dummy({ stats: { hp: 1000, atk: 30, def: 10, spd: 13 } })]);
    const tie = fightWith(player({}, tieData), "x_dummy", seqRng(), tieData).state;
    expect(round(tie, { kind: "attack" }, seqRng(), tieData).events.find((e) => e.type === "fight_turn")).toMatchObject({ side: "player" });
  });
});

describe("acceptance 2: the core stats", () => {
  it("at 5 everywhere, realm 1 is hp 100, attack 10, defence 5 plus the rough robe, speed 8 + wit", () => {
    expect(combatStats(player(), d)).toEqual({ maxHp: 100, maxCastingQi: 50, atk: 10, def: 6, spd: 13 });
  });

  it("body: +2% hp, attack and defence of the realm per point", () => {
    expect(combatStats(player({ stats: { body: 10 } }), d)).toMatchObject({ maxHp: 110, atk: 11, def: 7 });
    expect(combatStats(player({ realm: 7, stats: { body: 15 } }), d)).toMatchObject({ maxHp: 720, atk: 72, def: 41 });
  });

  it("qi: +2% to a skill's multiplier per point (never to the attack command), and the qi bar", () => {
    expect(skillMult(1.6, 5)).toBeCloseTo(1.6);
    expect(skillMult(1.6, 10)).toBeCloseTo(1.76);
    expect(combatStats(player({ stats: { qi: 10 } }), d).maxCastingQi).toBe(100);
    // in a round: s_iron_palm (x1.6) at qi 10 -> 10 x 1.76 - 5 = 12.6 -> 13
    const s = fightWith(player({ stats: { qi: 10 }, skills: ["s_iron_palm"] }, d), "x_dummy", seqRng(), d).state;
    const r = round(s, { kind: "skill", skill: "s_iron_palm" }, seqRng(), d);
    expect(hits(r.events)[0]).toMatchObject({ by: "player", damage: 13 });
    const a = round(s, { kind: "attack" }, seqRng(), d);
    expect(hits(a.events)[0]).toMatchObject({ by: "player", damage: 5 });
  });

  it("wit: speed 8 + wit, and the dodge command chance", () => {
    expect(combatStats(player({ stats: { wit: 12 } }), d).spd).toBe(20);
    expect(dodgeCommandChance(12)).toBeCloseTo(0.54);
  });

  it("mind: crit chance and the chance not to get a status (mind x 2%)", () => {
    expect(critChance(10)).toBeCloseTo(0.1);
    expect(resistChance(5)).toBeCloseTo(0.1);
    expect(resistChance(10)).toBeCloseTo(0.2);
  });

  it("luck: drop chance x (1 + 2% per point above 5), x1.25 at evening and night, at most 1", () => {
    expect(dropChance(0.6, 5, false)).toBeCloseTo(0.6);
    expect(dropChance(0.6, 10, false)).toBeCloseTo(0.66);
    expect(dropChance(0.6, 10, true)).toBeCloseTo(0.825);
    expect(dropChance(0.9, 30, true)).toBe(1);
  });

  it("running: 50% + the speed difference in points, never from a boss", () => {
    expect(runChance(13, 14)).toBeCloseTo(0.49);
    expect(runChance(20, 10)).toBeCloseTo(0.6);
    expect(runChance(90, 0)).toBe(1);
  });
});
