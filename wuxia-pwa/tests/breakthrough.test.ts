// P3-02: breakthroughs, the training pills, saves of version 4, and the
// tester's breakthrough tools. Numbers the rules use come from rules.ts
// (BREAKTHROUGH) and the data (realms.json, items.json), never written here.
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import {
  type Action,
  BREAKTHROUGH,
  breakthroughView,
  CHAPTER,
  chanceOf,
  chanceParts,
  combatStats,
  type CoreStats,
  type GameState,
  loadGame,
  newGame,
  replay,
  SAVE_VERSION,
  serializeGame,
  skillPowerFactor,
  step,
  type StepEvent,
} from "../src/engine";
import { failureQiLoss } from "../src/engine/breakthrough";
import { findRealm } from "../src/engine/derived";
import { migrateV3toV4 } from "../src/engine/save";
import type { PillItem, Realm } from "../src/schema";
import { fightWith, ofType, round, seqRng } from "./combat_helpers";
import { singleStateOf } from "./engine_helpers";

const data = gameData;
const realm = (order: number): Realm => findRealm(data, order) as Realm;
const pill = (id: string): PillItem => data.items.find((i) => i.id === id) as PillItem;
const BT_PILL = data.items.find((i) => i.kind === "pill" && i.effect.type === "breakthroughBonus")?.id as string;
const FOUNDATION_PILL = realm(7).requires.hasItem as string;
const SCROLL = realm(4).requires.hasItem as string;
const MIND_NEED = realm(4).requires.statMin?.mind as number;
const LAST = Math.max(...data.realms.map((r) => r.order));

/** A game at home at dawn, at `order`, with qi for the next realm unless told otherwise. */
function at(order: number, over: Partial<GameState> = {}, stats: Partial<CoreStats> = {}): GameState {
  const s = newGame(data, { seed: 11, protagonist: "p_male" });
  s.realm = order;
  s.stats = { ...s.stats, ...stats };
  s.cultivatedQi = findRealm(data, order + 1)?.qiRequired ?? 0;
  Object.assign(s, over);
  const max = combatStats(s, data);
  return { ...s, hp: max.maxHp, castingQi: max.maxCastingQi };
}

/** The same state with the random generator set so the attempt comes out as `want`. */
function rigged(s: GameState, action: Action, want: boolean): { state: GameState; events: StepEvent[] } {
  for (let seed = 1; seed < 5000; seed++) {
    const r = step({ ...s, rng: seed }, data, action);
    if (!r.ok) expect.fail(`refused: ${JSON.stringify(r.reason)}`);
    const rolled = ofType(r.events, "breakthrough_rolled")[0];
    if (rolled?.success === want) return { state: r.state, events: r.events };
  }
  throw new Error("no seed gives that outcome");
}

const attempt = (stat: keyof CoreStats | null = "body", p: string | null = null): Action => ({ type: "breakthrough", pill: p, stat });

// ---------------------------------------------------------------------------

describe("criterion 4: an attempt that cannot be made is refused with its own code, the state untouched", () => {
  const cases: [string, GameState, Action, string][] = [
    ["not enough qi", at(1, { cultivatedQi: realm(2).qiRequired - 1 }), attempt(), "qi_short"],
    ["the realm's requirement", at(3), attempt(null), "realm_locked"],
    ["the last realm", at(LAST), attempt(null), "realm_max"],
    ["a pill not carried", at(1), attempt("body", BT_PILL), "no_breakthrough_pill"],
    ["a pill that is not a breakthrough pill", at(1, { bag: { a_cloth_robe: 1, pill_heal: 1 } }), attempt("body", "pill_heal"), "not_breakthrough_pill"],
    ["an item that does not exist", at(1), attempt("body", "pill_nothing"), "unknown_item"],
    ["no stat chosen for a step", at(1), attempt(null), "stat_not_chosen"],
    ["away from home", at(1, { location: "market" }), attempt(), "wrong_location"],
    ["the day is over", at(1, { slot: 6 }), attempt(), "day_over"],
  ];
  for (const [name, s, a, code] of cases) {
    it(name, () => {
      const before = structuredClone(s);
      const r = step(s, data, a);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.reason.code).toBe(code);
      expect(r.state).toBe(s);
      expect(s).toEqual(before);
      // The view says the same when it is asked the same question.
      if (a.type === "breakthrough" && a.pill === null && a.stat !== null) {
        const v = breakthroughView(s, data);
        expect(v?.verdict.ok === false && v.verdict.reason.code).toBe(code);
      }
    });
  }

  it("the qi and realm reasons carry the numbers from the data", () => {
    const r = step(at(1, { cultivatedQi: 40 }), data, attempt());
    expect(!r.ok && r.reason).toEqual({ code: "qi_short", need: realm(2).qiRequired, have: 40 });
    const top = step(at(LAST), data, attempt());
    expect(!top.ok && top.reason).toEqual({ code: "realm_max", realm: LAST });
  });
});

