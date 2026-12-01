// Taking a pill outside a fight (P2-02): anywhere, free. During a fight pills
// are taken from the belt with the `item` fight command instead, and step()
// refuses every other action while a fight is on, this one included.
import type { GameData, Item } from "../../schema";
import type { ActionOf } from "../action";
import { isBeltItem } from "../combat/numbers";
import { combatStats, countItem, findItem } from "../derived";
import type { ActionHandler } from "../handler";
import { changeItem } from "../mutate";
import type { Reason } from "../results";
import type { GameState } from "../state";

/** What the pill would add now: hp and casting qi, each capped at its max. */
function gains(state: GameState, data: GameData, item: Item): { hp: number; qi: number } {
  if (item.kind !== "pill") return { hp: 0, qi: 0 };
  const max = combatStats(state, data);
  const e = item.effect;
  return {
    hp: e.type === "healHp" ? Math.max(0, Math.min(e.value, max.maxHp - state.hp)) : 0,
    qi: e.type === "restoreQi" ? Math.max(0, Math.min(e.value, max.maxCastingQi - state.castingQi)) : 0,
  };
}

function useItemReason(state: GameState, data: GameData, id: string): Reason | null {
  const item = findItem(data, id);
  if (!item) return { code: "unknown_item", item: id };
  if (!isBeltItem(data, id)) return { code: "cannot_use_item", item: id };
  const have = countItem(state, id);
  if (have === 0) return { code: "not_enough_items", item: id, need: 1, have };
  // A cure has nothing to clear outside a fight: poison and burn are fight statuses.
  const g = gains(state, data, item);
  return g.hp === 0 && g.qi === 0 ? { code: "no_effect", item: id } : null;
}

export const useItem: ActionHandler<ActionOf<"use_item">> = {
  at: null,
  slots: 0,
  check: (state, data, { item }) => useItemReason(state, data, item),
  apply(draft, data, { item: id }, ctx) {
    const item = findItem(data, id);
    if (!item) return;
    const g = gains(draft, data, item);
    changeItem(draft, id, -1, ctx);
    draft.hp += g.hp;
    draft.castingQi += g.qi;
    ctx.emit({ type: "item_used", item: id, hpGained: g.hp, qiGained: g.qi, hp: draft.hp, castingQi: draft.castingQi });
  },
};
