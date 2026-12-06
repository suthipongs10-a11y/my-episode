// Plays the rows: every matchup of tables.ts expanded into rows, each fought
// `runs` times with seeds 1, 2, 3 ..., measured from the fight's own events.
//
// A fight is driven exactly as the streak handler drives one (startFight, then
// playRound with a command the rules accept, attack when they refuse it), on a
// single draft state. That is what step() does for a `fight` action minus the
// copy of the whole state and the action log on every command, which a
// simulator has no use for: the rules applied are the same functions.
import type { GameData } from "../../src/schema";
import { DAY_SLOTS, type FightCommand, fightView, type GameState, newGame, type StepEvent } from "../../src/engine";
import { combatStats } from "../../src/engine/derived";
import type { StepContext } from "../../src/engine/handler";
import { playRound, startFight } from "../../src/engine/combat/fight";
import { commandReason } from "../../src/engine/combat/hunting";
import { gearEffects } from "../../src/engine/combat/numbers";
import { createRng } from "../../src/engine/rng";
import { COMBAT } from "../../src/engine/rules";
import { POLICIES, type Seen } from "./policies";
import {
  DAY_SLOT,
  ITEM_ROWS,
  MATCHUPS,
  NIGHT_SLOT,
  PLAYERS,
  type PlayerKey,
  type PolicyKey,
  ROUND_LIMIT,
  type Side,
  type Target,
} from "./tables";

// ---------------------------------------------------------------------------
// Rows

export type RowKind = "main" | "extra" | "night" | "item";

export interface Row {
  /** Stable id: foe|player|policy|day or night|item. */
  key: string;
  foe: string;
  player: PlayerKey;
  policy: PolicyKey;
  night: boolean;
  /** An extra item carried (the torch), or null. */
  item: string | null;
  kind: RowKind;
  target: Target | null;
  /** P4-02: the fight ends after this many rounds (the sect exam's body stage); null for none. */
  roundLimit: number | null;
  /**
   * The opponent runs away by nature (behavior.escape): its getting away is
   * the designed end of the fight, so the row is judged on fights not lost
   * (won + opponent fled). The "won" column still counts kills only.
   */
  fleeCounts: boolean;
}

/** Wild opponents that can be met in the evening or at night get a night row. */
function metAtNight(data: GameData, foe: string): boolean {
  const m = data.monsters.find((x) => x.id === foe);
  if (!m || m.spawn !== "wild") return false;
  return m.habitats.some((h) => h.slots.some((s) => s === "any" || s === "evening" || s === "night"));
}

/**
 * The night row's target. Night is the risk the player chooses (+15% attack
 * for more drops), so above the normal tier the row is a comparison only; a
 * normal opponent must stay beatable at night as well.
 */
function nightTarget(data: GameData, foe: string, t: Target | null): Target | null {
  return data.monsters.find((x) => x.id === foe)?.tier === "normal" ? t : null;
}

/** The opponent can leave the fight on its own, by its behaviour or by one of its skills. */
function runsAway(data: GameData, foe: string): boolean {
  const m = data.monsters.find((x) => x.id === foe);
  if (!m) return false;
  if (m.behavior?.escape !== undefined) return true;
  return m.skills.some((id) => data.skills.find((k) => k.id === id)?.effects?.some((e) => e.kind === "escape") ?? false);
}

/**
 * P4-02: the exam's opponent is fought as the exam fights it, within its round
 * limit (the sect's data); every other opponent has none.
 */
function examRounds(data: GameData, foe: string): number | null {
  const sect = data.locations.find((l) => l.sect !== undefined)?.sect;
  return sect && sect.exam.body.monster === foe ? sect.exam.body.rounds : null;
}

export function makeRow(data: GameData, foe: string, s: Side, kind: RowKind, night: boolean, item: string | null): Row {
  return {
    key: [foe, s.player, s.policy, night ? "night" : "day", item ?? "-"].join("|"),
    foe,
    player: s.player,
    policy: s.policy,
    night,
    item,
    kind,
    target: night ? nightTarget(data, foe, s.target) : s.target,
    roundLimit: examRounds(data, foe),
    fleeCounts: runsAway(data, foe),
  };
}

