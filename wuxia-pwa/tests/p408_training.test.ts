// P4-08: training core stats. The rules (threshold, cap, places, the sect's
// bonus), the save and replay, the views that say how to meet a missing
// requirement, the top bar's readiness, the three numbers P4-04's screens had
// worked out themselves, and the test that no requirement of realms.json is a
// dead end. Every number of the rules is read from rules.ts or the data.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import {
  type Action,
  breakthroughView,
  combatStats,
  type CoreStats,
  type GameState,
  loadGame,
  newGame,
  placesBuying,
  playerView,
  type Reason,
  replay,
  serializeGame,
  statGainOf,
  step,
  type StepEvent,
  TRAINING,
  trainingView,
} from "../src/engine";
import { buildScene } from "../src/ui/scene/plan";
import { chanceOf, chanceParts, nextRealmOf } from "../src/engine/breakthrough";
import { critChance, dodgeCommandChance, resistChance, skillMult } from "../src/engine/combat/formulas";
import { effectiveStats } from "../src/engine/derived";
import { migrateV8toV9 } from "../src/engine/save";
import { trainCap, trainThreshold } from "../src/engine/training";
import { withOneMore } from "../src/engine/trainingView";
import { CORE_STATS, type CoreStat, type GameData } from "../src/schema";
import { buildTale } from "../src/ui/events/tale";
import { reasonSentence } from "../src/ui/text/thai";
import { wayLine } from "../src/ui/text/training";
import { singleStateOf } from "./engine_helpers";

const data: GameData = { ...gameData, events: [] };
const SEED = 20261202;
const fresh = (): GameState => newGame(data, { seed: SEED, protagonist: "p_male" });
const maxRealm = Math.max(...data.realms.map((r) => r.order));

function ok(s: GameState, a: Action, d: GameData = data): { state: GameState; events: StepEvent[] } {
  const r = step(s, d, a);
  if (!r.ok) throw new Error(`${a.type} refused: ${JSON.stringify(r.reason)}`);
  return { state: r.state, events: r.events };
}
function refused(s: GameState, a: Action, d: GameData = data): Reason {
  const r = step(s, d, a);
  if (r.ok) throw new Error(`${a.type} was not refused`);
  return r.reason;
}
/** Trains `stat` at the current place until it rises once; sleeps (at home) when the day runs out. */
function trainOnce(s: GameState, stat: CoreStat): { state: GameState; sessions: number } {
  const from = s.stats[stat];
  let state = s;
  let sessions = 0;
  while (state.stats[stat] === from) {
    if (state.slot >= 6) state = { ...state, slot: 0, daily: {} };
    state = ok(state, { type: "train_stat", stat }).state;
    sessions += 1;
    if (sessions > 100) throw new Error("no rise");
  }
  return { state, sessions };
}

// ---------------------------------------------------------------------------
// Criterion 4: the rules

