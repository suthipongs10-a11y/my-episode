// Alchemy (P4-01, GDD 10): learning recipes and brewing pills. Numbers of the
// rules are ALCHEMY in rules.ts; a recipe's own numbers are in recipes.json.
//
//   learn    at the apothecary, free of time: the recipe's `learn.coins` (or
//            nothing), once `learn.requires` holds. A skill level is not
//            needed to learn, only to brew.
//   where    at a place with a furnace of its own (`furnace` in
//            locations.json), or a place with house levels whose current
//            level has one
//   chance   recipe base + level x perLevel + mind x perMind + the fire's
//            percent, held within min..max. The view and the roll read the
//            same chanceParts(), so the chance shown is the chance rolled.
//   size     small: one set of ingredients, 1 pill; full: three sets, 3 pills.
//            The strong fire adds one pill on a success. A `single` recipe
//            brews one pill: no full furnace, no extra pill.
//   result   success: the pills, and experience = the recipe's minSkill
//            (x xpMult of the size). Failure: every ingredient put in is lost,
//            nothing gained. One slot either way.
//   grade    a recipe with `choiceProducts` makes the product named for the
//            anyOf item chosen.
import type { GameData, Ingredient, Recipe } from "../schema";
import type { BrewSize, Fire } from "./action";
import { evaluateCondition, unmetParts } from "./conditions";
import { bagCapacity, bagUsed, countItem, effectiveStats, findHomeLevel, findLocation } from "./derived";
import type { StepContext } from "./handler";
import { changeCoins, changeCultivatedQi, changeItem } from "./mutate";
import type { ItemLack, ItemQty, Reason } from "./results";
import { addLegacyRecipe, legacyKnowsRecipe } from "./legacy";
import { ALCHEMY } from "./rules";
import type { GameState } from "./state";

export interface Brew {
  recipe: string;
  fire: Fire;
  size: BrewSize;
  choice: string | null;
}

/** Where a part of a brewing chance comes from. */
export type BrewChanceSource = "base" | "skill" | "mind" | "fire";

export interface BrewChancePart {
  source: BrewChanceSource;
  percent: number;
}

export function findRecipe(data: GameData, id: string): Recipe | undefined {
  return data.recipes.find((r) => r.id === id);
}

// ---------------------------------------------------------------------------
// The skill

/** The alchemy level an amount of experience gives: startLevel, +1 per threshold reached. */
export function alchemyLevel(xp: number): number {
  return ALCHEMY.startLevel + ALCHEMY.xpFor.filter((need) => xp >= need).length;
}

/** The top level. */
export const ALCHEMY_MAX_LEVEL = ALCHEMY.startLevel + ALCHEMY.xpFor.length;

/** The experience the next level needs (a running total), null at the top. */
export function nextLevelXp(xp: number): number | null {
  return ALCHEMY.xpFor.find((need) => xp < need) ?? null;
}

/** The experience the current level began at. */
export function levelStartXp(xp: number): number {
  const reached = ALCHEMY.xpFor.filter((need) => xp >= need);
  return reached.length > 0 ? (reached[reached.length - 1] ?? 0) : 0;
}

/** Learned in this life or an earlier one (A0: recipes are kept in the legacy). */
export function knowsRecipe(state: GameState, id: string): boolean {
  return legacyKnowsRecipe(state.legacy, id);
}

// ---------------------------------------------------------------------------
// Learning

export function learnReason(state: GameState, data: GameData, id: string): Reason | null {
  const recipe = findRecipe(data, id);
  if (!recipe) return { code: "unknown_recipe", recipe: id };
  if (knowsRecipe(state, id)) return { code: "recipe_known", recipe: id };
  const learn = recipe.learn;
  if (!learn) return { code: "recipe_not_taught", recipe: id };
  if (learn.requires && !evaluateCondition(learn.requires, state, data)) {
    return { code: "recipe_locked", recipe: id, unmet: unmetParts(learn.requires, state, data) };
  }
  const price = learn.coins ?? 0;
  if (state.coins < price) return { code: "not_enough_coins", need: price, have: state.coins };
  return null;
}

export function doLearn(draft: GameState, data: GameData, id: string, ctx: StepContext): void {
  const recipe = findRecipe(data, id);
  if (!recipe) return;
  changeCoins(draft, -(recipe.learn?.coins ?? 0), ctx);
  addLegacyRecipe(draft.legacy, id);
  ctx.emit({ type: "unlocked", kind: "recipe", id });
}

// ---------------------------------------------------------------------------
// Where

/** Places with a furnace of their own, in data order. */
export function furnacePlaces(data: GameData): string[] {
  return data.locations.filter((l) => l.furnace === true).map((l) => l.id);
}

/** Whether the player can brew where they stand. */
export function hasFurnace(state: GameState, data: GameData): boolean {
  const place = findLocation(data, state.location);
  if (!place) return false;
  if (place.furnace === true) return true;
  return place.levels !== undefined && findHomeLevel(data, state.homeLevel)?.furnace === true;
}

// ---------------------------------------------------------------------------
// Ingredients and product

/** The items of the recipe's anyOf ingredient, [] when it has none. */
export function choiceOptions(recipe: Recipe): string[] {
  const ing = recipe.ingredients.find((i): i is Extract<Ingredient, { anyOf: string[] }> => "anyOf" in i);
  return ing ? [...ing.anyOf] : [];
}

/** Sets of ingredients a size puts in. */
export function setsOf(size: BrewSize): number {
  return ALCHEMY.size[size].sets;
}