// ---------------------------------------------------------------------------

describe("criterion 5: the chance", () => {
  const expected = (major: boolean, mind: number, fails: number, withPill: boolean) =>
    Math.min(
      BREAKTHROUGH.cap,
      (major ? BREAKTHROUGH.baseMajor : BREAKTHROUGH.baseMinor) +
        mind * BREAKTHROUGH.perMind +
        fails * BREAKTHROUGH.perFailure +
        (withPill ? Math.round(pill(BT_PILL).effect.type === "breakthroughBonus" ? (pill(BT_PILL).effect as { value: number }).value * 100 : 0) : 0),
    );

  it("matches base + mind + failures + pill, capped, for steps and major ones, and the view shows the same", () => {
    let capped = 0;
    for (const [from, major] of [[1, false], [3, true]] as const) {
      expect(realm(from + 1).major).toBe(major);
      for (const mind of [0, 3, MIND_NEED, 12, 30]) {
        for (let fails = 0; fails <= 5; fails++) {
          const s = at(from, { breakthroughFails: fails, bag: { a_cloth_robe: 1, [BT_PILL]: 1, [SCROLL]: 1 } }, { mind });
          const next = realm(from + 1);
          const without = chanceOf(chanceParts(s, data, next, null));
          const withPill = chanceOf(chanceParts(s, data, next, BT_PILL));
          expect(without, `${from} ${mind} ${fails}`).toBe(expected(major, mind, fails, false));
          expect(withPill).toBe(expected(major, mind, fails, true));
          if (withPill === BREAKTHROUGH.cap) capped += 1;
          const v = breakthroughView(s, data);
          expect(v?.chance.withoutPill).toBe(without);
          expect(v?.chance.pills.find((p) => p.item === BT_PILL)?.chance).toBe(withPill);
          expect(v?.chance.parts.map((p) => p.source)).toEqual(["base", "mind", "failures"]);
        }
      }
    }
    expect(capped).toBeGreaterThan(0);
  });

  it("2,000 attempts at three chances land within 3 points of the chance, which is the one the view showed", () => {
    const setups: [GameState, Action][] = [
      [at(1), attempt()],
      [at(3, { bag: { a_cloth_robe: 1, [SCROLL]: 1 } }, { mind: MIND_NEED }), attempt(null)],
      [at(1, { breakthroughFails: 3, bag: { a_cloth_robe: 1, [BT_PILL]: 1 } }), attempt("body", BT_PILL)],
    ];
    const seen = new Set<number>();
    for (const [s, a] of setups) {
      const view = breakthroughView(s, data);
      const shown = a.type === "breakthrough" && a.pill ? view?.chance.pills[0]?.chance : view?.chance.withoutPill;
      let wins = 0;
      for (let i = 0; i < 2000; i++) {
        const r = step({ ...s, rng: (i * 2654435761) >>> 0 }, data, a);
        if (!r.ok) expect.fail(JSON.stringify(r.reason));
        const rolled = ofType(r.events, "breakthrough_rolled")[0];
        expect(rolled?.chance).toBe(shown);
        if (rolled?.success) wins += 1;
      }
      expect(Math.abs((wins / 2000) * 100 - (shown ?? 0))).toBeLessThanOrEqual(3);
      seen.add(shown ?? 0);
    }
    expect(seen.size).toBe(3);
    expect(seen.has(BREAKTHROUGH.cap)).toBe(true);
  });
});

