// Shops: buy and sell at the shop of the place the player is at, free. P4-01
// moved what a shop sells and buys from "anything with a price, at the market"
// to each place's `shop` in locations.json (rules in ../shop.ts). Crafting at
// the market is here too.
import type { ActionOf } from "../action";
import { craftReason, doCraft } from "../craft";
import { bagCapacity, bagUsed, countItem, findItem, sellPrice, wornSlot } from "../derived";
import type { ActionHandler } from "../handler";
import { changeCoins, changeItem } from "../mutate";
import { CRAFT } from "../rules";
import { buyPrice } from "../sectLaw";
import { buyable, placeBuying, placeSelling, saleOf, saleOpen, shopBuys, shopOf } from "../shop";

export const buy: ActionHandler<ActionOf<"buy">> = {
  at: null,
  slots: 0,
  check(state, data, { item: id, qty }) {
    const item = findItem(data, id);
    if (!item) return { code: "unknown_item", item: id };
    const sale = saleOf(shopOf(data, state.location), id);
    if (!sale || item.price === undefined) {
      const elsewhere = item.price === undefined ? undefined : placeSelling(data, id);
      return elsewhere !== undefined && elsewhere !== state.location
        ? { code: "wrong_location", need: elsewhere }
        : { code: "not_for_sale", item: id };
    }
    // A sale whose condition does not hold is not shown, and not sold.
    if (!saleOpen(state, data, sale)) return { code: "not_for_sale", item: id };
    // P4-02: a manual of a skill already known is not sold.
    if (item.kind === "misc" && item.use?.type === "learnSkill" && state.skills.includes(item.use.skill)) {
      return { code: "skill_already_learned", skill: item.use.skill };
    }
    // ON-03: a stigma makes every shop dearer (sectLaw.ts buyPrice)
    const cost = buyPrice(state, data, item.price) * qty;
    if (state.coins < cost) return { code: "not_enough_coins", need: cost, have: state.coins };
    const capacity = bagCapacity(state, data);
    if (countItem(state, id) === 0 && bagUsed(state) >= capacity) return { code: "bag_full", capacity };
    return null;
  },
  apply(draft, data, { item: id, qty }, ctx) {
    const price = buyPrice(draft, data, findItem(data, id)?.price ?? 0);
    changeCoins(draft, -price * qty, ctx);
    changeItem(draft, id, qty, ctx);
  },
};

export const sell: ActionHandler<ActionOf<"sell">> = {
  at: null,
  slots: 0,
  check(state, data, { item: id, qty }) {
    const item = findItem(data, id);
    if (!item) return { code: "unknown_item", item: id };
    if (!buyable(item)) return { code: "cannot_sell", item: id };
    if (!shopBuys(shopOf(data, state.location), item)) {
      const elsewhere = placeBuying(data, item);
      return elsewhere !== undefined ? { code: "wrong_location", need: elsewhere } : { code: "cannot_sell", item: id };
    }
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

export const craft: ActionHandler<ActionOf<"craft">> = {
  at: CRAFT.place,
  slots: CRAFT.slots,
  check: (state, data, { item }) => craftReason(state, data, item),
  apply: (draft, data, { item }, ctx) => doCraft(draft, data, item, ctx),
};
