// What the sheet at the end of a fight says. Pure; no React.
//
// Nothing is counted by the screen. Every number here is the sum of the
// engine's own events (`item`, `coins`, `cultivated_qi`, `loot_lost`,
// `knowledge`, `carried_home`, `streak_summary`) over the fight, so it is the
// same number the state moved by. A test replays real fights and compares the
// sheet with the state before and after.
import type { FightKindName, FightOutcome, StepEvent } from "../../engine";

export interface ItemTotal {
  item: string;
  qty: number;
}

export interface KnowledgeGain {
  monster: string;
  level: number;
}

export type ReportKind = "won" | "lost" | "fled" | "foe_fled" | "streak";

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
  // P4-02: a round limit ran out; nothing was lost, as after running away.
  time_up: "fled",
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
  return {
    kind,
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
  };
}
