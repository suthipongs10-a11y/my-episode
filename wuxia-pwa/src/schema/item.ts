// items.json: equipment, pills, materials and miscellaneous items, told apart
// by `kind`.
import { z } from "zod";
import {
  artPath,
  chanceSchema,
  checkArtPrefix,
  combatStatusSchema,
  coreStatSchema,
  descText,
  elementSchema,
  idSchema,
  nonNegativeInt,
  positiveInt,
  thaiText,
  tierSchema,
} from "./common";
import { PILL_GRADES } from "./realm";

/** Stats equipment can add. */
export const BONUS_STATS = ["hp", "atk", "def", "spd", "qiMax", "body", "qi", "mind", "wit", "luck"] as const;

export const bonusSchema = z
  .partialRecord(z.enum(BONUS_STATS), positiveInt)
  .refine((b) => Object.keys(b).length > 0, { message: "bonus must name at least one stat" });

export const pillEffectSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("healHp"), value: positiveInt }),
  /** Refill the casting qi bar. */
  z.strictObject({ type: z.literal("restoreQi"), value: positiveInt }),
  z.strictObject({ type: z.literal("cure"), statuses: z.array(combatStatusSchema).min(1) }),
  /** Monsters of this tier keep away for this many time slots. */
  z.strictObject({ type: z.literal("repel"), tier: tierSchema, slots: positiveInt }),
  /** Add cultivated qi. */
  z.strictObject({ type: z.literal("cultivate"), value: positiveInt, dailyLimit: positiveInt.optional() }),
  z.strictObject({
    type: z.literal("statUp"),
    stat: coreStatSchema,
    value: positiveInt,
    maxUses: positiveInt.optional(),
  }),
  z.strictObject({ type: z.literal("breakthroughBonus"), value: chanceSchema }),
  /**
   * Needed to break through to a realm with foundation qualities. `grade`
   * picks the quality (the realm's quality with that pillGrade); a pill that
   * names none is of the low grade.
   */
  z.strictObject({ type: z.literal("foundation"), grade: z.enum(PILL_GRADES).optional() }),
]);

/**
 * Combat effects of a piece of equipment beyond its stat bonus. The worn
 * weapon's `element` is the element of the attack command.
 */
export const gearSpecialSchema = z
  .strictObject({
    /** Statuses the wearer never gets. */
    immune: z.array(combatStatusSchema).min(1).optional(),
    /** Points added to the wearer's dodge chance (0.1 = +10), always, not only when dodging. */
    dodge: chanceSchema.optional(),
    /** The wearer sees the opponent's next move, not only an ultimate being gathered. */
    seeIntent: z.literal(true).optional(),
    /** Damage, as a fraction of the opponent's max hp, an interrupt needs (instead of COMBAT.interruptThreshold). */
    interruptThreshold: chanceSchema.optional(),
    /** Casting qi regained at the end of every round of a fight. */
    qiPerTurn: positiveInt.optional(),
  })
  .refine((s) => Object.keys(s).length > 0, { message: "special must name at least one effect" });

const base = {
  id: idSchema,
  name: thaiText,
  price: nonNegativeInt.optional(),
  art: artPath("icon"),
};

function equipment<K extends "weapon" | "armor" | "accessory">(kind: K) {
  return z.strictObject({
    ...base,
    kind: z.literal(kind),
    bonus: bonusSchema,
    element: elementSchema.optional(),
    /** Where it is found, when it is not bought. */
    source: thaiText.optional(),
    /** Cost in sect contribution points. */
    contribution: positiveInt.optional(),
    special: gearSpecialSchema.optional(),
    desc: descText,
  });
}

export const weaponSchema = equipment("weapon");
export const armorSchema = equipment("armor");
export const accessorySchema = equipment("accessory");
export const pillSchema = z.strictObject({
  ...base,
  kind: z.literal("pill"),
  effect: pillEffectSchema,
  desc: descText,
});
export const materialSchema = z.strictObject({ ...base, kind: z.literal("material") });
export const miscItemSchema = z.strictObject({ ...base, kind: z.literal("misc") });

export const itemSchema = z
  .discriminatedUnion("kind", [weaponSchema, armorSchema, accessorySchema, pillSchema, materialSchema, miscItemSchema])
  .superRefine((item, ctx) => checkArtPrefix(ctx, item.id, item.art, ["art"]));

export type ItemKind = z.infer<typeof itemSchema>["kind"];
export type Bonus = z.infer<typeof bonusSchema>;
export type PillEffect = z.infer<typeof pillEffectSchema>;
export type EquipmentItem = z.infer<typeof weaponSchema> | z.infer<typeof armorSchema> | z.infer<typeof accessorySchema>;
export type PillItem = z.infer<typeof pillSchema>;
export type MaterialItem = z.infer<typeof materialSchema>;
export type MiscItem = z.infer<typeof miscItemSchema>;
export type Item = z.infer<typeof itemSchema>;
export type GearSpecial = z.infer<typeof gearSpecialSchema>;