/** What one brew of `size` puts in, the anyOf ingredient as the chosen item. Same item twice is summed. */
export function ingredientsFor(recipe: Recipe, size: BrewSize, choice: string | null): ItemQty[] {
  const sets = setsOf(size);
  const out: ItemQty[] = [];
  for (const ing of recipe.ingredients) {
    const id = "item" in ing ? ing.item : choice;
    if (id === null) continue;
    const found = out.find((x) => x.item === id);
    if (found) found.qty += ing.qty * sets;
    else out.push({ item: id, qty: ing.qty * sets });
  }
  return out;
}

/** The pill a brew makes: the one named for the chosen item, else the recipe's product. */
export function productOf(recipe: Recipe, choice: string | null): string {
  if (choice !== null && recipe.choiceProducts && Object.hasOwn(recipe.choiceProducts, choice)) {
    return recipe.choiceProducts[choice] ?? recipe.product;
  }
  return recipe.product;
}

/** Pills a success gives. */
export function pillsMade(recipe: Recipe, size: BrewSize, fire: Fire): number {
  if (recipe.single === true) return 1;
  return ALCHEMY.size[size].pills + ALCHEMY.fire[fire].extra;
}

/** Experience a success gives. */
export function xpFor(recipe: Recipe, size: BrewSize): number {
  return recipe.minSkill * ALCHEMY.size[size].xpMult;
}

/** The sizes a recipe can be brewed in. */
export function sizesOf(recipe: Recipe): BrewSize[] {
  return recipe.single === true ? ["small"] : ["small", "full"];
}

// ---------------------------------------------------------------------------
// Chance

export function chanceParts(state: GameState, data: GameData, recipe: Recipe, fire: Fire): BrewChancePart[] {
  return [
    { source: "base", percent: recipe.baseChance },
    { source: "skill", percent: alchemyLevel(state.alchemyXp) * ALCHEMY.perLevel },
    { source: "mind", percent: effectiveStats(state, data).mind * ALCHEMY.perMind },
    { source: "fire", percent: ALCHEMY.fire[fire].percent },
  ];
}

/** The sum of the parts held within ALCHEMY.min..max. */
export function brewChance(parts: readonly BrewChancePart[]): number {
  const sum = parts.reduce((a, p) => a + p.percent, 0);
  return Math.min(ALCHEMY.max, Math.max(ALCHEMY.min, sum));
}

// ---------------------------------------------------------------------------
// Brewing

export function ingredientLack(state: GameState, recipe: Recipe, size: BrewSize, choice: string | null): ItemLack[] {
  return ingredientsFor(recipe, size, choice).flatMap(({ item, qty }) => {
    const have = countItem(state, item);
    return have < qty ? [{ item, need: qty, have }] : [];
  });
}

/**
 * Why a brew cannot be done, or null. In order: the recipe, the place, known,
 * the skill, the size, the anyOf choice, the ingredients, room for the pills.
 * step() has checked a slot is left.
 */
export function brewReason(state: GameState, data: GameData, b: Brew): Reason | null {
  const recipe = findRecipe(data, b.recipe);
  if (!recipe) return { code: "unknown_recipe", recipe: b.recipe };
  if (!hasFurnace(state, data)) return { code: "no_furnace", places: furnacePlaces(data) };
  if (!knowsRecipe(state, recipe.id)) return { code: "recipe_not_learned", recipe: recipe.id };
  const level = alchemyLevel(state.alchemyXp);
  if (recipe.minSkill > level) return { code: "alchemy_too_low", recipe: recipe.id, need: recipe.minSkill, have: level };
  if (!sizesOf(recipe).includes(b.size)) return { code: "single_brew", recipe: recipe.id };
  const options = choiceOptions(recipe);
  if (options.length > 0 && b.choice === null) return { code: "choice_needed", recipe: recipe.id, options };
  if (b.choice !== null && !options.includes(b.choice)) return { code: "bad_choice", recipe: recipe.id, item: b.choice, options };
  const lacking = ingredientLack(state, recipe, b.size, b.choice);
  if (lacking.length > 0) return { code: "missing_ingredients", recipe: recipe.id, lacking };
  // A success adds a kind not carried: there must be room once the ingredients are gone.
  const product = productOf(recipe, b.choice);
  if (countItem(state, product) === 0) {
    const freed = ingredientsFor(recipe, b.size, b.choice).filter((x) => countItem(state, x.item) === x.qty).length;
    if (bagUsed(state) - freed >= bagCapacity(state, data)) return { code: "bag_full", capacity: bagCapacity(state, data) };
  }
  return null;
}

export function doBrew(draft: GameState, data: GameData, b: Brew, ctx: StepContext): void {
  const recipe = findRecipe(data, b.recipe);
  if (!recipe) return;
  const chance = brewChance(chanceParts(draft, data, recipe, b.fire));
  const success = ctx.rng.int(0, 99) < chance;
  const product = productOf(recipe, b.choice);
  const qty = success ? pillsMade(recipe, b.size, b.fire) : 0;
  ctx.emit({ type: "brew_rolled", recipe: recipe.id, product, fire: b.fire, size: b.size, chance, success, qty });
  for (const { item, qty: n } of ingredientsFor(recipe, b.size, b.choice)) changeItem(draft, item, -n, ctx);
  if (!success) return;
  changeItem(draft, product, qty, ctx);
  const before = alchemyLevel(draft.alchemyXp);
  const delta = xpFor(recipe, b.size);
  draft.alchemyXp += delta;
  const level = alchemyLevel(draft.alchemyXp);
  ctx.emit({ type: "alchemy_xp", delta, xp: draft.alchemyXp, level });
  for (let l = before + 1; l <= level; l++) ctx.emit({ type: "alchemy_level", level: l });
  changeCultivatedQi(draft, brewQi(before), ctx);
}

/** Stored qi a successful brew gives at alchemy level `level` (P4-06). */
export function brewQi(level: number): number {
  return ALCHEMY.qiBase + ALCHEMY.qiPerLevel * level;
}
