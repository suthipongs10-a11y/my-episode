// The sect's actions (P4-02). The rules are in ../sect.ts; the place is the one
// whose data carries the `sect` table, so `at` is null and each check says
// wrong_location itself.
import type { ActionOf } from "../action";
import type { ActionHandler } from "../handler";
import { BREAKTHROUGH, SECT } from "../rules";
import {
  depart,
  departReason,
  doDuty,
  dutyReason,
  enterTournament,
  examReason,
  exchange,
  exchangeReason,
  nextRound,
  nextRoundReason,
  offer,
  offerReason,
  promote,
  promoteReason,
  sectBreakthrough,
  sectBreakthroughReason,
  startExam,
  tournamentReason,
  train,
  trainReason,
} from "../sect";

export const sectExam: ActionHandler<ActionOf<"sect_exam">> = {
  at: null,
  slots: SECT.examSlots,
  check: (state, data, { sect }) => examReason(state, data, sect),
  apply: (draft, data, { sect }, ctx) => startExam(draft, data, sect, ctx),
};

export const sectPromote: ActionHandler<ActionOf<"sect_promote">> = {
  at: null,
  slots: 0,
  check: (state, data) => promoteReason(state, data),
  apply: (draft, _data, _a, ctx) => promote(draft, ctx),
};

export const sectOffer: ActionHandler<ActionOf<"sect_offer">> = {
  at: null,
  slots: 0,
  check: (state, data, { item, qty }) => offerReason(state, data, item, qty),
  apply: (draft, data, { item, qty }, ctx) => offer(draft, data, item, qty, ctx),
};

export const sectDuty: ActionHandler<ActionOf<"sect_duty">> = {
  at: null,
  slots: SECT.dutySlots,
  check: (state, data) => dutyReason(state, data),
  apply: (draft, data, _a, ctx) => doDuty(draft, data, ctx),
};

export const sectExchange: ActionHandler<ActionOf<"sect_exchange">> = {
  at: null,
  slots: 0,
  check: (state, data, { offer: id }) => exchangeReason(state, data, id),
  apply: (draft, data, { offer: id }, ctx) => exchange(draft, data, id, ctx),
};

export const sectTrain: ActionHandler<ActionOf<"sect_train">> = {
  at: null,
  slots: SECT.trainSlots,
  check: (state, data) => trainReason(state, data),
  apply: (draft, data, _a, ctx) => train(draft, data, ctx),
};

export const sectBreakthroughHandler: ActionHandler<ActionOf<"sect_breakthrough">> = {
  at: null,
  slots: BREAKTHROUGH.slots,
  check: (state, data, { pill, stat, foundation }) => sectBreakthroughReason(state, data, { pill, stat, foundation: foundation ?? null }),
  apply: (draft, data, { pill, stat, foundation }, ctx) => sectBreakthrough(draft, data, { pill, stat, foundation: foundation ?? null }, ctx),
};

export const tournamentEnter: ActionHandler<ActionOf<"tournament_enter">> = {
  at: null,
  slots: 0,
  check: (state, data) => tournamentReason(state, data),
  apply: (draft, data, _a, ctx) => enterTournament(draft, data, ctx),
};

// ON-03: leaving the sect. The screen shows departureView() and asks first.
export const sectLeave: ActionHandler<ActionOf<"sect_leave">> = {
  at: null,
  slots: 0,
  check: (state, data) => departReason(state, data),
  apply: (draft, data, _a, ctx) => depart(draft, data, "left", ctx),
};

export const sectBetray: ActionHandler<ActionOf<"sect_betray">> = {
  at: null,
  slots: 0,
  check: (state, data) => departReason(state, data),
  apply: (draft, data, _a, ctx) => depart(draft, data, "betrayed", ctx),
};

export const tournamentNext: ActionHandler<ActionOf<"tournament_next">> = {
  at: null,
  slots: 0,
  check: (state) => nextRoundReason(state),
  apply: (draft, data, _a, ctx) => nextRound(draft, data, ctx),
};
