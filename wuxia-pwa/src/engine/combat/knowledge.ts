// How well the player knows each opponent, and what that lets a screen see.
//
//   level 0  met: picture, name, tier
//   level 1  + element, hp, traits
//   level 2  + every skill, ultimates and their triggers
//   level 3  + hidden weakness, drop chances
//
// Normal monsters climb by wins, elites and stronger by fights won or lost
// (KNOWLEDGE in rules.ts). News bought at the inn and hunter's notes set a
// level directly; the higher of the two counts.
//
// A0: knowledge lasts across lives, so every count here is the legacy's
// (state.legacy): fights and wins over every life, and what was bought or
// read. winsAgainst / fightsAgainst are this life's counts, for the rules of
// one life (streaks, event conditions); the bestiary does not read them. The card returned by
// monsterCard() simply does not have the fields of a level not reached, so
// nothing unknown ever leaves the engine.
import type { Element, GameData, Monster, Tier, UltimateTrigger } from "../../schema";
import { legacyFights, legacyKnowledge, legacyWins } from "../legacy";
import { KNOWLEDGE } from "../rules";
import type { GameState } from "../state";

export function findMonster(data: GameData, id: string): Monster | undefined {
  return data.monsters.find((m) => m.id === id);
}

const countOf = (rec: Record<string, number>, id: string): number => (Object.hasOwn(rec, id) ? (rec[id] ?? 0) : 0);

/** Wins against `id` in this life. */
export const winsAgainst = (state: GameState, id: string): number => countOf(state.defeats, id);
/** Fights finished against `id` in this life. */
export const fightsAgainst = (state: GameState, id: string): number => countOf(state.fights, id);
/** Wins against `id` over every life: what knowledge counts. */
export const knownWins = (state: GameState, id: string): number => legacyWins(state.legacy, id);
/** Fights finished against `id` over every life: what knowledge counts. */
export const knownFights = (state: GameState, id: string): number => legacyFights(state.legacy, id);
export const boughtKnowledge = (state: GameState, id: string): number => legacyKnowledge(state.legacy, id);

/** Normal monsters are learned by wins; elites and stronger by fights. */
export function learnedByWins(tier: Tier): boolean {
  return tier === "normal";
}

/** The level that wins or fights alone give. */
export function earnedLevel(state: GameState, monster: Monster): number {
  const byWins = learnedByWins(monster.tier);
  const n = byWins ? knownWins(state, monster.id) : knownFights(state, monster.id);
  const table = byWins ? KNOWLEDGE.winsFor : KNOWLEDGE.fightsFor;
  return table.filter((need) => n >= need).length;
}

/** Fought (finished a fight with it, in any life), or facing it right now. */
export function hasMet(state: GameState, id: string): boolean {
  return knownFights(state, id) > 0 || state.fight?.foe.id === id;
}

/** 0 to 3, or null when the player has neither met it nor bought news of it. */
export function knowledgeLevel(state: GameState, data: GameData, id: string): number | null {
  const monster = findMonster(data, id);
  if (!monster) return null;
  const bought = boughtKnowledge(state, id);
  if (!hasMet(state, id) && bought === 0) return null;
  return Math.max(earnedLevel(state, monster), bought);
}

/** What has to happen for the next level: wins or fights still needed. null at the top. */
export interface NextLevel {
  level: number;
  /** "wins" for normal monsters, "fights" for elites and stronger. */
  by: "wins" | "fights";
  /** Total needed, and how many so far. */
  need: number;
  have: number;
}

export function nextLevel(state: GameState, monster: Monster, current: number): NextLevel | null {
  if (current >= KNOWLEDGE.max) return null;
  const byWins = learnedByWins(monster.tier);
  const table = byWins ? KNOWLEDGE.winsFor : KNOWLEDGE.fightsFor;
  const need = table[current] ?? 0;
  return {
    level: current + 1,
    by: byWins ? "wins" : "fights",
    need,
    have: byWins ? knownWins(state, monster.id) : knownFights(state, monster.id),
  };
}

// ---------------------------------------------------------------------------
// The card

export interface MonsterSkillInfo {
  id: string;
  name: string;
  /** The GDD note, "" when there is none. */
  note: string;
}

export interface UltimateInfo {
  id: string;
  name: string;
  trigger: UltimateTrigger;
  hits: number;
  mult: number | null;
  note: string | null;
  /** An interrupt skill can cancel it while it is gathered (from the data). */
  interruptible: boolean;
}

export interface DropInfo {
  item: string;
  qty: number;
  chance: number;
}

/**
 * P4-01 (GDD 13): what a dropped item is good for: the pieces the market's
 * craftsman makes from it, and the recipes that use it, both in data order.
 */
export interface DropUse {
  item: string;
  craft: string[];
  brew: string[];
}

/** What each drop of `monster` can be made into, only drops that have a use, in drop order. */
export function dropUses(data: GameData, monster: Monster): DropUse[] {
  const seen = new Set<string>();
  const out: DropUse[] = [];
  for (const d of monster.drops) {
    if (seen.has(d.item)) continue;
    seen.add(d.item);
    const craft = data.items.flatMap((i) =>
      (i.kind === "weapon" || i.kind === "armor" || i.kind === "accessory") && i.craft?.materials.some((m) => m.item === d.item) ? [i.id] : [],
    );
    const brew = data.recipes.flatMap((r) =>
      r.ingredients.some((ing) => ("item" in ing ? ing.item === d.item : ing.anyOf.includes(d.item))) ? [r.id] : [],
    );
    if (craft.length > 0 || brew.length > 0) out.push({ item: d.item, craft, brew });
  }
  return out;
}

/**
 * An opponent as far as the player knows it. Fields of a level not reached
 * are absent, not empty.
 */
export interface MonsterCard {
  id: string;
  name: string;
  art: string;
  tier: Tier;
  level: number;
  // level 1
  element?: Element;
  hp?: number;
  traits?: string[];
  // level 2
  skills?: MonsterSkillInfo[];
  ultimates?: UltimateInfo[];
  // level 3
  hiddenWeakness?: string;
  drops?: DropInfo[];
  coins?: { min: number; max: number };
  /** P4-01: what its drops can be crafted or brewed into. */
  uses?: DropUse[];
}

/** The card of `monster` at `level` (0 when unknown is wanted as the bare minimum). */
export function monsterCard(data: GameData, monster: Monster, level: number): MonsterCard {
  const card: MonsterCard = { id: monster.id, name: monster.name, art: monster.art, tier: monster.tier, level };
  if (level >= KNOWLEDGE.reveal.basics) {
    card.element = monster.element;
    card.hp = monster.stats.hp;
    card.traits = [...monster.traits];
  }
  if (level >= KNOWLEDGE.reveal.moves) {
    card.skills = monster.skills.map((id) => {
      const s = data.skills.find((x) => x.id === id);
      return { id, name: s?.name ?? id, note: s && s.owner === "monster" ? s.note : "" };
    });
    card.ultimates = monster.ultimates.map((u) => ({
      id: u.id,
      name: u.name,
      trigger: u.trigger,
      hits: u.hits,
      mult: u.mult,
      note: u.note ?? null,
      interruptible: u.interruptible,
    }));
  }
  if (level >= KNOWLEDGE.reveal.secrets) {
    card.hiddenWeakness = monster.hiddenWeakness;
    card.drops = monster.drops.map((d) => ({ item: d.item, qty: d.qty, chance: d.chance }));
    if (monster.coins) card.coins = { ...monster.coins };
    card.uses = dropUses(data, monster);
  }
  return card;
}
