// Shared names of the three-lines simulator (P4-06a): the lines, the ledger
// categories and the shape of one finished run. Thai labels live in report.ts.
import type { CoreStats } from "../../src/engine";

export type LineId = "warrior" | "alchemist" | "sect";
export const LINES: readonly LineId[] = ["warrior", "alchemist", "sect"];

/** Days played, and the length of one ledger period. */
export const DAYS = 60;
export const PERIOD_DAYS = 10;
export const PERIODS = DAYS / PERIOD_DAYS;

export const INCOME_KEYS = ["work", "sell_loot", "sell_pill", "sell_gear", "event", "other"] as const;
export type IncomeKey = (typeof INCOME_KEYS)[number];

export const EXPENSE_KEYS = ["gear", "home", "news", "pill", "material", "labor", "foundation", "recipe", "manual", "defeat", "event", "other"] as const;
export type ExpenseKey = (typeof EXPENSE_KEYS)[number];

/** Where a slot of the day went. "early_sleep" is the slots left unused when the player sleeps before the night slot. */
export const TIME_KEYS = [
  "hunt",
  "meditate",
  "train_stat",
  "work",
  "brew",
  "duty",
  "sect_train",
  "explore",
  "breakthrough",
  "exam",
  "seek_event",
  "event",
  "tournament",
  "defeat",
  "early_sleep",
] as const;
export type TimeKey = (typeof TIME_KEYS)[number];

/** What stood between the player and the next breakthrough on a day's end. */
export const BLOCKER_KEYS = ["qi", "stat", "item", "money", "retry"] as const;
export type BlockerKey = (typeof BLOCKER_KEYS)[number];

export interface Period {
  income: Record<IncomeKey, number>;
  expense: Record<ExpenseKey, number>;
  /** Coins held when the period ended (the start of its next day, or the end of the run). */
  cashEnd: number;
}

export interface RealmStep {
  /** The realm reached (2 to 7). */
  realm: number;
  /** The day it was reached on. */
  day: number;
  /** Days with each blocker present at the end of the day, in the stretch before it was reached. */
  blocked: Record<BlockerKey, number>;
  /** The blocker that cleared last (the one the player waited for longest at the end). */
  last: BlockerKey | null;
  /** Breakthrough attempts that failed on the way. */
  failures: number;
}

export interface RunResult {
  line: LineId;
  seed: number;
  days: number;
  steps: RealmStep[];
  periods: Period[];
  time: Record<TimeKey, number>;
  /** Refused actions by "action:code"; every entry is a miss of the simulated player, not of the game. */
  refused: Record<string, number>;
  fights: { won: number; lost: number; fled: number };
  /** Lost fights by foe id (events' and the sect's included). */
  lostTo: Record<string, number>;
  finalStats: CoreStats;
  equipment: { weapon: string | null; armor: string | null; accessory: string | null };
  skills: string[];
  realm: number;
  coins: number;
  cultivatedQi: number;
  foundation: string | null;
  homeLevel: number;
  alchemyXp: number;
  pet: { id: string; bond: number } | null;
  sect: { rank: string; earned: number; contribution: number; result: string; examDay: number | null };
  /** What was paid for, by key (an item id, "craft:<id>", "recipe:<id>", "exchange:<offer>", "news"), with the count. */
  bought: Record<string, number>;
  /** Pills brewed successfully, by item id. */
  brewed: Record<string, number>;
  /** The slots used until the foundation realm was reached; null when it was not. */
  timeAtDone: Record<TimeKey, number> | null;
  /** The action log's length, and whether replaying it from the origin gave this very state. */
  actions: number;
  replayOk: boolean;
  /** Every wayside or story event met, by id. */
  events: Record<string, number>;
  /** What a fight or event the player could not settle was, null when none. */
  stuck: string | null;
}
