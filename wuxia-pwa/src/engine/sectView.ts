// What the sect's screens draw (P4-02). Every number and verdict comes from the
// functions of sect.ts and canDo(), the same ones the actions run, so a
// screen never holds a rule of its own: the wit chance shown is the chance
// rolled, the price shown is the price paid.
import type { CoreStat, GameData, SectRank, TournamentPlace, TournamentPrize, TournamentResult } from "../schema";
import { type BreakthroughView, breakthroughView } from "./breakthroughView";
import { findMonster, knowledgeLevel, type MonsterCard, monsterCard } from "./combat/knowledge";
import { newsPrice } from "./combat/hunting";
import { combatStats, countItem } from "./derived";
import { checkValue } from "./events/choices";
import { doneToday } from "./mutate";
import type { CheckStat, TimeSlot, Verdict } from "./results";
import { KNOWLEDGE, SECT } from "./rules";
import { daysWithoutDuty, examChance, examRetryDay, examSect, neglectDays, nextRank, playerSect, sectOf, tableOf, trainingHp } from "./sect";
import type { GameState } from "./state";
import { type DepartureView, departureView, type SignatureView, signatureView, type StigmaView, stigmaView } from "./sectLawView";
import { canDo } from "./step";
import { citySectsFor, examFee, examOpaque } from "./world";

export interface ExamView {
  /** ON-02: the sect (world/sects.json id) this exam is for. */
  sect: string;
  /** ON-02: coins the exam costs when it starts (a sect whose price is a fee); 0 for none. */
  fee: number;
  /**
   * ON-02C: the exam is told in hints only (the hidden sect). Then `qi`, `wit`
   * and `body` are null: no threshold, chance, foe or round limit is given.
   */
  opaque: boolean;
  /** Slots the exam takes. */
  slots: number;
  /** Stages to pass, of the three. */
  passNeed: number;
  /** Qi: passed at once when `have` (cultivated qi) reaches `need`. */
  qi: { need: number; have: number; passes: boolean } | null;
  /** Wit: one roll; `chance` (percent) is exactly what the roll uses. */
  wit: { stat: CheckStat; dc: number; value: number; chance: number } | null;
  /** Body: beat `monster` within `rounds` rounds; `card` as known now (level 0 when never met). */
  body: { monster: string; rounds: number; card: MonsterCard | null } | null;
  /** The two stages already decided while the body fight is on; null otherwise. */
  inProgress: { qi: boolean; wit: boolean } | null;
  /** The first day a new exam may be taken after a failure; null when there is no wait. */
  retryDay: number | null;
  reward: { skill: string; fame: number; perfectFame: number };
  verdict: Verdict;
}

export interface TournamentRoundView {
  /** From 1. */
  round: number;
  foe: string;
  /** As known now (level 0: picture, name, tier). */
  card: MonsterCard | null;
  level: number;
  /** The next news the inn sells of it, bought at the inn; null when it sells none higher. */
  news: { level: number; price: number; verdict: Verdict } | null;
  /** This round: won, lost, being fought or waiting to be, or still to come. */
  state: "won" | "lost" | "current" | "ahead";
}

export interface TournamentView {
  /**
   * closed: cannot be entered now (see `enter`); open: can be entered;
   * fighting: a round's fight is on; between: a round is won and the next one
   * waits (tournament_next); done: over (`result`).
   */
  status: "closed" | "open" | "fighting" | "between" | "done";
  /** The round being fought or waiting; null outside the tournament. */
  round: number | null;
  rounds: TournamentRoundView[];
  result: TournamentResult;
  /** hp and casting qi now: between rounds casting qi comes back by nothing. */
  hp: number;
  maxHp: number;
  castingQi: number;
  maxCastingQi: number;
  /** Fraction of max hp given back between rounds. */
  heal: number;
  /** Points per round won. */
  winPoints: number;
  prizes: Record<TournamentPlace, TournamentPrize>;
  /** Who may enter: rank and realm; and the last slot of the day it can start in. */
  rank: SectRank;
  realmMin: number;
  lastSlot: TimeSlot;
  enter: Verdict;
  next: Verdict;
}

export interface ExchangeView {
  /** The id the action takes: the skill's or the item's. */
  offer: string;
  kind: "skill" | "item";
  qty: number;
  cost: number;
  rank: SectRank;
  /** A skill already known, or how many of the item are carried. */
  known: boolean;
  have: number;
  verdict: Verdict;
}

