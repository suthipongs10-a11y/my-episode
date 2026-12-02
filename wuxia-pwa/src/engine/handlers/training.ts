// P4-08: training a core stat. The rules are in ../training.ts; the place is any
// place whose data has `statTraining`, so `at` is null and the check says where.
import type { ActionOf } from "../action";
import type { ActionHandler } from "../handler";
import { TRAINING } from "../rules";
import { trainStat as doTrainStat, trainStatReason } from "../training";

export const trainStat: ActionHandler<ActionOf<"train_stat">> = {
  at: null,
  slots: TRAINING.slots,
  check: (state, data, { stat }) => trainStatReason(state, data, stat),
  apply: (draft, data, { stat }, ctx) => doTrainStat(draft, data, stat, ctx),
};