/** Every row, in table order: per opponent the main row, its item row, its night row, then the extra rows. */
export function expandRows(data: GameData): Row[] {
  const rows: Row[] = [];
  for (const mu of MATCHUPS) {
    for (const foe of mu.foes) {
      rows.push(makeRow(data, foe, mu.main, "main", false, null));
      const item = ITEM_ROWS[foe];
      if (item !== undefined) rows.push(makeRow(data, foe, mu.main, "item", false, item));
      if (metAtNight(data, foe)) rows.push(makeRow(data, foe, mu.main, "night", true, null));
      for (const x of mu.extra) rows.push(makeRow(data, foe, x, "extra", false, null));
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------
// The player of a row

/** The standard player of `key`, outside any fight, hp and casting qi full, knowing every opponent of the fight. */
export function standardPlayer(data: GameData, key: PlayerKey, opts: { night: boolean; item: string | null; foes: string[] }): GameState {
  const spec = PLAYERS[key];
  const s = newGame(data, { seed: 1, protagonist: "p_male" });
  s.realm = spec.realm;
  s.stats = { ...spec.stats };
  s.skills = [...spec.skills];
  s.loadout = [0, 1, 2, 3].map((i) => spec.skills[i] ?? null);
  s.equipment = { weapon: spec.weapon, armor: spec.armor, accessory: null, sectToken: null, relic: null };
  s.bag = { [spec.armor]: 1, ...(spec.weapon ? { [spec.weapon]: 1 } : {}), ...(opts.item ? { [opts.item]: 1 } : {}) };
  s.belt = [null, null, null, null];
  s.location = "forest";
  s.slot = DAY_SLOTS.indexOf(opts.night ? NIGHT_SLOT : DAY_SLOT);
  for (const id of opts.foes) s.legacy.knowledge[id] = spec.knowledge;
  const max = combatStats(s, data);
  s.hp = max.maxHp;
  s.castingQi = max.maxCastingQi;
  return s;
}

// ---------------------------------------------------------------------------
// One fight

export type Outcome = "won" | "lost" | "fled" | "foe_fled" | "unfinished";

export interface FightRecord {
  outcome: Outcome;
  rounds: number;
  /** hp left as a fraction of max, at the end. */
  hpLeft: number;
  qiSpent: number;
  /** Player decisions (rounds not lost to a stun), and those taken with too little qi for any qi skill that deals damage. */
  decisions: number;
  starved: number;
  /** Commands the player gave, by kind (after a refused one became attack). */
  commands: Record<string, number>;
  dealt: number;
  taken: number;
  /** Damage taken by source: a foe move id, "attack", "copy:<skill>" or "tick:<status>". */
  sources: Record<string, number>;
  ultCharges: number;
  ultReleases: number;
  ultDamage: number;
  interruptTries: number;
  interrupts: number;
  events: StepEvent[];
}

const add = (rec: Record<string, number>, key: string, n: number) => {
  rec[key] = (Object.hasOwn(rec, key) ? (rec[key] ?? 0) : 0) + n;
};

/** Plays one fight of `row` from `base` with seed `seed`. */
export function playFight(data: GameData, base: GameState, row: Row, seed: number, keepEvents = false): FightRecord {
  const draft = structuredClone(base);
  const events: StepEvent[] = [];
  const rng = createRng(seed);
  const ctx: StepContext = { rng, emit: (e) => events.push(e) };
  const policy = POLICIES[row.policy];
  const self: Seen["self"] = { weaponElement: gearEffects(draft, data).weaponElement, qiStat: draft.stats.qi };
  const skillCost = new Map(data.skills.flatMap((s) => (s.owner === "player" ? [[s.id, s.qiCost] as const] : [])));
  const ultimateIds = new Set(data.monsters.flatMap((m) => m.ultimates.map((u) => u.id)));
  const playerSkillIds = new Set(skillCost.keys());

  startFight(draft, data, { opponents: [row.foe], kind: "scripted", depth: null, roundLimit: row.roundLimit }, ctx);
  const rec: FightRecord = {
    outcome: "unfinished",
    rounds: 0,
    hpLeft: 0,
    qiSpent: 0,
    decisions: 0,
    starved: 0,
    commands: {},
    dealt: 0,
    taken: 0,
    sources: {},
    ultCharges: 0,
    ultReleases: 0,
    ultDamage: 0,
    interruptTries: 0,
    interrupts: 0,
    events: [],
  };
  let rounds = 0;
  while (draft.fight && rounds < ROUND_LIMIT) {
    const view = fightView(draft, data);
    if (!view) break;
    let cmd: FightCommand = policy({ view, log: events, self });
    if (commandReason(draft, data, cmd) !== null) cmd = { kind: "attack" };
    const stunned = draft.fight.player.statuses.some((s) => s.status === "stun");
    if (!stunned) {
      rec.decisions += 1;
      const qiSkills = view.skills.filter((c) => c.skill !== null && c.skill.mult !== null && c.skill.qiCost > 0);
      if (qiSkills.length > 0 && qiSkills.every((c) => !c.verdict.ok && c.verdict.reason.code === "not_enough_qi")) rec.starved += 1;
    }
    const before = events.length;
    playRound(draft, data, cmd, ctx);
    for (let i = before; i < events.length; i++) {
      const e = events[i];
      if (e?.type === "fight_round") rounds += 1;
    }
  }
  const max = combatStats(draft, data).maxHp;
  for (const e of events) {
    switch (e.type) {
      case "fight_ended":
        // P4-02: a round limit that ran out is a fight not finished in time.
        rec.outcome = e.outcome === "time_up" ? "unfinished" : e.outcome;
        break;
      case "fight_turn":
        if (e.side === "player") {
          add(rec.commands, e.kind, 1);
          if (e.kind === "skill" && e.move !== null) rec.qiSpent += skillCost.get(e.move) ?? 0;
        } else if (e.ultimate && e.kind === "charge") rec.ultCharges += 1;
        else if (e.ultimate && e.kind === "release") rec.ultReleases += 1;
        break;
      case "fight_hit":
        if (e.by === "player") rec.dealt += e.damage;
        else {
          rec.taken += e.damage;
          const move = e.move ?? "attack";
          const key = playerSkillIds.has(move) ? `copy:${move}` : move;
          add(rec.sources, key, e.damage);
          if (ultimateIds.has(move)) rec.ultDamage += e.damage;
        }
        break;
      case "fight_tick":
        if (e.target === "player") {
          rec.taken += e.damage;
          add(rec.sources, `tick:${e.status}`, e.damage);
        }
        break;
      case "fight_interrupt":
        rec.interruptTries += 1;
        if (e.success) rec.interrupts += 1;
        break;
    }
  }
  rec.rounds = rounds;
  // A loss sets hp to COMBAT.lossHp after the fight; only a win's hp is reported.
  rec.hpLeft = rec.outcome === "lost" ? 0 : max > 0 ? draft.hp / max : 0;
  if (keepEvents) rec.events = events;
  return rec;
}

// ---------------------------------------------------------------------------
// A row

export interface RowResult {
  row: Row;
  runs: number;
  outcomes: Record<Outcome, number>;
  rounds: { p10: number; p50: number; p90: number };
  /** Median hp left in won fights, as a fraction of max; null when none was won. */
  hpLeftWin: number | null;
  qiSpent: number;
  /** Share of player decisions made with too little qi for any damaging qi skill. */
  starvedShare: number;
  /** Command kinds as shares of all player turns. */
  commands: Record<string, number>;
  dealtPerRound: number;
  takenPerRound: number;
  /** The opponent has an ultimate: per fight averages; null otherwise. */
  ultimate: null | { charges: number; releases: number; interrupts: number; interruptTries: number; damageShare: number };
  /** Every source of damage taken, as shares of all damage taken, largest first. */
  sources: { source: string; share: number }[];
}

/** Nearest-rank percentile of a sorted list. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[i] ?? 0;
}

/**
 * P4-01: the standard player with some pieces swapped for others (the gear
 * comparison rows of scripts/sim/gear.ts), hp and casting qi refilled to the
 * new maximums. The standard rows never call this.
 */
export function withGear(data: GameData, base: GameState, gear: Partial<GameState["equipment"]>): GameState {
  const s = structuredClone(base);
  for (const [slot, id] of Object.entries(gear) as [keyof GameState["equipment"], string | null][]) {
    const old = s.equipment[slot];
    if (old !== null) delete s.bag[old];
    s.equipment[slot] = id;
    if (id !== null) s.bag[id] = 1;
  }
  const max = combatStats(s, data);
  s.hp = max.maxHp;
  s.castingQi = max.maxCastingQi;
  return s;
}

/** Plays a row `runs` times. `start` (P4-01): the player to fight with, the row's standard player when omitted. */
export function simulateRow(data: GameData, row: Row, runs: number, start?: GameState): RowResult {
  const foes = [row.foe];
  const base = start ?? standardPlayer(data, row.player, { night: row.night, item: row.item, foes });
  const outcomes: Record<Outcome, number> = { won: 0, lost: 0, fled: 0, foe_fled: 0, unfinished: 0 };
  const rounds: number[] = [];
  const hpWin: number[] = [];
  const qi: number[] = [];
  const commands: Record<string, number> = {};
  const sources: Record<string, number> = {};
  let decisions = 0;
  let starved = 0;
  let dealt = 0;
  let taken = 0;
  let totalRounds = 0;
  let ultCharges = 0;
  let ultReleases = 0;
  let ultDamage = 0;
  let interrupts = 0;
  let interruptTries = 0;
  for (let seed = 1; seed <= runs; seed++) {
    const r = playFight(data, base, row, seed);
    outcomes[r.outcome] += 1;
    rounds.push(r.rounds);
    totalRounds += r.rounds;
    if (r.outcome === "won") hpWin.push(r.hpLeft);
    qi.push(r.qiSpent);
    decisions += r.decisions;
    starved += r.starved;
    for (const [k, n] of Object.entries(r.commands)) add(commands, k, n);
    for (const [k, n] of Object.entries(r.sources)) add(sources, k, n);
    dealt += r.dealt;
    taken += r.taken;
    ultCharges += r.ultCharges;
    ultReleases += r.ultReleases;
    ultDamage += r.ultDamage;
    interrupts += r.interrupts;
    interruptTries += r.interruptTries;
  }
  const byNum = (a: number, b: number) => a - b;
  rounds.sort(byNum);
  hpWin.sort(byNum);
  qi.sort(byNum);
  const turns = Object.values(commands).reduce((a, b) => a + b, 0);
  const hasUltimate = (data.monsters.find((m) => m.id === row.foe)?.ultimates.length ?? 0) > 0;
  return {
    row,
    runs,
    outcomes,
    rounds: { p10: percentile(rounds, 0.1), p50: percentile(rounds, 0.5), p90: percentile(rounds, 0.9) },
    hpLeftWin: hpWin.length === 0 ? null : percentile(hpWin, 0.5),
    qiSpent: percentile(qi, 0.5),
    starvedShare: decisions === 0 ? 0 : starved / decisions,
    commands: Object.fromEntries(
      Object.keys(commands)
        .sort()
        .map((k) => [k, turns === 0 ? 0 : (commands[k] ?? 0) / turns]),
    ),
    dealtPerRound: totalRounds === 0 ? 0 : dealt / totalRounds,
    takenPerRound: totalRounds === 0 ? 0 : taken / totalRounds,
    ultimate: hasUltimate
      ? {
          charges: ultCharges / runs,
          releases: ultReleases / runs,
          interrupts: interrupts / runs,
          interruptTries: interruptTries / runs,
          damageShare: taken === 0 ? 0 : ultDamage / taken,
        }
      : null,
    sources: Object.entries(sources)
      .map(([source, n]) => ({ source, share: taken === 0 ? 0 : n / taken }))
      .sort((a, b) => b.share - a.share || (a.source < b.source ? -1 : a.source > b.source ? 1 : 0)),
  };
}

// ---------------------------------------------------------------------------
// Judging a row against its target

export interface Verdict {
  /** Has a target at all. */
  judged: boolean;
  ok: boolean;
  /** Percentage points outside the win range (0 inside it). */
  winGap: number;
  /** Rounds outside the range (0 inside it or with no rounds target). */
  roundsGap: number;
}

const outside = (x: number, r: { min: number | null; max: number | null }) =>
  r.min !== null && x < r.min ? x - r.min : r.max !== null && x > r.max ? x - r.max : 0;

export function winRate(r: RowResult): number {
  return r.runs === 0 ? 0 : r.outcomes.won / r.runs;
}

/** The rate the win target is held against: kills, plus the opponent's flight where that is its nature. */
export function judgedRate(r: RowResult): number {
  if (r.runs === 0) return 0;
  return (r.outcomes.won + (r.row.fleeCounts ? r.outcomes.foe_fled : 0)) / r.runs;
}

export function judge(r: RowResult): Verdict {
  const t = r.row.target;
  if (!t) return { judged: false, ok: true, winGap: 0, roundsGap: 0 };
  const winGap = outside(judgedRate(r), t.win) * COMBAT.percent;
  const roundsGap = t.rounds ? outside(r.rounds.p50, t.rounds) : 0;
  return { judged: true, ok: winGap === 0 && roundsGap === 0, winGap, roundsGap };
}
