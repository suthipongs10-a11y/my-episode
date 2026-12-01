// recipes.json: pill recipes. A recipe's id is the id of the pill it makes.
//
// P4-01 added what brewing needs: the base chance, how the recipe is learned
// at the apothecary (its price, or a condition under which it is given), a
// recipe brewed one pill at a time (the foundation pill), and a product that
// depends on which item of an `anyOf` ingredient was put in (the foundation
// pill's grade). The engine reads these fields; it names no recipe itself.
import { z } from "zod";
import { idSchema, keyedUnion, nonNegativeInt, positiveInt } from "./common";
import { conditionSchema } from "./conditions";

export const ingredientSchema = keyedUnion("ingredient", {
  /** One specific item. */
  item: z.strictObject({ item: idSchema, qty: positiveInt }),
  /** Any one of several items. */
  anyOf: z.strictObject({
    anyOf: z
      .array(idSchema)
      .min(2)
      .refine((a) => new Set(a).size === a.length, { message: "anyOf must not repeat an item" }),
    qty: positiveInt,
  }),
});

/**
 * P4-01: how the apothecary teaches a recipe. `coins` is its price (absent:
 * free); `requires` is a condition that must hold first (absent: none). A
 * recipe without `learn` is never taught there: only an event's `unlock`
 * gives it.
 */
export const recipeLearnSchema = z.strictObject({
  coins: positiveInt.optional(),
  requires: conditionSchema.optional(),
});

export const recipeSchema = z.strictObject({
  id: idSchema,
  product: idSchema,
  ingredients: z.array(ingredientSchema).min(1),
  /** Alchemy skill needed. */
  minSkill: positiveInt,
  /** P4-01: the recipe's own part of the success chance, in whole percent (GDD 10). */
  baseChance: nonNegativeInt.max(100),
  learn: recipeLearnSchema.optional(),
  /**
   * P4-01: one pill a brew: no full furnace, and the strong fire gives no
   * extra pill.
   */
  single: z.literal(true).optional(),
  /**
   * P4-01: the product when the `anyOf` ingredient is a given item, by that
   * item's id, e.g. the white mist fruit makes the mid-grade foundation pill.
   * Every item of the recipe's one `anyOf` ingredient must be listed (checked
   * by the validator).
   */
  choiceProducts: z.record(idSchema, idSchema).optional(),
});

export type Ingredient = z.infer<typeof ingredientSchema>;
export type RecipeLearn = z.infer<typeof recipeLearnSchema>;
export type Recipe = z.infer<typeof recipeSchema>;
