// ON-03 sections 1 and 5 (acceptance 2): each sect's own skills, weapon, robe
// and token; the set bonus and the training room; leaving and betraying a sect,
// the stigma and its redemption. Through step() wherever an action exists.
import { describe, expect, it } from "vitest";
import {
  type Action,
  combatStats,
  departureView,
  effectiveStats,
  equipmentBonus,
  type FightCommand,
  type GameState,
  newGame,
  runFight,
  signatureView,
  type StepEvent,
  step,
  stigmaView,
  trainPointsFor,
  wornSet,
} from "../src/engine";
import { migrateRunV11toV12 } from "../src/engine/save";
import { RUN_SAVE_VERSION, loadRun, serializeRun } from "../src/engine";
import { newPetState } from "../src/engine/pet";
import { gameData } from "../src/data";
import type { GameData, PlayerSkill, SectProfile } from "../src/schema";
import { dataWith, dummy, fightWith, ofType, player, round, seqRng, withFight } from "./combat_helpers";

const data: GameData = { ...gameData, events: [] };
const world = gameData.world;
const law = world.empire.law;
const yard = data.locations.find((l) => l.sect !== undefined)!;
const BRANCH = yard.sect!;
const profile = (id: string): SectProfile => world.sects.find((s) => s.id === id)!;
const NINE = world.sects.filter((s) => s.standing === "nine");
const OUTER = world.sects.filter((s) => s.standing === "outer");
const skill = (id: string): PlayerSkill => data.skills.find((s) => s.id === id) as PlayerSkill;

function act(s: GameState, a: Action, d: GameData = data): { state: GameState; events: StepEvent[] } {
  const r = step(s, d, a);
  if (!r.ok) expect.fail(`${JSON.stringify(a)} refused: ${JSON.stringify(r.reason)}`);
  return { state: r.state, events: r.events };
}
const refused = (s: GameState, a: Action, d: GameData = data) => {
  const r = step(s, d, a);
  return r.ok ? null : r.reason;
};

