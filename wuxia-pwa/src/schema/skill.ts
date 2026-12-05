// skills.json: player skills and monster skills, told apart by `owner`.
//
// Both kinds describe what they do with the same building blocks: a damage
// multiplier (null for a move that does not attack) and a list of combat
// effects. The combat engine (src/engine/combat/) reads only these fields; a
// skill's `desc` or `note` is text for the player and never read by a rule.
import { z } from "zod";
import {
  artPath,
  chanceSchema,
  checkArtPrefix,
  combatStatusSchema,
  descText,
  elementSchema,
  fractionSchema,
  idSchema,
  multSchema,
  nonNegativeInt,
  positiveInt,
  thaiText,
} from "./common";

export const SKILL_TARGETS = ["self", "enemy"] as const;
/**
 * Combat stats an effect can raise or lower for some turns. atk, def, spd and
 * damageTaken are fractions of the value (0.2 = +20%); dodge and accuracy are
 * points of chance (0.3 = +30 points).
 */
export const MOD_STATS = ["atk", "def", "spd", "dodge", "accuracy", "damageTaken"] as const;

const targetSchema = z.enum(SKILL_TARGETS);
const statusListSchema = z.array(combatStatusSchema).min(1);

/**
 * One thing a move does besides its damage. Effects aimed at the enemy happen
 * only when the move lands (not dodged, not missed); effects on the user
 * always happen. They run in list order.
 */
export const combatEffectSchema = z.discriminatedUnion("kind", [
  /** Raise or lower a combat stat by a fraction (or by points, see MOD_STATS) for some turns. */
  z.strictObject({
    kind: z.literal("mod"),
    target: targetSchema,
    stat: z.enum(MOD_STATS),
    value: fractionSchema,
    turns: positiveInt,
  }),
  /**
   * Inflict a status, for some turns and/or with a chance. Poison loses
   * `perTurn` hp a turn, or `perTurnFraction` of the victim's max hp; with
   * neither, the monster poison rule of rules.ts applies.
   */
  z.strictObject({
    kind: z.literal("status"),
    target: targetSchema,
    status: combatStatusSchema,
    turns: positiveInt.optional(),
    chance: chanceSchema.optional(),
    perTurn: positiveInt.optional(),
    perTurnFraction: chanceSchema.optional(),
    /**
     * ON-03, poison only: the poison stacks. Landing it on a side already
     * poisoned adds this effect's poison to what is there, up to `stack` times
     * this effect's poison a turn (instead of keeping the stronger of the two).
     */
    stack: positiveInt.optional(),
  }),
  /** Heal a fraction of max hp. */
  z.strictObject({
    kind: z.literal("heal"),
    target: targetSchema,
    value: chanceSchema,
  }),
  /** Take casting qi from the player's bar. */
  z.strictObject({ kind: z.literal("drainQi"), value: positiveInt }),
  /** Heal the user by a fraction of the damage this move dealt, unless the user has one of `notWhile`. */
  z.strictObject({ kind: z.literal("lifesteal"), value: chanceSchema, notWhile: statusListSchema.optional() }),
  /** Take the pills of one belt slot. They come back when the thief is beaten. */
  z.strictObject({ kind: z.literal("steal") }),
  /** The user leaves the fight. countsAsWin: the player is rewarded as for a win. */
  z.strictObject({ kind: z.literal("escape"), countsAsWin: z.boolean() }),
  /** The user's poison grows by `perStack` a turn for each stack, up to `max` stacks. */
  z.strictObject({ kind: z.literal("venomStack"), perStack: positiveInt, max: positiveInt }),
  /** Remove statuses. */
  z.strictObject({ kind: z.literal("clearStatus"), target: targetSchema, statuses: statusListSchema }),
  /**
   * ON-03: the player's companion beast acts at once, besides its own turns:
   * "strike" hits the foe with the player's attack x `mult` (the beast's blow:
   * no element, no crit); "guard" makes it take the next blow meant for the
   * player. Nothing without a beast in the fight. A player skill's effect only.
   */
  z.strictObject({ kind: z.literal("pet"), act: z.enum(["strike", "guard"]), mult: multSchema.optional() }),
]);

/** Kept under its phase 1 name: player skills used this before P2-01 widened it. */
export const skillEffectSchema = combatEffectSchema;

