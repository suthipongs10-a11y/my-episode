// locations.json: the places of the village map. Some places carry extra
// tables (house levels, forest and tomb depths, arena art); those fields are
// optional on every place so a later place can use them too.
import { z } from "zod";
import { artPath, idSchema, nonNegativeInt, positiveInt, thaiText } from "./common";
import { conditionSchema } from "./conditions";

export const homeLevelSchema = z.strictObject({
  level: positiveInt,
  name: thaiText,
  price: nonNegativeInt,
  /** Qi cultivated per time slot of sitting practice. */
  qiPerSlot: positiveInt,
  storage: positiveInt,
  herbPlots: nonNegativeInt,
  furnace: z.boolean(),
  art: artPath("bg"),
});

export const locationDepthSchema = z.strictObject({
  depth: positiveInt,
  name: thaiText,
  /** Suggested realm orders, inclusive. */
  realmRange: z
    .tuple([positiveInt, positiveInt])
    .refine(([a, b]) => a <= b, { message: "realmRange must be [low, high]" })
    .optional(),
  unlock: conditionSchema.optional(),
  art: artPath("bg"),
});

export const locationSchema = z.strictObject({
  id: idSchema,
  name: thaiText,
  actions: z.array(thaiText).min(1),
  unlock: conditionSchema,
  art: artPath("bg"),
  nightArt: artPath("bg").optional(),
  arenaArt: artPath("bg").optional(),
  levels: z.array(homeLevelSchema).min(1).optional(),
  depths: z.array(locationDepthSchema).min(1).optional(),
});

export type HomeLevel = z.infer<typeof homeLevelSchema>;
export type LocationDepth = z.infer<typeof locationDepthSchema>;
export type Location = z.infer<typeof locationSchema>;