// ---------------------------------------------------------------------------

describe("criterion 6: a failure hurts but never ends the game", () => {
  it("loses 30% of the qi gathered since the current realm, rounded down, puts qi turmoil on for a day, raises the next chance, uses the pill only", () => {
    const qi = 2503;
    const s = at(6, {
      cultivatedQi: qi,
      bag: { a_cloth_robe: 1, [BT_PILL]: 2, [FOUNDATION_PILL]: 1 },
    });
    const before = breakthroughView(s, data);
    const { state, events } = rigged(s, attempt(null, BT_PILL), false);
    const held = data.realms.find((r) => r.order === 6)?.qiRequired ?? 0;
    const lost = failureQiLoss(qi, held);
    expect(held).toBeGreaterThan(0);
    expect(lost).toBe(Math.floor((qi - held) * 0.3));
    // never below what the realm already reached needed, even from just above it
    expect(failureQiLoss(held, held)).toBe(0);
    expect(held + 1 - failureQiLoss(held + 1, held)).toBeGreaterThanOrEqual(held);
    expect(before?.failure.qiLost).toBe(lost);
    expect(state.cultivatedQi).toBe(qi - lost);
    expect(state.dayStatuses).toEqual({ [BREAKTHROUGH.failStatus]: BREAKTHROUGH.failStatusDays });
    expect(state.breakthroughFails).toBe(1);
    expect(state.realm).toBe(6);
    expect(state.bag[BT_PILL]).toBe(1);
    expect(state.bag[FOUNDATION_PILL]).toBe(1);
    expect(state.hp).toBe(s.hp);
    expect(state.hp).toBeGreaterThan(0);
    expect(state.fight).toBeNull();
    expect(events.map((e) => e.type)).toEqual([
      "breakthrough_rolled",
      "item",
      "cultivated_qi",
      "status_added",
      "breakthrough_failed",
      "time_passed",
    ]);
    expect(ofType(events, "breakthrough_failed")[0]).toEqual({ type: "breakthrough_failed", qiLost: lost, qi: qi - lost, fails: 1 });
    // The next attempt's chance is up by the compensation.
    const after = breakthroughView(state, data);
    expect((after?.chance.withoutPill ?? 0) - (before?.chance.withoutPill ?? 0)).toBe(BREAKTHROUGH.perFailure);
    // Trying again while in turmoil is allowed (once the qi is back).
    expect(step({ ...state, cultivatedQi: qi }, data, attempt(null)).ok).toBe(true);
  });

  it("keeps the ancient scroll on a failure", () => {
    const s = at(3, { bag: { a_cloth_robe: 1, [SCROLL]: 1 } }, { mind: MIND_NEED });
    const { state } = rigged(s, attempt(null), false);
    expect(state.bag[SCROLL]).toBe(1);
    expect(state.realm).toBe(3);
  });

  it("qi turmoil really weakens skills in a fight, and ends with the next day", () => {
    const { state } = rigged(at(1), attempt(), false);
    expect(skillPowerFactor(state, data)).toBeLessThan(1);
    const calm = { ...state, dayStatuses: {} };
    const hit = (s: GameState) => {
      const f = fightWith({ ...s, location: "forest" }, "m01_rat_ironfang", seqRng([0.5]));
      const r = round(f.state, { kind: "skill", skill: "s_basic_strike" }, seqRng([], 0.5));
      return ofType(r.events, "fight_hit").find((e) => e.by === "player")?.damage ?? 0;
    };
    expect(hit(state)).toBeLessThan(hit(calm));
    const home = step(state, data, { type: "sleep" });
    expect(home.ok && home.state.dayStatuses).toEqual({});
  });
});

// ---------------------------------------------------------------------------

