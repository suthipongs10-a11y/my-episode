// The branch sect (P4-02): the entrance exam, ranks, points, the exchange, the
// training room, a disciple's burden and the new disciples' tournament.
//
// Every number a player pays or earns is the `sect` table of the place that
// carries one (locations.json, the sect yard); the rules around it are SECT in
// rules.ts. Nothing here names an opponent, a skill or an item: the exam's
// opponent, its reward, the offerings, the exchange, the tournament's rounds
// and prizes all come from that table.
//
//   exam        two slots. Qi is decided at once, wit by one roll (the check
//               events make), then the body stage is a fight the player plays
//               (a round limit, a loss that does not carry them home). When
//               that fight ends, settleSectFight() decides the exam.
//   tournament  entered from dawn to SECT.tournamentLastSlot, rounds fought one
//               after another. Between rounds the game is held (sectHold) and
//               no event comes (sectBusy). A loss does not carry the player
//               home; the end of the tournament ends the day.
//   burden      on every new day (sleep, the tester's day skip), passSectDay().
//
// step() calls settleSectFight() whenever a fight ended in a step; it acts only
// while an exam or a tournament round is being fought, so other fights (an
// event's, the tester's) never touch the sect.
import { slotLearnedSkill } from "./learn";
import type { CoreStat, ExchangeOffer, GameData, Location, Sect, SectRank, TournamentPlace } from "../schema";
import { SECT_RANKS } from "../schema";
import type { Action } from "./action";
import { attemptBreakthrough, breakthroughReason, type ChancePart } from "./breakthrough";
import { startFight } from "./combat/fight";
import { findMonster } from "./combat/knowledge";
import { findPlayerSkill } from "./combat/numbers";
import { bagCapacity, bagUsed, combatStats, countItem, findItem } from "./derived";
import { checkChance } from "./events/choices";
import type { StepContext } from "./handler";
import { changeCultivatedQi, changeHp, changeItem, countToday, doneToday } from "./mutate";
import type { ContributionSource, FightOutcome, Reason } from "./results";
import { COMBAT, DAY_SLOTS, SECT } from "./rules";
import type { GameState } from "./state";

// ---------------------------------------------------------------------------
// Where the sect is, and ranks

/** The place that keeps the sect, and its table; null when the data has none. */
export function sectOf(data: GameData): { place: Location; sect: Sect } | null {
  const place = data.locations.find((l) => l.sect !== undefined);
  return place?.sect ? { place, sect: place.sect } : null;
}

export const rankIndex = (rank: SectRank): number => SECT_RANKS.indexOf(rank);
export const isDisciple = (state: GameState): boolean => state.sect.rank !== "none";

/** The rank after `rank`, null at the top. */
export function nextRank(rank: SectRank): SectRank | null {
  return SECT_RANKS[rankIndex(rank) + 1] ?? null;
}

/** At the sect's place, or why not. */
function placeReason(state: GameState, data: GameData): Reason | null {
  const s = sectOf(data);
  if (!s) return { code: "not_open_yet", phase: SECT.phase };
  return state.location === s.place.id ? null : { code: "wrong_location", need: s.place.id };
}

/** At the sect's place and a disciple, or why not. Every sect action but the exam starts with this. */
function discipleReason(state: GameState, data: GameData): Reason | null {
  return placeReason(state, data) ?? (isDisciple(state) ? null : { code: "not_disciple" });
}

/** Points change, reported; `earn` also counts them as earned (never below 0 either way). */
export function changeContribution(draft: GameState, delta: number, source: ContributionSource, ctx: StepContext): void {
  const total = Math.max(0, draft.contribution + delta);
  const real = total - draft.contribution;
  if (real === 0) return;
  draft.contribution = total;
  if (real > 0) draft.sect.earned += real;
  ctx.emit({ type: "contribution", delta: real, total, earned: draft.sect.earned, source });
}

function setRank(draft: GameState, rank: SectRank, ctx: StepContext): void {
  draft.sect.rank = rank;
  ctx.emit({ type: "sect_rank", rank });
}

