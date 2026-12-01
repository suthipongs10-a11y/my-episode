// The one evaluator of `Condition` (src/schema/conditions.ts). Place unlocks
// use it now; events and realm requirements use it from phase 3.
//
// unmetParts() returns the part of a condition that does not hold, in the
// same shape, so a screen can say exactly what is missing ("from day 2",
// "realm 3") without knowing the rules. An empty object means it holds.
import type { Condition, DefeatCondition, GameData, StatMin } from "../schema";import { countItem, effectiveStats } from "./derived";
import type { CoreStats, GameState } from "./state";

/** Wins counted toward a `defeat` condition. */
export function defeatProgress(cond: DefeatCondition, state: GameState, data: GameData): number {
  const matching = data.monsters.filter(
    (m) =>
      (cond.tier === undefined || m.tier === cond.tier) &&
      m.habitats.some(
        (h) => h.location === cond.location && (cond.depth === undefined || h.depth === undefined || h.depth === cond.depth),
      ),
  );
  const wins = matching.map((m) => (Object.hasOwn(state.defeats, m.id) ? (state.defeats[m.id] ?? 0) : 0));
  return cond.distinct !== undefined ? wins.filter((w) => w > 0).length : wins.reduce((a, b) => a + b, 0);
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
    const need = cond.defeat.distinct ?? cond.defeat.count ?? 0;
    if (defeatProgress(cond.defeat, state, data) < need) out.defeat = cond.defeat;
  }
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
  | { kind: "flagsNot"; flag: string; have: number; need: number };

/** The unmet parts of `cond`, each with how far the player is toward it; `[]` when all of it holds. */
export function conditionProgress(cond: Condition, state: GameState, data: GameData): ConditionProgress[] {
  const unmet = unmetParts(cond, state, data);
  const out: ConditionProgress[] = [];
  if (unmet.defeat !== undefined) {
    const d = unmet.defeat;
    out.push({ kind: "defeat", defeat: d, have: defeatProgress(d, state, data), need: d.distinct ?? d.count ?? 0 });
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
  return out;
}

/** Whether every part of `cond` holds. `{}` always holds. */
export function evaluateCondition(cond: Condition, state: GameState, data: GameData): boolean {
  return Object.keys(unmetParts(cond, state, data)).length === 0;
}
