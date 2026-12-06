// The one evaluator of `Condition` (src/schema/conditions.ts). Place unlocks
// use it now; events and realm requirements use it from phase 3.
//
// unmetParts() returns the part of a condition that does not hold, in the
// same shape, so a screen can say exactly what is missing ("from day 2",
// "realm 3") without knowing the rules. An empty object means it holds.
import type { Condition, DefeatCondition, GameData, RelationMin, SectRank, StatMin, TournamentResult } from "../schema";
import { SECT_RANKS } from "../schema";
import { countItem, effectiveStats } from "./derived";
import { bondFor, follower, petLevel } from "./pet";
import { relationLevel, relationValue, valueForLevel } from "./relations";
import { PET, RELATION } from "./rules";
import type { CoreStats, GameState } from "./state";

/** The follower's bond level; 0 without one (P4-03, ON-08). */
function petLevelOf(state: GameState): number {
  const p = follower(state);
  return p === null ? 0 : petLevel(p.bond);
}

/** Wins counted toward a `defeat` condition. */
export function defeatProgress(cond: DefeatCondition, state: GameState, data: GameData): number {
  const wins = defeatMatching(cond, state, data).map((m) => (Object.hasOwn(state.defeats, m.id) ? (state.defeats[m.id] ?? 0) : 0));
  return cond.distinct !== undefined ? wins.filter((w) => w > 0).length : wins.reduce((a, b) => a + b, 0);
}

/** ON-08: the monsters a `defeat` condition counts: only those met there in the player's city (ON-09: the one they are in now). */
function defeatMatching(cond: DefeatCondition, state: GameState, data: GameData) {
  return data.monsters.filter(
    (m) =>
      (cond.tier === undefined || m.tier === cond.tier) &&
      m.habitats.some(
        (h) =>
          h.location === cond.location &&
          (h.city === undefined || h.city === state.cityNow) &&
          (cond.depth === undefined || h.depth === undefined || h.depth === cond.depth),
      ),
  );
}

/**
 * Wins a `defeat` condition needs. ON-08: `distinct` asks at most as many
 * kinds as roam there wild in the player's city (a city's ground may hold
 * fewer kinds than the home forest).
 */
export function defeatNeed(cond: DefeatCondition, state: GameState, data: GameData): number {
  if (cond.distinct === undefined) return cond.count ?? 0;
  const wild = defeatMatching(cond, state, data).filter((m) => m.spawn === "wild").length;
  return wild > 0 ? Math.min(cond.distinct, wild) : cond.distinct;
}

