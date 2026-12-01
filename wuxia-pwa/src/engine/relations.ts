// Relationships with characters (P3-02): a value from RELATION.min to
// RELATION.max per character, and the level it gives (rules.ts RELATION).
// Every change of a relationship goes through setRelation, so no value ever
// leaves the range.
import type { GameData, Npc } from "../schema";
import type { StepContext } from "./handler";
import { RELATION } from "./rules";
import type { GameState } from "./state";

const clamp = (v: number) => Math.min(RELATION.max, Math.max(RELATION.min, v));

/** The value with a character; 0 for one never touched. */
export function relationValue(state: GameState, npc: string): number {
  return Object.hasOwn(state.relations, npc) ? (state.relations[npc] ?? 0) : 0;
}

/** The level a value gives: the highest positive level reached, else the lowest negative one reached, else 0. */
export function levelOf(value: number): number {
  let level = 0;
  for (const l of RELATION.levels) {
    if (l.level > 0 && value >= l.at) level = Math.max(level, l.level);
  }
  if (level > 0) return level;
  for (const l of RELATION.levels) {
    if (l.level < 0 && value <= l.at) level = Math.min(level, l.level);
  }
  return level;
}

export function relationLevel(state: GameState, npc: string): number {
  return levelOf(relationValue(state, npc));
}

/** The smallest value that gives at least `level`; null above the highest level. Below the lowest level: RELATION.min. */
export function valueForLevel(level: number): number | null {
  if (level <= 0) {
    // The lowest value of `level` and above: one more than where the level below it starts.
    const below = RELATION.levels.find((l) => l.level === level - 1);
    return below === undefined ? RELATION.min : below.at + 1;
  }
  return RELATION.levels.find((l) => l.level === level)?.at ?? null;
}

/** The next level up and the value it is reached at; null at the top level. */
export function nextLevel(value: number): { level: number; at: number } | null {
  const level = levelOf(value) + 1;
  const at = valueForLevel(level);
  return at === null ? null : { level, at };
}

/** P3-08: records that the player has met `npc` (GameState.met stays sorted and unique). Says nothing. */
export function meet(draft: GameState, npc: string): void {
  if (draft.met.includes(npc)) return;
  draft.met = [...draft.met, npc].sort();
}

/** Sets a relationship, pinned to the range, and reports the change that really happened. The character counts as met. */
export function setRelation(draft: GameState, npc: string, value: number, ctx: StepContext): void {
  const before = relationValue(draft, npc);
  const total = clamp(value);
  draft.relations[npc] = total;
  meet(draft, npc);
  ctx.emit({ type: "relation", npc, delta: total - before, total });
}

export interface RelationInfo {
  value: number;
  level: number;
  /**
   * P3-08: the lowest value of the current level, so a bar can run from here to
   * `next.at`: RELATION.min for the lowest level, -19 for level 0 (level -1 is
   * -20 and below), 10 for level 1 and so on.
   */
  from: number;
  /** The next level and the value it needs; null at the top level. */
  next: { level: number; at: number } | null;
}

export function relationInfo(state: GameState, npc: string): RelationInfo {
  const value = relationValue(state, npc);
  const level = levelOf(value);
  return { value, level, from: valueForLevel(level) ?? RELATION.min, next: nextLevel(value) };
}

export function findNpc(data: GameData, id: string): Npc | undefined {
  return data.npcs.find((n) => n.id === id);
}
