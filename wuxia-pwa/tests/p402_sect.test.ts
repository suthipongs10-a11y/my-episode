// P4-02: the branch sect, its points, the exchange, the training room, the
// burden, the tournament, fights with rules of their own, saves, the new
// conditions, and the way through the chapter without the sect. Numbers are
// read from the data (the sect yard's `sect` table) and from rules.ts, never
// written here; no opponent's stats are pinned.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type Action,
  canDo,
  canHappen,
  combatStats,
  conditionParts,
  conditionProgress,
  createRng,
  evaluateCondition,
  examChance,
  type FightCommand,
  fightView,
  type GameState,
  loadGame,
  newGame,
  type Reason,
  replay,
  runFight,
  SAVE_VERSION,
  SECT,
  type SectRank,
  sectView,
  serializeGame,
  step,
  type StepEvent,
  type TournamentResult,
} from "../src/engine";
import { migrateV6toV7 } from "../src/engine/save";
import type { Condition, GameData, Monster, Sect } from "../src/schema";
import { SECT_RANKS, TOURNAMENT_RESULTS, validateData } from "../src/schema";
import { problemsWith, realData } from "./fixtures_data";
import { makeEvent, withEvents } from "./events_helpers";
import { data as eventless, start as startGame } from "./engine_helpers";
import { singleStateOf } from "./engine_helpers";

const data: GameData = eventless;
const yard = data.locations.find((l) => l.sect !== undefined);
if (!yard?.sect) throw new Error("no sect in locations.json");
const PLACE = yard.id;
const SECT_DATA: Sect = yard.sect;
const EXAM = SECT_DATA.exam;
const TOURNEY = SECT_DATA.tournament;
const monster = (id: string): Monster => {
  const m = data.monsters.find((x) => x.id === id);
  if (!m) throw new Error(`no monster ${id}`);
  return m;
};

const STRONG = {
  realm: 7,
  stats: { body: 8, qi: 9, mind: 8, wit: 7, luck: 6 },
  skills: ["s_basic_strike", "s_iron_palm", "s_flame_fist", "s_lion_roar", "s_qi_needle"],
  loadout: ["s_iron_palm", "s_flame_fist", "s_lion_roar", "s_qi_needle"],
  equipment: { weapon: "w_jade_sword", armor: "a_sect_robe", accessory: null as string | null, sectToken: null as string | null, relic: null as string | null },
};

/** A player at the sect yard, hp and casting qi full; `over` applied last. */
function atYard(over: Partial<GameState> = {}, strong = false, seed = 7): GameState {
  const s = startGame(seed);
  s.day = 3;
  s.location = PLACE;
  s.realm = 3;
  if (strong) {
    s.realm = STRONG.realm;
    s.stats = { ...STRONG.stats };
    s.skills = [...STRONG.skills];
    s.loadout = [...STRONG.loadout];
    s.bag = { ...s.bag, w_jade_sword: 1, a_sect_robe: 1 };
    s.equipment = { ...STRONG.equipment };
  }
  Object.assign(s, over);
  const max = combatStats(s, data);
  return { ...s, hp: over.hp ?? max.maxHp, castingQi: over.castingQi ?? max.maxCastingQi };
}