describe("criterion 4: threshold, cap, places", () => {
  it("the threshold of every value from 5 to the highest cap is the rule's, and a session at home gives its points", () => {
    const top = trainCap(maxRealm);
    for (let v = 5; v < top; v++) {
      const s: GameState = { ...fresh(), realm: maxRealm, stats: { ...fresh().stats, wit: v } };
      const { state, sessions } = trainOnce(s, "wit");
      const need = Math.max(TRAINING.thresholdMin, v - TRAINING.thresholdOffset);
      expect(trainThreshold(v), `value ${v}`).toBe(need);
      expect(sessions, `value ${v}`).toBe(Math.ceil(need / TRAINING.pointsPerSlot));
      expect(state.stats.wit).toBe(v + 1);
      expect(state.training.wit).toBe(0);
    }
  });

  it("the cap of every realm is capBase + its order; at the cap the stat is refused with its own code, other stats are not", () => {
    for (const r of data.realms) {
      const cap = TRAINING.capBase + r.order;
      expect(trainCap(r.order)).toBe(cap);
      const s: GameState = { ...fresh(), realm: r.order, stats: { ...fresh().stats, body: cap } };
      expect(refused(s, { type: "train_stat", stat: "body" })).toEqual({ code: "stat_at_cap", stat: "body", cap, realm: r.order });
      expect(step(s, data, { type: "train_stat", stat: "luck" }).ok).toBe(true);
      // one below the cap trains up to it, and the points left are dropped there
      const below: GameState = { ...s, stats: { ...s.stats, body: cap - 1 }, training: { ...s.training, body: trainThreshold(cap - 1) - 1 } };
      const after = ok(below, { type: "train_stat", stat: "body" });
      expect(after.state.stats.body).toBe(cap);
      expect(after.state.training.body).toBe(0);
      expect(after.events.find((e) => e.type === "train_points")).toMatchObject({ need: null, cap });
    }
  });

  it("at the cap, a pill and a breakthrough still raise the stat, and what they give counts against the cap", () => {
    const cap = trainCap(3);
    const s: GameState = { ...fresh(), realm: 3, stats: { ...fresh().stats, mind: cap }, bag: { a_cloth_robe: 1, pill_mind: 1 } };
    const pill = ok(s, { type: "use_item", item: "pill_mind" });
    expect(pill.state.stats.mind).toBe(cap + 1);
    expect(refused(pill.state, { type: "train_stat", stat: "mind" })).toMatchObject({ code: "stat_at_cap" });
    const minor: GameState = { ...fresh(), realm: 1, stats: { ...fresh().stats, luck: trainCap(1) }, cultivatedQi: 100 };
    let t = minor;
    for (let i = 0; t.realm === 1 && i < 20; i++) t = ok({ ...t, slot: 0, cultivatedQi: 100 }, { type: "breakthrough", pill: null, stat: "luck" }).state;
    expect(t.stats.luck).toBe(trainCap(1) + 1);
  });

  it("the sect yard: disciples only, the bonus of the data for the stat it names and the default for the others", () => {
    const yard = data.locations.find((l) => l.statTraining?.disciples === true);
    expect(yard?.id).toBe("sect_yard");
    const bonus = yard?.statTraining?.points ?? {};
    const s: GameState = { ...fresh(), realm: 3, location: "sect_yard" };
    expect(refused(s, { type: "train_stat", stat: "body" })).toEqual({ code: "not_disciple" });
    const disciple: GameState = { ...s, sect: { ...s.sect, rank: "outer" } };
    for (const stat of CORE_STATS) {
      const e = ok(disciple, { type: "train_stat", stat }).events.find((x) => x.type === "train_points");
      expect(e, stat).toMatchObject({ gained: bonus[stat] ?? TRAINING.pointsPerSlot });
    }
    expect(Object.keys(bonus)).toEqual(["body"]);
    // at home a disciple gets the default for body too
    const home: GameState = { ...disciple, location: "home" };
    expect(ok(home, { type: "train_stat", stat: "body" }).events.find((x) => x.type === "train_points")).toMatchObject({ gained: TRAINING.pointsPerSlot });
  });

  it("anywhere else: not_training_place naming the places; no slot left: day_over", () => {
    const s: GameState = { ...fresh(), location: "market" };
    expect(refused(s, { type: "train_stat", stat: "mind" })).toEqual({ code: "not_training_place", places: ["home", "sect_yard"] });
    expect(refused({ ...fresh(), slot: 6 }, { type: "train_stat", stat: "mind" })).toEqual({ code: "day_over" });
    const t = ok(fresh(), { type: "train_stat", stat: "mind" });
    expect(t.state.slot).toBe(TRAINING.slots);
  });

  it("what the view says one more point gives is the difference of the engine's values after the rise", () => {
    const s: GameState = { ...fresh(), realm: 4, stats: { body: 7, qi: 6, mind: 8, wit: 5, luck: 9 }, cultivatedQi: 600 };
    for (const stat of CORE_STATS) {
      const gains = Object.fromEntries(statGainOf(s, data, stat).map((g) => [g.kind, g.delta]));
      const up = withOneMore(s, stat);
      const a = combatStats(s, data);
      const b = combatStats(up, data);
      for (const k of ["maxHp", "atk", "def", "maxCastingQi", "spd"] as const) expect(gains[k] ?? 0, `${stat} ${k}`).toBe(b[k] - a[k]);
      const next = nextRealmOf(s, data);
      if (next) expect(gains.breakthrough ?? 0, `${stat} breakthrough`).toBe(chanceOf(chanceParts(up, data, next, null)) - chanceOf(chanceParts(s, data, next, null)));
      const e0 = effectiveStats(s, data);
      const e1 = effectiveStats(up, data);
      const near = (x: number) => Math.round(x * 10000) / 100;
      expect(gains.crit ?? 0).toBeCloseTo(near(critChance(e1.mind)) - near(critChance(e0.mind)), 6);
      expect(gains.resist ?? 0).toBeCloseTo(near(resistChance(e1.mind)) - near(resistChance(e0.mind)), 6);
      expect(gains.dodge ?? 0).toBeCloseTo(near(dodgeCommandChance(e1.wit)) - near(dodgeCommandChance(e0.wit)), 6);
      expect(gains.skillPower ?? 0).toBeCloseTo(near(skillMult(1, e1.qi)) - near(skillMult(1, e0.qi)), 6);
    }
    // and after a real session that raised body, max hp moved by what the view said
    const view = trainingView({ ...s, training: { ...s.training, body: trainThreshold(7) - 1 } }, data);
    const said = view.stats.find((x) => x.stat === "body")?.gains.find((g) => g.kind === "maxHp")?.delta;
    const done = ok({ ...s, training: { ...s.training, body: trainThreshold(7) - 1 } }, { type: "train_stat", stat: "body" }).state;
    expect(combatStats(done, data).maxHp - combatStats(s, data).maxHp).toBe(said);
  });
});

