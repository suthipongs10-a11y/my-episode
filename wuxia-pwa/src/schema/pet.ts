// pets.json: companion beasts (P4-03). `art` holds the two forms of the pet in
// order: the young one, and the grown one it shows from the bond level that
// grows it (rules.ts PET.grownAt) for good.
//
// What a pet does in a fight is one of three mechanisms the engine knows,
// chosen by `ability.kind`; every number of it is here, per bond level:
//   strike  an extra blow after the player's action: the player's attack x
//           `mult`, no element, never a crit, never an interrupt. The second
//           ability: `effects` (combat effects, as skills have) when it lands.
//   shield  stands guard: the opponent's next blow that would land on the
//           player is taken whole by the pet (only the first blow of a move
//           that strikes several times). The second ability: `reflect`, the
//           share of that blow sent back to the opponent.
//   kindle  casting qi back to the player and a burn on the opponent. The
//           second ability: `qi`, the casting qi it gives back instead.
// Each acts every `everyTurns` rounds, counted from the first round of the
// fight. `levels` has one entry per bond level, level 1 first.
import { z } from "zod";
import {
  artPath,
  checkArtPrefix,
  chanceSchema,
  idSchema,
  multSchema,
  nonNegativeInt,
  positiveInt,
  thaiText,
} from "./common";
import { combatEffectSchema } from "./skill";

/** Bond levels a pet has: 1 to PET_LEVELS. The points each needs are rules.ts PET.levelAt. */
export const PET_LEVELS = 5;
export const PET_ABILITY_KINDS = ["strike", "shield", "kindle"] as const;
export type PetAbilityKind = (typeof PET_ABILITY_KINDS)[number];

/**
 * ON-08: how rare a beast is. The grade sets its sale price (rules.ts
 * PET_GRADES) and, for a legend, the sulk after hunger; how hard it is to
 * keep is its own `care`.
 */
export const PET_GRADES = ["common", "rare", "superb", "legend"] as const;
export type PetGrade = (typeof PET_GRADES)[number];

/**
 * ON-08: how a beast is kept. Every key left out is the rules' number
 * (rules.ts PET), so a beast without `care` is kept exactly as P4-03 kept one.
 *   bondRate         bond points from food are its points x this, rounded (at least 1)
 *   hungryAfterDays  whole days unfed before it wakes hungry
 *   hungerLoss       bond points lost each day it starts hungry
 *   feedPerDay       bond points from food that count in one day
 *   onlyLikes        it eats nothing but what its `likes` names
 */
export const petCareSchema = z.strictObject({
  bondRate: z.number().positive().optional(),
  hungryAfterDays: positiveInt.optional(),
  hungerLoss: nonNegativeInt.optional(),
  feedPerDay: positiveInt.optional(),
  onlyLikes: z.boolean().optional(),
});

const perLevel = <T extends z.ZodType>(entry: T) =>
  z.array(entry).length(PET_LEVELS, { message: `levels needs one entry per bond level (${PET_LEVELS})` });

const second = <S extends z.ZodRawShape>(shape: S) => z.strictObject({ desc: thaiText, ...shape });

export const petAbilitySchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("strike"),
    desc: thaiText,
    levels: perLevel(z.strictObject({ everyTurns: positiveInt, mult: multSchema })),
    second: second({ effects: z.array(combatEffectSchema).min(1) }),
  }),
  z.strictObject({
    kind: z.literal("shield"),
    desc: thaiText,
    levels: perLevel(z.strictObject({ everyTurns: positiveInt, absorb: chanceSchema.refine((x) => x > 0, { message: "absorb must be above 0" }) })),
    second: second({ reflect: chanceSchema.refine((x) => x > 0, { message: "reflect must be above 0" }) }),
  }),
  z.strictObject({
    kind: z.literal("kindle"),
    desc: thaiText,
    levels: perLevel(z.strictObject({ everyTurns: positiveInt, qi: positiveInt, burnTurns: positiveInt })),
    second: second({ qi: positiveInt }),
  }),
]);

/**
 * Something the pet likes. An item that every pet eats (items.json `petFood`)
 * gives this pet the rules' liked bonus on top (rules.ts PET.likedBonus), and
 * then `points` must be left out. An item only this pet eats names its own
 * `points` (the bonus already in them). The validator checks both.
 */
export const petLikeSchema = z.strictObject({ item: idSchema, points: positiveInt.optional() });

export const petSchema = z
  .strictObject({
    id: idSchema,
    name: thaiText,
    role: z.enum(["attack", "defense", "support"]),
    /** ON-08 */
    grade: z.enum(PET_GRADES),
    care: petCareSchema.optional(),
    ability: petAbilitySchema,
    likes: z
      .array(petLikeSchema)
      .min(1)
      .refine((a) => new Set(a.map((l) => l.item)).size === a.length, { message: "likes must name each item once" }),
    /** Young form, then grown form. */
    art: z.array(artPath("pet")).length(2, { message: "a pet has two images: young, then grown" }),
  })
  .superRefine((p, ctx) => p.art.forEach((a, i) => checkArtPrefix(ctx, p.id, a, ["art", i])));

export type Pet = z.infer<typeof petSchema>;
export type PetAbility = z.infer<typeof petAbilitySchema>;
export type PetLike = z.infer<typeof petLikeSchema>;
export type PetCare = z.infer<typeof petCareSchema>;
