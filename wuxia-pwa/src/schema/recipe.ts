// recipes.json: pill recipes. A recipe's id is the id of the pill it makes.
import { z } from "zod";
import { idSchema, keyedUnion, positiveInt } from "./common";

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

export const recipeSchema = z.strictObject({
  id: idSchema,
  product: idSchema,
  ingredients: z.array(ingredientSchema).min(1),
  /** Alchemy skill needed. */
  minSkill: positiveInt,
});

export type Ingredient = z.infer<typeof ingredientSchema>;
export type Recipe = z.infer<typeof recipeSchema>;