/** The parts of `cond` that do not hold for this state; `{}` when all of it holds. */
export function unmetParts(cond: Condition, state: GameState, data: GameData): Condition {
  const out: Condition = {};
  if (cond.dayMin !== undefined && state.day < cond.dayMin) out.dayMin = cond.dayMin;
  if (cond.realmMin !== undefined && state.realm < cond.realmMin) out.realmMin = cond.realmMin;
  if (cond.realmMax !== undefined && state.realm > cond.realmMax) out.realmMax = cond.realmMax;
  if (cond.hasItem !== undefined && countItem(state, cond.hasItem) === 0) out.hasItem = cond.hasItem;
  if (cond.statMin !== undefined) {
    const stats = effectiveStats(state, data);
    const short: StatMin = {};
    for (const [stat, min] of Object.entries(cond.statMin) as [keyof CoreStats, number | undefined][]) {
      if (min !== undefined && stats[stat] < min) short[stat] = min;
    }
    if (Object.keys(short).length > 0) out.statMin = short;
  }
  if (cond.flags !== undefined) {
    const missing = cond.flags.filter((f) => !state.flags.includes(f));
    if (missing.length > 0) out.flags = missing;
  }
  if (cond.flagsNot !== undefined) {
    const present = cond.flagsNot.filter((f) => state.flags.includes(f));
    if (present.length > 0) out.flagsNot = present;
  }
  if (cond.defeat !== undefined) {
    if (defeatProgress(cond.defeat, state, data) < defeatNeed(cond.defeat, state, data)) out.defeat = cond.defeat;
  }
  if (cond.relationMin !== undefined) {
    const short: RelationMin = {};
    for (const [npc, level] of Object.entries(cond.relationMin)) {
      if (relationLevel(state, npc) < level) short[npc] = level;
    }
    if (Object.keys(short).length > 0) out.relationMin = short;
  }
  // P4-02: the sect
  const rank = SECT_RANKS.indexOf(state.sect.rank);
  if (cond.sectRankMin !== undefined && rank < SECT_RANKS.indexOf(cond.sectRankMin)) out.sectRankMin = cond.sectRankMin;
  if (cond.sectRankMax !== undefined && rank > SECT_RANKS.indexOf(cond.sectRankMax)) out.sectRankMax = cond.sectRankMax;
  if (cond.tournament !== undefined && !cond.tournament.includes(state.sect.result)) out.tournament = cond.tournament;
  // P4-03: the companion beast
  // ON-08: all of these read the follower
  const pet = follower(state);
  if (cond.hasPet !== undefined && (pet !== null) !== cond.hasPet) out.hasPet = cond.hasPet;
  if (cond.petIs !== undefined && (pet === null || !cond.petIs.includes(pet.id))) out.petIs = cond.petIs;
  if (cond.petLevelMin !== undefined && petLevelOf(state) < cond.petLevelMin) out.petLevelMin = cond.petLevelMin;
  return out;
}

/**
 * One part of a condition that does not hold yet, as "have so far / need".
 * `kind` is the Condition key it comes from, so a screen can phrase it.
 * For realmMax and flagsNot the target is "at most": `need` is the most
 * allowed and `have` is above it.
 */
export type ConditionProgress =
  | { kind: "defeat"; defeat: DefeatCondition; have: number; need: number }
  | { kind: "dayMin"; have: number; need: number }
  | { kind: "realmMin"; have: number; need: number }
  | { kind: "realmMax"; have: number; need: number }
  | { kind: "hasItem"; item: string; have: number; need: number }
  | { kind: "statMin"; stat: keyof CoreStats; have: number; need: number }
  | { kind: "flags"; flag: string; have: number; need: number }
  | { kind: "flagsNot"; flag: string; have: number; need: number }
  /**
   * P3-02: a relationship level. `have` is the relationship value now and
   * `need` the value that reaches `needLevel`; `level` is the level now.
   */
  | { kind: "relationMin"; npc: string; level: number; needLevel: number; have: number; need: number }
  /**
   * P4-02: the sect rank. `have` and `need` are places in SECT_RANKS (0 none,
   * 1 outer, 2 inner); `rank` is the rank now and `needRank` the one asked.
   * For sectRankMax `need` is the most allowed.
   */
  | { kind: "sectRankMin"; rank: SectRank; needRank: SectRank; have: number; need: number }
  | { kind: "sectRankMax"; rank: SectRank; needRank: SectRank; have: number; need: number }
  /** P4-02: how the tournament went (`result`), and the results that hold; have 1 when it is one of them. */
  | { kind: "tournament"; result: TournamentResult; allowed: TournamentResult[]; have: number; need: number }
  /** P4-03: keeping a companion beast (`want` true) or none (false); have 1 when that holds. */
  | { kind: "hasPet"; want: boolean; pet: string | null; have: number; need: number }
  /** P4-03: the beast is one of `allowed`; `pet` is the one kept (null for none); have 1 when it is one of them. */
  | { kind: "petIs"; pet: string | null; allowed: string[]; have: number; need: number }
  /**
   * P4-03: the bond level. `have` is the bond points now (0 without a pet) and
   * `need` the points that reach `needLevel`; `level` is the level now (0 without a pet).
   */
  | { kind: "petLevelMin"; pet: string | null; level: number; needLevel: number; have: number; need: number };