// ---------------------------------------------------------------------------
// Criterion 3: saves

describe("criterion 3: saves and replay", () => {
  it("a version 8 save loads with no training points, and every older one still loads", () => {
    const s = ok(fresh(), { type: "meditate" }).state;
    const { training: _t, ...v8 } = singleStateOf(s);
    void _t;
    const r = loadGame(JSON.stringify({ game: "wuxia-pwa", version: 8, state: v8 }));
    expect(r.ok && r.state).toEqual(s);
    expect(migrateV8toV9(v8)).toEqual(singleStateOf(s));
    expect(migrateV8toV9("x")).toBe("x");
  });

  it("a log with training sessions replays to the same state, byte for byte", () => {
    let s = fresh();
    const actions: Action[] = [
      { type: "train_stat", stat: "mind" },
      { type: "meditate" },
      { type: "train_stat", stat: "mind" },
      { type: "train_stat", stat: "body" },
      { type: "sleep" },
      { type: "train_stat", stat: "wit" },
      { type: "travel", to: "market" },
    ];
    for (const a of actions) s = ok(s, a).state;
    const again = replay(data, s.origin, s.log);
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(serializeGame(again.state)).toBe(serializeGame(s));
    const loaded = loadGame(serializeGame(s));
    expect(loaded.ok && serializeGame(loaded.state)).toBe(serializeGame(s));
  });
});

// ---------------------------------------------------------------------------
// Criterion 7: the owner's state

