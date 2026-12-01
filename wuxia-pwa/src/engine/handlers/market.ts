// The market: buys and sells anything with a `price`, free, at the market.
import type { ActionOf } from "../action";
import { bagCapacity, bagUsed, countItem, findItem, sellPrice, wornSlot } from "../derived";
import type { ActionHandler } from "../handler";
import { changeCoins, changeItem } from "../mutate";
import { MARKET } from "../rules";

export const buy: ActionHandler<ActionOf<"buy">> = {
  at: MARKET,
  slots: 0,
  check(state, data, { item: id, qty }) {
    const item = findItem(data, id);
    if (!item) return { code: "unknown_item", item: id };
    if (item.price === undefined) return { code: "not_for_sale", item: id };
    const cost = item.price * qty;
    if (state.coins < cost) return { code: "not_enough_coins", need: cost, have: state.coins };
    const capacity = bagCapacity(state, data);
    if (countItem(state, id) === 0 && bagUsed(state) >= capacity) return { code: "bag_full", capacity };
    return null;
  },
  apply(draft, data, { item: id, qty }, ctx) {
    const price = findItem(data, id)?.price ?? 0;
    changeCoins(draft, -price * qty, ctx);
    changeItem(draft, id, qty, ctx);
  },
};

export const sell: ActionHandler<ActionOf<"sell">> = {
  at: MARKET,
  slots: 0,
  check(state, data, { item: id, qty }) {
    const item = findItem(data, id);
    if (!item) return { code: "unknown_item", item: id };
    if (sellPrice(item) === null) return { code: "cannot_sell", item: id };
    const have = countItem(state, id);
    const slot = wornSlot(state, id);
    if (qty > have) return { code: "not_enough_items", item: id, need: qty, have };
    // A worn item stays in the bag, and the worn one is never sold.
    if (slot !== null && qty > have - 1) return { code: "item_equipped", item: id, slot };
    return null;
  },
  apply(draft, data, { item: id, qty }, ctx) {
    const item = findItem(data, id);
    const each = item ? (sellPrice(item) ?? 0) : 0;
    changeItem(draft, id, -qty, ctx);
    changeCoins(draft, each * qty, ctx);
  },
};
