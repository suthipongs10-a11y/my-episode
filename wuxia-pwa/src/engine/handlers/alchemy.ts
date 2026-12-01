// Learning recipes and brewing (P4-01). The rules are in ../alchemy.ts.
import type { ActionOf } from "../action";
import { brewReason, doBrew, doLearn, learnReason } from "../alchemy";
import type { ActionHandler } from "../handler";
import { ALCHEMY } from "../rules";

export const learnRecipe: ActionHandler<ActionOf<"learn_recipe">> = {
  at: ALCHEMY.teacher,
  slots: 0,
  check: (state, data, { recipe }) => learnReason(state, data, recipe),
  apply: (draft, data, { recipe }, ctx) => doLearn(draft, data, recipe, ctx),
};

/** Brewing is done at any place with a furnace, so the place is checked by brewReason (no_furnace). */
export const brew: ActionHandler<ActionOf<"brew">> = {
  at: null,
  slots: ALCHEMY.slots,
  check: (state, data, { recipe, fire, size, choice }) => brewReason(state, data, { recipe, fire, size, choice }),
  apply: (draft, data, { recipe, fire, size, choice }, ctx) => doBrew(draft, data, { recipe, fire, size, choice }, ctx),
};