const rankPart = (kind: "sectRankMin" | "sectRankMax", state: GameState, needRank: SectRank): ConditionProgress => ({
  kind,
  rank: state.sect.rank,
  needRank,
  have: SECT_RANKS.indexOf(state.sect.rank),
  need: SECT_RANKS.indexOf(needRank),
});
const tournamentPart = (state: GameState, allowed: TournamentResult[]): ConditionProgress => ({
  kind: "tournament",
  result: state.sect.result,
  allowed,
  have: allowed.includes(state.sect.result) ? 1 : 0,
  need: 1,
});

const hasPetPart = (state: GameState, want: boolean): ConditionProgress => ({
  kind: "hasPet",
  want,
  pet: follower(state)?.id ?? null,
  have: (follower(state) !== null) === want ? 1 : 0,
  need: 1,
});
const petIsPart = (state: GameState, allowed: string[]): ConditionProgress => {
  const pet = follower(state);
  return { kind: "petIs", pet: pet?.id ?? null, allowed, have: pet !== null && allowed.includes(pet.id) ? 1 : 0, need: 1 };
};
const petLevelPart = (state: GameState, needLevel: number): ConditionProgress => ({
  kind: "petLevelMin",
  pet: follower(state)?.id ?? null,
  level: petLevelOf(state),
  needLevel,
  have: follower(state)?.bond ?? 0,
  // A level above the top one cannot be reached: one more than its points.
  need: bondFor(needLevel) ?? (PET.levelAt[PET.levelAt.length - 1] ?? 0) + 1,
});

/** Progress toward a relationship level, as a ConditionProgress. */
function relationProgress(state: GameState, npc: string, needLevel: number): ConditionProgress {
  return {
    kind: "relationMin",
    npc,
    level: relationLevel(state, npc),
    needLevel,
    have: relationValue(state, npc),
    // A level above the top one cannot be reached: one more than the highest value.
    need: valueForLevel(needLevel) ?? RELATION.max + 1,
  };
}

/** The unmet parts of `cond`, each with how far the player is toward it; `[]` when all of it holds. */
export function conditionProgress(cond: Condition, state: GameState, data: GameData): ConditionProgress[] {
  const unmet = unmetParts(cond, state, data);
  const out: ConditionProgress[] = [];
  if (unmet.defeat !== undefined) {
    const d = unmet.defeat;
    out.push({ kind: "defeat", defeat: d, have: defeatProgress(d, state, data), need: defeatNeed(d, state, data) });
  }
  if (unmet.dayMin !== undefined) out.push({ kind: "dayMin", have: state.day, need: unmet.dayMin });
  if (unmet.realmMin !== undefined) out.push({ kind: "realmMin", have: state.realm, need: unmet.realmMin });
  if (unmet.realmMax !== undefined) out.push({ kind: "realmMax", have: state.realm, need: unmet.realmMax });
  if (unmet.hasItem !== undefined) out.push({ kind: "hasItem", item: unmet.hasItem, have: 0, need: 1 });
  if (unmet.statMin !== undefined) {
    const stats = effectiveStats(state, data);
    for (const [stat, min] of Object.entries(unmet.statMin) as [keyof CoreStats, number | undefined][]) {
      if (min !== undefined) out.push({ kind: "statMin", stat, have: stats[stat], need: min });
    }
  }
  for (const flag of unmet.flags ?? []) out.push({ kind: "flags", flag, have: 0, need: 1 });
  for (const flag of unmet.flagsNot ?? []) out.push({ kind: "flagsNot", flag, have: 1, need: 0 });
  for (const [npc, level] of Object.entries(unmet.relationMin ?? {})) out.push(relationProgress(state, npc, level));
  if (unmet.sectRankMin !== undefined) out.push(rankPart("sectRankMin", state, unmet.sectRankMin));
  if (unmet.sectRankMax !== undefined) out.push(rankPart("sectRankMax", state, unmet.sectRankMax));
  if (unmet.tournament !== undefined) out.push(tournamentPart(state, unmet.tournament));
  if (unmet.hasPet !== undefined) out.push(hasPetPart(state, unmet.hasPet));
  if (unmet.petIs !== undefined) out.push(petIsPart(state, unmet.petIs));
  if (unmet.petLevelMin !== undefined) out.push(petLevelPart(state, unmet.petLevelMin));
  return out;
}