describe("criterion 7: a success", () => {
  it("a step: realm up, hp and qi full at the new values, the qi kept, failures back to 0, only the chosen stat +1", () => {
    const s = at(1, { breakthroughFails: 2, cultivatedQi: 140 });
    const hurt = { ...s, hp: 10, castingQi: 0 };
    const { state, events } = rigged(hurt, attempt("wit"), true);
    expect(state.realm).toBe(2);
    expect(state.cultivatedQi).toBe(140);
    expect(state.breakthroughFails).toBe(0);
    expect(state.stats).toEqual({ ...s.stats, wit: s.stats.wit + BREAKTHROUGH.minorStatGain });
    const max = combatStats(state, data);
    expect(state.hp).toBe(max.maxHp);
    expect(state.castingQi).toBe(max.maxCastingQi);
    expect(ofType(events, "realm_reached")[0]).toEqual({ type: "realm_reached", from: 1, realm: 2, hp: max.maxHp, castingQi: max.maxCastingQi });
    expect(ofType(events, "stat")).toEqual([{ type: "stat", stat: "wit", delta: 1, total: s.stats.wit + 1 }]);
  });

  it("a major one raises every core stat, keeps the scroll", () => {
    const s = at(3, { bag: { a_cloth_robe: 1, [SCROLL]: 1 } }, { mind: MIND_NEED });
    const { state } = rigged(s, attempt("wit"), true);
    expect(state.realm).toBe(4);
    for (const k of Object.keys(s.stats) as (keyof CoreStats)[]) expect(state.stats[k]).toBe(s.stats[k] + BREAKTHROUGH.majorStatGain);
    expect(state.bag[SCROLL]).toBe(1);
  });

  it("the breakthrough pill is used up on a success too", () => {
    const s = at(1, { bag: { a_cloth_robe: 1, [BT_PILL]: 1 } });
    const { state } = rigged(s, attempt("body", BT_PILL), true);
    expect(state.bag[BT_PILL]).toBeUndefined();
  });

  it("the view's after-power is what a major success gives", () => {
    const s = at(3, { bag: { a_cloth_robe: 1, [SCROLL]: 1 } }, { mind: MIND_NEED });
    const v = breakthroughView(s, data);
    const { state } = rigged(s, attempt(null), true);
    const c = combatStats(state, data);
    expect(v?.power.after).toEqual({ maxHp: c.maxHp, atk: c.atk, def: c.def });
    expect(v?.power.before.maxHp).toBe(combatStats(s, data).maxHp);
  });
});

// ---------------------------------------------------------------------------

describe("criterion 8: the requirements of qi gathering 1", () => {
  it("without the scroll or the mind, refused, and the view lists each part with its progress", () => {
    const none = at(3);
    const r = step(none, data, attempt(null));
    expect(!r.ok && r.reason).toEqual({ code: "realm_locked", realm: 4, unmet: { hasItem: SCROLL, statMin: { mind: MIND_NEED } } });
    const v = breakthroughView(none, data);
    // P4-08: each part also carries the ways to meet it (tests/p408_training.test.ts checks them).
    expect(v?.requirements.map(({ ways: _w, ...p }) => p)).toEqual([
      { kind: "hasItem", item: SCROLL, have: 0, need: 1, met: false },
      { kind: "statMin", stat: "mind", have: none.stats.mind, need: MIND_NEED, met: false },
    ]);

    const scrollOnly = at(3, { bag: { a_cloth_robe: 1, [SCROLL]: 1 } });
    const r2 = step(scrollOnly, data, attempt(null));
    expect(!r2.ok && r2.reason).toEqual({ code: "realm_locked", realm: 4, unmet: { statMin: { mind: MIND_NEED } } });
    expect(breakthroughView(scrollOnly, data)?.requirements.map((p) => p.met)).toEqual([true, false]);

    const mindOnly = at(3, {}, { mind: MIND_NEED });
    expect(!step(mindOnly, data, attempt(null)).ok).toBe(true);
    expect(breakthroughView(mindOnly, data)?.requirements.map((p) => p.met)).toEqual([false, true]);

    const both = at(3, { bag: { a_cloth_robe: 1, [SCROLL]: 1 } }, { mind: MIND_NEED });
    expect(step(both, data, attempt(null)).ok).toBe(true);
    expect(breakthroughView(both, data)?.verdict).toEqual({ ok: true });
  });
});

