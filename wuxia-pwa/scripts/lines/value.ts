// How the simulated players weigh things, in "coin-equivalents": what they
// choose in an event, what they keep and what they sell. One rate card per line;
// nothing here touches the game state.
import { sellPrice } from "../../src/engine";
import type { CoreStat, Item } from "../../src/schema";
import type { LineId } from "./types";

export interface Rates {
  /** One point of cultivated qi. A sitting-practice slot at home level 2 gives 25. */
  qi: number;
  /** One time slot given up or gained. */
  slot: number;
  /** One point of each core stat, for good. */
  stat: Record<CoreStat, number>;
  fame: number;
  hp: number;
  /** One day of the qi turmoil status. */
  turmoilDay: number;
  /** A skill learned, a recipe learned, a companion beast. */
  skill: number;
  recipe: number;
  pet: number;
  /** One level of knowledge about an opponent. */
  knowledge: number;
  /** One point of a companion beast's bond, when there is one. */
  bond: number;
  /** What a lost fight costs on top of the coins and loot it takes: the rest of the day. */
  defeat: number;
  /** One point of relationship with a character; others count as `relationOther`. */
  relation: Record<string, number>;
  relationOther: number;
  /** One sect contribution point. */
  point: number;
}

const BASE: Rates = {
  qi: 0.8,
  slot: 20,
  stat: { body: 60, qi: 60, mind: 70, wit: 40, luck: 25 },
  fame: 3,
  hp: 0.25,
  turmoilDay: 10,
  skill: 80,
  recipe: 15,
  pet: 150,
  knowledge: 12,
  bond: 4,
  defeat: 120,
  relation: {},
  relationOther: 1,
  point: 8,
};

export function ratesFor(line: LineId): Rates {
  switch (line) {
    case "warrior":
      return { ...BASE, knowledge: 20, defeat: 100 };
    case "alchemist":
      return { ...BASE, recipe: 60, relation: { n03_old_apothecary: 12 }, defeat: 140 };
    case "sect":
      return { ...BASE, relation: { n05_branch_master: 3 }, point: 9, defeat: 120 };
  }
}

/** Materials the alchemist brews with: worth what they cost to buy, not what a shop pays. */
const INGREDIENTS = new Set(["mat_spirit_herb", "mat_snake_gall", "mat_iron_fang", "mat_beast_core_low", "mat_beast_core_mid", "mat_flame_fur", "mat_jade_antler"]);

/**
 * What one `item` is worth to a player of `line`. Story items a shop will not
 * buy have a use value here; everything else is what a shop pays, raised for the
 * ones the line needs for its own work.
 */
export function itemValue(line: LineId, rates: Rates, item: Item, owned: number): number {
  const sell = sellPrice(item) ?? 0;
  switch (item.id) {
    case "it_ancient_scroll":
      return owned > 0 ? 0 : 500;
    case "acc_jade_pendant":
      return owned > 0 ? 0 : 250;
    case "pill_boost":
      return Math.max(sell, 60 * rates.qi);
    case "it_spirit_stone":
      return Math.max(sell, 15 * rates.qi);
    case "pill_breakthrough":
      return Math.max(sell, 80);
    case "pill_foundation":
      return 500;
    case "pill_foundation_mid":
      return 700;
    case "pill_foundation_high":
      return 1000;
    case "it_hunter_notes":
      return 40;
    case "it_pet_food":
      return 10;
    case "it_tomb_token":
      return 30;
    case "mat_whitemist_fruit":
    case "mat_stone_heart":
      return line === "alchemist" ? sell * 1.5 : sell;
    case "mat_beast_core_low":
      return line === "sect" ? Math.max(sell, 3 * rates.point) : INGREDIENTS.has(item.id) && line === "alchemist" ? sell * 1.6 : sell;
    case "mat_beast_core_mid":
      return line === "sect" ? Math.max(sell, 10 * rates.point) : INGREDIENTS.has(item.id) && line === "alchemist" ? sell * 1.6 : sell;
    default:
      break;
  }
  if (item.kind === "misc" && item.use?.type === "learnSkill") return rates.skill;
  if (item.kind === "material" && line === "alchemist" && INGREDIENTS.has(item.id)) return sell * 1.6;
  return sell;
}