describe("criterion 7: the owner's day-16 state says the way", () => {
  // Body training, step 3, body picked at both steps, mind 5, the scroll in the bag, cultivated qi past the mark.
  const owner: GameState = {
    ...fresh(),
    day: 16,
    realm: 3,
    stats: { body: 7, qi: 5, mind: 5, wit: 5, luck: 5 },
    cultivatedQi: 520,
    bag: { a_cloth_robe: 1, it_ancient_scroll: 1 },
  };

  it("the breakthrough view: mind short by 3, train so many times or buy the calm-mind pill", () => {
    const v = breakthroughView(owner, data);
    const mind = v?.requirements.find((p) => p.kind === "statMin");
    expect(mind).toMatchObject({ stat: "mind", have: 5, need: 8, met: false });
    const need = 8 - 5;
    // the times are the rule's: thresholds of 5, 6 and 7 at the default points
    const times = [5, 6, 7].reduce((a, v2) => a + Math.ceil(trainThreshold(v2) / TRAINING.pointsPerSlot), 0);
    expect(mind?.ways).toEqual([
      { kind: "train", stat: "mind", times, capped: false, places: ["home", "sect_yard"], verdict: { ok: true } },
      { kind: "buy", item: "pill_mind", place: "apothecary", price: 60, qty: need, open: true },
    ]);
    expect(times).toBe(6); // n - 4 (the work order's n - 2 gave 12; see the hand-in)
    const lines = (mind?.ways ?? []).map((w) => wayLine(w, gameData));
    expect(lines[0]).toContain("ฝึกจิตอีก 6 ครั้ง");
    expect(lines[1]).toContain("ยาสงบจิต");
    // the scroll is held: no way is offered for it
    expect(v?.requirements.find((p) => p.kind === "hasItem")?.ways).toEqual([]);
  });

  it("the top bar is not 'ready'; it is once the mind is there, and the training ways went", () => {
    expect(playerView(owner, data).breakthroughReady).toBe("qi_only");
    let s = owner;
    while (s.stats.mind < 8) s = trainOnce(s, "mind").state;
    expect(playerView(s, data).breakthroughReady).toBe("ready");
    expect(breakthroughView({ ...s, slot: 0 }, data)?.verdict).toEqual({ ok: true });
    expect(playerView({ ...owner, cultivatedQi: 10 }, data).breakthroughReady).toBe("gathering");
  });

  it("before a step inside a stage the view names the next major step's stat and how far short", () => {
    const s: GameState = { ...owner, realm: 2, cultivatedQi: 250 };
    expect(breakthroughView(s, data)?.nextMajor).toEqual({
      realm: { order: 4, name: data.realms.find((r) => r.order === 4)?.name, stage: "qi_gathering", major: true },
      stats: [{ stat: "mind", need: 8, have: 5, short: 3 }],
    });
    expect(breakthroughView(owner, data)?.nextMajor).toBeNull(); // the next step is itself the major one
  });

  it("the training view at home: five stats, caps of the realm, one point a session, verdicts of the engine", () => {
    const v = trainingView(owner, data);
    expect(v.here).toBe(true);
    expect(v.cap).toBe(trainCap(3));
    expect(v.stats.map((x) => [x.stat, x.base, x.points, x.need, x.perSession])).toEqual(
      CORE_STATS.map((k) => [k, owner.stats[k], 0, trainThreshold(owner.stats[k]), TRAINING.pointsPerSlot]),
    );
    expect(v.stats.every((x) => x.verdict.ok)).toBe(true);
    const market = trainingView({ ...owner, location: "market" }, data);
    expect(market.here).toBe(false);
    expect(market.why).toMatchObject({ ok: false, reason: { code: "not_training_place" } });
    expect(reasonSentence({ code: "stat_at_cap", stat: "mind", cap: 9, realm: 3 }, { data: gameData })).toMatch(/จิต.*9/);
  });
});

// ---------------------------------------------------------------------------
// Criterion 6: no dead end

/**
 * Whether a player who chose badly can still meet every requirement of every
 * realm by actions of their own: at each realm the stats are the worst a
 * player can have (5 to start, the major steps' +1 to all, and every minor
 * step's point put in a stat no realm asks for); no event ever happens; the
 * calm-mind pill and every other stat pill is left out. A stat must be
 * trainable to its need with step() before the cap of the realm stops it; an
 * item must have a way the player chooses (a shop, a recipe, the craftsman,
 * the sect, a monster's drop) or come from the opening story, which every
 * game plays (a `priority` event whose conditions are flags of that same
 * story). Returns the problems; [] when there is no dead end.
 */
