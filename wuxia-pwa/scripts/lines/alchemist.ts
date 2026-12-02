// The alchemy line (ปรุงยา): the slots go to the furnace, to the forest for what
// the furnace needs, and to looking for events that give herbs or the old
// apothecary's goodwill. Coins come from selling pills; the foundation pill is
// brewed when the recipe, the skill and the materials allow, else bought.
//
// The game has no herb-gathering action (the forest's "gather" is closed), so
// "exploring the forest for herbs" is the explore action, which finds the events
// of a depth; herbs also come from the spider and the apothecary's shelf.
import {
  type Action,
  alchemyLevel,
  ALCHEMY_MAX_LEVEL,
  type BrewSize,
  brewChance,
  brewChanceParts,
  carriedFoundationPills,
  type Fire,
  FIRES,
  findRecipe,
  ingredientsFor,
  pillsMade,
  productOf,
  sellPrice,
} from "../../src/engine";
import { choiceOptions, sizesOf, xpFor } from "../../src/engine/alchemy";
import type { Recipe } from "../../src/schema";
import type { Agent } from "./agent";
import {
  buyRound,
  type Candidate,
  dawnNews,
  type ErrandPhase,
  feedPet,
  gearWishes,
  manualWishes,
  growthCandidates,
  huntCandidates,
  type LineKit,
  meditateCandidate,
  qiPerSlot,
  reserve,
  seekCandidates,
  sellSurplus,
  tidy,
  useThings,
  workCandidate,
} from "./common";

/** The order recipes are learned in, each when its price is well within the coins. */
const LEARN_ORDER = ["pill_antidote", "pill_heal", "pill_boost", "pill_breakthrough", "pill_body", "pill_qi", "pill_foundation", "powder_repel"];

/** Experience is worth a little until the top level: the levels raise the chance of every brew and open the dearer recipes. */
const XP_VALUE = 5;

/** What the product of a brew is worth to the player who brews it. */
function productValue(a: Agent, id: string): number {
  const it = a.data.items.find((i) => i.id === id);
  if (!it) return 0;
  if (it.kind === "pill" && it.effect.type === "foundation") {
    if (carriedFoundationPills(a.s, a.data).length > 0 || a.s.realm >= 7) return 0;
    return it.effect.grade === "high" ? 1000 : it.effect.grade === "mid" ? 700 : 500;
  }
  if (id === "pill_boost") return Math.max(sellPrice(it) ?? 0, 60 * a.rates.qi);
  return sellPrice(it) ?? 0;
}

interface BrewOption {
  recipe: Recipe;
  fire: Fire;
  size: BrewSize;
  choice: string | null;
  value: number;
  /** What must be bought first (the apothecary's own shelf only). */
  missing: { item: string; qty: number }[];
}

/** Every brew the player could make today, buying what the shelf sells, with its value. */
export function brewOptions(a: Agent): BrewOption[] {
  const out: BrewOption[] = [];
  const level = alchemyLevel(a.s.alchemyXp);
  const shelf = a.data.locations.find((l) => l.id === "apothecary")?.shop?.sells.map((x) => x.item) ?? [];
  for (const recipe of a.data.recipes) {
    if (!a.s.unlocked.recipes.includes(recipe.id) || recipe.minSkill > level) continue;
    const choices = choiceOptions(recipe);
    for (const choice of choices.length > 0 ? choices : [null]) {
      for (const size of sizesOf(recipe)) {
        const need = ingredientsFor(recipe, size, choice);
        const missing: { item: string; qty: number }[] = [];
        let cost = 0;
        let buyCost = 0;
        let buyable = true;
        for (const { item, qty } of need) {
          const it = a.data.items.find((i) => i.id === item);
          const have = a.count(item);
          cost += Math.min(have, qty) * (it ? (sellPrice(it) ?? 0) : 0);
          if (have < qty) {
            if (!shelf.includes(item) || it?.price === undefined) {
              buyable = false;
              break;
            }
            missing.push({ item, qty: qty - have });
            cost += (qty - have) * it.price;
            buyCost += (qty - have) * it.price;
          }
        }
        if (!buyable || buyCost > a.s.coins) continue;
        for (const fire of FIRES) {
          const chance = brewChance(brewChanceParts(a.s, a.data, recipe, fire)) / 100;
          const pills = pillsMade(recipe, size, fire);
          const gain = chance * pills * productValue(a, productOf(recipe, choice));
          out.push({ recipe, fire, size, choice, missing, value: gain - cost + (level >= ALCHEMY_MAX_LEVEL ? 0 : XP_VALUE * chance * xpFor(recipe, size)) });
        }
      }
    }
  }
  return out.sort((x, y) => y.value - x.value);
}

/** Ingredients of the recipes the player knows: kept up to a few, sold beyond. */
function keepIngredients(a: Agent): (id: string) => number {
  const keep = new Map<string, number>();
  for (const id of a.s.unlocked.recipes) {
    const r = findRecipe(a.data, id);
    if (!r) continue;
    for (const ing of r.ingredients) {
      for (const item of "item" in ing ? [ing.item] : ing.anyOf) keep.set(item, item.startsWith("mat_beast_core") || item === "mat_whitemist_fruit" || item === "mat_stone_heart" ? 4 : 6);
    }
  }
  return (id) => keep.get(id) ?? 0;
}

function learnRecipes(a: Agent): void {
  for (const id of LEARN_ORDER) {
    const r = findRecipe(a.data, id);
    if (!r || a.s.unlocked.recipes.includes(id)) continue;
    const price = r.learn?.coins ?? 0;
    // Money first for the foundation pill, unless the recipe itself is the cheaper way to it.
    if (a.s.coins - (id === "pill_foundation" ? 0 : reserve(a)) < price + 20) continue;
    const act: Action = { type: "learn_recipe", recipe: id };
    if (a.canAt("apothecary", act) && a.go("apothecary")) a.act(act);
  }
}

export const alchemist: LineKit = {
  errands(a: Agent, phase: ErrandPhase): void {
    useThings(a);
    tidy(a);
    if (phase === "dawn") {
      dawnNews(a);
      return;
    }
    feedPet(a);
    sellSurplus(a, keepIngredients(a));
    learnRecipes(a);
    buyRound(
      a,
      0.6,
      (x) => [...gearWishes(x), ...manualWishes(x)],
      (w) => {
        if (w.item.startsWith("it_skill_manual")) a.tryAct({ type: "use_item", item: w.item });
      },
    );
  },

  candidates(a: Agent): Candidate[] {
    const out: Candidate[] = [...growthCandidates(a, "mind"), ...huntCandidates(a, 0.8), ...seekCandidates(a, 0.9), ...workCandidate(a), ...meditateCandidate(a)];
    const best = brewOptions(a)[0];
    if (best && best.value > 0) {
      out.push({
        label: `ปรุง ${best.recipe.id}`,
        // The line lives at the furnace: a brew that pays at all beats sitting practice.
        value: Math.max(best.value, qiPerSlot(a) * a.rates.qi + 1),
        run: () => {
          if (!a.go("apothecary")) return false;
          for (const m of best.missing) if (!a.tryAct({ type: "buy", item: m.item, qty: m.qty })) return false;
          return a.tryAct({ type: "brew", recipe: best.recipe.id, fire: best.fire, size: best.size, choice: best.choice });
        },
      });
    }
    return out;
  },
};
