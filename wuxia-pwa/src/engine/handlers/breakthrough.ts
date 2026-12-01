// The breakthrough action (P3-02). The rules are in ../breakthrough.ts.
import type { ActionOf } from "../action";
import { attemptBreakthrough, breakthroughReason } from "../breakthrough";
import type { ActionHandler } from "../handler";
import { BREAKTHROUGH } from "../rules";

export const breakthrough: ActionHandler<ActionOf<"breakthrough">> = {
  at: BREAKTHROUGH.place,
  slots: BREAKTHROUGH.slots,
  check: (state, data, { pill, stat, foundation }) => breakthroughReason(state, data, { pill, stat, foundation: foundation ?? null }),
  apply: (draft, data, { pill, stat, foundation }, ctx) =>
    attemptBreakthrough(draft, data, { pill, stat, foundation: foundation ?? null }, ctx),
};