function learnSkill(draft: GameState, data: GameData, skill: string, ctx: StepContext): void {
  if (!findPlayerSkill(data, skill) || draft.skills.includes(skill)) return;
  draft.skills = [...draft.skills, skill];
  ctx.emit({ type: "skill_learned", skill });
  const slotted = slotLearnedSkill(draft, skill);
  if (slotted !== null) ctx.emit({ type: "loadout_set", slot: slotted, skill: skill });
}

function addFame(draft: GameState, delta: number, ctx: StepContext): void {
  if (delta === 0) return;
  draft.fame += delta;
  ctx.emit({ type: "fame", delta, total: draft.fame });
}

function setFlag(draft: GameState, flag: string, ctx: StepContext): void {
  if (!draft.flags.includes(flag)) draft.flags = [...draft.flags, flag].sort();
  ctx.emit({ type: "flag", flag, set: true });
}

// ---------------------------------------------------------------------------
// The exam

/** The percent the wit stage rolls against: the same number the exam view shows. */
export function examChance(state: GameState, data: GameData, sect: Sect): number {
  return checkChance(state, data, sect.exam.wit);
}

/** The first day a new exam may be taken, null when there is no wait (never failed, or passed). */
export function examRetryDay(state: GameState): number | null {
  return state.sect.examFailedDay === null ? null : state.sect.examFailedDay + SECT.examRetryDays;
}

export function examReason(state: GameState, data: GameData): Reason | null {
  const r = placeReason(state, data);
  if (r) return r;
  const s = sectOf(data);
  if (!s) return { code: "not_open_yet", phase: SECT.phase };
  if (isDisciple(state)) return { code: "already_disciple", rank: state.sect.rank };
  const retry = examRetryDay(state);
  if (retry !== null && state.day < retry) return { code: "exam_wait", day: retry };
  if (!findMonster(data, s.sect.exam.body.monster)) return { code: "unknown_monster", monster: s.sect.exam.body.monster };
  return null;
}

export function startExam(draft: GameState, data: GameData, ctx: StepContext): void {
  const s = sectOf(data);
  if (!s) return;
  const exam = s.sect.exam;
  const qi = draft.cultivatedQi >= exam.qi.cultivatedQi;
  ctx.emit({ type: "sect_exam_stage", stage: "qi", passed: qi, chance: null });
  const chance = examChance(draft, data, s.sect);
  const wit = ctx.rng.int(0, COMBAT.percent - 1) < chance;
  ctx.emit({ type: "sect_exam_stage", stage: "wit", passed: wit, chance });
  draft.sect.exam = { qi, wit };
  startFight(draft, data, { opponents: [exam.body.monster], kind: "scripted", depth: null, roundLimit: exam.body.rounds, onLoss: "stay" }, ctx);
}

function settleExam(draft: GameState, data: GameData, outcome: FightOutcome, ctx: StepContext): void {
  const s = sectOf(data);
  const held = draft.sect.exam;
  draft.sect.exam = null;
  if (!s || !held) return;
  const body = outcome === "won";
  ctx.emit({ type: "sect_exam_stage", stage: "body", passed: body, chance: null });
  const stages = [held.qi, held.wit, body].filter(Boolean).length;
  const passed = stages >= SECT.examPass;
  if (!passed) {
    draft.sect.examFailedDay = draft.day;
    ctx.emit({ type: "sect_exam_ended", passed, qi: held.qi, wit: held.wit, body, retryDay: examRetryDay(draft) });
    return;
  }
  draft.sect.examFailedDay = null;
  draft.sect.servedDay = draft.day;
  ctx.emit({ type: "sect_exam_ended", passed, qi: held.qi, wit: held.wit, body, retryDay: null });
  const rank = nextRank("none");
  if (rank) setRank(draft, rank, ctx);
  const reward = s.sect.exam.reward;
  learnSkill(draft, data, reward.skill, ctx);
  const perfect = held.qi && held.wit && body;
  addFame(draft, reward.fame + (perfect ? reward.perfectFame : 0), ctx);
}