/** A strong player born in `city`, at the sect yard on day 3, ready for any exam. */
function atYard(city: string, over: Partial<GameState> = {}, seed = 11): GameState {
  const s = newGame(data, { seed, protagonist: "p_male", city });
  Object.assign(s, {
    day: 3,
    location: yard.id,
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

/** Sits the exam of `sect` and fights it out. */
function sitExam(s: GameState, sect: string): { state: GameState; events: StepEvent[] } {
  const started = act(s, { type: "sect_exam", sect });
  const fought = runFight(started.state, data, undefined, 400);
  expect(fought.finished).toBe(true);
  return { state: fought.state, events: [...started.events, ...fought.events] };
}

/** A disciple of `sect` who passed its exam (so the token is given by the engine), at the yard. */
function joined(sect: string, over: Partial<GameState> = {}): GameState {
  for (let seed = 11; seed < 40; seed++) {
    const r = sitExam(atYard(profile(sect).city, over, seed), sect);
    if (r.state.sect.rank !== "none") return { ...r.state, location: yard.id };
  }
  throw new Error(`no seed passes the exam of ${sect}`);
}

/** A disciple of `sect` with its two skills known and set, `points` points, at `rank`. */
function veteran(sect: string, points = 120, rank: "outer" | "inner" = "inner"): GameState {
  const s = joined(sect);
  const sig = profile(sect).signature;
  return {
    ...s,
    contribution: points,
    sect: { ...s.sect, rank, earned: points },
    skills: [...s.skills, sig.attack, sig.guard],
    loadout: [sig.attack, sig.guard, ...s.loadout.slice(0, 2)],
  };
}

// ---------------------------------------------------------------------------

describe("the token: given on passing the exam, worn in its own slot, never taken off or sold", () => {
  it("every sect of every city gives its own token on passing, and a failed exam gives none", () => {
    for (const p of [...NINE, ...OUTER]) {
      const s = joined(p.id);
      const token = p.signature.token;
      expect(s.equipment.sectToken, p.id).toBe(token);
      expect(s.bag[token], p.id).toBe(1);
    }
    const weak = atYard(profile(NINE[0]!.id).city, { cultivatedQi: 0, stats: { body: 1, qi: 1, mind: 1, wit: 1, luck: 1 }, loadout: [null, null, null, null], equipment: { weapon: null, armor: "a_cloth_robe", accessory: null, sectToken: null, relic: null } });
    const failed = sitExam(weak, NINE[0]!.id).state;
    expect(failed.sect.rank).toBe("none");
    expect(failed.equipment.sectToken).toBeNull();
  });

  it("passing reports the token; it adds its bonus to the sect's stat", () => {
    const p = profile(NINE[0]!.id);
    const r = sitExam(atYard(p.city), p.id);
    expect(ofType(r.events, "sect_token")).toEqual([{ type: "sect_token", item: p.signature.token, given: true }]);
    const tok = data.items.find((i) => i.id === p.signature.token)!;
    expect(tok.kind).toBe("token");
    const without = { ...r.state, equipment: { ...r.state.equipment, sectToken: null } };
    for (const [stat, v] of Object.entries(tok.kind === "token" ? tok.bonus : {})) {
      expect(equipmentBonus(r.state, data)[stat as keyof ReturnType<typeof equipmentBonus>] - equipmentBonus(without, data)[stat as keyof ReturnType<typeof equipmentBonus>]).toBe(v);
    }
    // the bonus is on the sect's stat (gilded gate's fame aside: luck)
    expect(effectiveStats(r.state, data).qi).toBe(effectiveStats(without, data).qi + 1);
  });

  it("cannot be put on by hand, cannot be taken off (no slot names it), and no shop buys it", () => {
    const s = joined(NINE[0]!.id);
    const token = s.equipment.sectToken!;
    expect(refused(s, { type: "equip", item: token })).toEqual({ code: "not_equipment", item: token });
    expect(refused(s, { type: "unequip", slot: "sectToken" } as unknown as Action)?.code).toBe("invalid_action");
    const market = { ...s, location: "market" };
    expect(refused(market, { type: "sell", item: token, qty: 1 })).not.toBeNull();
    expect(data.items.find((i) => i.id === token)?.price).toBeUndefined();
  });

  it("a disciple of a save older than the token (version 11) gets it on the next new day", () => {
    const s = joined(NINE[0]!.id);
    // the run as a version 11 save stored it: no token, no stigma, no departures
    const text = JSON.parse(serializeRun(s));
    const v11 = text.state as Record<string, any>;
    delete v11.bag[s.equipment.sectToken!];
    delete v11.equipment.sectToken;
    delete v11.stigma;
    for (const k of ["past", "rejoinDay", "sealed", "redeemDay"]) delete v11.sect[k];
    const up = migrateRunV11toV12(structuredClone(v11)) as GameState;
    expect(up.equipment.sectToken).toBeNull();
    expect(up.stigma).toBe(0);
    expect(up.sect).toMatchObject({ past: [], rejoinDay: null, sealed: [], redeemDay: null });
    // through the loader, from a stored version 11 run
    text.version = 11;
    const loaded = loadRun(JSON.stringify(text));
    expect(loaded.ok && loaded.fromVersion).toBe(11);
    expect(RUN_SAVE_VERSION).toBe(15); // ON-07a the relic slot; ON-09 the city the player is in
    if (!loaded.ok) return;
    const slept = act({ ...loaded.run, legacy: s.legacy, location: "home", slot: 5 } as GameState, { type: "sleep" }).state;
    expect(slept.equipment.sectToken).toBe(profile(NINE[0]!.id).signature.token);
  });
});

describe("the sect's weapon, robe and skills: in its exchange, by standing; the whole set gives a bonus", () => {
  it("the exchange offers the two skills and two pieces of its own sect only; never the token", () => {
    for (const p of world.sects.filter((x) => x.standing !== "hidden")) {
      const s = joined(p.id);
      const ex = step(s, data, { type: "sect_exchange", offer: p.signature.token });
      expect(ex.ok).toBe(false);
      const other = world.sects.find((x) => x.id !== p.id)!;
      expect(refused({ ...s, contribution: 999 }, { type: "sect_exchange", offer: other.signature.attack })).toEqual({ code: "unknown_offer", offer: other.signature.attack });
      const sig = p.signature;
      const rich = { ...s, contribution: 999, sect: { ...s.sect, rank: "inner" as const } };
      for (const id of [sig.attack, sig.guard, sig.weapon, sig.robe]) expect(step(rich, data, { type: "sect_exchange", offer: id }).ok, `${p.id} ${id}`).toBe(true);
      // the guard and the weapon need an inner disciple
      expect(refused({ ...s, contribution: 999 }, { type: "sect_exchange", offer: sig.guard })).toEqual({ code: "rank_too_low", need: sig.offers.guard.rank, have: "outer" });
    }
  });

  it("the set bonus counts only with the sect's weapon, robe and token worn together", () => {
    const p = profile(NINE[0]!.id);
    const sig = p.signature;
    const s = joined(p.id);
    const dressed = { ...s, bag: { ...s.bag, [sig.weapon]: 1, [sig.robe]: 1 }, equipment: { ...s.equipment, weapon: sig.weapon, armor: sig.robe } };
    expect(wornSet(dressed, data)?.id).toBe(p.id);
    const half = { ...dressed, equipment: { ...dressed.equipment, armor: "a_cloth_robe" } };
    expect(wornSet(half, data)).toBeNull();
    const robe = data.items.find((i) => i.id === sig.robe)!;
    const robeBonus = robe.kind === "armor" ? robe.bonus : {};
    const all = equipmentBonus(dressed, data);
    const part = equipmentBonus(half, data);
    const cloth = data.items.find((i) => i.id === "a_cloth_robe")!;
    const clothBonus = cloth.kind === "armor" ? cloth.bonus : {};
    for (const stat of Object.keys(all) as (keyof typeof all)[]) {
      const set = sig.setBonus[stat] ?? 0;
      expect(all[stat] - part[stat], stat).toBe(set + (robeBonus[stat] ?? 0) - (clothBonus[stat] ?? 0));
    }
    expect(signatureView(dressed, data, p.id)?.setWorn).toBe(true);
    // without the token (someone else's robe and sword bought before leaving), no set
    const noToken = { ...dressed, equipment: { ...dressed.equipment, sectToken: null } };
    expect(wornSet(noToken, data)).toBeNull();
  });

  it("the training room trains the sect's stat cheaper, for its disciples only", () => {
    for (const p of world.sects.filter((x) => x.standing !== "hidden")) {
      const s = joined(p.id);
      const room = p.signature.room;
      const base = (yard.statTraining?.points as Record<string, number> | undefined)?.[room.stat] ?? 1;
      expect(trainPointsFor(s, data, yard.id, room.stat), p.id).toBe(base + room.bonus);
      const other = room.stat === "mind" ? "wit" : "mind";
      expect(trainPointsFor(s, data, yard.id, other), p.id).toBe((yard.statTraining?.points as Record<string, number> | undefined)?.[other] ?? 1);
      expect(trainPointsFor(s, data, "home", room.stat), p.id).toBe(1);
      // through the action: the points gained are the room's
      const r = act({ ...s, slot: 1 }, { type: "train_stat", stat: room.stat });
      expect(ofType(r.events, "train_points")[0]?.gained).toBe(base + room.bonus);
    }
  });

  it("the sect's view shows its pieces with a fallback picture for each; the hidden sect is not shown before it is seen", () => {
    const p = profile(NINE[0]!.id);
    const v = signatureView(joined(p.id), data, p.id)!;
    expect(v.attack.effect).toEqual({ art: p.signature.effect, fallbackArt: `ui/fx_${skill(p.signature.attack).element}.webp` });
    for (const piece of [v.attack, v.guard, v.weapon, v.robe, v.token]) {
      expect(piece.art).toMatch(/\.webp$/);
      expect(piece.fallbackArt).toMatch(/\.webp$/);
      expect(piece.fallbackArt).not.toBe(piece.art);
    }
    // the fallbacks are pictures the game already has
    expect(v.weapon.fallbackArt).toBe(p.art.weapon);
    expect(v.robe.fallbackArt).toBe(p.art.robe);
    expect(v.token.fallbackArt).toBe(p.art.token);
    expect(v.attack.fallbackArt).toBe(p.art.emblem);
    const hidden = world.sects.find((x) => x.standing === "hidden")!;
    expect(signatureView(newGame(data, { seed: 1, protagonist: "p_male" }), data, hidden.id)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The two skills of each sect, in a fight

const DUMMY = dummy({ id: "x_target", stats: { hp: 5000, atk: 30, def: 10, spd: 1 } });
const FIGHT_DATA = dataWith([DUMMY]);

/** A player who knows `id`, with a beast, in a fight against the dummy; hp at half and every status the skill clears on them. */
function inFight(id: string): GameState {
  const s0 = player({ realm: 5, stats: { body: 7, qi: 7, mind: 1, wit: 7, luck: 5 }, skills: [id] }, FIGHT_DATA);
  s0.pets = [newPetState("pet_wolf", s0.day)];
  s0.activePet = 1;
  const f = fightWith(s0, DUMMY.id, seqRng(), FIGHT_DATA).state;
  const clears = skill(id).effects.flatMap((e) => (e.kind === "clearStatus" ? e.statuses : []));
  return withFight({ ...f, hp: Math.floor(f.hp / 2) }, (fs) => {
    fs.player.statuses = clears.map((status) => ({ status, turns: 3, fresh: false, perTurn: 1 }));
  });
}

/** What one effect left behind, checked against the round's events and the state after it. */
function effectSeen(id: string, events: StepEvent[], after: GameState): string[] {
  const missing: string[] = [];
  const s = skill(id);
  if (s.mult !== null && !ofType(events, "fight_hit").some((e) => e.by === "player" && e.move === id)) missing.push("hit");
  for (const e of s.effects) {
    switch (e.kind) {
      case "mod": {
        const target = e.target === "self" ? "player" : "foe";
        if (!ofType(events, "fight_mod").some((m) => m.target === target && m.stat === e.stat && m.value === e.value)) missing.push(`mod ${e.stat}`);
        break;
      }
      case "status": {
        const target = e.target === "self" ? "player" : "foe";
        if (!ofType(events, "fight_status").some((m) => m.target === target && m.status === e.status && m.change === "added")) missing.push(`status ${e.status}`);
        break;
      }
      case "heal":
      case "lifesteal":
        if (!ofType(events, "fight_heal").some((h) => h.target === "player" && h.amount > 0)) missing.push(e.kind);
        break;
      case "clearStatus":
        for (const st of e.statuses) {
          if (!ofType(events, "fight_status").some((m) => m.target === "player" && m.status === st && m.change === "removed")) missing.push(`clear ${st}`);
        }
        break;
      case "pet":
        if (e.act === "strike" && ofType(events, "pet_hit").length === 0) missing.push("pet strike");
        if (e.act === "guard" && !(after.fight?.pet?.guard === true || ofType(events, "pet_block").length > 0)) missing.push("pet guard");
        break;
      default:
        missing.push(`unexpected ${e.kind}`);
    }
  }
  return missing;
}

/** The mechanism of a skill, as the kinds of thing it does (data), for telling two apart. */
function mechanism(id: string): string {
  const s = skill(id);
  const parts = [s.mult === null ? "no-hit" : "hit", s.ignoreDef ? "ignore-def" : "", s.interrupt ? "interrupt" : ""];
  for (const e of s.effects) {
    if (e.kind === "mod") parts.push(`${e.target}.${e.stat}${e.value > 0 ? "+" : "-"}`);
    else if (e.kind === "status") parts.push(`${e.target}.${e.status}${e.stack ? "*" : ""}`);
    else if (e.kind === "clearStatus") parts.push(`clear(${e.statuses.length})`);
    else if (e.kind === "pet") parts.push(`pet.${e.act}`);
    else parts.push(e.kind);
  }
  return parts.filter(Boolean).sort().join(" ");
}

describe("each sect's two skills work in a fight and work differently", () => {
  const sects = world.sects;

  it("thirty skills, two for each sect, all player skills with a qi cost", () => {
    const ids = sects.flatMap((p) => [p.signature.attack, p.signature.guard]);
    expect(new Set(ids).size).toBe(30);
    for (const id of ids) expect(skill(id)?.qiCost, id).toBeGreaterThan(0);
    // the attack hits, the guard does not
    for (const p of sects) {
      expect(skill(p.signature.attack).mult, p.id).not.toBeNull();
      expect(skill(p.signature.guard).mult, p.id).toBeNull();
    }
  });

  for (const p of world.sects) {
    for (const which of ["attack", "guard"] as const) {
      const id = p.signature[which];
      it(`${p.id} ${which}: every effect of ${id} happens in one round`, () => {
        const s = inFight(id);
        // 0.1: every chance above 10% succeeds (the iron peak's stun), none below
        const r = round(s, { kind: "skill", skill: id }, seqRng([], 0.1), FIGHT_DATA);
        expect(ofType(r.events, "fight_turn").some((t) => t.side === "player" && t.kind === "skill" && t.move === id)).toBe(true);
        expect(effectSeen(id, r.events, r.state), id).toEqual([]);
        expect(ofType(r.events, "fight_qi").some((q) => q.delta === -skill(id).qiCost)).toBe(true);
      });
    }
  }

  it("within a sect the attack and the guard differ; across sects no two attacks, no two guards and no two pairs are alike", () => {
    const attacks = sects.map((p) => mechanism(p.signature.attack));
    const guards = sects.map((p) => mechanism(p.signature.guard));
    for (const [i, p] of sects.entries()) expect(attacks[i], p.id).not.toBe(guards[i]);
    expect(new Set(attacks).size).toBe(sects.length);
    expect(new Set(guards).size).toBe(sects.length);
  });

  it("the attack that ignores defence hits a well-armoured foe harder than the same blow without it", () => {
    const p = sects.find((x) => skill(x.signature.attack).ignoreDef)!;
    const id = p.signature.attack;
    const armoured = dummy({ id: "x_armour", stats: { hp: 5000, atk: 1, def: 200, spd: 1 } });
    const d = dataWith([armoured]);
    const plain = structuredClone(d);
    const sk = plain.skills.find((x) => x.id === id) as PlayerSkill;
    sk.ignoreDef = false;
    const s0 = player({ realm: 5, skills: [id] }, d);
    const f = fightWith(s0, armoured.id, seqRng(), d).state;
    const hit = (dd: GameData) => ofType(round(f, { kind: "skill", skill: id }, seqRng(), dd).events, "fight_hit").find((h) => h.by === "player")!.damage;
    expect(hit(d)).toBeGreaterThan(hit(plain) * 2);
  });

  it("the interrupting attack cancels a move being gathered", () => {
    const p = sects.find((x) => skill(x.signature.attack).interrupt)!;
    const id = p.signature.attack;
    const s0 = player({ realm: 5, stats: { wit: 9 }, skills: [id] });
    const f = withFight(fightWith(s0, "h02_rival_disciple").state, (fs) => {
      fs.foe.charge = { kind: "skill", move: "take_pill", wait: 2, copied: null };
    });
    const r = round(f, { kind: "skill", skill: id });
    expect(ofType(r.events, "fight_interrupt")[0]).toMatchObject({ move: "take_pill", success: true });
  });
});

describe("the new statuses and effects (at most three statuses: frost and silence)", () => {
  const frostSkill = world.sects.map((p) => p.signature.attack).find((id) => skill(id).effects.some((e) => e.kind === "status" && e.status === "frost"))!;
  const silenceSkill = world.sects.map((p) => p.signature.attack).find((id) => skill(id).effects.some((e) => e.kind === "status" && e.status === "silence"))!;
  const stackSkill = world.sects.map((p) => p.signature.attack).find((id) => skill(id).effects.some((e) => e.kind === "status" && e.stack !== undefined))!;

  it("frost: a frozen foe acts after the player even when faster, and its clock (turns, a gathered move) stands still", () => {
    const fast = dummy({ id: "x_fast", stats: { hp: 5000, atk: 5, def: 1, spd: 99 } });
    const d = dataWith([fast]);
    const s0 = player({ realm: 5, skills: [frostSkill] }, d);
    const f = fightWith(s0, fast.id, seqRng(), d).state;
    const first = (st: GameState) => ofType(round(st, { kind: "attack" }, seqRng(), d).events, "fight_turn")[0]?.side;
    expect(first(f)).toBe("foe");
    const frozen = withFight(f, (fs) => {
      fs.foe.statuses = [{ status: "frost", turns: 2, fresh: false, perTurn: 0 }];
      fs.foe.charge = { kind: "skill", move: "charge_ram", wait: 3, copied: null };
    });
    expect(first(frozen)).toBe("player");
    const after = round(frozen, { kind: "attack" }, seqRng(), d).state;
    expect(after.fight?.foe.turn).toBe(frozen.fight?.foe.turn);
    expect(after.fight?.foe.charge?.wait).toBe(3);
    // once it thaws, the clock runs again
    const thawed = withFight(after, (fs) => {
      fs.foe.statuses = [];
    });
    const later = round(thawed, { kind: "attack" }, seqRng(), d).state;
    expect(later.fight?.foe.turn).toBe((frozen.fight?.foe.turn ?? 0) + 1);
    expect(later.fight?.foe.charge?.wait).toBe(2);
    // the skill puts it on
    const r = round(f, { kind: "skill", skill: frostSkill }, seqRng(), d);
    expect(r.state.fight?.foe.statuses.some((x) => x.status === "frost")).toBe(true);
  });

  it("silence: a silenced foe only attacks; a silenced player is refused skills and plays a plain blow if silenced mid-round", () => {
    const s0 = player({ realm: 5, skills: [silenceSkill, "s_iron_palm"] });
    const f = fightWith(s0, "h03_senior_arrogant").state;
    const plan = withFight(f, (fs) => {
      fs.foe.plan = "golden_body";
      fs.foe.statuses = [{ status: "silence", turns: 2, fresh: false, perTurn: 0 }];
    });
    const turns = ofType(round(plan, { kind: "guard" }).events, "fight_turn").filter((t) => t.side === "foe");
    expect(turns.map((t) => t.kind)).toEqual(["attack"]);
    const me = withFight(f, (fs) => {
      fs.player.statuses = [{ status: "silence", turns: 2, fresh: false, perTurn: 0 }];
    });
    expect(refused(me, { type: "fight", command: { kind: "skill", skill: "s_iron_palm" } })).toEqual({ code: "silenced" });
    expect(step(me, data, { type: "fight", command: { kind: "attack" } }).ok).toBe(true);
    // the skill puts it on
    const r = round(f, { kind: "skill", skill: silenceSkill });
    expect(r.state.fight?.foe.statuses.some((x) => x.status === "silence")).toBe(true);
  });

  it("stacking poison adds up with each use, to its cap", () => {
    const s0 = player({ realm: 5, skills: [stackSkill] }, FIGHT_DATA);
    let s = fightWith(s0, DUMMY.id, seqRng(), FIGHT_DATA).state;
    const eff = skill(stackSkill).effects.find((e) => e.kind === "status" && e.stack !== undefined);
    const per: number[] = [];
    for (let i = 0; i < 6; i++) {
      s = withFight(s, () => {});
      s.castingQi = 99;
      s = round(s, { kind: "skill", skill: stackSkill }, seqRng(), FIGHT_DATA).state;
      per.push(s.fight!.foe.statuses.find((x) => x.status === "poison")!.perTurn);
    }
    const one = per[0]!;
    const cap = eff && eff.kind === "status" ? (eff.stack ?? 1) * one : one;
    expect(per[1]).toBe(one * 2);
    expect(Math.max(...per)).toBe(cap);
    expect(per.at(-1)).toBe(cap);
  });

  it("the beast acts on the skill's word: a strike at once, or a guard over the next blow; nothing without a beast", () => {
    const fang = world.sects.find((p) => skill(p.signature.attack).effects.some((e) => e.kind === "pet"))!;
    const s0 = player({ realm: 5, skills: [fang.signature.attack, fang.signature.guard] }, FIGHT_DATA);
    const alone = fightWith(s0, DUMMY.id, seqRng(), FIGHT_DATA).state;
    expect(ofType(round(alone, { kind: "skill", skill: fang.signature.attack }, seqRng(), FIGHT_DATA).events, "pet_hit")).toHaveLength(0);
    s0.pets = [newPetState("pet_wolf", s0.day)];
    s0.activePet = 1;
    const withPet = fightWith(s0, DUMMY.id, seqRng(), FIGHT_DATA).state;
    const struck = round(withPet, { kind: "skill", skill: fang.signature.attack }, seqRng(), FIGHT_DATA);
    expect(ofType(struck.events, "pet_hit")).toHaveLength(1);
    expect(struck.state.fight?.pet?.acted).toBe(true);
    const guarded = round(withPet, { kind: "skill", skill: fang.signature.guard }, seqRng(), FIGHT_DATA);
    const block = ofType(guarded.events, "pet_block")[0];
    expect(block?.absorbed).toBeGreaterThan(0);
  });

  it("gear immunity: a robe that guards against a status keeps it off", () => {
    const robe = data.items.find((i) => i.kind === "armor" && i.id.startsWith("robe_sect_") && i.special?.immune?.includes("burn"))!;
    const burner = dummy({ id: "x_burner", stats: { hp: 5000, atk: 5, def: 1, spd: 99 }, behavior: { onHit: [{ kind: "status", target: "enemy", status: "burn", turns: 2 }] } });
    const d = dataWith([burner]);
    const statusOf = (armor: string) => {
      const s0 = player({ realm: 5, stats: { mind: 1 }, equipment: { armor } }, d);
      const r = round(fightWith(s0, burner.id, seqRng(), d).state, { kind: "attack" }, seqRng([], 0.9), d);
      return ofType(r.events, "fight_status").find((e) => e.target === "player" && e.status === "burn")?.change;
    };
    expect(statusOf("a_cloth_robe")).toBe("added");
    expect(statusOf(robe.id)).toBe("immune");
  });
});

// ---------------------------------------------------------------------------
// Leaving and betraying

describe("sect_leave: openly, no stigma, a wait, and the sect never takes the player back", () => {
  const p = NINE[0]!;

  it("loses the rank, every point, the token and the sect's skills (sealed, out of the loadout)", () => {
    const s = veteran(p.id);
    const fame = s.fame;
    const r = act(s, { type: "sect_leave" });
    const t = r.state;
    expect(t.sect).toMatchObject({ rank: "none", id: null, earned: 0, servedDay: null, rejoinDay: s.day + law.leave.waitDays });
    expect(t.sect.past).toEqual([{ id: p.id, how: "left", day: s.day }]);
    expect(t.contribution).toBe(0);
    expect(t.equipment.sectToken).toBeNull();
    expect(t.bag[p.signature.token]).toBeUndefined();
    expect(t.sect.sealed).toEqual([p.signature.attack, p.signature.guard]);
    expect(t.skills).toContain(p.signature.attack);
    expect(t.loadout).not.toContain(p.signature.attack);
    expect(t.loadout).not.toContain(p.signature.guard);
    expect(t.stigma).toBe(0);
    expect(t.fame).toBe(fame);
    expect(r.events.map((e) => e.type)).toEqual(expect.arrayContaining(["sect_left", "sect_token", "sect_rank", "loadout_set"]));
    expect(ofType(r.events, "sect_left")[0]).toEqual({ type: "sect_left", sect: p.id, how: "left", rank: "inner", points: 120, sealed: [p.signature.attack, p.signature.guard], rejoinDay: s.day + law.leave.waitDays });
    expect(ofType(r.events, "stigma")).toHaveLength(0);
  });

  it("sealed skills: refused in a fight and in the loadout", () => {
    const t = act(veteran(p.id), { type: "sect_leave" }).state;
    expect(refused(t, { type: "set_skill", slot: 0, skill: p.signature.attack })).toEqual({ code: "skill_sealed", skill: p.signature.attack });
    const f = fightWith({ ...t, loadout: [p.signature.attack, null, null, null] }, "h05_training_dummy").state;
    expect(refused(f, { type: "fight", command: { kind: "skill", skill: p.signature.attack } })).toEqual({ code: "skill_sealed", skill: p.signature.attack });
  });

  it("waits before any new exam; then another sect examines, the old one never again", () => {
    const t = act(veteran(p.id), { type: "sect_leave" }).state;
    const other = world.sects.find((x) => x.city === p.city && x.id !== p.id && x.standing !== "hidden")!;
    const wait = t.day + law.leave.waitDays;
    expect(refused(t, { type: "sect_exam", sect: other.id })).toEqual({ code: "exam_wait", day: wait });
    const later = { ...t, day: wait };
    expect(refused(later, { type: "sect_exam", sect: p.id })).toEqual({ code: "former_sect", sect: p.id });
    expect(step(later, data, { type: "sect_exam", sect: other.id }).ok).toBe(true);
    // the nine take someone who left openly
    expect(t.stigma).toBe(0);
  });

  it("only a disciple, at the yard, and not in the middle of the tournament", () => {
    const s = veteran(p.id);
    expect(refused({ ...s, location: "home" }, { type: "sect_leave" })).toEqual({ code: "wrong_location", need: yard.id });
    expect(refused(atYard(p.city), { type: "sect_leave" })).toEqual({ code: "not_disciple" });
    expect(refused({ ...s, sect: { ...s.sect, tournament: { round: 2, fighting: false } } }, { type: "sect_leave" })).toEqual({ code: "in_tournament" });
  });
});

describe("sect_betray: the stigma and everything it brings", () => {
  const from = OUTER[0]!;
  const nine = NINE.find((x) => x.city === from.city) ?? NINE[0]!;

  it("loses all a leaver loses, gains the stigma, loses fame heavily, and may sit another exam at once", () => {
    const s = veteran(from.id);
    const r = act(s, { type: "sect_betray" });
    const t = r.state;
    expect(t.sect).toMatchObject({ rank: "none", id: null, rejoinDay: null, redeemDay: s.day });
    expect(t.sect.past).toEqual([{ id: from.id, how: "betrayed", day: s.day }]);
    expect(t.contribution).toBe(0);
    expect(t.equipment.sectToken).toBeNull();
    expect(t.sect.sealed).toEqual([from.signature.attack, from.signature.guard]);
    expect(t.stigma).toBe(law.betray.stigma);
    expect(t.fame).toBe(s.fame - law.betray.fame);
    expect(ofType(r.events, "stigma")).toEqual([{ type: "stigma", delta: law.betray.stigma, total: law.betray.stigma }]);
    expect(ofType(r.events, "fame")[0]?.delta).toBe(-law.betray.fame);
    // no wait: another sect outside the nine examines at once; the old one never
    const other = world.sects.find((x) => x.city === from.city && x.id !== from.id && x.standing === "outer");
    if (other) expect(step({ ...t, coins: 999 }, data, { type: "sect_exam", sect: other.id }).ok).toBe(true);
    expect(refused(t, { type: "sect_exam", sect: from.id })).toEqual({ code: "former_sect", sect: from.id });
  });

  it("the nine refuse anyone with a stigma, in every city", () => {
    const t = act(veteran(from.id), { type: "sect_betray" }).state;
    for (const n of NINE) {
      const there = { ...t, city: n.city, origin: { ...t.origin, city: n.city } };
      expect(refused(there, { type: "sect_exam", sect: n.id }), n.id).toEqual({ code: "stigma_refused", sect: n.id, stigma: law.betray.stigma });
    }
    expect(refused({ ...t, stigma: 0 }, { type: "sect_exam", sect: nine.id })?.code).not.toBe("stigma_refused");
  });

  it("the shops sell dearer: the law's percent a point, capped; the shop view shows the same price", () => {
    const t = act(veteran(from.id), { type: "sect_betray" }).state;
    const market = { ...t, location: "market", coins: 10_000 };
    const sale = data.locations.find((l) => l.id === "market")!.shop!.sells[0]!;
    const item = data.items.find((i) => i.id === sale.item)!;
    const pct = Math.min(law.stigma.marketCap, t.stigma * law.stigma.marketPercent);
    const price = Math.ceil((item.price! * (100 + pct)) / 100);
    expect(act(market, { type: "buy", item: item.id, qty: 1 }).state.coins).toBe(10_000 - price);
    const clean = { ...market, stigma: 0 };
    expect(act(clean, { type: "buy", item: item.id, qty: 1 }).state.coins).toBe(10_000 - item.price!);
    const heavy = { ...market, stigma: 99 };
    expect(act(heavy, { type: "buy", item: item.id, qty: 1 }).state.coins).toBe(10_000 - Math.ceil((item.price! * (100 + law.stigma.marketCap)) / 100));
  });

  it("the old sect's disciples may challenge whatever the rank; the name goes on the outlaws' board", () => {
    const t = act(veteran(from.id), { type: "sect_betray" }).state;
    const v = stigmaView(t, data);
    expect(v).toMatchObject({ stigma: law.betray.stigma, outlaw: true, hunters: [from.id], betrayals: 1, floor: 0 });
    expect(stigmaView(act(veteran(from.id), { type: "sect_leave" }).state, data)).toMatchObject({ stigma: 0, outlaw: false, hunters: [] });
  });

  it("redeemed slowly: a point every redeemDays days; never to zero after a second betrayal", () => {
    let t = act(veteran(from.id), { type: "sect_betray" }).state;
    const sleepTo = (s: GameState, day: number): GameState => {
      let x = s;
      while (x.day < day) x = act({ ...x, location: "home", slot: 5 }, { type: "sleep" }).state;
      return x;
    };
    const start = t.day;
    t = sleepTo(t, start + law.stigma.redeemDays - 1);
    expect(t.stigma).toBe(law.betray.stigma);
    t = sleepTo(t, start + law.stigma.redeemDays);
    expect(t.stigma).toBe(law.betray.stigma - 1);
    t = sleepTo(t, start + law.stigma.redeemDays * law.betray.stigma);
    expect(t.stigma).toBe(0);
    expect(stigmaView(t, data).redeemDay).toBeNull();
    // twice a traitor: the stigma stops at the floor
    const twice = { ...t, stigma: 1, sect: { ...t.sect, redeemDay: t.day, past: [...t.sect.past, { id: "f_other", how: "betrayed" as const, day: t.day }] } };
    expect(stigmaView(twice, data).floor).toBe(law.stigma.floorAfterRepeat);
    const long = sleepTo(twice, twice.day + law.stigma.redeemDays * 5);
    expect(long.stigma).toBe(law.stigma.floorAfterRepeat);
  });

  it("a forged action carries no number: extra fields are ignored", () => {
    const s = veteran(from.id);
    const forged = { type: "sect_betray", stigma: -50, fame: 9999, token: "x" } as unknown as Action;
    const t = act(s, forged).state;
    expect(t.stigma).toBe(law.betray.stigma);
    expect(t.fame).toBe(s.fame - law.betray.fame);
  });
});

describe("the departure view lists every consequence, in Thai, before asking", () => {
  it("leave and betray, with the right lines filled; nothing left unfilled", () => {
    const p = OUTER[0]!;
    const s = veteran(p.id);
    const v = departureView(s, data)!;
    expect(v.sect).toBe(p.id);
    const [leave, betray] = v.options;
    expect(leave).toMatchObject({ how: "left", action: "sect_leave", verdict: { ok: true } });
    expect(betray).toMatchObject({ how: "betrayed", action: "sect_betray", verdict: { ok: true } });
    for (const line of [...leave!.lines, ...betray!.lines]) {
      expect(line).not.toMatch(/%[a-zA-Z]+%/);
      expect(line).toMatch(/[฀-๿]/);
    }
    // leave: rank, points, token, sealed, no return, wait
    expect(leave!.lines).toHaveLength(6);
    expect(leave!.lines.join(" ")).toContain(String(s.day + law.leave.waitDays));
    expect(leave!.lines.join(" ")).toContain(p.name);
    // betray adds stigma, fame, nine, market, ladder, outlaw, redeem (no floor on a first betrayal)
    expect(betray!.lines).toHaveLength(5 + 7);
    expect(betray!.lines.join(" ")).toContain(String(law.betray.fame));
    // a second betrayal adds the floor line
    const again = { ...s, sect: { ...s.sect, past: [{ id: "f_x", how: "betrayed" as const, day: 1 }] } };
    expect(departureView(again, data)!.options[1]!.lines).toHaveLength(5 + 8);
    // no sect, no view
    expect(departureView(atYard(p.city), data)).toBeNull();
  });

  it("the sect view carries it, and the stigma", () => {
    const p = OUTER[0]!;
    const s = veteran(p.id);
    const t = act(s, { type: "sect_betray" }).state;
    expect(departureView(t, data)).toBeNull();
    expect(stigmaView(t, data).stigma).toBe(law.betray.stigma);
  });
});

describe("the hidden sect keeps its rules", () => {
  it("is not examined without its flag, and leaving it keeps it seen", () => {
    const hidden = world.sects.find((x) => x.standing === "hidden")!;
    const s = atYard(hidden.city);
    expect(refused(s, { type: "sect_exam", sect: hidden.id })?.code).toBe("unknown_sect");
    const was = { ...s, sect: { ...s.sect, past: [{ id: hidden.id, how: "left" as const, day: 1 }] } };
    expect(signatureView(was, data, hidden.id)).not.toBeNull();
  });
});

describe("guard: no sect's piece or skill id in the code", () => {
  it("src/engine, src/ui and server name none of them", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const root = fileURLToPath(new URL("..", import.meta.url));
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
      });
    const ids = world.sects.flatMap((p) => [p.signature.attack, p.signature.guard, p.signature.weapon, p.signature.robe, p.signature.token]);
    for (const f of ["src/engine", "src/ui", "server"].flatMap((d) => files(join(root, d)))) {
      const text = readFileSync(f, "utf8");
      for (const id of ids) expect(text.includes(id), `${f} names ${id}`).toBe(false);
    }
  });
});

// keep the FightCommand type in use for readers of this file
export type { FightCommand };
