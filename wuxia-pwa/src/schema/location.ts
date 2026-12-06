// locations.json: the places of the village map. Some places carry extra
// tables (house levels, forest and tomb depths, arena art); those fields are
// optional on every place so a later place can use them too.
import { z } from "zod";
import { artPath, coreStatSchema, idSchema, nonNegativeInt, positiveInt, thaiText } from "./common";
import { ITEM_KINDS } from "./itemKinds";
import { conditionSchema } from "./conditions";
import { sectSchema } from "./sect";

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
  "trade", "craft",
  "learn_recipe", "brew", "sell_pills",
  "home_brew",
  "train_stat",
  "sect_exam", "sect_train", "sect_exchange", "tournament", "sect_train_stat",
  "hunt", "gather", "explore",
  "delve",
  // ON-09: the road to another city (village square) and a bed at the inn away from home
  "journey", "inn_rest",
] as const;

export const locationActionIdSchema = z.enum(LOCATION_ACTION_IDS);

/** One button of a place: an id the engine acts on and the label the player reads. */
export const locationActionSchema = z.strictObject({
  id: locationActionIdSchema,
  label: thaiText,
});

/** P4-01: one thing a shop sells, shown and sold only while `requires` holds. Its price is the item's. */
export const shopSaleSchema = z.strictObject({
  item: idSchema,
  requires: conditionSchema.optional(),
});

/**
 * P4-01: a shop of a place. `sells` in the order shown; `buys` the item kinds
 * it buys back (at half the price; an item with no price, or a story item, is
 * never bought).
 */
export const shopSchema = z.strictObject({
  sells: z.array(shopSaleSchema),
  buys: z
    .array(z.enum(ITEM_KINDS))
    .refine((a) => new Set(a).size === a.length, { message: "buys must not repeat a kind" }),
});

/**
 * P4-08: a place where a core stat can be trained (one slot a session). `points`
 * gives the training points of a session for the stats it names; the others get
 * the rules' default (rules.ts TRAINING.pointsPerSlot). `disciples`: only a
 * disciple of the sect may train here.
 */
export const statTrainingSchema = z.strictObject({
  points: z.partialRecord(coreStatSchema, positiveInt).optional(),
  disciples: z.literal(true).optional(),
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
  /** P4-01: the place's shop, if it has one. */
  shop: shopSchema.optional(),
  /** P4-01: the place has a furnace anyone may brew at (the home's is a house level's `furnace`). */
  furnace: z.literal(true).optional(),
  /** P4-02: the branch sect that keeps this place: its exam, points, exchange, training room and tournament. */
  sect: sectSchema.optional(),
  /** P4-08: core stats can be trained here. */
  statTraining: statTrainingSchema.optional(),
});

export type LocationActionId = z.infer<typeof locationActionIdSchema>;
export type LocationAction = z.infer<typeof locationActionSchema>;
export type HomeLevel = z.infer<typeof homeLevelSchema>;
export type LocationDepth = z.infer<typeof locationDepthSchema>;
export type Location = z.infer<typeof locationSchema>;
export type Shop = z.infer<typeof shopSchema>;
export type StatTraining = z.infer<typeof statTrainingSchema>;
export type ShopSale = z.infer<typeof shopSaleSchema>;
