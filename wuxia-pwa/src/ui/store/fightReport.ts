// What the sheet at the end of a fight says. Pure; no React.
//
// Nothing is counted by the screen. Every number here is the sum of the
// engine's own events (`item`, `coins`, `cultivated_qi`, `loot_lost`,
// `knowledge`, `carried_home`, `streak_summary`) over the fight, so it is the
// same number the state moved by. A test replays real fights and compares the
// sheet with the state before and after.
import type { ExamStage, FightKindName, FightOutcome, SectRank, StepEvent, TournamentPlace } from "../../engine";

export interface ItemTotal {
  item: string;
  qty: number;
}

export interface KnowledgeGain {
  monster: string;
  level: number;
}

/**
 * `spared` is a defeat in a fight that ends where it stands (the sect's exam and
 * tournament): nobody carries the player home. `time_up` is the round limit
 * running out with the foe still standing. P4-04.
 */
export type ReportKind = "won" | "lost" | "spared" | "fled" | "foe_fled" | "time_up" | "streak";

/** How the stages of the entrance exam went, as the engine's events told them. */
export interface ExamReport {
  /** Each stage as decided so far; null while it has not been. */
  stages: { [K in ExamStage]: { passed: boolean; chance: number | null } | null };
  /** The verdict of the whole exam; null while the events hold none. */
  ended: { passed: boolean; retryDay: number | null } | null;
  rank: SectRank | null;
  /** A skill the exam taught, and the fame it gave. */
  skill: string | null;
  fame: number;
}

/** What the sect's tournament told in this fight's events. */
export interface TournamentReport {
  /** The round the fight was for, from the events; null when the fight began before this record. */
  round: number | null;
  /** A round won: its number. */
  wonRound: number | null;
  /** The tournament is over: where it ended and at which round. */
  ended: { place: TournamentPlace; round: number } | null;
  /** Contribution points the events gave (net). */
  contribution: number;
  fame: number;
}

export interface FightReport {
  kind: ReportKind;
  /** The opponent the fight ended with (the streak's monster for a streak). */
  foe: string;
  /** How the fight began; null when the events do not say (a fight carried over a reload). */
  fightKind: FightKindName | null;
  /** Items that came into the bag, net over the fight. */
  items: ItemTotal[];
  /** Pills and other things used up over the fight, net (a streak plays pills on its own). */
  used: ItemTotal[];
  /** Coins gained from the fight itself. */
  coins: number;
  /** Cultivated qi gained. */
  qi: number;
  /** New knowledge of an opponent, levels above 0 only. */
  knowledge: KnowledgeGain[];
  /** Loot the bag had no room for. */
  lootLost: ItemTotal[];
  /** After a defeat: what was taken from the bag, and the coins. */
  itemsTaken: ItemTotal[];
  coinsLost: number;
  streak: { planned: number; fought: number; won: number; hpLost: number; lost: boolean } | null;
  /** P4-04: the exam this fight was the body stage of; null for any other fight. */
  exam: ExamReport | null;
  /** P4-04: the tournament round this fight was; null for any other fight. */
  tournament: TournamentReport | null;
  /** P4-04: the bond points the beast earned from the win, when the events say so. */
  petBond: number;
}

function add(list: ItemTotal[], item: string, qty: number): void {
  const found = list.find((x) => x.item === item);
  if (found) found.qty += qty;
  else list.push({ item, qty });
}

const OUTCOME_KIND: Record<FightOutcome, ReportKind> = {
  won: "won",
  lost: "lost",
  fled: "fled",
  foe_fled: "foe_fled",
  // P4-02: a round limit ran out; nothing was lost.
  time_up: "time_up",
};

/**
 * The report of the events of one fight (or one whole streak). null while the
 * events hold no ending, so a fight still going on has no report.
 */
export function buildReport(events: readonly StepEvent[]): FightReport | null {
  const net: ItemTotal[] = [];
  const lootLost: ItemTotal[] = [];
  const taken: ItemTotal[] = [];
  const knowledge: KnowledgeGain[] = [];
  let coins = 0;
  let qi = 0;
  let coinsLost = 0;
  let fightKind: FightKindName | null = null;
  let kind: ReportKind | null = null;
  let foe = "";
  let streak: FightReport["streak"] = null;
  let spared = false;
  let petBond = 0;
  let fame = 0;
  let contribution = 0;
  // Held in an object so the checks below see what the helpers filled in.
  const held: { exam: ExamReport | null; tournament: TournamentReport | null } = { exam: null, tournament: null };
  const examOf = (): ExamReport => (held.exam ??= { stages: { qi: null, wit: null, body: null }, ended: null, rank: null, skill: null, fame: 0 });
  const tourOf = (): TournamentReport => (held.tournament ??= { round: null, wonRound: null, ended: null, contribution: 0, fame: 0 });

  for (const e of events) {
    switch (e.type) {
      case "fight_started":
        fightKind ??= e.kind;
        foe = e.foe;
        break;
      case "foe_entered":
        foe = e.foe;
        break;
      case "item":
        add(net, e.item, e.delta);
        break;
      case "coins":
        // The coins a defeat takes are told by `carried_home`, below; what a fight gives is only ever added.
        if (e.delta > 0) coins += e.delta;
        break;
      case "outing_lost":
        // The engine says what a defeat took from the loot of the outing.
        for (const x of e.items) add(taken, x.item, x.qty);
        break;
      case "carried_home":
        coinsLost = e.coinsLost;
        break;
      case "cultivated_qi":
        qi += e.delta;
        break;
      case "loot_lost":
        add(lootLost, e.item, e.qty);
        break;
      case "knowledge":
        if (e.level > 0) knowledge.push({ monster: e.monster, level: e.level });
        break;
      case "fight_ended":
        if (kind !== "streak") kind = OUTCOME_KIND[e.outcome];
        foe = e.foe;
        break;
      case "fight_spared":
        spared = true;
        break;
      case "fame":
        fame += e.delta;
        break;
      case "contribution":
        contribution += e.delta;
        break;
      case "pet_bond":
        if (e.source === "fight") petBond += e.delta;
        break;
      case "sect_exam_stage":
        examOf().stages[e.stage] = { passed: e.passed, chance: e.chance };
        break;
      case "sect_exam_ended":
        examOf().ended = { passed: e.passed, retryDay: e.retryDay };
        break;
      case "sect_rank":
        examOf().rank = e.rank;
        break;
      case "skill_learned":
        if (held.exam !== null) held.exam.skill = e.skill;
        break;
      case "tournament_round":
        tourOf().round = e.round;
        break;
      case "tournament_round_won":
        tourOf().wonRound = e.round;
        break;
      case "tournament_ended":
        tourOf().ended = { place: e.place, round: e.round };
        break;
      case "streak_summary":
        kind = "streak";
        foe = e.monster;
        streak = { planned: e.planned, fought: e.fought, won: e.won, hpLost: e.hpLost, lost: e.lost };
        break;
      default:
        break;
    }
  }
  if (kind === null) return null;
  if (held.exam !== null) held.exam.fame = fame;
  if (held.tournament !== null) {
    held.tournament.contribution = contribution;
    held.tournament.fame = fame;
  }
  return {
    kind: kind === "lost" && spared ? "spared" : kind,
    foe,
    fightKind,
    items: net.filter((x) => x.qty > 0),
    used: net.filter((x) => x.qty < 0).map((x) => ({ item: x.item, qty: -x.qty })),
    coins,
    qi,
    knowledge,
    lootLost,
    itemsTaken: taken,
    coinsLost,
    streak,
    exam: held.exam,
    tournament: held.tournament,
    petBond,
  };
}
