// Shops (P4-01): what each place's shop sells and buys back, all from the
// `shop` of locations.json. A sale with a `requires` condition is neither
// shown nor sold until it holds. A shop buys back the item kinds it lists, at
// half the price (derived.ts sellPrice); an item without a price, or a story
// item, is bought by no one.
import type { GameData, Item, Shop, ShopSale } from "../schema";
import { evaluateCondition } from "./conditions";
import { findLocation, sellPrice } from "./derived";
import type { GameState } from "./state";

/** The shop of a place, undefined when it has none. */
export function shopOf(data: GameData, place: string): Shop | undefined {
  return findLocation(data, place)?.shop;
}

/** The sale of `item` in `shop`, if it sells it at all (condition or not). */
export function saleOf(shop: Shop | undefined, item: string): ShopSale | undefined {
  return shop?.sells.find((s) => s.item === item);
}

/** Whether a sale is on now: its condition holds. */
export function saleOpen(state: GameState, data: GameData, sale: ShopSale): boolean {
  return sale.requires === undefined || evaluateCondition(sale.requires, state, data);
}

/** Whether any shop would ever buy this item: it has a price and is not a story item. */
export function buyable(item: Item): boolean {
  return sellPrice(item) !== null && item.story !== true;
}

/** Whether `shop` buys this item back. */
export function shopBuys(shop: Shop | undefined, item: Item): boolean {
  return shop !== undefined && buyable(item) && (shop.buys as readonly string[]).includes(item.kind);
}

/** The first place, in data order, whose shop sells `item` (any condition), or undefined. */
export function placeSelling(data: GameData, item: string): string | undefined {
  return data.locations.find((l) => saleOf(l.shop, item) !== undefined)?.id;
}

/** P4-08: every place, in data order, whose shop buys `item` back; [] when nobody does. */
export function placesBuying(data: GameData, item: Item): string[] {
  return data.locations.filter((l) => shopBuys(l.shop, item)).map((l) => l.id);
}

/** The first place, in data order, whose shop buys `item` back, or undefined. */
export function placeBuying(data: GameData, item: Item): string | undefined {
  return data.locations.find((l) => shopBuys(l.shop, item))?.id;
}
