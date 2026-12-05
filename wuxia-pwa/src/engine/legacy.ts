// LegacyState (A0): what lasts across lives, owned by the player's account
// rather than by one life. GameState.legacy holds it while a life is played;
// the engine reads and writes lasting progress only through `state.legacy`.
// Everything else in GameState is the run: one life, reset by a new one.
//
//   knowledge        knowledge level bought or read per opponent (news, hunter's notes)
//   fights, defeats  finished fights and wins per opponent over every life;
//                    the bestiary's level counts these (combat/knowledge.ts).
//                    The run keeps its own counts for the rules of one life
//                    (event conditions, streaks, the sect).
//   recipes          recipes ever learned, in the order learned. A recipe here
//                    need not be learned again, but brewing still needs the skill.
//   eventsSeen       ids of events that ever began, sorted, each once
//   endingsSeen, titles, lifeRecords, merit, unlockedOrigins
//                    held for phase 6A to 6B; nothing writes them yet
//   lives            how many lives have begun, this one included
//
// The run and the legacy are saved, loaded and migrated separately (save.ts).
import { z } from "zod";
import type { GameData } from "../schema";
import { idSchema } from "../schema";
import { KNOWLEDGE } from "./rules";
import { type GameState, newGame, type Protagonist } from "./state";

const count = z.int().nonnegative();
const itemCounts = z.record(idSchema, z.int().positive());

const sortedUnique = (list: readonly string[]): boolean => {
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1];
    const b = list[i];
    if (a === undefined || b === undefined || a >= b) return false;
  }
  return true;
};

export const legacyStateSchema = z
  .strictObject({
    /** Knowledge level bought or read per opponent; what fights give is counted on top. */
    knowledge: z.record(idSchema, z.int().min(1).max(KNOWLEDGE.max)),
    /** Finished fights against each opponent over every life, won or lost. */
    fights: itemCounts,
    /** Wins against each opponent over every life. */
    defeats: itemCounts,
    /** Recipes ever learned, in the order learned, each once. */
    recipes: z.array(idSchema),
    /** Endings seen (6A). */
    endingsSeen: z.array(idSchema),
    /** Titles earned (6A). */
    titles: z.array(idSchema),
    /** Events that ever began, sorted, each once. */
    eventsSeen: z.array(idSchema),
    /** Records of past lives; their shape is set by 6A. */
    lifeRecords: z.array(z.record(z.string(), z.json())),
    /** Merit points (6B). */
    merit: count,
    /** Origins unlocked for a new life (6B). */
    unlockedOrigins: z.array(idSchema),
    /** Lives begun, the current one included. */
    lives: z.int().min(1),
  })
  .superRefine((l, ctx) => {
    if (!sortedUnique(l.eventsSeen)) {
      ctx.addIssue({ code: "custom", path: ["eventsSeen"], message: "eventsSeen must be sorted and unique" });
    }
    if (new Set(l.recipes).size !== l.recipes.length) {
      ctx.addIssue({ code: "custom", path: ["recipes"], message: "recipes repeats an id" });
    }
  });

export type LegacyState = z.infer<typeof legacyStateSchema>;

/** The legacy of a player who has never played: the first life, nothing known. */
export function newLegacy(): LegacyState {
  return {
    knowledge: {},
    fights: {},
    defeats: {},
    recipes: [],
    endingsSeen: [],
    titles: [],
    eventsSeen: [],
    lifeRecords: [],
    merit: 0,
    unlockedOrigins: [],
    lives: 1,
  };
}

// ---------------------------------------------------------------------------
// Reading and writing

const countOf = (rec: Record<string, number>, id: string): number => (Object.hasOwn(rec, id) ? (rec[id] ?? 0) : 0);

/** Knowledge level bought or read of `id`, 0 for none. */
export const legacyKnowledge = (legacy: LegacyState, id: string): number => countOf(legacy.knowledge, id);
/** Fights finished against `id` over every life. */
export const legacyFights = (legacy: LegacyState, id: string): number => countOf(legacy.fights, id);
/** Wins against `id` over every life. */
export const legacyWins = (legacy: LegacyState, id: string): number => countOf(legacy.defeats, id);

/** Whether recipe `id` was ever learned. */
export const legacyKnowsRecipe = (legacy: LegacyState, id: string): boolean => legacy.recipes.includes(id);

/** Raises the bought knowledge of `id` to `level`; never lowers it. */
export function raiseLegacyKnowledge(legacy: LegacyState, id: string, level: number): void {
  legacy.knowledge[id] = Math.max(level, legacyKnowledge(legacy, id));
}

/** Counts a finished fight against `id`, and a win when `won`. */
export function countLegacyFight(legacy: LegacyState, id: string, won: boolean): void {
  legacy.fights[id] = legacyFights(legacy, id) + 1;
  if (won) legacy.defeats[id] = legacyWins(legacy, id) + 1;
}

/** Adds recipe `id` to the recipes learned. False when it already was. */
export function addLegacyRecipe(legacy: LegacyState, id: string): boolean {
  if (legacy.recipes.includes(id)) return false;
  legacy.recipes = [...legacy.recipes, id];
  return true;
}

/** Records that event `id` began, keeping the list sorted. */
export function markEventSeen(legacy: LegacyState, id: string): void {
  if (legacy.eventsSeen.includes(id)) return;
  legacy.eventsSeen = [...legacy.eventsSeen, id].sort();
}

// ---------------------------------------------------------------------------
// A new life

export interface NewRunOptions {
  /** Any number; its low 32 bits are used. The screen chooses it, not the engine. */
  seed: number;
  protagonist: Protagonist;
  /** ON-02: the birth city; the home city when absent (see NewGameSetup.city). */
  city?: string;
}

/**
 * A new life on top of `legacy`: every run value at its start, the legacy
 * kept as it is with one more life counted. `legacy` itself is not changed.
 * No player action calls this yet (phase 6B).
 */
export function startNewRun(legacy: LegacyState, data: GameData, options: NewRunOptions): GameState {
  const next: LegacyState = { ...structuredClone(legacy), lives: legacy.lives + 1 };
  return newGame(data, {
    seed: options.seed,
    protagonist: options.protagonist,
    ...(options.city !== undefined ? { city: options.city } : {}),
    legacy: next,
  });
}