export interface SectView {
  place: string;
  /** ON-02: the player's sect (world/sects.json id), null for someone in none. */
  sect: string | null;
  /** ON-02: the exam of each sect of the player's city this life sees, to choose one before sitting it. */
  examChoices: ExamView[];
  rank: SectRank;
  contribution: number;
  earned: number;
  /** The next rank and how far the player is toward it; null at the top or for someone not a disciple. */
  promotion: { to: SectRank; earned: { need: number; have: number }; realm: { need: number; have: number }; verdict: Verdict } | null;
  duty: {
    points: number;
    slots: number;
    doneToday: boolean;
    verdict: Verdict;
    /** Whole days without duty so far; null for someone not a disciple. */
    idleDays: number | null;
    /** Days without duty that cost `penalty` points. */
    neglectDays: number;
    penalty: number;
  };
  offerings: { item: string; points: number; have: number; verdict: Verdict }[];
  exchange: ExchangeView[];
  /** `hp`: what a session costs in hp now (ON-02, a sect whose price is a training toll); 0 for none. */
  training: { cost: number; qi: number; hp: number; slots: number; verdict: Verdict };
  /** The training room's breakthrough: its price and percent, and the breakthrough screen's view with the room's part in it. */
  breakthrough: { cost: number; percent: number; view: BreakthroughView | null; verdict: Verdict };
  exam: ExamView;
  tournament: TournamentView;
  // ON-03
  /** The player's sect's own skills and gear; null for someone in no sect. */
  signature: SignatureView | null;
  /** Leaving the sect, openly or as a traitor, with every consequence; null for someone in no sect. */
  departure: DepartureView | null;
  stigma: StigmaView;
}

const ANY_STAT: CoreStat = "body";

/** The exam of one sect of the player's city (`asked`; the branch sect when absent); null when it is not one of them. */
export function examView(state: GameState, data: GameData, asked?: string): ExamView | null {
  // While an exam is on, it is the exam of the sect it was started for.
  const s = (state.sect.exam !== null ? playerSect(state, data) : null) ?? examSect(state, data, asked);
  if (!s) return null;
  const e = s.sect.exam;
  const foe = findMonster(data, e.body.monster);
  const opaque = examOpaque(s.profile);
  return {
    sect: s.profile.id,
    fee: examFee(s.profile),
    opaque,
    slots: SECT.examSlots,
    passNeed: SECT.examPass,
    qi: opaque ? null : { need: e.qi.cultivatedQi, have: state.cultivatedQi, passes: state.cultivatedQi >= e.qi.cultivatedQi },
    wit: opaque ? null : { stat: e.wit.stat, dc: e.wit.dc, value: checkValue(state, data, e.wit.stat), chance: examChance(state, data, s.sect) },
    body: opaque
      ? null
      : {
          monster: e.body.monster,
          rounds: e.body.rounds,
          card: foe ? monsterCard(data, foe, knowledgeLevel(state, data, foe.id) ?? 0) : null,
        },
    inProgress: state.sect.exam,
    retryDay: examRetryDay(state),
    reward: { ...e.reward },
    verdict: canDo(state, data, { type: "sect_exam", sect: s.profile.id }),
  };
}

/**
 * ON-02: the exam of every sect of the player's city, in the order of
 * world/sects.json, for choosing one. ON-02C: the hidden sect only once this
 * life has met it.
 */
export function examChoices(state: GameState, data: GameData): ExamView[] {
  return citySectsFor(state, data).flatMap((p) => {
    const v = examView(state, data, p.id);
    return v ? [v] : [];
  });
}

