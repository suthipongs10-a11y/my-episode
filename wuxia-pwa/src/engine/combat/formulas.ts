// The combat formulas as small pure functions of numbers. Every constant comes
// from rules.ts; the round logic (round.ts) only calls these, so a formula is
// tested and tuned in one place.
import type { Element } from "../../schema";
import type { Advantage } from "../results";
import { COMBAT, ELEMENT_BEATS, SKILL_QI_STEP, STAT_PIVOT } from "../rules";

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** strong when `attack` beats `defend`, weak when `defend` beats `attack`, otherwise none. */
export function elementAdvantage(attack: Element, defend: Element): Advantage {
  if (ELEMENT_BEATS[attack] === defend) return "strong";
  if (ELEMENT_BEATS[defend] === attack) return "weak";
  return "none";
}

export function elementMult(attack: Element, defend: Element): number {
  const a = elementAdvantage(attack, defend);
  return a === "strong" ? COMBAT.elementStrong : a === "weak" ? COMBAT.elementWeak : 1;
}

/** max(minDamage, atk x mult - def x defFactor), before element, variance and crit. */
export function baseDamage(atk: number, mult: number, def: number): number {
  return Math.max(COMBAT.minDamage, atk * mult - def * COMBAT.defFactor);
}

export interface HitRoll {
  /** The variance draw, COMBAT.varianceMin to varianceMax. */
  variance: number;
  crit: boolean;
}

/**
 * One hit's damage: base x element x variance x crit x every other factor
 * (guard, damage-taken effects, resistances), rounded, never below minDamage.
 */
export function hitDamage(base: number, element: number, roll: HitRoll, factors: readonly number[] = []): number {
  let d = base * element * roll.variance * (roll.crit ? COMBAT.critMult : 1);
  for (const f of factors) d *= f;
  return Math.max(COMBAT.minDamage, Math.round(d));
}

/** Crit chance from mind. Monsters have no mind: they pass 0 and get the base chance. */
export function critChance(mind: number): number {
  return clamp01(COMBAT.critBase + mind * COMBAT.critPerMind);
}

/** A player skill's multiplier: data mult x (1 + SKILL_QI_STEP x (qi - STAT_PIVOT)). */
export function skillMult(mult: number, qiStat: number): number {
  return mult * (1 + SKILL_QI_STEP * (qiStat - STAT_PIVOT));
}

/** Dodge command chance before gear and effects: base + wit x perWit. */
export function dodgeCommandChance(wit: number): number {
  return COMBAT.dodgeBase + wit * COMBAT.dodgePerWit;
}

/** Any dodge chance, capped. */
export function capDodge(chance: number): number {
  return Math.min(COMBAT.dodgeCap, Math.max(0, chance));
}

/** Running: base + speed difference in points, 0 to 1. */
export function runChance(ownSpd: number, foeSpd: number): number {
  return clamp01(COMBAT.runBase + (ownSpd - foeSpd) * COMBAT.runPerSpd);
}

/** The player's chance not to get a status. */
export function resistChance(mind: number): number {
  return clamp01(mind * COMBAT.resistPerMind);
}

/** A drop's chance after luck and the time of day, capped at 1. */
export function dropChance(chance: number, luck: number, night: boolean): number {
  const c = chance * (1 + COMBAT.dropPerLuck * (luck - STAT_PIVOT)) * (night ? COMBAT.nightDrop : 1);
  return clamp01(c);
}

/** A monster's poison per turn with no number of its own. */
export function monsterPoison(atk: number): number {
  return Math.max(COMBAT.poisonMin, Math.round(atk * COMBAT.poisonAtk));
}

/** hp as a whole percent of max, 0 only at 0 hp, 100 only at full. */
export function hpPercent(hp: number, max: number): number {
  if (max <= 0 || hp <= 0) return 0;
  if (hp >= max) return COMBAT.percent;
  return Math.min(COMBAT.percent - 1, Math.max(1, Math.round((hp / max) * COMBAT.percent)));
}
