// The house: sitting practice, sleep, and raising the house a level.
import type { ActionOf } from "../action";
import { combatStats, findHomeLevel } from "../derived";
import { passDayStatuses } from "../events/statuses";
import type { GameData } from "../../schema";
import type { ActionHandler, StepContext } from "../handler";
import type { GameState } from "../state";
import { changeCoins, changeCultivatedQi } from "../mutate";
import { HOME, SLOTS_PER_ACTION } from "../rules";
import { passPetDay } from "../pet";
import { passSectDay } from "../sect";

/** One slot of practice: cultivated qi by `qiPerSlot` of the current house level. */
export const meditate: ActionHandler<ActionOf<"meditate">> = {
  at: HOME,
  slots: SLOTS_PER_ACTION,
  check: () => null,
  apply(draft, data, _action, ctx) {
    changeCultivatedQi(draft, findHomeLevel(data, draft.homeLevel)?.qiPerSlot ?? 0, ctx);
  },
};

/**
 * The next day begins at dawn: the day's counts cleared, statuses, the sect's
 * day and the stable's day passed. ON-09: sleeping, a night at the inn and
 * every day of a journey all go through this, so a day on the road is a day.
 */
export function beginNewDay(draft: GameState, data: GameData, ctx: StepContext): void {
  draft.day += 1;
  draft.slot = 0;
  draft.daily = {};
  ctx.emit({ type: "new_day", day: draft.day });
  passDayStatuses(draft, ctx);
  passSectDay(draft, data, ctx);
  passPetDay(draft, data, ctx);
}

/** hp and casting qi full: what a night in a bed gives. */
export function restore(draft: GameState, data: GameData, ctx: StepContext): void {
  const max = combatStats(draft, data);
  draft.hp = max.maxHp;
  draft.castingQi = max.maxCastingQi;
  ctx.emit({ type: "restored", hp: draft.hp, castingQi: draft.castingQi });
}

/** Any slot, even after the night one: the next day at dawn, hp and casting qi full. */
export const sleep: ActionHandler<ActionOf<"sleep">> = {
  at: HOME,
  slots: 0,
  check: () => null,
  apply(draft, data, _action, ctx) {
    beginNewDay(draft, data, ctx);
    restore(draft, data, ctx);
  },
};

/** Free. Costs the `price` of the next level. */
export const upgradeHome: ActionHandler<ActionOf<"upgrade_home">> = {
  at: HOME,
  slots: 0,
  check(state, data) {
    const next = findHomeLevel(data, state.homeLevel + 1);
    if (!next) return { code: "home_max_level", level: state.homeLevel };
    if (state.coins < next.price) return { code: "not_enough_coins", need: next.price, have: state.coins };
    return null;
  },
  apply(draft, data, _action, ctx) {
    const next = findHomeLevel(data, draft.homeLevel + 1);
    if (!next) return;
    changeCoins(draft, -next.price, ctx);
    draft.homeLevel = next.level;
    ctx.emit({ type: "home_upgraded", level: next.level });
  },
};