function tournamentView(state: GameState, data: GameData): TournamentView | null {
  const s = tableOf(state, data);
  if (!s) return null;
  const t = s.tournament;
  const on = state.sect.tournament;
  const enter = canDo(state, data, { type: "tournament_enter" });
  const status: TournamentView["status"] =
    on !== null ? (on.fighting ? "fighting" : "between") : state.sect.result !== "none" ? "done" : enter.ok ? "open" : "closed";
  const endedAt = (() => {
    if (state.sect.result === "none") return null;
    if (state.sect.result === "champion") return t.rounds.length + 1;
    if (state.sect.result === "runner_up") return t.rounds.length;
    return null;
  })();
  const max = combatStats(state, data);
  return {
    status,
    round: on?.round ?? null,
    rounds: t.rounds.map((id, i) => {
      const round = i + 1;
      const m = findMonster(data, id);
      const level = knowledgeLevel(state, data, id) ?? 0;
      const nextNews = level + 1;
      const roundState: TournamentRoundView["state"] =
        on !== null
          ? round < on.round
            ? "won"
            : round === on.round
              ? "current"
              : "ahead"
          : endedAt !== null
            ? round < endedAt
              ? "won"
              : round === endedAt
                ? "lost"
                : "ahead"
            : "ahead";
      return {
        round,
        foe: id,
        card: m ? monsterCard(data, m, level) : null,
        level,
        news:
          m && nextNews <= KNOWLEDGE.newsMaxLevel
            ? { level: nextNews, price: newsPrice(m, nextNews), verdict: canDo(state, data, { type: "buy_news", monster: id, level: nextNews }) }
            : null,
        state: roundState,
      };
    }),
    result: state.sect.result,
    hp: state.hp,
    maxHp: max.maxHp,
    castingQi: state.castingQi,
    maxCastingQi: max.maxCastingQi,
    heal: SECT.tournamentHeal,
    winPoints: t.winPoints,
    prizes: t.prizes,
    rank: t.rank,
    realmMin: t.realmMin,
    lastSlot: SECT.tournamentLastSlot,
    enter,
    next: canDo(state, data, { type: "tournament_next" }),
  };
}

/** Everything the sect's screens show; null when the data has no sect. */
export function sectView(state: GameState, data: GameData): SectView | null {
  const branch = sectOf(data);
  const own = playerSect(state, data);
  const table = tableOf(state, data);
  const exam = examView(state, data);
  const tournament = tournamentView(state, data);
  if (!branch || !table || !exam || !tournament) return null;
  const s = { place: branch.place, sect: table };
  const to = state.sect.rank === "none" ? null : nextRank(state.sect.rank);
  const p = s.sect.promote;
  const bt = breakthroughView(state, data, "sect");
  return {
    place: s.place.id,
    sect: state.sect.rank === "none" ? null : (own?.profile.id ?? null),
    examChoices: examChoices(state, data),
    rank: state.sect.rank,
    contribution: state.contribution,
    earned: state.sect.earned,
    promotion:
      to === null
        ? null
        : {
            to,
            earned: { need: p.earned, have: state.sect.earned },
            realm: { need: p.realmMin, have: state.realm },
            verdict: canDo(state, data, { type: "sect_promote" }),
          },
    duty: {
      points: s.sect.duty.points,
      slots: SECT.dutySlots,
      doneToday: doneToday(state, SECT.dutyKey) >= SECT.dutyPerDay,
      verdict: canDo(state, data, { type: "sect_duty" }),
      idleDays: daysWithoutDuty(state),
      neglectDays: neglectDays(state, data),
      penalty: SECT.neglectPenalty,
    },
    offerings: s.sect.offerings.map((o) => ({
      item: o.item,
      points: o.points,
      have: countItem(state, o.item),
      verdict: canDo(state, data, { type: "sect_offer", item: o.item, qty: 1 }),
    })),
    exchange: s.sect.exchange.map((o): ExchangeView => {
      const offer = o.skill ?? o.item ?? "";
      return {
        offer,
        kind: o.skill !== undefined ? "skill" : "item",
        qty: o.qty ?? 1,
        cost: o.cost,
        rank: o.rank,
        known: o.skill !== undefined && state.skills.includes(o.skill),
        have: o.item !== undefined ? countItem(state, o.item) : 0,
        verdict: canDo(state, data, { type: "sect_exchange", offer }),
      };
    }),
    training: {
      cost: s.sect.training.cost,
      qi: s.sect.training.qi,
      hp: trainingHp(state, data),
      slots: SECT.trainSlots,
      verdict: canDo(state, data, { type: "sect_train" }),
    },
    breakthrough: {
      cost: s.sect.breakthrough.cost,
      percent: s.sect.breakthrough.percent,
      view: bt,
      verdict: bt?.verdict ?? canDo(state, data, { type: "sect_breakthrough", pill: null, stat: ANY_STAT }),
    },
    exam,
    tournament,
    signature: own && state.sect.rank !== "none" ? signatureView(state, data, own.profile.id) : null,
    departure: departureView(state, data),
    stigma: stigmaView(state, data),
  };
}