function deadEnds(d: GameData): string[] {
  const problems: string[] = [];
  const asked = new Set<CoreStat>(d.realms.flatMap((r) => Object.keys(r.requires.statMin ?? {}) as CoreStat[]));
  const waste = CORE_STATS.find((k) => !asked.has(k)) ?? "luck";
  const realms = [...d.realms].sort((a, b) => a.order - b.order);
  const stats: CoreStats = { body: 5, qi: 5, mind: 5, wit: 5, luck: 5 };
  const story = new Set(d.events.filter((e) => e.priority === true && e.id.startsWith("intro_")).map((e) => e.id));
  for (const next of realms.slice(1)) {
    const base = newGame(d, { seed: SEED, protagonist: "p_female" });
    let s: GameState = { ...base, realm: next.order - 1, stats: { ...stats }, location: "home", cultivatedQi: next.qiRequired };
    for (const [stat, need] of Object.entries(next.requires.statMin ?? {}) as [CoreStat, number][]) {
      for (let guard = 0; s.stats[stat] < need; guard++) {
        if (s.slot >= 6) s = { ...s, slot: 0, daily: {} };
        const r = step(s, d, { type: "train_stat", stat });
        if (!r.ok || guard > 500) {
          problems.push(`realm ${next.order}: ${stat} ${need} cannot be reached by training from ${stats[stat]} (${r.ok ? "too long" : r.reason.code})`);
          break;
        }
        s = r.state;
      }
    }
    const item = next.requires.hasItem;
    if (item !== undefined) {
      const sold = d.locations.some((l) => l.shop?.sells.some((x) => x.item === item));
      const brewed = d.recipes.some((r) => r.product === item || Object.values(r.choiceProducts ?? {}).includes(item));
      const crafted = d.items.some((i) => i.id === item && "craft" in i && i.craft !== undefined);
      const exchanged = d.locations.some((l) => l.sect?.exchange.some((o) => o.item === item));
      const dropped = d.monsters.some((m) => m.drops.some((x) => x.item === item));
      const told = d.events.some(
        (e) =>
          story.has(e.id) &&
          (e.when.flags ?? []).every((f) => d.events.some((o) => story.has(o.id) && JSON.stringify(o).includes(`"setFlag":"${f}"`))) &&
          JSON.stringify(e.choices).includes(`"give":"${item}"`),
      );
      if (!(sold || brewed || crafted || exchanged || dropped || told)) problems.push(`realm ${next.order}: no way to come by ${item}`);
    }
    // what reaching it gives, the worst way
    if (next.major) for (const k of CORE_STATS) stats[k] += 1;
    else stats[waste] += 1;
  }
  return problems;
}

describe("criterion 6: no requirement is a dead end", () => {
  it("every realm of realms.json can be reached from the worst start, by the player's own actions", () => {
    expect(deadEnds(gameData)).toEqual([]);
  });

  it("the check fails with the data before P4-08 (no place to train), the calm-mind pill not counted", () => {
    const before: GameData = { ...gameData, locations: gameData.locations.map(({ statTraining: _st, ...l }) => l) };
    const found = deadEnds(before);
    expect(found.some((p) => p.startsWith("realm 4: mind 8"))).toBe(true);
  });

  it("and it notices an item nobody gives", () => {
    const realms = gameData.realms.map((r) => (r.order === 4 ? { ...r, requires: { ...r.requires, hasItem: "it_hunter_notes_x" } } : r));
    expect(deadEnds({ ...gameData, realms, items: gameData.items })).toContain("realm 4: no way to come by it_hunter_notes_x");
  });
});

// ---------------------------------------------------------------------------
// Criterion 9 and the requests of P4-04

describe("what P4-04's screens worked out is the engine's now", () => {
  it("roundsLeft counts the round about to be played", async () => {
    const { fightView } = await import("../src/engine");
    let s = fresh();
    s = ok(s, { type: "tester_start_fight", monster: "h05_training_dummy" }).state;
    s = { ...s, fight: s.fight ? { ...s.fight, roundLimit: 8 } : null };
    expect(fightView(s, data)?.roundsLeft).toBe(8);
    const after = ok(s, { type: "fight", command: { kind: "guard" } }).state;
    if (after.fight) expect(fightView(after, data)?.roundsLeft).toBe(7);
    expect(fightView({ ...s, fight: s.fight ? { ...s.fight, roundLimit: null } : null }, data)?.roundsLeft).toBeNull();
  });

  it("placesBuying names every shop that pays for a thing, none for a story item", () => {
    const herb = gameData.items.find((i) => i.id === "mat_spirit_herb");
    const scroll = gameData.items.find((i) => i.id === "it_ancient_scroll");
    expect(herb && placesBuying(gameData, herb)).toEqual(["market", "apothecary"]);
    expect(scroll && placesBuying(gameData, scroll)).toEqual([]);
  });

  it("breakthroughView for a picked foundation pill: its quality, its verdict", () => {
    const s: GameState = { ...fresh(), realm: 6, cultivatedQi: 2500, bag: { a_cloth_robe: 1, pill_foundation: 1, pill_foundation_mid: 1 } };
    const own = breakthroughView(s, data);
    expect(own?.foundationChoice).toBe("pill_foundation_mid");
    const low = breakthroughView(s, data, "home", "pill_foundation");
    expect(low?.foundationChoice).toBe("pill_foundation");
    expect(low?.foundation?.quality).toBe("common");
    expect(low?.verdict).toEqual({ ok: true });
    expect(breakthroughView(s, data, "home", "pill_foundation_high")?.foundationChoice).toBe("pill_foundation_mid");
  });

  it("the three stand-ins are gone from the screens", () => {
    const read = (f: string) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), "utf8");
    expect(read("screens/BattleScreen.tsx")).not.toMatch(/limit - shown\.round/);
    expect(read("components/ItemUses.tsx")).not.toMatch(/\.buys/);
    expect(read("screens/BreakthroughScreen.tsx")).not.toMatch(/canDo\([^)]*actionWith/);
  });
});

