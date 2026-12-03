// Taking a pill outside a fight (P2-02): anywhere, free. During a fight pills
// are taken from the belt with the `item` fight command instead, and step()
// refuses every other action while a fight is on, this one included.
//
// P3-02 added the training pills: `cultivate` (cultivated qi, at most
// `dailyLimit` a day) and `statUp` (a core stat for good, at most `maxUses` in
// a whole game). Both limits are the pill's own data.
import { slotLearnedSkill } from "../learn";
import type { GameData, Item, MiscItem, PillItem } from "../../schema";
import { findPlayerSkill } from "../combat/numbers";
import type { ActionOf } from "../action";
import { combatStats, countItem, findItem } from "../derived";
import type { ActionHandler } from "../handler";
import { changeCultivatedQi, changeItem, countToday, doneToday } from "../mutate";
import type { Reason } from "../results";
import { PILL_DAY_KEY_PREFIX, USE_EFFECTS } from "../rules";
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

/** The GameState.daily key counting today's uses of a pill. */
export function pillDayKey(id: string): string {
  return `${PILL_DAY_KEY_PREFIX}${id}`;
}

/** Uses so far of a pill with a lifetime limit. */
export function pillUses(state: GameState, id: string): number {
  return Object.hasOwn(state.pillUses, id) ? (state.pillUses[id] ?? 0) : 0;
}

function usable(item: Item): item is PillItem {
  return item.kind === "pill" && (USE_EFFECTS as readonly string[]).includes(item.effect.type);
}

/** P4-02: a miscellaneous item with a `use` (a spirit stone, a manual). */
function usableMisc(item: Item): item is MiscItem & { use: NonNullable<MiscItem["use"]> } {
  return item.kind === "misc" && item.use !== undefined;
}

function useItemReason(state: GameState, data: GameData, id: string): Reason | null {
  const item = findItem(data, id);
  if (!item) return { code: "unknown_item", item: id };
  if (usableMisc(item)) {
    const have = countItem(state, id);
    if (have === 0) return { code: "not_enough_items", item: id, need: 1, have };
    if (item.use.type === "learnSkill") {
      if (!findPlayerSkill(data, item.use.skill)) return { code: "unknown_skill", skill: item.use.skill };
      if (state.skills.includes(item.use.skill)) return { code: "skill_already_learned", skill: item.use.skill };
    }
    return null;
  }
  if (!usable(item)) return { code: "cannot_use_item", item: id };
  const have = countItem(state, id);
  if (have === 0) return { code: "not_enough_items", item: id, need: 1, have };
  const e = item.effect;
  if (e.type === "cultivate") {
    if (e.dailyLimit !== undefined && doneToday(state, pillDayKey(id)) >= e.dailyLimit) {
      return { code: "pill_daily_limit", item: id, limit: e.dailyLimit };
    }
    return null;
  }
  if (e.type === "statUp") {
    if (e.maxUses !== undefined && pillUses(state, id) >= e.maxUses) return { code: "pill_max_uses", item: id, limit: e.maxUses };
    return null;
  }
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
    if (item && usableMisc(item)) {
      changeItem(draft, id, -1, ctx);
      ctx.emit({ type: "item_used", item: id, hpGained: 0, qiGained: 0, hp: draft.hp, castingQi: draft.castingQi });
      const u = item.use;
      if (u.type === "cultivate") changeCultivatedQi(draft, u.value, ctx);
      else if (!draft.skills.includes(u.skill)) {
        draft.skills = [...draft.skills, u.skill];
        ctx.emit({ type: "skill_learned", skill: u.skill });
        const slotted = slotLearnedSkill(draft, u.skill);
        if (slotted !== null) ctx.emit({ type: "loadout_set", slot: slotted, skill: u.skill });
      }
      return;
    }
    if (!item || item.kind !== "pill") return;
    const g = gains(draft, data, item);
    changeItem(draft, id, -1, ctx);
    draft.hp += g.hp;
    draft.castingQi += g.qi;
    ctx.emit({ type: "item_used", item: id, hpGained: g.hp, qiGained: g.qi, hp: draft.hp, castingQi: draft.castingQi });
    const e = item.effect;
    if (e.type === "cultivate") {
      if (e.dailyLimit !== undefined) countToday(draft, pillDayKey(id));
      changeCultivatedQi(draft, e.value, ctx);
    } else if (e.type === "statUp") {
      if (e.maxUses !== undefined) draft.pillUses[id] = pillUses(draft, id) + 1;
      draft.stats[e.stat] += e.value;
      ctx.emit({ type: "stat", stat: e.stat, delta: e.value, total: draft.stats[e.stat] });
    }
  },
};