// ---------------------------------------------------------------------------

describe("criterion 9: the foundation", () => {
  const qualities = realm(7).qualities ?? [];

  it("a success records the quality of the pill's grade, sets the chapter flag, says the chapter ended, and the game goes on", () => {
    const s = at(6, { bag: { a_cloth_robe: 1, [FOUNDATION_PILL]: 1 } });
    const v = breakthroughView(s, data);
    const { state, events } = rigged(s, attempt(null), true);
    const grade = (pill(FOUNDATION_PILL).effect as { grade?: string }).grade ?? "low";
    const expectedQuality = qualities.find((q) => q.pillGrade === grade);
    expect(state.foundation).toBe(expectedQuality?.id);
    expect(v?.foundation).toEqual({ quality: expectedQuality?.id, statBonus: expectedQuality?.statBonus });
    expect(v?.usedOnSuccess).toEqual([{ item: FOUNDATION_PILL, qty: 1 }]);
    expect(state.bag[FOUNDATION_PILL]).toBeUndefined();
    expect(state.flags).toContain(CHAPTER.endFlag);
    expect(ofType(events, "chapter_ended")).toEqual([{ type: "chapter_ended", chapter: CHAPTER.number, foundation: expectedQuality?.id }]);
    expect(events.map((e) => e.type).slice(-3)).toEqual(["realm_reached", "chapter_ended", "time_passed"]);
    const more = step(state, data, { type: "meditate" });
    expect(more.ok).toBe(true);
    expect(step(state, data, { type: "sleep" }).ok).toBe(true);
    const r = step(state, data, attempt(null));
    expect(!r.ok && r.reason.code).toBe("realm_max");
  });

  it("a pill of another grade gives that grade's quality (the grade is the rule's input)", () => {
    const mid = qualities.find((q) => q.pillGrade === "mid");
    const d2 = {
      ...data,
      items: data.items.map((i) =>
        i.id === FOUNDATION_PILL && i.kind === "pill" ? { ...i, effect: { type: "foundation" as const, grade: "mid" as const } } : i,
      ),
    };
    const s = at(6, { bag: { a_cloth_robe: 1, [FOUNDATION_PILL]: 1 } });
    for (let seed = 1; seed < 500; seed++) {
      const r = step({ ...s, rng: seed }, d2, attempt(null));
      if (r.ok && r.state.realm === 7) {
        expect(r.state.foundation).toBe(mid?.id);
        return;
      }
    }
    expect.fail("never succeeded");
  });

  it("the tester's three qualities change the stats in a fight by their multipliers", () => {
    // Nothing worn, so the numbers are the realm table's times the multiplier.
    const base = at(7, { equipment: { weapon: null, armor: null, accessory: null, sectToken: null, relic: null } });
    const stats = qualities.map((q) => {
      const r = step(base, data, { type: "tester_set_foundation", quality: q.id });
      if (!r.ok) expect.fail(JSON.stringify(r.reason));
      return { q, c: combatStats(r.state, data), s: r.state };
    });
    for (const { q, c } of stats) {
      expect(c.maxHp).toBe(Math.round(realm(7).hp * (1 + q.statBonus)));
      expect(c.atk).toBe(Math.round(realm(7).atk * (1 + q.statBonus)));
      expect(c.def).toBe(Math.round(realm(7).def * (1 + q.statBonus)));
    }
    expect(new Set(stats.map((x) => x.c.atk)).size).toBe(qualities.length);
    // In a real fight the same blow hits harder on a better foundation.
    const blow = (s: GameState) => {
      const f = fightWith({ ...s, location: "forest" }, "m01_rat_ironfang", seqRng([0.5]));
      const r = round(f.state, { kind: "attack" }, seqRng([], 0.5));
      return ofType(r.events, "fight_hit").find((e) => e.by === "player")?.damage ?? 0;
    };
    const dmg = stats.map((x) => blow(x.s));
    expect(dmg[0]).toBeLessThan(dmg[1] as number);
    expect(dmg[1]).toBeLessThan(dmg[2] as number);
  });
});

