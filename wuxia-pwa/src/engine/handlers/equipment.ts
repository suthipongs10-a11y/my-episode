// Wearing and taking off: anywhere, free. Three slots, one item each. A worn
// item is still counted in the bag. hp and the casting qi bar never exceed
// their max, so taking something off can lower them.
import type { ActionOf } from "../action";
import { combatStats, countItem, findItem, slotOf } from "../derived";
import type { ActionHandler } from "../handler";
import type { GameData } from "../../schema";
import type { GameState } from "../state";

function clampVitals(draft: GameState, data: GameData): void {
  const max = combatStats(draft, data);
  draft.hp = Math.min(draft.hp, max.maxHp);
  draft.castingQi = Math.min(draft.castingQi, max.maxCastingQi);
}

export const equip: ActionHandler<ActionOf<"equip">> = {
  at: null,
  slots: 0,
  check(state, data, { item: id }) {
    const item = findItem(data, id);
    if (!item) return { code: "unknown_item", item: id };
    const slot = slotOf(item);
    if (slot === null) return { code: "not_equipment", item: id };
    if (countItem(state, id) === 0) return { code: "not_enough_items", item: id, need: 1, have: 0 };
    if (state.equipment[slot] === id) return { code: "already_equipped", item: id, slot };
    return null;
  },
  apply(draft, data, { item: id }, ctx) {
    const item = findItem(data, id);
    const slot = item ? slotOf(item) : null;
    if (slot === null) return;
    const replaced = draft.equipment[slot];
    draft.equipment[slot] = id;
    clampVitals(draft, data);
    ctx.emit({ type: "equipped", slot, item: id, replaced });
  },
};

export const unequip: ActionHandler<ActionOf<"unequip">> = {
  at: null,
  slots: 0,
  check(state, _data, { slot }) {
    if (state.equipment[slot] === null) return { code: "slot_empty", slot };
    return null;
  },
  apply(draft, data, { slot }, ctx) {
    const item = draft.equipment[slot];
    if (item === null) return;
    draft.equipment[slot] = null;
    clampVitals(draft, data);
    ctx.emit({ type: "unequipped", slot, item });
  },
};