// ---------------------------------------------------------------------------
// Rank, offerings, duty, exchange, training

export function promoteReason(state: GameState, data: GameData): Reason | null {
  const r = discipleReason(state, data);
  if (r) return r;
  const s = sectOf(data);
  if (!s) return { code: "not_open_yet", phase: SECT.phase };
  if (nextRank(state.sect.rank) === null) return { code: "rank_max", rank: state.sect.rank };
  const p = s.sect.promote;
  if (state.sect.earned < p.earned || state.realm < p.realmMin) {
    return {
      code: "promotion_locked",
      earned: { need: p.earned, have: state.sect.earned },
      realm: { need: p.realmMin, have: state.realm },
    };
  }
  return null;
}

export function promote(draft: GameState, ctx: StepContext): void {
  const rank = nextRank(draft.sect.rank);
  if (rank) setRank(draft, rank, ctx);
}

/** Points one item of `id` is worth handed in; null when the sect does not take it. */
export function offeringPoints(data: GameData, id: string): number | null {
  return sectOf(data)?.sect.offerings.find((o) => o.item === id)?.points ?? null;
}

export function offerReason(state: GameState, data: GameData, item: string, qty: number): Reason | null {
  const r = discipleReason(state, data);
  if (r) return r;
  if (!findItem(data, item)) return { code: "unknown_item", item };
  if (offeringPoints(data, item) === null) return { code: "not_offering", item };
  const have = countItem(state, item);
  return have < qty ? { code: "not_enough_items", item, need: qty, have } : null;
}

export function offer(draft: GameState, data: GameData, item: string, qty: number, ctx: StepContext): void {
  const points = offeringPoints(data, item) ?? 0;
  changeItem(draft, item, -qty, ctx);
  changeContribution(draft, points * qty, "offering", ctx);
}

export function dutyReason(state: GameState, data: GameData): Reason | null {
  const r = discipleReason(state, data);
  if (r) return r;
  return doneToday(state, SECT.dutyKey) >= SECT.dutyPerDay ? { code: "duty_done_today", limit: SECT.dutyPerDay } : null;
}

export function doDuty(draft: GameState, data: GameData, ctx: StepContext): void {
  const s = sectOf(data);
  if (!s) return;
  countToday(draft, SECT.dutyKey);
  draft.sect.servedDay = draft.day;
  changeContribution(draft, s.sect.duty.points, "duty", ctx);
}

/** The exchange offer of a skill or item id. */
export function findOffer(data: GameData, id: string): ExchangeOffer | undefined {
  return sectOf(data)?.sect.exchange.find((o) => o.skill === id || o.item === id);
}

export function exchangeReason(state: GameState, data: GameData, id: string): Reason | null {
  const r = discipleReason(state, data);
  if (r) return r;
  const o = findOffer(data, id);
  if (!o) return { code: "unknown_offer", offer: id };
  if (rankIndex(state.sect.rank) < rankIndex(o.rank)) return { code: "rank_too_low", need: o.rank, have: state.sect.rank };
  if (o.skill !== undefined) {
    if (!findPlayerSkill(data, o.skill)) return { code: "unknown_skill", skill: o.skill };
    if (state.skills.includes(o.skill)) return { code: "skill_already_learned", skill: o.skill };
  }
  if (o.item !== undefined) {
    if (!findItem(data, o.item)) return { code: "unknown_item", item: o.item };
    const capacity = bagCapacity(state, data);
    if (countItem(state, o.item) === 0 && bagUsed(state) >= capacity) return { code: "bag_full", capacity };
  }
  return state.contribution < o.cost ? { code: "not_enough_contribution", need: o.cost, have: state.contribution } : null;
}

export function exchange(draft: GameState, data: GameData, id: string, ctx: StepContext): void {
  const o = findOffer(data, id);
  if (!o) return;
  changeContribution(draft, -o.cost, "exchange", ctx);
  if (o.skill !== undefined) learnSkill(draft, data, o.skill, ctx);
  if (o.item !== undefined) changeItem(draft, o.item, o.qty ?? 1, ctx);
}