// ---------------------------------------------------------------------------

describe("criterion 10: the training pills", () => {
  const boost = pill("pill_boost");
  const body = pill("pill_body");
  const dailyLimit = boost.effect.type === "cultivate" ? (boost.effect.dailyLimit as number) : 0;
  const maxUses = body.effect.type === "statUp" ? (body.effect.maxUses as number) : 0;
  const gain = boost.effect.type === "cultivate" ? boost.effect.value : 0;

  it("the qi pill: the limit of the day from its data, then a new day", () => {
    let s = at(1, { cultivatedQi: 0, bag: { a_cloth_robe: 1, pill_boost: dailyLimit + 2 } });
    for (let i = 0; i < dailyLimit; i++) {
      const r = step(s, data, { type: "use_item", item: "pill_boost" });
      if (!r.ok) expect.fail(JSON.stringify(r.reason));
      s = r.state;
    }
    expect(s.cultivatedQi).toBe(gain * dailyLimit);
    const third = step(s, data, { type: "use_item", item: "pill_boost" });
    expect(!third.ok && third.reason).toEqual({ code: "pill_daily_limit", item: "pill_boost", limit: dailyLimit });
    const slept = step(s, data, { type: "sleep" });
    expect(slept.ok && step(slept.state, data, { type: "use_item", item: "pill_boost" }).ok).toBe(true);
  });

  it("the body pill: +1 body for good, the limit for a whole game from its data", () => {
    let s = at(1, { bag: { a_cloth_robe: 1, pill_body: maxUses + 1 } });
    for (let i = 0; i < maxUses; i++) {
      const r = step(s, data, { type: "use_item", item: "pill_body" });
      if (!r.ok) expect.fail(JSON.stringify(r.reason));
      s = step(r.state, data, { type: "sleep" }).state;
    }
    expect(s.stats.body).toBe(5 + maxUses);
    expect(s.pillUses).toEqual({ pill_body: maxUses });
    const sixth = step(s, data, { type: "use_item", item: "pill_body" });
    expect(!sixth.ok && sixth.reason).toEqual({ code: "pill_max_uses", item: "pill_body", limit: maxUses });
  });
});

// ---------------------------------------------------------------------------

describe("criterion 3: saves", () => {
  it("a version 3 save (and through it a version 2 one) loads and plays on (P3-08 raised the version to 5)", () => {
    expect(SAVE_VERSION).toBe(15); // P4-03 added the companion beast; P4-08 the training points; A0 split the save; ON-02 the world (city, sect id); ON-03 the sect token and stigma; ON-08 the stable; ON-07a the relic slot; ON-09 the city the player is in
    const s = at(1);
    const { breakthroughFails, foundation, pillUses, met, ...v3 } = singleStateOf(s);
    void [breakthroughFails, foundation, pillUses, met];
    const r = loadGame(JSON.stringify({ game: "wuxia-pwa", version: 3, state: { ...v3, relations: { n02_innkeeper: 250, n01_elder_chief: -400, n03_old_apothecary: 7 } } }));
    expect(r.ok && r.fromVersion).toBe(3);
    if (!r.ok) return;
    expect(r.state.relations).toEqual({ n02_innkeeper: 100, n01_elder_chief: -100, n03_old_apothecary: 7 });
    expect(r.state.breakthroughFails).toBe(0);
    expect(r.state.foundation).toBeNull();
    // 4 -> 5: everyone with a relationship value counts as met.
    expect(r.state.met).toEqual(["n01_elder_chief", "n02_innkeeper", "n03_old_apothecary"]);
    expect(step(r.state, data, attempt()).ok).toBe(true);

    const { pendingEvent, eventDays, relations, dayStatuses, unlocked, ...v2 } = v3;
    void [pendingEvent, eventDays, relations, dayStatuses, unlocked];
    const r2 = loadGame(JSON.stringify({ game: "wuxia-pwa", version: 2, state: v2 }));
    expect(r2.ok && r2.state).toEqual(s);
  });

  it("the migration passes a non-object on and leaves a non-object relations for the shape check", () => {
    expect(migrateV3toV4(7)).toBe(7);
    expect(migrateV3toV4({ day: 2, relations: "x" })).toEqual({ day: 2, relations: "x", breakthroughFails: 0, foundation: null, pillUses: {} });
  });

  it("a log with a failed and a successful breakthrough replays to the same state, byte for byte", () => {
    let s = newGame(data, { seed: 30, protagonist: "p_female" });
    let fails = 0;
    let wins = 0;
    for (let i = 0; i < 400 && (fails === 0 || wins < 2); i++) {
      const r = step(s, data, attempt("mind"));
      if (r.ok) {
        s = r.state;
        if (ofType(r.events, "breakthrough_rolled")[0]?.success) wins += 1;
        else fails += 1;
        continue;
      }
      if (r.reason.code === "day_over") s = step(s, data, { type: "sleep" }).state;
      else if (r.reason.code === "realm_locked" || r.reason.code === "realm_max") break;
      else if (r.reason.code === "in_event") {
        // A daily-life event came up: take the first open way that starts no fight and carry on.
        const event = r.reason.event;
        const way = [0, 1, 2, 3].map((choice) => step(s, data, { type: "choose", event, choice })).find((c) => c.ok && c.state.fight === null);
        if (!way?.ok) break;
        s = way.state;
      } else {
        const m = step(s, data, { type: "meditate" });
        s = m.ok ? m.state : step(s, data, { type: "sleep" }).state;
      }
    }
    expect(fails).toBeGreaterThan(0);
    expect(wins).toBeGreaterThan(0);
    const again = replay(data, s.origin, s.log);
    expect(again.ok).toBe(true);
    expect(serializeGame(again.state)).toBe(serializeGame(s));
    expect(loadGame(serializeGame(s))).toEqual({ ok: true, state: s, fromVersion: SAVE_VERSION });
  });
});

