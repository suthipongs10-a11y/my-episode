// skills.json: player skills and monster skills, told apart by `owner`.
//
// Monster skills are names and notes only until P2-01 gives them numbers. To
// add them, extend monsterSkillSchema with optional fields from
// skillCombatShape (or new ones); player skills and the rest of this file do
// not change.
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
/** Combat stats a skill can raise or lower for some turns. */
export const MOD_STATS = ["atk", "def", "spd", "dodge", "accuracy"] as const;

const targetSchema = z.enum(SKILL_TARGETS);

export const skillEffectSchema = z.discriminatedUnion("kind", [
  /** Raise or lower a combat stat by a fraction for some turns. */
  z.strictObject({
    kind: z.literal("mod"),
    target: targetSchema,
    stat: z.enum(MOD_STATS),
    value: fractionSchema,
    turns: positiveInt,
  }),
  /** Inflict a status, for some turns and/or with a chance. */
  z.strictObject({
    kind: z.literal("status"),
    target: targetSchema,
    status: combatStatusSchema,
    turns: positiveInt.optional(),
    chance: chanceSchema.optional(),
  }),
  /** Heal a fraction of max hp. */
  z.strictObject({
    kind: z.literal("heal"),
    target: targetSchema,
    value: chanceSchema,
  }),
]);

/** Combat fields of a player skill. P2-01 may reuse them (optional) on monster skills. */
export const skillCombatShape = {
  element: elementSchema,
  /** Casting qi spent per use. */
  qiCost: nonNegativeInt,
  /** Damage multiplier; null for a skill that does not attack. */
  mult: multSchema.nullable(),
  interrupt: z.boolean(),
  ignoreDef: z.boolean(),
  effects: z.array(skillEffectSchema),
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
  .superRefine((s, ctx) => checkArtPrefix(ctx, s.id, s.art, ["art"]));

export const monsterSkillSchema = z.strictObject({
  id: idSchema,
  owner: z.literal("monster"),
  name: thaiText,
  /** The note from the GDD table, "" when there is none. Numbers come in P2-01. */
  note: z.string(),
});

export const skillSchema = z.discriminatedUnion("owner", [playerSkillSchema, monsterSkillSchema]);

export type SkillEffect = z.infer<typeof skillEffectSchema>;
export type PlayerSkill = z.infer<typeof playerSkillSchema>;
export type MonsterSkill = z.infer<typeof monsterSkillSchema>;
export type Skill = z.infer<typeof skillSchema>;