/** Why points cannot be spent on `cost` here and now. */
function payReason(state: GameState, data: GameData, cost: number): Reason | null {
  const r = discipleReason(state, data);
  if (r) return r;
  return state.contribution < cost ? { code: "not_enough_contribution", need: cost, have: state.contribution } : null;
}

export function trainReason(state: GameState, data: GameData): Reason | null {
  const s = sectOf(data);
  return payReason(state, data, s?.sect.training.cost ?? 0);
}

export function train(draft: GameState, data: GameData, ctx: StepContext): void {
  const s = sectOf(data);
  if (!s) return;
  changeContribution(draft, -s.sect.training.cost, "training", ctx);
  changeCultivatedQi(draft, s.sect.training.qi, ctx);
}

/** The parts the training room adds to a breakthrough chance. */
export function sectChanceParts(data: GameData): ChancePart[] {
  const s = sectOf(data);
  return s ? [{ source: "sect", percent: s.sect.breakthrough.percent }] : [];
}

export interface SectAttempt {
  pill: string | null;
  stat: CoreStat | null;
  foundation: string | null;
}

export function sectBreakthroughReason(state: GameState, data: GameData, a: SectAttempt): Reason | null {
  const s = sectOf(data);
  return payReason(state, data, s?.sect.breakthrough.cost ?? 0) ?? breakthroughReason(state, data, a);
}

/** Points first (they are spent whether the attempt succeeds or fails), then the attempt as at home. */
export function sectBreakthrough(draft: GameState, data: GameData, a: SectAttempt, ctx: StepContext): void {
  const s = sectOf(data);
  if (!s) return;
  changeContribution(draft, -s.sect.breakthrough.cost, "breakthrough", ctx);
  attemptBreakthrough(draft, data, { ...a, extra: sectChanceParts(data) }, ctx);
}

// ---------------------------------------------------------------------------
// The burden of a disciple

/** Whole days without duty so far, counting from the last day served; null for someone who is not a disciple. */
export function daysWithoutDuty(state: GameState): number | null {
  if (!isDisciple(state) || state.sect.servedDay === null) return null;
  return Math.max(0, state.day - state.sect.servedDay - 1);
}

/** A new day began (state.day is the new day). A disciple idle for SECT.neglectDays whole days loses points. */
export function passSectDay(draft: GameState, ctx: StepContext): void {
  const idle = daysWithoutDuty(draft);
  if (idle === null || idle < SECT.neglectDays) return;
  const before = draft.contribution;
  changeContribution(draft, -SECT.neglectPenalty, "neglect", ctx);
  draft.sect.servedDay = draft.day - 1;
  ctx.emit({ type: "sect_neglect", days: SECT.neglectDays, lost: before - draft.contribution, total: draft.contribution });
}

// ---------------------------------------------------------------------------
// The tournament

const lastSlotIndex = (): number => DAY_SLOTS.indexOf(SECT.tournamentLastSlot);

export function tournamentReason(state: GameState, data: GameData): Reason | null {
  const r = placeReason(state, data);
  if (r) return r;
  const s = sectOf(data);
  if (!s) return { code: "not_open_yet", phase: SECT.phase };
  const t = s.sect.tournament;
  if (!isDisciple(state)) return { code: "not_disciple" };
  if (rankIndex(state.sect.rank) < rankIndex(t.rank)) return { code: "rank_too_low", need: t.rank, have: state.sect.rank };
  if (state.realm < t.realmMin) return { code: "realm_too_low", need: t.realmMin, have: state.realm };
  if (state.sect.tournament !== null || state.sect.result !== "none") return { code: "tournament_done" };
  if (state.slot > lastSlotIndex()) return { code: "tournament_hours", last: SECT.tournamentLastSlot };
  const missing = t.rounds.find((id) => !findMonster(data, id));
  return missing !== undefined ? { code: "unknown_monster", monster: missing } : null;
}

