// The elder's job at the village square: one slot, WORK_PAY coins, once a day.
import type { ActionOf } from "../action";
import type { ActionHandler } from "../handler";
import { changeCoins, countToday, doneToday } from "../mutate";
import { SLOTS_PER_ACTION, VILLAGE_SQUARE, WORK_PAY, WORK_PER_DAY } from "../rules";

export const work: ActionHandler<ActionOf<"work">> = {
  at: VILLAGE_SQUARE,
  slots: SLOTS_PER_ACTION,
  check(state) {
    if (doneToday(state, "work") >= WORK_PER_DAY) return { code: "already_done_today", limit: WORK_PER_DAY };
    return null;
  },
  apply(draft, _data, _action, ctx) {
    countToday(draft, "work");
    changeCoins(draft, WORK_PAY, ctx);
  },
};
