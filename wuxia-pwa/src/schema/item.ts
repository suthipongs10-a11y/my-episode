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
  nonZeroInt,
  positiveInt,
  thaiText,
  tierSchema,
} from "./common";
import { PILL_GRADES } from "./realm";
import { relicSchema } from "./relic";

/** Stats equipment can add. */
export const BONUS_STATS = ["hp", "atk", "def", "spd", "qiMax", "body", "qi", "mind", "wit", "luck"] as const;

/**
 * What a piece of equipment adds to each stat. P4-01: a value may be negative
 * (heavy gear slows: speed -2), never 0; the object may be empty when the
 * piece only has a `special` (the equipment schema checks one of them names
 * something).
 */
export const bonusSchema = z.partialRecord(z.enum(BONUS_STATS), nonZeroInt);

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

/** One material of an order to the market's craftsman (P4-01). */
export const craftMaterialSchema = z.strictObject({ item: idSchema, qty: positiveInt });

/**
 * P4-01: a piece the market's craftsman makes from the player's materials and
 * a labour fee, at once and without fail. The materials must exist in
 * items.json (checked by the validator).
 */
export const craftSchema = z.strictObject({
  materials: z.array(craftMaterialSchema).min(1),
  /** Labour fee in coins. */
  labor: nonNegativeInt,
});

const base = {
  id: idSchema,
  name: thaiText,
  /** What a shop asks for one; shops buy back at half (rules.ts SELL_DIVISOR). No price: never bought or sold. */
  price: nonNegativeInt.optional(),
  /**
   * P4-01: an item of the story (a scroll, a manual, a token, notes): no shop
   * buys it, whatever its price.
   */
  story: z.literal(true).optional(),
  /** ON-07c: never listed on the central market nor deposited at the auction house. */
  untradable: z.literal(true).optional(),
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
    /** P4-01: made to order at the market. */
    craft: craftSchema.optional(),
    desc: descText,
  });
}

export const weaponSchema = equipment("weapon");
export const armorSchema = equipment("armor");
export const accessorySchema = equipment("accessory");
/**
 * ON-03: a sect's token, the mark a disciple wears from the day the exam is
 * passed. Given by the sect, never bought or sold (no price), worn in its own
 * slot (equipment.sectToken) that the player cannot empty; taken back when the
 * disciple leaves. `sect` is the world/sects.json id it belongs to.
 */
export const tokenSchema = z.strictObject({
  ...base,
  kind: z.literal("token"),
  sect: idSchema,
  bonus: bonusSchema,
  desc: descText,
});
export const pillSchema = z.strictObject({
  ...base,
  kind: z.literal("pill"),
  effect: pillEffectSchema,
  desc: descText,
});
/**
 * P4-03: what any companion beast gains in bond points from eating one of
 * this item (pets.json `likes` may add the liked bonus for one beast). Absent:
 * no pet eats it unless a pet's `likes` names it with points of its own.
 */
const petFood = positiveInt.optional();

export const materialSchema = z.strictObject({ ...base, kind: z.literal("material"), petFood });

/**
 * P4-02: what using a miscellaneous item does, outside a fight (the use_item
 * action): add cultivated qi (a spirit stone, no daily limit), or teach a
 * player skill (a manual; refused once the skill is known). Used up either way.
 */
export const miscUseSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("cultivate"), value: positiveInt }),
  z.strictObject({ type: z.literal("learnSkill"), skill: idSchema }),
]);

export const miscItemSchema = z.strictObject({ ...base, kind: z.literal("misc"), use: miscUseSchema.optional(), petFood });

/**
 * ON-08: an egg. Found by exploring the hunting ground of `find.city` (chance
 * `find.explore` each time) and dropped by that ground's elites and kings
 * (their `drops`). Laid in the stable at home (egg_incubate), it hatches on
 * the first waking `hatchDays` days later into one of `hatches`, drawn by
 * `weight`. Bought and sold like any other item.
 */
export const eggSchema = z.strictObject({
  ...base,
  kind: z.literal("egg"),
  hatchDays: positiveInt,
  hatches: z
    .array(z.strictObject({ pet: idSchema, weight: positiveInt }))
    .min(1)
    .refine((a) => new Set(a.map((h) => h.pet)).size === a.length, { message: "hatches must name each pet once" }),
  find: z
    .strictObject({ city: idSchema, explore: chanceSchema.refine((c) => c > 0, { message: "a find chance of 0 never finds" }) })
    .optional(),
  desc: descText,
});

export const itemSchema = z
  .discriminatedUnion("kind", [weaponSchema, armorSchema, accessorySchema, tokenSchema, pillSchema, materialSchema, miscItemSchema, eggSchema, relicSchema])
  .superRefine((item, ctx) => {
    checkArtPrefix(ctx, item.id, item.art, ["art"]);
    if (
      (item.kind === "weapon" || item.kind === "armor" || item.kind === "accessory") &&
      Object.keys(item.bonus).length === 0 &&
      item.special === undefined &&
      item.element === undefined
    ) {
      ctx.addIssue({ code: "custom", path: ["bonus"], message: "equipment must add a stat, an element or a special effect" });
    }
  });

export type ItemKind = z.infer<typeof itemSchema>["kind"];
export type Bonus = z.infer<typeof bonusSchema>;
export type PillEffect = z.infer<typeof pillEffectSchema>;
export type EquipmentItem = z.infer<typeof weaponSchema> | z.infer<typeof armorSchema> | z.infer<typeof accessorySchema>;
export type TokenItem = z.infer<typeof tokenSchema>;
export type PillItem = z.infer<typeof pillSchema>;
export type MaterialItem = z.infer<typeof materialSchema>;
export type MiscItem = z.infer<typeof miscItemSchema>;
export type MiscUse = z.infer<typeof miscUseSchema>;
export type EggItem = z.infer<typeof eggSchema>;
export type Item = z.infer<typeof itemSchema>;
export type GearSpecial = z.infer<typeof gearSpecialSchema>;
export type Craft = z.infer<typeof craftSchema>;
