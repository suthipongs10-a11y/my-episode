// monsters.json: every opponent, beasts and people alike.
import { z } from "zod";
import {
  artPath,
  chanceSchema,
  checkArtPrefix,
  descText,
  elementSchema,
  idSchema,
  multSchema,
  nonNegativeInt,
  positiveInt,
  slotListSchema,
  thaiText,
  tierSchema,
} from "./common";

/** Where and when a monster is met. No `depth` means every depth of that place. */
export const habitatSchema = z.strictObject({
  location: idSchema,
  depth: positiveInt.optional(),
  slots: slotListSchema,
});

export const dropSchema = z.strictObject({
  item: idSchema,
  qty: positiveInt,
  chance: chanceSchema.refine((c) => c > 0, { message: "a drop with chance 0 never drops" }),
});

export const ultimateTriggerSchema = z.discriminatedUnion("type", [
  /** When hp falls below a fraction of max; `once` means only the first time. */
  z.strictObject({ type: z.literal("hpBelow"), value: chanceSchema, once: z.boolean().optional() }),
  /** On turn `first`, then every `every` turns if given. */
  z.strictObject({ type: z.literal("turn"), first: positiveInt, every: positiveInt.optional() }),
]);

export const ultimateSchema = z.strictObject({
  id: idSchema,
  name: thaiText,
  trigger: ultimateTriggerSchema,
  hits: positiveInt,
  /** Damage multiplier per hit; null when the move does something other than damage. */
  mult: multSchema.nullable(),
  interruptible: z.boolean(),
  note: descText.optional(),
});

export const monsterSchema = z
  .strictObject({
    id: idSchema,
    name: thaiText,
    tier: tierSchema,
    element: elementSchema,
    stats: z.strictObject({ hp: positiveInt, atk: positiveInt, def: positiveInt, spd: positiveInt }),
    /** wild: met by exploring; scripted: only through events and story. */
    spawn: z.enum(["wild", "scripted"]),
    habitats: z.array(habitatSchema).min(1),
    traits: z.array(thaiText).min(1),
    hiddenWeakness: thaiText,
    skills: z.array(idSchema),
    ultimates: z.array(ultimateSchema),
    drops: z.array(dropSchema),
    coins: z
      .strictObject({ min: nonNegativeInt, max: nonNegativeInt })
      .refine((c) => c.min <= c.max, { message: "coins.min must not be greater than coins.max" })
      .optional(),
    phase2: z
      .strictObject({
        hpBelow: chanceSchema,
        atkMult: multSchema,
        defMult: multSchema,
        art: artPath("monster", "char"),
      })
      .optional(),
    art: artPath("monster", "char"),
  })
  .superRefine((m, ctx) => {
    checkArtPrefix(ctx, m.id, m.art, ["art"]);
    if (m.phase2) checkArtPrefix(ctx, m.id, m.phase2.art, ["phase2", "art"]);
  });

export type Habitat = z.infer<typeof habitatSchema>;
export type Drop = z.infer<typeof dropSchema>;
export type UltimateTrigger = z.infer<typeof ultimateTriggerSchema>;
export type Ultimate = z.infer<typeof ultimateSchema>;
export type Monster = z.infer<typeof monsterSchema>;
