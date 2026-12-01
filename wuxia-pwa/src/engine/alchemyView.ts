// What the alchemy and crafting screens draw (P4-01). Every number comes from
// the functions the actions themselves run (alchemy.ts, craft.ts), and every
// verdict from canDo(), so a screen never disagrees with the rules.
import type { BonusTotals } from "./derived";
import type { EquipmentItem, GameData, GearSpecial } from "../schema";
import type { BrewSize, EquipSlot, Fire } from "./action";
import {
  ALCHEMY_MAX_LEVEL,
  alchemyLevel,
  type BrewChancePart,
  brewChance,
  chanceParts,
  choiceOptions,
  ingredientsFor,
  knowsRecipe,
  levelStartXp,
  nextLevelXp,
  pillsMade,
  productOf,
  sizesOf,
  xpFor,
  hasFurnace,
} from "./alchemy";
import { conditionParts, type ConditionPart } from "./conditions";
import { craftables, craftLack, spareCount } from "./craft";
import { combatStats, countItem, equipmentBonus, findItem, slotOf } from "./derived";
import type { CostLack, ItemQty, Verdict } from "./results";
import { FIRES } from "./rules";
import type { GameState } from "./state";
import { canDo } from "./step";

// ---------------------------------------------------------------------------
// Alchemy

export interface AlchemySkillView {
  level: number;
  maxLevel: number;
  xp: number;
  /** Experience the current level began at, and the next level's total (null at the top). */
  from: number;
  next: number | null;
}

export interface IngredientView {
  /** The item, or the chosen one for an anyOf ingredient (null until chosen). */
  item: string | null;
  /** The items to choose from for an anyOf ingredient, else []. */
  anyOf: string[];
  /** Needed for one set. */
  qty: number;
  /** Carried now (for an anyOf ingredient: of the chosen item, 0 before a choice). */
  have: number;
}

/** One way to brew a recipe: a fire, a size, and (for an anyOf recipe) the chosen item. */
export interface BrewOption {
  fire: Fire;
  size: BrewSize;
  choice: string | null;
  /** The chance rolled, its parts, the pills a success gives and what it makes. */
  chance: number;
  parts: BrewChancePart[];
  product: string;
  pills: number;
  xp: number;
  /** Put in: every one is lost on a failure. */
  uses: ItemQty[];
  verdict: Verdict;
}

export interface RecipeView {
  id: string;
  product: string;
  minSkill: number;
  known: boolean;
  /** How it is learned at the apothecary: price (0: free) and conditions; null when it is not taught there. */
  learn: { coins: number; requires: ConditionPart[] } | null;
  /** canDo() of learning it (recipe_known once known). */
  learnVerdict: Verdict;
  ingredients: IngredientView[];
  /** Sizes it can be brewed in (a single recipe: small only). */
  sizes: BrewSize[];
  /** The items of its anyOf ingredient, [] when it has none. */
  choices: string[];
  /** Every fire x size x choice, in FIRES, sizes, choices order. */
  options: BrewOption[];
}

export interface AlchemyView {
  skill: AlchemySkillView;
  /** Whether there is a furnace where the player stands. */
  furnace: boolean;
  /** Every recipe of the data, in data order, known or not. */
  recipes: RecipeView[];
}

function skillView(xp: number): AlchemySkillView {
  return { level: alchemyLevel(xp), maxLevel: ALCHEMY_MAX_LEVEL, xp, from: levelStartXp(xp), next: nextLevelXp(xp) };
}

