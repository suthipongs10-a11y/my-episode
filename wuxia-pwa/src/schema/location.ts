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

/**
 * Every action a place can offer. The engine keeps a table keyed by this list,
 * so an id here without an entry there fails the type check, and an id in
 * locations.json that is not here fails validation. A later work order that
 * adds an action adds its id here and its entry in the engine together.
 */
export const LOCATION_ACTION_IDS = [
  "work", "talk", "board",
  "meditate", "sleep", "storage", "upgrade_home", "breakthrough",
  "buy_news", "quests", "rumors",
  "trade",
  "learn_recipe", "brew", "sell_pills",
  "sect_exam", "sect_train", "sect_exchange", "tournament",
  "hunt", "gather", "explore",
  "delve",
] as const;

export const locationActionIdSchema = z.enum(LOCATION_ACTION_IDS);

/** One button of a place: an id the engine acts on and the label the player reads. */
export const locationActionSchema = z.strictObject({
  id: locationActionIdSchema,
  label: thaiText,
});

export const locationSchema = z.strictObject({
  id: idSchema,
  name: thaiText,
  /** Ids are unique across the whole file (checked by the validator). */
  actions: z.array(locationActionSchema).min(1),
  unlock: conditionSchema,
  art: artPath("bg"),
  nightArt: artPath("bg").optional(),
  arenaArt: artPath("bg").optional(),
  levels: z.array(homeLevelSchema).min(1).optional(),
  depths: z.array(locationDepthSchema).min(1).optional(),
});

export type LocationActionId = z.infer<typeof locationActionIdSchema>;
export type LocationAction = z.infer<typeof locationActionSchema>;
export type HomeLevel = z.infer<typeof homeLevelSchema>;
export type LocationDepth = z.infer<typeof locationDepthSchema>;
export type Location = z.infer<typeof locationSchema>;