/** A disciple of `rank` at the yard with `points`. */
function disciple(rank: SectRank = "outer", points = 0, over: Partial<GameState> = {}, strong = false): GameState {
  const s = atYard(over, strong);
  return { ...s, contribution: points, sect: { ...s.sect, rank, servedDay: s.day, ...(over.sect ?? {}) } };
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
const ofType = <T extends StepEvent["type"]>(events: StepEvent[], type: T) =>
  events.filter((e): e is Extract<StepEvent, { type: T }> => e.type === type);

const guard = (): FightCommand => ({ kind: "guard" });

/** An rng state whose first int(0, 99) is below `chance` (pass) or not (fail). */
function rngFor(pass: boolean, chance: number): number {
  for (let seed = 1; seed < 100000; seed++) {
    if (createRng(seed).int(0, 99) < chance === pass) return seed;
  }
  throw new Error("no seed");
}

// ---------------------------------------------------------------------------
// Criterion 4: the exam

describe("criterion 4: the entrance exam", () => {
  /** Takes the exam with the qi and wit stages as asked and the body stage won or timed out. */
  function exam(qi: boolean, wit: boolean, body: boolean) {
    const base = atYard({ cultivatedQi: qi ? EXAM.qi.cultivatedQi : EXAM.qi.cultivatedQi - 1, coins: 77 }, body);
    const chance = examChance(base, data, SECT_DATA);
    const s0 = { ...base, rng: rngFor(wit, chance) };
    const started = act(s0, { type: "sect_exam" });
    expect(started.state.fight?.foe.id).toBe(EXAM.body.monster);
    expect(started.state.fight?.roundLimit).toBe(EXAM.body.rounds);
    expect(started.state.slot - s0.slot).toBe(SECT.examSlots);
    const stages = ofType(started.events, "sect_exam_stage");
    expect(stages.map((e) => [e.stage, e.passed])).toEqual([
      ["qi", qi],
      ["wit", wit],
    ]);
    expect(stages[1]?.chance).toBe(chance);
    expect(sectView(s0, data)?.exam.wit?.chance).toBe(chance);
    const fought = runFight(started.state, data, body ? undefined : guard, 400);
    expect(fought.finished).toBe(true);
    return { before: s0, after: fought.state, events: [...started.events, ...fought.events] };
  }

  const combos: [boolean, boolean, boolean][] = [];
  for (const a of [true, false]) for (const b of [true, false]) for (const c of [true, false]) combos.push([a, b, c]);

  it.each(combos)("qi %s, wit %s, body %s: passes only with two stages or more", (qi, wit, body) => {
    const { before, after, events } = exam(qi, wit, body);
    const passed = [qi, wit, body].filter(Boolean).length >= SECT.examPass;
    const ended = ofType(events, "sect_exam_ended")[0];
    expect(ended).toMatchObject({ passed, qi, wit, body });
    expect(after.sect.rank).toBe(passed ? "outer" : "none");
    // never carried home, never a coin lost, the day not ended by it
    expect(ofType(events, "carried_home")).toHaveLength(0);
    expect(after.coins).toBe(before.coins);
    expect(after.location).toBe(PLACE);
    expect(after.slot).toBe(before.slot + SECT.examSlots);
    if (!body) {
      expect(ofType(events, "fight_time_up")[0]?.rounds).toBe(EXAM.body.rounds);
      expect(ofType(events, "fight_ended")[0]?.outcome).toBe("time_up");
    }
    if (passed) {
      expect(after.skills).toContain(EXAM.reward.skill);
      const fame = EXAM.reward.fame + (qi && wit && body ? EXAM.reward.perfectFame : 0);
      expect(after.fame).toBe(before.fame + fame);
      expect(refused(after, { type: "sect_exam" })).toEqual({ code: "already_disciple", rank: "outer" });
    } else {
      if (!before.skills.includes(EXAM.reward.skill)) expect(after.skills).not.toContain(EXAM.reward.skill);
      expect(ended?.retryDay).toBe(before.day + SECT.examRetryDays);
    }
  });

  it("the body stage ends as not passed when hp would run out: no one is carried home, nothing is lost", () => {
    const hard = data.monsters.map((m) => (m.id === EXAM.body.monster ? { ...m, stats: { ...m.stats, atk: m.stats.atk * 50 } } : m));
    const d = { ...data, monsters: hard };
    const s0 = atYard({ coins: 90, bag: { a_cloth_robe: 1, mat_beast_core_low: 2 }, outing: { mat_beast_core_low: 2 } });
    const started = act(s0, { type: "sect_exam" }, d);
    const done = runFight(started.state, d, guard, 50);
    const out = done.state;
    expect(ofType(done.events, "fight_ended")[0]?.outcome).toBe("lost");
    expect(ofType(done.events, "fight_spared")[0]).toEqual({ type: "fight_spared", hp: out.hp });
    expect(ofType(done.events, "carried_home")).toHaveLength(0);
    expect(out.hp).toBeGreaterThan(0);
    expect(out.coins).toBe(90);
    expect(out.bag.mat_beast_core_low).toBe(2);
    expect(out.location).toBe(PLACE);
    expect(out.slot).toBe(s0.slot + SECT.examSlots);
    expect(ofType(done.events, "sect_exam_stage").at(-1)).toMatchObject({ stage: "body", passed: false });
  });

  it("a failed exam waits its days; then it can be taken again, without limit", () => {
    const failed = exam(false, false, false).after;
    const wait = failed.day + SECT.examRetryDays;
    expect(refused(failed, { type: "sect_exam" })).toEqual({ code: "exam_wait", day: wait });
    expect(sectView(failed, data)?.exam.retryDay).toBe(wait);
    const early = { ...failed, day: wait - 1, slot: 0 };
    expect(refused(early, { type: "sect_exam" })).toEqual({ code: "exam_wait", day: wait });
    expect(canDo({ ...failed, day: wait, slot: 0 }, data, { type: "sect_exam" })).toEqual({ ok: true });
  });

  it("is done at the sect yard, in two slots", () => {
    expect(refused({ ...atYard(), location: "home" }, { type: "sect_exam" })).toEqual({ code: "wrong_location", need: PLACE });
    expect(refused({ ...atYard(), slot: 5 }, { type: "sect_exam" })).toEqual({ code: "day_over" });
  });
});

// ---------------------------------------------------------------------------
// Criterion 5: points and the exchange

describe("criterion 5: points and the exchange", () => {
  it("each offering gives its points; other items are refused; points are counted as earned", () => {
    for (const o of SECT_DATA.offerings) {
      const s = disciple("outer", 0, { bag: { a_cloth_robe: 1, [o.item]: 3 } });
      const r = act(s, { type: "sect_offer", item: o.item, qty: 3 });
      expect(r.state.contribution).toBe(o.points * 3);
      expect(r.state.sect.earned).toBe(o.points * 3);
      expect(r.state.bag[o.item]).toBeUndefined();
      expect(r.state.slot).toBe(s.slot);
      expect(refused(s, { type: "sect_offer", item: o.item, qty: 4 })).toEqual({ code: "not_enough_items", item: o.item, need: 4, have: 3 });
    }
    expect(refused(disciple("outer", 0, { bag: { a_cloth_robe: 1, mat_iron_fang: 2 } }), { type: "sect_offer", item: "mat_iron_fang", qty: 1 })).toEqual({
      code: "not_offering",
      item: "mat_iron_fang",
    });
  });

  it("the duty: its points for a slot, once a day; again the next day", () => {
    const s = disciple("outer", 0);
    const r = act(s, { type: "sect_duty" });
    expect(r.state.contribution).toBe(SECT_DATA.duty.points);
    expect(r.state.slot).toBe(s.slot + SECT.dutySlots);
    expect(refused(r.state, { type: "sect_duty" })).toEqual({ code: "duty_done_today", limit: SECT.dutyPerDay });
    const next = act({ ...r.state, location: "home" }, { type: "sleep" }).state;
    expect(canDo({ ...next, location: PLACE }, data, { type: "sect_duty" })).toEqual({ ok: true });
  });

  it("every offer of the exchange can be had when the points and the rank are there, for its price", () => {
    for (const o of SECT_DATA.exchange) {
      const id = o.skill ?? o.item ?? "";
      const s = disciple(o.rank, o.cost + 1);
      const r = act(s, { type: "sect_exchange", offer: id });
      expect(r.state.contribution).toBe(1);
      expect(r.state.slot).toBe(s.slot);
      if (o.skill) expect(r.state.skills).toContain(o.skill);
      if (o.item) expect(r.state.bag[o.item]).toBe((s.bag[o.item] ?? 0) + (o.qty ?? 1));
      expect(refused(disciple(o.rank, o.cost - 1), { type: "sect_exchange", offer: id })).toEqual({
        code: "not_enough_contribution",
        need: o.cost,
        have: o.cost - 1,
      });
      if (o.rank === "inner") {
        expect(refused(disciple("outer", o.cost), { type: "sect_exchange", offer: id })).toEqual({ code: "rank_too_low", need: "inner", have: "outer" });
      }
      if (o.skill) {
        expect(refused(r.state, { type: "sect_exchange", offer: id })).toEqual({ code: "skill_already_learned", skill: o.skill });
      }
    }
    expect(refused(disciple("outer", 999), { type: "sect_exchange", offer: "w_iron_sword" })).toEqual({ code: "unknown_offer", offer: "w_iron_sword" });
  });

  it("someone who is not a disciple can do nothing at the yard but the exam, each refusal with its own code", () => {
    const s = atYard({ contribution: 999, bag: { a_cloth_robe: 1, mat_beast_core_low: 5 }, realm: 4 });
    const first = SECT_DATA.exchange[0];
    const actions: Action[] = [
      { type: "sect_promote" },
      { type: "sect_offer", item: "mat_beast_core_low", qty: 1 },
      { type: "sect_duty" },
      { type: "sect_exchange", offer: first?.skill ?? first?.item ?? "" },
      { type: "sect_train" },
      { type: "sect_breakthrough", pill: null, stat: "body" },
      { type: "tournament_enter" },
    ];
    for (const a of actions) expect(refused(s, a), a.type).toEqual({ code: "not_disciple" });
    expect(canDo(s, data, { type: "sect_exam" })).toEqual({ ok: true });
    expect(refused(s, { type: "tournament_next" })).toEqual({ code: "not_between_rounds" });
  });

  it("promotion: points ever earned and the realm; free; refused with both measures; none above inner", () => {
    const p = SECT_DATA.promote;
    const low = disciple("outer", 0, { realm: p.realmMin - 1 });
    expect(refused(low, { type: "sect_promote" })).toEqual({
      code: "promotion_locked",
      earned: { need: p.earned, have: 0 },
      realm: { need: p.realmMin, have: p.realmMin - 1 },
    });
    const ready = { ...disciple("outer", 0, { realm: p.realmMin }), sect: { ...disciple().sect, earned: p.earned } };
    const r = act(ready, { type: "sect_promote" });
    expect(r.state.sect.rank).toBe("inner");
    expect(r.events).toEqual([{ type: "sect_rank", rank: "inner" }]);
    expect(refused(r.state, { type: "sect_promote" })).toEqual({ code: "rank_max", rank: "inner" });
    expect(sectView(ready, data)?.promotion).toMatchObject({ to: "inner", earned: { need: p.earned, have: p.earned }, verdict: { ok: true } });
  });

  it("every refusal of the sect has a code of its own", () => {
    const codes: Reason["code"][] = [
      "not_disciple", "already_disciple", "exam_wait", "rank_max", "promotion_locked", "not_enough_contribution",
      "not_offering", "duty_done_today", "unknown_offer", "rank_too_low", "realm_too_low", "tournament_done",
      "tournament_hours", "in_tournament", "not_between_rounds",
    ];
    expect(new Set(codes).size).toBe(codes.length);
  });
});

// ---------------------------------------------------------------------------
// Criterion 6: the training room

describe("criterion 6: the training room", () => {
  it("training gives its qi for its points, in a slot", () => {
    const t = SECT_DATA.training;
    const s = disciple("outer", t.cost, { cultivatedQi: 10 });
    const r = act(s, { type: "sect_train" });
    expect(r.state.cultivatedQi).toBe(10 + t.qi);
    expect(r.state.contribution).toBe(0);
    expect(r.state.slot).toBe(s.slot + SECT.trainSlots);
    expect(refused(r.state, { type: "sect_train" })).toEqual({ code: "not_enough_contribution", need: t.cost, have: 0 });
  });

  it("a breakthrough there: the room's part in the chance shown and rolled, the points spent either way, the rest as at home", () => {
    const b = SECT_DATA.breakthrough;
    const next = data.realms.find((r) => r.order === 3);
    const outcomes = new Set<boolean>();
    for (let seed = 1; seed <= 40 && outcomes.size < 2; seed++) {
      const s = { ...disciple("outer", b.cost, { realm: 2, cultivatedQi: next?.qiRequired ?? 0 }), rng: seed };
      const view = sectView(s, data)?.breakthrough.view;
      const home = { ...s, location: "home" };
      const r = act(s, { type: "sect_breakthrough", pill: null, stat: "body" });
      const rolled = ofType(r.events, "breakthrough_rolled")[0];
      expect(rolled?.parts.find((p) => p.source === "sect")?.percent).toBe(b.percent);
      expect(rolled?.chance).toBe(view?.chance.withoutPill);
      // at home: the same parts without the room's
      const h = act(home, { type: "breakthrough", pill: null, stat: "body" });
      const homeRolled = ofType(h.events, "breakthrough_rolled")[0];
      expect(homeRolled?.parts).toEqual(rolled?.parts.filter((p) => p.source !== "sect"));
      expect(r.state.contribution).toBe(0);
      expect(ofType(r.events, "contribution")[0]).toMatchObject({ delta: -b.cost, source: "breakthrough" });
      expect(r.state.slot).toBe(s.slot + 1);
      outcomes.add(rolled?.success ?? false);
      if (!rolled?.success) expect(r.state.dayStatuses.qi_turmoil).toBeDefined();
    }
    expect(outcomes).toEqual(new Set([true, false]));
    expect(refused(disciple("outer", b.cost - 1, { realm: 2, cultivatedQi: 9999 }), { type: "sect_breakthrough", pill: null, stat: "body" })).toEqual({
      code: "not_enough_contribution",
      need: b.cost,
      have: b.cost - 1,
    });
    expect(refused(disciple("outer", b.cost, { realm: 2, cultivatedQi: 0 }), { type: "sect_breakthrough", pill: null, stat: "body" })?.code).toBe("qi_short");
  });
});

// ---------------------------------------------------------------------------
// Criterion 7: the burden

describe("criterion 7: the burden of a disciple", () => {
  const sleepDays = (s: GameState, n: number) => {
    let x = { ...s, location: "home" };
    const events: StepEvent[] = [];
    for (let i = 0; i < n; i++) {
      const r = act(x, { type: "sleep" });
      x = r.state;
      events.push(...r.events);
    }
    return { state: x, events };
  };

  it(`no duty for ${SECT.neglectDays} whole days loses points and warns; duty starts the count again; never below 0`, () => {
    const s = disciple("outer", 25);
    const quiet = sleepDays(s, SECT.neglectDays);
    expect(quiet.state.contribution).toBe(25);
    expect(ofType(quiet.events, "sect_neglect")).toHaveLength(0);
    const hit = sleepDays(quiet.state, 1);
    expect(hit.state.contribution).toBe(25 - SECT.neglectPenalty);
    expect(ofType(hit.events, "sect_neglect")).toEqual([{ type: "sect_neglect", days: SECT.neglectDays, lost: SECT.neglectPenalty, total: 25 - SECT.neglectPenalty }]);
    // the next penalty comes after another full stretch
    expect(ofType(sleepDays(hit.state, SECT.neglectDays - 1).events, "sect_neglect")).toHaveLength(0);
    expect(ofType(sleepDays(hit.state, SECT.neglectDays).events, "sect_neglect")).toHaveLength(1);
    // a duty on the last day starts the count again
    const before = sleepDays(s, SECT.neglectDays - 1).state;
    const served = act({ ...before, location: PLACE }, { type: "sect_duty" }).state;
    expect(ofType(sleepDays(served, SECT.neglectDays).events, "sect_neglect")).toHaveLength(0);
    // never below 0
    const poor = sleepDays(disciple("outer", 3), SECT.neglectDays + 1);
    expect(poor.state.contribution).toBe(0);
    expect(ofType(poor.events, "sect_neglect")[0]).toMatchObject({ lost: 3, total: 0 });
  });

  it("someone who is not a disciple bears nothing", () => {
    const r = sleepDays(atYard({ contribution: 20 }), SECT.neglectDays * 3);
    expect(r.state.contribution).toBe(20);
    expect(ofType(r.events, "sect_neglect")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Criterion 8: the tournament

/** Enters and plays rounds with `choose` for each round (index 0 = round 1) until the tournament ends. */
function playTournament(s0: GameState, choosers: ((v: never) => FightCommand)[] = [], between?: (s: GameState, round: number) => GameState) {
  let { state: s, events } = act(s0, { type: "tournament_enter" });
  const hpAt: { round: number; hp: number; qi: number; afterHp: number }[] = [];
  for (let guardLoop = 0; guardLoop < 10; guardLoop++) {
    if (s.fight) {
      const round = s.sect.tournament?.round ?? 0;
      const chooser = choosers[round - 1] as Parameters<typeof runFight>[2];
      const done = runFight(s, data, chooser, 400);
      expect(done.finished).toBe(true);
      events = [...events, ...done.events];
      const before = done.state.hp;
      s = done.state;
      if (s.sect.tournament && !s.sect.tournament.fighting) {
        hpAt.push({ round, hp: before, qi: s.castingQi, afterHp: s.hp });
        if (between) s = between(s, s.sect.tournament.round);
        const next = act(s, { type: "tournament_next" });
        s = next.state;
        events = [...events, ...next.events];
      }
      continue;
    }
    break;
  }
  return { state: s, events, hpAt };
}

describe("criterion 8: the tournament", () => {
  it("cannot be entered without its conditions, each with its reason", () => {
    const ok = disciple("outer", 0, { realm: TOURNEY.realmMin });
    expect(canDo(ok, data, { type: "tournament_enter" })).toEqual({ ok: true });
    expect(refused({ ...ok, sect: { ...ok.sect, rank: "none" } }, { type: "tournament_enter" })).toEqual({ code: "not_disciple" });
    expect(refused({ ...ok, realm: TOURNEY.realmMin - 1 }, { type: "tournament_enter" })).toEqual({
      code: "realm_too_low",
      need: TOURNEY.realmMin,
      have: TOURNEY.realmMin - 1,
    });
    const late = ["dawn", "morning", "noon", "afternoon", "evening", "night"].indexOf(SECT.tournamentLastSlot) + 1;
    expect(refused({ ...ok, slot: late }, { type: "tournament_enter" })).toEqual({ code: "tournament_hours", last: SECT.tournamentLastSlot });
    expect(refused({ ...ok, location: "market" }, { type: "tournament_enter" })).toEqual({ code: "wrong_location", need: PLACE });
    expect(refused({ ...ok, sect: { ...ok.sect, result: "out" } }, { type: "tournament_enter" })).toEqual({ code: "tournament_done" });
  });

  it("three real fights in order; half of max hp back between rounds (never above max), qi not; loadout and belt open between rounds; the champion's prize; the day ends; once only", () => {
    let champion: ReturnType<typeof playTournament> | null = null;
    let start: GameState | null = null;
    for (let seed = 1; seed <= 30 && !champion; seed++) {
      const s0 = { ...disciple("outer", 0, { coins: 50 }, true), rng: seed };
      const t = playTournament(s0, [], (s, round) => {
        // between rounds: travel is held, the loadout and the belt are not
        expect(refused(s, { type: "travel", to: "home" })).toEqual({ code: "in_tournament" });
        expect(refused(s, { type: "sleep" })).toEqual({ code: "in_tournament" });
        const moved = act(s, { type: "set_skill", slot: 0, skill: s.loadout[1] ?? null }).state;
        const belt = act({ ...moved, bag: { ...moved.bag, pill_heal: 1 } }, { type: "set_belt", slot: 0, item: "pill_heal" }).state;
        expect(belt.sect.tournament?.round).toBe(round);
        return belt;
      });
      if (t.state.sect.result === "champion") {
        champion = t;
        start = s0;
      }
    }
    if (!champion || !start) throw new Error("the strong player never won");
    const { state: end, events, hpAt } = champion;
    expect(ofType(events, "tournament_round").map((e) => e.foe)).toEqual(TOURNEY.rounds);
    expect(ofType(events, "fight_started").map((e) => e.foe)).toEqual(TOURNEY.rounds);
    const max = combatStats(end, data).maxHp;
    for (const h of hpAt) {
      expect(h.afterHp).toBe(Math.min(max, h.hp + Math.floor(max * SECT.tournamentHeal)));
    }
    // qi does not come back: casting qi after a round is what the fight left
    const qiEvents = events.filter((e) => e.type === "casting_qi" || e.type === "restored");
    expect(qiEvents).toHaveLength(0);
    const prize = TOURNEY.prizes.champion;
    for (const it of prize.items) expect(end.bag[it.item]).toBe((start.bag[it.item] ?? 0) + it.qty);
    expect(end.fame).toBe(start.fame + prize.fame);
    if (prize.flag) expect(end.flags).toContain(prize.flag);
    expect(end.contribution).toBe(TOURNEY.winPoints * TOURNEY.rounds.length);
    expect(end.slot).toBe(6);
    expect(end.coins).toBeGreaterThanOrEqual(start.coins);
    expect(end.location).toBe(PLACE);
    expect(end.sect.tournament).toBeNull();
    expect(ofType(events, "tournament_ended")).toEqual([{ type: "tournament_ended", place: "champion", round: TOURNEY.rounds.length }]);
    expect(refused({ ...end, slot: 0 }, { type: "tournament_enter" })).toEqual({ code: "tournament_done" });
  });

  it("a loss in an early round: out, its prize; a loss in the final: runner-up, its prize; never carried home, never a coin lost", () => {
    const lost = playTournament({ ...disciple("outer", 0, { coins: 300, realm: TOURNEY.realmMin }), rng: 5 }, [guard]);
    expect(lost.state.sect.result).toBe("out");
    expect(lost.state.coins).toBe(300);
    expect(lost.state.location).toBe(PLACE);
    expect(lost.state.slot).toBe(6);
    expect(ofType(lost.events, "carried_home")).toHaveLength(0);
    expect(ofType(lost.events, "fight_spared")).toHaveLength(1);
    expect(lost.state.fame).toBe(TOURNEY.prizes.out.fame);
    expect(lost.state.contribution).toBe(0);

    const finalLoss = playTournament({ ...disciple("outer", 0, { coins: 300 }, true), rng: 9 }, [
      undefined as never,
      undefined as never,
      guard,
    ]);
    expect(finalLoss.state.sect.result).toBe("runner_up");
    for (const it of TOURNEY.prizes.runner_up.items) expect(finalLoss.state.bag[it.item]).toBe(it.qty);
    expect(finalLoss.state.fame).toBe(TOURNEY.prizes.runner_up.fame);
    expect(finalLoss.state.contribution).toBe(TOURNEY.winPoints * (TOURNEY.rounds.length - 1));
    expect(finalLoss.state.coins).toBeGreaterThanOrEqual(300);
    expect(ofType(finalLoss.events, "carried_home")).toHaveLength(0);
  });

  it("the view: the bracket by knowledge, news at the inn, the state between rounds", () => {
    const s = disciple("outer", 0, {}, true);
    const v = sectView(s, data)?.tournament;
    expect(v?.status).toBe("open");
    expect(v?.rounds.map((r) => r.foe)).toEqual(TOURNEY.rounds);
    for (const r of v?.rounds ?? []) {
      expect(r.level).toBe(0);
      expect(r.card?.element).toBeUndefined();
      expect(r.news?.verdict).toEqual({ ok: false, reason: { code: "wrong_location", need: "inn" } });
    }
    const inn = { ...s, location: "inn", coins: 500 };
    for (const id of TOURNEY.rounds) expect(canDo(inn, data, { type: "buy_news", monster: id, level: 1 })).toEqual({ ok: true });
    const knows = act(inn, { type: "buy_news", monster: TOURNEY.rounds[0] ?? "", level: 1 }).state;
    expect(sectView({ ...knows, location: PLACE }, data)?.tournament.rounds[0]?.card?.element).toBe(monster(TOURNEY.rounds[0] ?? "").element);
  });
});

// ---------------------------------------------------------------------------
// Criterion 3: saves and replays

describe("criterion 3: saves and replays", () => {
  it("the version is 7; a version 6 save (with a fight on) loads with no sect and the old fight rules", () => {
    expect(SAVE_VERSION).toBe(15); // P4-03 added the companion beast; P4-08 the training points; A0 split the save; ON-02 the world (city, sect id); ON-03 the sect token and stigma; ON-08 the stable; ON-07a the relic slot; ON-09 the city the player is in
    const s = act(atYard(), { type: "tester_start_fight", monster: "m01_rat_ironfang" }).state;
    const { sect: _sect, ...v6 } = singleStateOf(s);
    const fight = s.fight ? (({ roundLimit: _r, onLoss: _o, ...rest }) => rest)(s.fight) : null;
    const r = loadGame(JSON.stringify({ game: "wuxia-pwa", version: 6, state: { ...v6, fight } }));
    expect(r.ok && r.fromVersion).toBe(6);
    expect(r.ok && r.state).toEqual(s);
    expect(migrateV6toV7(null)).toBe(null);
  });

  it("a log with an exam, an exchange and the three rounds of the tournament replays to the same bytes; a save between rounds loads at the same round and hp", () => {
    let found = false;
    for (let seed = 1; seed <= 40 && !found; seed++) {
      let s = newGame(data, { seed, protagonist: "p_male" });
      const setup: Action[] = [
        { type: "tester_set_realm", realm: 7 },
        { type: "tester_add_coins", amount: 1000 },
        { type: "tester_give_item", item: "w_jade_sword", qty: 1 },
        { type: "equip", item: "w_jade_sword" },
        { type: "tester_learn_skill", skill: "s_iron_palm" },
        { type: "tester_learn_skill", skill: "s_flame_fist" },
        { type: "tester_learn_skill", skill: "s_qi_needle" },
        { type: "set_skill", slot: 0, skill: "s_iron_palm" },
        { type: "set_skill", slot: 1, skill: "s_flame_fist" },
        { type: "set_skill", slot: 2, skill: "s_qi_needle" },
        { type: "tester_give_item", item: "mat_beast_core_mid", qty: 5 },
        { type: "tester_next_day" },
        { type: "tester_next_day" },
        { type: "travel", to: PLACE },
      ];
      for (const a of setup) s = act(s, a).state;
      const log: Action[] = [...setup];
      const run = (a: Action) => {
        s = act(s, a).state;
        log.push(a);
      };
      const fightOut = () => {
        while (s.fight) {
          const view = fightView(s, data);
          if (!view) break;
          const before = s;
          const r = runFight(s, data, undefined, 1);
          const added = r.state.log.slice(before.log.length);
          s = r.state;
          log.push(...(added as Action[]));
        }
      };
      run({ type: "sect_exam" });
      fightOut();
      if (s.sect.rank === "none") continue;
      run({ type: "sect_offer", item: "mat_beast_core_mid", qty: 5 });
      run({ type: "sect_exchange", offer: SECT_DATA.exchange[0]?.skill ?? SECT_DATA.exchange[0]?.item ?? "" });
      run({ type: "travel", to: "home" });
      run({ type: "sleep" });
      run({ type: "travel", to: PLACE });
      run({ type: "tournament_enter" });
      let rounds = 1;
      let savedCheck = false;
      for (;;) {
        fightOut();
        if (s.sect.tournament && !s.sect.tournament.fighting) {
          const loaded = loadGame(serializeGame(s));
          expect(loaded.ok && loaded.state.sect.tournament).toEqual(s.sect.tournament);
          expect(loaded.ok && loaded.state.hp).toBe(s.hp);
          expect(loaded.ok && JSON.stringify(loaded.state)).toBe(JSON.stringify(s));
          savedCheck = true;
          run({ type: "tournament_next" });
          rounds += 1;
          continue;
        }
        break;
      }
      if (rounds < TOURNEY.rounds.length || !savedCheck) continue;
      found = true;
      const again = replay(data, s.origin, log);
      expect(again.ok).toBe(true);
      expect(again.ok && JSON.stringify(again.state)).toBe(JSON.stringify(s));
      // and a save taken in the middle of a round's fight
      expect(s.sect.result).not.toBe("none");
    }
    expect(found).toBe(true);
  });

  it("a save taken during a round's fight loads into the same round, the same hp", () => {
    const s = act(disciple("outer", 0, {}, true), { type: "tournament_enter" }).state;
    const mid = runFight(s, data, undefined, 2).state;
    expect(mid.fight).not.toBeNull();
    const loaded = loadGame(serializeGame(mid));
    expect(loaded.ok && loaded.state.fight?.round).toBe(mid.fight?.round);
    expect(loaded.ok && loaded.state.hp).toBe(mid.hp);
    expect(loaded.ok && loaded.state.sect.tournament).toEqual({ round: 1, fighting: true });
  });
});

// ---------------------------------------------------------------------------
// Criterion 9: the chapter without the sect

describe("criterion 9: the way without the sect", () => {
  const market = data.locations.find((l) => l.id === "market");
  const manuals = data.items.filter((i) => i.kind === "misc" && i.use?.type === "learnSkill");

  it("the market sells a manual of every skill the sect teaches, from its realm; the exam's skill only to someone not a disciple, dearer", () => {
    const sectSkills = [...SECT_DATA.exchange.flatMap((o) => (o.skill ? [o.skill] : [])), EXAM.reward.skill];
    const taught = manuals.map((m) => (m.kind === "misc" && m.use?.type === "learnSkill" ? m.use.skill : ""));
    expect([...taught].sort()).toEqual([...sectSkills].sort());
    const lion = manuals.find((m) => m.kind === "misc" && m.use?.type === "learnSkill" && m.use.skill === EXAM.reward.skill);
    const others = manuals.filter((m) => m !== lion);
    for (const o of others) expect((lion?.price ?? 0) > (o.price ?? 0)).toBe(true);
    const sale = market?.shop?.sells.find((x) => x.item === lion?.id);
    expect(sale?.requires?.sectRankMax).toBe("none");
  });

  it("played with real actions and no exam: buy every manual, read it, learn the skill; a foundation pill without the sect", () => {
    let s = newGame(data, { seed: 3, protagonist: "p_female" });
    s = { ...s, realm: 4, coins: 2000, day: 3 };
    const before = act(s, { type: "travel", to: "market" }).state;
    let x = before;
    for (const m of manuals) {
      const skill = m.kind === "misc" && m.use?.type === "learnSkill" ? m.use.skill : "";
      x = act(x, { type: "buy", item: m.id, qty: 1 }).state;
      const used = act(x, { type: "use_item", item: m.id });
      expect(ofType(used.events, "skill_learned")).toEqual([{ type: "skill_learned", skill }]);
      x = used.state;
      expect(x.skills).toContain(skill);
      expect(refused(x, { type: "buy", item: m.id, qty: 1 })).toEqual({ code: "skill_already_learned", skill });
    }
    expect(x.sect.rank).toBe("none");
    expect(x.coins).toBe(2000 - manuals.reduce((a, m) => a + (m.price ?? 0), 0));
    // too early: a realm below the sale's
    expect(refused({ ...before, realm: 3 }, { type: "buy", item: manuals[0]?.id ?? "", qty: 1 })?.code).toBe("not_for_sale");
    // a disciple cannot buy the exam's skill
    const lion = manuals.find((m) => m.kind === "misc" && m.use?.type === "learnSkill" && m.use.skill === EXAM.reward.skill);
    expect(refused({ ...before, sect: { ...before.sect, rank: "outer" } }, { type: "buy", item: lion?.id ?? "", qty: 1 })).toEqual({
      code: "not_for_sale",
      item: lion?.id,
    });
    // the foundation: the low grade is sold at the apothecary, the middle one is brewed; neither asks for a rank
    const sixth = { ...act(x, { type: "travel", to: "apothecary" }).state, realm: 6 };
    expect(canDo(sixth, data, { type: "buy", item: "pill_foundation", qty: 1 })).toEqual({ ok: true });
    const recipe = data.recipes.find((r) => Object.values(r.choiceProducts ?? {}).includes("pill_foundation_mid"));
    expect(recipe).toBeDefined();
    expect(JSON.stringify(recipe?.learn ?? {})).not.toMatch(/sectRank|tournament/);
  });

  it("a spirit stone gives its qi out of a fight, with no daily limit", () => {
    const stone = data.items.find((i) => i.id === "it_spirit_stone");
    const qi = stone?.kind === "misc" && stone.use?.type === "cultivate" ? stone.use.value : 0;
    let s: GameState = { ...atYard(), bag: { a_cloth_robe: 1, it_spirit_stone: 5 }, cultivatedQi: 0 };
    for (let i = 0; i < 5; i++) s = act(s, { type: "use_item", item: "it_spirit_stone" }).state;
    expect(s.cultivatedQi).toBe(5 * qi);
    expect(s.bag.it_spirit_stone).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Criterion 10: the new conditions

describe("criterion 10: conditions on the rank and the tournament", () => {
  const withSect = (rank: SectRank, result: TournamentResult): GameState => {
    const s = atYard();
    return { ...s, sect: { ...s.sect, rank, result } };
  };

  it("sectRankMin, sectRankMax and tournament hold for exactly the right values, with progress like the others", () => {
    for (const rank of SECT_RANKS) {
      for (const need of SECT_RANKS) {
        const s = withSect(rank, "none");
        const i = SECT_RANKS.indexOf(rank);
        const j = SECT_RANKS.indexOf(need);
        expect(evaluateCondition({ sectRankMin: need }, s, data), `${rank} >= ${need}`).toBe(i >= j);
        expect(evaluateCondition({ sectRankMax: need }, s, data), `${rank} <= ${need}`).toBe(i <= j);
        const prog = conditionProgress({ sectRankMin: need }, s, data);
        expect(prog).toEqual(i >= j ? [] : [{ kind: "sectRankMin", rank, needRank: need, have: i, need: j }]);
        expect(conditionParts({ sectRankMax: need }, s, data)).toEqual([{ kind: "sectRankMax", rank, needRank: need, have: i, need: j, met: i <= j }]);
      }
    }
    for (const result of TOURNAMENT_RESULTS) {
      for (const want of TOURNAMENT_RESULTS) {
        const s = withSect("outer", result);
        const cond: Condition = { tournament: [want] };
        expect(evaluateCondition(cond, s, data)).toBe(result === want);
        expect(conditionProgress(cond, s, data)).toEqual(
          result === want ? [] : [{ kind: "tournament", result, allowed: [want], have: 0, need: 1 }],
        );
      }
    }
  });

  it("holds and lets an event through, by rank and by result", () => {
    const ev = makeEvent("t13_sect_gate_test", { when: { location: PLACE, sectRankMin: "outer", tournament: ["champion", "runner_up"] } });
    const d = withEvents([ev]);
    expect(canHappen(withSect("none", "champion"), d, ev, null)).toBe(false);
    expect(canHappen(withSect("outer", "out"), d, ev, null)).toBe(false);
    expect(canHappen(withSect("outer", "runner_up"), d, ev, null)).toBe(true);
    expect(canHappen(withSect("inner", "champion"), d, ev, null)).toBe(true);
    const shopGate = { ...withSect("outer", "none") };
    expect(evaluateCondition({ sectRankMax: "none" }, shopGate, data)).toBe(false);
  });

  it("the validator checks the values: unknown ranks or results, min above max, a repeated result", () => {
    const edit = (cond: unknown) =>
      problemsWith("locations.json", (locs) => {
        const sale = locs.find((l: { id: string }) => l.id === "market").shop.sells[0];
        sale.requires = cond;
      });
    expect(edit({ sectRankMin: "outer" })).toEqual([]);
    expect(edit({ sectRankMin: "elder" }).length).toBeGreaterThan(0);
    expect(edit({ tournament: ["winner"] }).length).toBeGreaterThan(0);
    expect(edit({ tournament: ["out", "out"] }).length).toBeGreaterThan(0);
    expect(edit({ sectRankMin: "inner", sectRankMax: "outer" }).map((p) => p.message)).toContain("sectRankMin must not be above sectRankMax");
    const event = JSON.stringify([{ ...JSON.parse(JSON.stringify(makeEvent("t13_gate_value", {}))), when: { location: PLACE, slots: ["any"], weight: 1, tournament: ["second"] } }]);
    expect(validateData({ ...realData, "events/x.json": event }).problems.length).toBeGreaterThan(0);
  });

  it("the validator checks the sect's references", () => {
    const sect = (edit: (s: Record<string, any>) => void) =>
      problemsWith("locations.json", (locs) => edit(locs.find((l: { sect?: unknown }) => l.sect).sect));
    expect(sect(() => undefined)).toEqual([]);
    expect(sect((s) => (s.exam.body.monster = "m99_nobody")).map((p) => p.message).join()).toMatch(/m99_nobody/);
    expect(sect((s) => (s.exam.reward.skill = "flee")).map((p) => p.message).join()).toMatch(/player skill/);
    expect(sect((s) => (s.tournament.rounds[1] = "m99_nobody")).length).toBeGreaterThan(0);
    expect(sect((s) => (s.exchange[0].cost += 1)).length).toBe(0);
    expect(sect((s) => (s.exchange.find((o: { item?: string }) => o.item === "a_sect_robe").cost += 1)).map((p) => p.message).join()).toMatch(/costs/);
    expect(sect((s) => (s.exchange[0].rank = "none")).length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Criterion 11: no content in the engine; and the fight mechanisms are general

describe("criterion 11: no content in the engine", () => {
  const dir = fileURLToPath(new URL("../src/engine", import.meta.url));
  const list = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(join(d, e.name)) : /\.ts$/.test(e.name) ? [join(d, e.name)] : []));
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  const sources = list(dir).map((f) => [f, strip(readFileSync(f, "utf8"))] as const);

  it("names none of the sect's opponents, skills or items, nor the exchange's or prizes' ids", () => {
    const ids = [
      ...TOURNEY.rounds,
      EXAM.body.monster,
      EXAM.reward.skill,
      ...SECT_DATA.exchange.flatMap((o) => [o.skill ?? "", o.item ?? ""]).filter(Boolean),
      ...SECT_DATA.offerings.map((o) => o.item),
      ...Object.values(TOURNEY.prizes).flatMap((p) => [...p.items.map((i) => i.item), p.flag ?? ""]).filter(Boolean),
      ...data.items.filter((i) => i.kind === "misc" && i.use).map((i) => i.id),
    ];
    for (const [file, text] of sources) for (const id of ids) expect(new RegExp(`\\b${id}\\b`).test(text), `${file} names ${id}`).toBe(false);
  });

  it("the sect's engine code writes no number but 0 and 1: every price, threshold and count is data or rules.ts", () => {
    for (const [file, text] of sources.filter(([f]) => /sect/i.test(f))) {
      const code = text.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');
      const numbers = [...code.matchAll(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g)].map((m) => m[0]).filter((n) => n !== "0" && n !== "1");
      expect(numbers, file).toEqual([]);
    }
  });

  it("a round limit and a loss that stays are chosen by whoever starts a fight; a fight without them is as before", () => {
    const s = atYard({}, true);
    const plain = act(s, { type: "tester_start_fight", monster: EXAM.body.monster }).state;
    expect(plain.fight).toMatchObject({ roundLimit: null, onLoss: "carried_home" });
    const v = fightView(plain, data);
    expect(v?.roundLimit).toBeNull();
    expect(v?.onLoss).toBe("carried_home");
  });
});