export function alchemyView(state: GameState, data: GameData): AlchemyView {
  const recipes = data.recipes.map((recipe): RecipeView => {
    const choices = choiceOptions(recipe);
    const sizes = sizesOf(recipe);
    const options: BrewOption[] = [];
    for (const fire of FIRES) {
      for (const size of sizes) {
        for (const choice of choices.length > 0 ? choices : [null]) {
          const parts = chanceParts(state, data, recipe, fire);
          options.push({
            fire,
            size,
            choice,
            chance: brewChance(parts),
            parts,
            product: productOf(recipe, choice),
            pills: pillsMade(recipe, size, fire),
            xp: xpFor(recipe, size),
            uses: ingredientsFor(recipe, size, choice),
            verdict: canDo(state, data, { type: "brew", recipe: recipe.id, fire, size, choice }),
          });
        }
      }
    }
    return {
      id: recipe.id,
      product: recipe.product,
      minSkill: recipe.minSkill,
      known: knowsRecipe(state, recipe.id),
      learn: recipe.learn
        ? { coins: recipe.learn.coins ?? 0, requires: recipe.learn.requires ? conditionParts(recipe.learn.requires, state, data) : [] }
        : null,
      learnVerdict: canDo(state, data, { type: "learn_recipe", recipe: recipe.id }),
      ingredients: recipe.ingredients.map((ing) =>
        "item" in ing
          ? { item: ing.item, anyOf: [], qty: ing.qty, have: countItem(state, ing.item) }
          : { item: null, anyOf: [...ing.anyOf], qty: ing.qty, have: 0 },
      ),
      sizes,
      choices,
      options,
    };
  });
  return { skill: skillView(state.alchemyXp), furnace: hasFurnace(state, data), recipes };
}

// ---------------------------------------------------------------------------
// Crafting

/** One stat's change if the piece were worn instead of what is worn in its slot. */
export interface StatChange {
  maxHp: number;
  maxCastingQi: number;
  atk: number;
  def: number;
  spd: number;
  /** Core stat bonuses (mind, luck ...) and the rest of BonusTotals, as a difference. */
  bonus: Partial<BonusTotals>;
}

export interface CraftOffer {
  item: EquipmentItem;
  slot: EquipSlot;
  materials: { item: string; qty: number; have: number }[];
  labor: number;
  /** What is worn in its slot now (null: nothing), and the change wearing this would make. */
  worn: string | null;
  change: StatChange;
  /** The specials of this piece and of the worn one, for a side-by-side look. */
  special: GearSpecial | null;
  wornSpecial: GearSpecial | null;
  /** Short of the fee or the materials, [] when all is there. */
  lacking: CostLack[];
  /** How many of it are carried already. */
  have: number;
  verdict: Verdict;
}

export interface CraftView {
  offers: CraftOffer[];
}

function specialOf(data: GameData, id: string | null): GearSpecial | null {
  if (id === null) return null;
  const item = findItem(data, id);
  return item && (item.kind === "weapon" || item.kind === "armor" || item.kind === "accessory") ? (item.special ?? null) : null;
}

/** combatStats and equipment bonus with `id` worn in its slot, minus as things are. */
export function changeIfWorn(state: GameState, data: GameData, id: string): StatChange {
  const item = findItem(data, id);
  const slot = item ? slotOf(item) : null;
  const zero = { maxHp: 0, maxCastingQi: 0, atk: 0, def: 0, spd: 0, bonus: {} };
  if (slot === null) return zero;
  const tried: GameState = { ...state, equipment: { ...state.equipment, [slot]: id }, bag: { ...state.bag, [id]: Math.max(1, countItem(state, id)) } };
  const a = combatStats(state, data);
  const b = combatStats(tried, data);
  const ba = equipmentBonus(state, data);
  const bb = equipmentBonus(tried, data);
  const bonus: Partial<BonusTotals> = {};
  for (const k of Object.keys(ba) as (keyof BonusTotals)[]) if (bb[k] !== ba[k]) bonus[k] = bb[k] - ba[k];
  return {
    maxHp: b.maxHp - a.maxHp,
    maxCastingQi: b.maxCastingQi - a.maxCastingQi,
    atk: b.atk - a.atk,
    def: b.def - a.def,
    spd: b.spd - a.spd,
    bonus,
  };
}

export function craftView(state: GameState, data: GameData): CraftView {
  return {
    offers: craftables(data).map((item) => {
      const slot = item.kind;
      const worn = state.equipment[slot];
      return {
        item,
        slot,
        materials: item.craft.materials.map((m) => ({ item: m.item, qty: m.qty, have: spareCount(state, m.item) })),
        labor: item.craft.labor,
        worn,
        change: changeIfWorn(state, data, item.id),
        special: item.special ?? null,
        wornSpecial: specialOf(data, worn),
        lacking: craftLack(state, data, item.id),
        have: countItem(state, item.id),
        verdict: canDo(state, data, { type: "craft", item: item.id }),
      };
    }),
  };
}