/** Combat fields of a player skill. */
export const skillCombatShape = {
  element: elementSchema,
  /** Casting qi spent per use. */
  qiCost: nonNegativeInt,
  /** Damage multiplier; null for a skill that does not attack. */
  mult: multSchema.nullable(),
  interrupt: z.boolean(),
  ignoreDef: z.boolean(),
  effects: z.array(combatEffectSchema),
};

export const playerSkillSchema = z
  .strictObject({
    id: idSchema,
    owner: z.literal("player"),
    name: thaiText,
    ...skillCombatShape,
    desc: descText,
    source: thaiText,
    art: artPath("icon"),
  })
  .superRefine((s, ctx) => {
    checkArtPrefix(ctx, s.id, s.art, ["art"]);
    checkEffects(ctx, s.effects);
  });

/** ON-03: a beast's strike says how hard and its guard does not; only poison stacks. */
export function checkEffects(ctx: z.RefinementCtx, effects: readonly z.infer<typeof combatEffectSchema>[]): void {
  effects.forEach((e, i) => {
    if (e.kind === "pet" && (e.act === "strike") !== (e.mult !== undefined)) {
      ctx.addIssue({ code: "custom", path: ["effects", i, "mult"], message: "a beast's strike needs a mult, its guard has none" });
    }
    if (e.kind === "status" && e.stack !== undefined && e.status !== "poison") {
      ctx.addIssue({ code: "custom", path: ["effects", i, "stack"], message: "only poison stacks" });
    }
  });
}

/** How a charged move (a windup) can be stopped while it gathers. */
export const WINDUP_INTERRUPT = ["none", "any", "threshold"] as const;

/**
 * A move that takes turns to gather before it lands. During the windup the
 * user does nothing else; the move resolves on its next action after `turns`.
 *   interrupt none       nothing stops it
 *   interrupt any        any hit by a skill whose `interrupt` is true cancels it
 *   interrupt threshold  as an ultimate: an interrupt skill that deals the
 *                        interrupt threshold of max hp cancels it
 */
export const windupSchema = z.strictObject({
  turns: positiveInt,
  /** Added to the player's dodge chance against the released move when the player dodges, in points. */
  dodgeBonus: chanceSchema.optional(),
  interrupt: z.enum(WINDUP_INTERRUPT),
});

/** When a monster may pick a skill. Every given key must hold. */
export const skillUseSchema = z.strictObject({
  /** Only while the user's hp is below this fraction of max. */
  hpBelow: chanceSchema.optional(),
  /** Only once per fight (counted when it starts, even if a windup is then cancelled). */
  oncePerFight: z.literal(true).optional(),
  /** Not while the user has one of these statuses. */
  notWhile: statusListSchema.optional(),
});

export const monsterSkillSchema = z.strictObject({
  id: idSchema,
  owner: z.literal("monster"),
  name: thaiText,
  /** The note from the GDD table, "" when there is none. Text only; the fields below are the rules. */
  note: z.string(),
  /** Damage multiplier of each hit; null for a move that does not attack. */
  mult: multSchema.nullable(),
  /** Hits per use. Default 1. */
  hits: positiveInt.optional(),
  effects: z.array(combatEffectSchema),
  windup: windupSchema.optional(),
  /**
   * The released move is the player's most recent skill at the time this was
   * used, with that skill's multiplier and element; nothing when that skill
   * does not attack or the player has used none.
   */
  mimic: z.literal(true).optional(),
  use: skillUseSchema.optional(),
  /**
   * The user's own turns that must pass before it is picked again. Default:
   * 0 for a move that attacks, NON_DAMAGE_COOLDOWN of rules.ts for one that does not.
   */
  cooldown: nonNegativeInt.optional(),
  /** May be picked again while its own effect still lasts (the default for a non-attacking move is not). */
  refreshable: z.literal(true).optional(),
  /** Used before any random pick whenever it can be. */
  priority: z.literal(true).optional(),
});

export const skillSchema = z.discriminatedUnion("owner", [playerSkillSchema, monsterSkillSchema]);

export type CombatEffect = z.infer<typeof combatEffectSchema>;
export type SkillEffect = CombatEffect;
export type ModStat = (typeof MOD_STATS)[number];
export type Windup = z.infer<typeof windupSchema>;
export type SkillUse = z.infer<typeof skillUseSchema>;
export type PlayerSkill = z.infer<typeof playerSkillSchema>;
export type MonsterSkill = z.infer<typeof monsterSkillSchema>;
export type Skill = z.infer<typeof skillSchema>;