// ---------------------------------------------------------------------------

describe("criterion 11: from a new game to body training 2 with the game's own actions", () => {
  it("meditating and trying at home gets there; the number of days is reported", () => {
    let s = newGame(data, { seed: 20261201, protagonist: "p_male" });
    const target = realm(2);
    let actions = 0;
    while (s.realm < target.order && actions < 200) {
      actions += 1;
      const tryIt = step(s, data, attempt("body"));
      if (tryIt.ok) {
        s = tryIt.state;
        continue;
      }
      const m = step(s, data, { type: "meditate" });
      s = m.ok ? m.state : step(s, data, { type: "sleep" }).state;
    }
    expect(s.realm).toBe(target.order);
    expect(s.log.every((a) => !a.type.startsWith("tester_"))).toBe(true);
    console.log(`criterion 11: body training 2 reached on day ${s.day}, slot ${s.slot}, after ${s.log.length} actions`);
    expect(s.day).toBeLessThanOrEqual(3);
  });
});

// ---------------------------------------------------------------------------

describe("criterion 5 (tester): setting the realm keeps the state consistent", () => {
  it("into the foundation realm gives a foundation and the chapter flag; back below takes both away", () => {
    const s = at(2, { breakthroughFails: 3 });
    const up = step(s, data, { type: "tester_set_realm", realm: 7 });
    expect(up.ok && up.state.foundation).toBe(realm(7).qualities?.[0]?.id);
    expect(up.ok && up.state.flags).toContain(CHAPTER.endFlag);
    expect(up.ok && up.state.breakthroughFails).toBe(0);
    if (!up.ok) return;
    const down = step(up.state, data, { type: "tester_set_realm", realm: 3 });
    expect(down.ok && down.state.foundation).toBeNull();
    expect(down.ok && down.state.flags).not.toContain(CHAPTER.endFlag);
    const fails = step(s, data, { type: "tester_set_breakthrough_fails", count: 4 });
    expect(fails.ok && fails.state.breakthroughFails).toBe(4);
    expect(fails.ok && breakthroughView(fails.state, data)?.fails).toBe(4);
    const bad = step(s, data, { type: "tester_set_foundation", quality: "nope" });
    expect(!bad.ok && bad.reason.code).toBe("invalid_action");
  });
});