/** One part of a condition, met or not, in the same shape as conditionProgress (P3-02). */
export type ConditionPart = ConditionProgress & { met: boolean };

/**
 * Every part of `cond`, met or not, in the order of conditionProgress, each
 * with how far the player is. A breakthrough screen lists them all; `[]` for `{}`.
 */
export function conditionParts(cond: Condition, state: GameState, data: GameData): ConditionPart[] {
  const unmet = conditionProgress(cond, state, data);
  const key = (p: ConditionProgress) =>
    `${p.kind}:${"stat" in p ? p.stat : "item" in p ? p.item : "flag" in p ? p.flag : "npc" in p ? p.npc : ""}`;
  const unmetKeys = new Set(unmet.map(key));
  // The parts that hold are measured the same way, with the condition read as if none held.
  const all: ConditionProgress[] = [];
  if (cond.defeat !== undefined) {
    const d = cond.defeat;
    all.push({ kind: "defeat", defeat: d, have: defeatProgress(d, state, data), need: d.distinct ?? d.count ?? 0 });
  }
  if (cond.dayMin !== undefined) all.push({ kind: "dayMin", have: state.day, need: cond.dayMin });
  if (cond.realmMin !== undefined) all.push({ kind: "realmMin", have: state.realm, need: cond.realmMin });
  if (cond.realmMax !== undefined) all.push({ kind: "realmMax", have: state.realm, need: cond.realmMax });
  if (cond.hasItem !== undefined) {
    all.push({ kind: "hasItem", item: cond.hasItem, have: Math.min(1, countItem(state, cond.hasItem)), need: 1 });
  }
  if (cond.statMin !== undefined) {
    const stats = effectiveStats(state, data);
    for (const [stat, min] of Object.entries(cond.statMin) as [keyof CoreStats, number | undefined][]) {
      if (min !== undefined) all.push({ kind: "statMin", stat, have: stats[stat], need: min });
    }
  }
  for (const flag of cond.flags ?? []) all.push({ kind: "flags", flag, have: state.flags.includes(flag) ? 1 : 0, need: 1 });
  for (const flag of cond.flagsNot ?? []) {
    all.push({ kind: "flagsNot", flag, have: state.flags.includes(flag) ? 1 : 0, need: 0 });
  }
  for (const [npc, level] of Object.entries(cond.relationMin ?? {})) all.push(relationProgress(state, npc, level));
  if (cond.sectRankMin !== undefined) all.push(rankPart("sectRankMin", state, cond.sectRankMin));
  if (cond.sectRankMax !== undefined) all.push(rankPart("sectRankMax", state, cond.sectRankMax));
  if (cond.tournament !== undefined) all.push(tournamentPart(state, cond.tournament));
  if (cond.hasPet !== undefined) all.push(hasPetPart(state, cond.hasPet));
  if (cond.petIs !== undefined) all.push(petIsPart(state, cond.petIs));
  if (cond.petLevelMin !== undefined) all.push(petLevelPart(state, cond.petLevelMin));
  return all.map((p) => ({ ...p, met: !unmetKeys.has(key(p)) }));
}

/** Whether every part of `cond` holds. `{}` always holds. */
export function evaluateCondition(cond: Condition, state: GameState, data: GameData): boolean {
  return Object.keys(unmetParts(cond, state, data)).length === 0;
}