function fightRound(draft: GameState, data: GameData, round: number, ctx: StepContext): void {
  const foe = sectOf(data)?.sect.tournament.rounds[round - 1];
  if (foe === undefined) return;
  draft.sect.tournament = { round, fighting: true };
  ctx.emit({ type: "tournament_round", round, foe });
  startFight(draft, data, { opponents: [foe], kind: "scripted", depth: null, onLoss: "stay" }, ctx);
}

export function enterTournament(draft: GameState, data: GameData, ctx: StepContext): void {
  const s = sectOf(data);
  if (!s) return;
  ctx.emit({ type: "tournament_started", rounds: [...s.sect.tournament.rounds] });
  fightRound(draft, data, 1, ctx);
}

export function nextRoundReason(state: GameState): Reason | null {
  const t = state.sect.tournament;
  return t === null || t.fighting ? { code: "not_between_rounds" } : null;
}

export function nextRound(draft: GameState, data: GameData, ctx: StepContext): void {
  const t = draft.sect.tournament;
  if (t) fightRound(draft, data, t.round, ctx);
}

function finishTournament(draft: GameState, data: GameData, place: TournamentPlace, round: number, ctx: StepContext): void {
  draft.sect.tournament = null;
  draft.sect.result = place;
  ctx.emit({ type: "tournament_ended", place, round });
  const prize = sectOf(data)?.sect.tournament.prizes[place];
  if (prize) {
    for (const { item, qty } of prize.items) if (findItem(data, item)) changeItem(draft, item, qty, ctx);
    addFame(draft, prize.fame, ctx);
    if (prize.flag !== undefined) setFlag(draft, prize.flag, ctx);
  }
  // The tournament takes the rest of the day.
  if (draft.slot < DAY_SLOTS.length) {
    draft.slot = DAY_SLOTS.length;
    ctx.emit({ type: "time_passed", day: draft.day, slot: null });
  }
}

function settleRound(draft: GameState, data: GameData, outcome: FightOutcome, ctx: StepContext): void {
  const s = sectOf(data);
  const t = draft.sect.tournament;
  if (!s || !t) return;
  const rounds = s.sect.tournament.rounds;
  const foe = rounds[t.round - 1] ?? "";
  const won = outcome === "won" || outcome === "foe_fled";
  if (!won) {
    finishTournament(draft, data, t.round >= rounds.length ? "runner_up" : "out", t.round, ctx);
    return;
  }
  ctx.emit({ type: "tournament_round_won", round: t.round, foe });
  changeContribution(draft, s.sect.tournament.winPoints, "tournament", ctx);
  if (t.round >= rounds.length) {
    finishTournament(draft, data, "champion", t.round, ctx);
    return;
  }
  draft.sect.tournament = { round: t.round + 1, fighting: false };
  changeHp(draft, data, Math.floor(combatStats(draft, data).maxHp * SECT.tournamentHeal), ctx);
}

// ---------------------------------------------------------------------------
// What step() asks

/** A fight ended in this step: the exam or a tournament round decides on it. Nothing for any other fight. */
export function settleSectFight(draft: GameState, data: GameData, outcome: FightOutcome, ctx: StepContext): void {
  if (draft.fight !== null) return;
  if (draft.sect.exam !== null) settleExam(draft, data, outcome, ctx);
  else if (draft.sect.tournament?.fighting) settleRound(draft, data, outcome, ctx);
}

/** The tournament is on (a round or the wait between two): no event comes. */
export function sectBusy(state: GameState): boolean {
  return state.sect.tournament !== null || state.sect.exam !== null;
}

/** Between two rounds of the tournament only SECT.betweenRounds can be done. */
export function sectHold(state: GameState, action: Action): Reason | null {
  const t = state.sect.tournament;
  if (t === null || t.fighting) return null;
  return (SECT.betweenRounds as readonly string[]).includes(action.type) ? null : { code: "in_tournament" };
}