// ---------------------------------------------------------------------------
// The scene and the event screen

describe("the training scene and the bond lines", () => {
  it("each stat has at least two sets of its own, the yard its own lead, and nothing in English", () => {
    const s: GameState = { ...fresh(), realm: maxRealm };
    const seen = new Map<CoreStat, Set<string>>();
    let state = s;
    for (let i = 0; i < 10; i++) {
      for (const stat of CORE_STATS) {
        const r = ok({ ...state, slot: 0 }, { type: "train_stat", stat });
        const plan = buildScene({ type: "train_stat", stat }, state, r.state, gameData);
        expect(plan?.lines).toHaveLength(3);
        for (const l of plan?.lines ?? []) expect(l).not.toMatch(/[A-Za-z_{}]|undefined/);
        seen.set(stat, (seen.get(stat) ?? new Set()).add(plan?.lines.slice(1).join("|") ?? ""));
        state = r.state;
      }
    }
    for (const stat of CORE_STATS) expect(seen.get(stat)?.size ?? 0, stat).toBeGreaterThanOrEqual(2);
    // the pairs of different stats differ
    expect(new Set(CORE_STATS.map((k) => [...(seen.get(k) ?? [])].sort().join("/"))).size).toBe(CORE_STATS.length);
    const yard: GameState = { ...s, location: "sect_yard", sect: { ...s.sect, rank: "outer" } };
    const r = ok(yard, { type: "train_stat", stat: "body" });
    const home = buildScene({ type: "train_stat", stat: "body" }, s, ok(s, { type: "train_stat", stat: "body" }).state, gameData);
    expect(buildScene({ type: "train_stat", stat: "body" }, yard, r.state, gameData)?.lines[0]).not.toBe(home?.lines[0]);
  });

  it("an event's bond change is a line of what changed; a joining beast's bond is not told twice", () => {
    const base = fresh();
    const view = { id: "x", title: "", text: "", art: null, choices: [{ index: 0 }] } as never;
    const step1 = {
      seq: 1,
      view,
      choice: 0,
      before: base,
      after: base,
      events: [
        { type: "event_outcome", event: "x", choice: 0, success: null, text: "t" },
        { type: "pet_bond", pet: "pet_bird", delta: 5, bond: 15, level: 2, source: "event" },
        { type: "pet_level", pet: "pet_bird", level: 2, from: 1 },
        { type: "event_ended", event: "x" },
      ],
    } as never;
    const tale = buildTale(step1, gameData);
    expect(tale.lines.map((l) => [l.kind, l.amount])).toEqual([
      ["pet_bond:pet_bird", "+5"],
      ["pet_level:pet_bird", null],
    ]);
    for (const l of tale.lines) expect(l.label).not.toMatch(/[A-Za-z_]|undefined/);
    const joined = {
      ...(step1 as object),
      events: [
        { type: "unlocked", kind: "pet", id: "pet_bird" },
        { type: "pet_joined", pet: "pet_bird" },
        { type: "pet_bond", pet: "pet_bird", delta: 5, bond: 5, level: 1, source: "event" },
        { type: "event_ended", event: "x" },
      ],
    } as never;
    expect(buildTale(joined, gameData).lines.filter((l) => l.kind.startsWith("pet_"))).toEqual([]);
  });
});
