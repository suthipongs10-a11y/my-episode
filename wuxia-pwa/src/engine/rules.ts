// Every number and fixed id the engine's rules use, in one place. Balance work
// in later phases edits this file and nothing else. Content (monsters, items,
// prices, house levels) stays in src/data/*.json; what lives here are the
// rules the data does not carry.
import type { Slot } from "../schema";

// ---------------------------------------------------------------------------
// Time

/** The six time slots of a day, in order. A day starts at dawn. */
export const DAY_SLOTS = ["dawn", "morning", "noon", "afternoon", "evening", "night"] as const satisfies readonly Exclude<
  Slot,
  "any"
>[];
/** One slot per main action. Travel inside the village is free. */
export const SLOTS_PER_ACTION = 1;
export const FIRST_DAY = 1;

// ---------------------------------------------------------------------------
// A new game

/** Every core stat starts here. Realm 4 needs mind 8, so this must stay below it. */
export const START_STAT = 5;
export const START_COINS = 20;
export const START_REALM = 1;
export const START_HOME_LEVEL = 1;
/** Where a new game wakes up. */
export const START_LOCATION = "home";
/** Worn from the start; the GDD lists this robe's source as "the start". */
export const START_ARMOR = "a_cloth_robe";

// ---------------------------------------------------------------------------
// Places the phase 1 actions belong to

export const HOME = "home";
export const VILLAGE_SQUARE = "village_square";
export const MARKET = "market";

// ---------------------------------------------------------------------------
// Work, trade, resources

/** Coins for one job from the elder. Flat for the whole game per the GDD income table. */
export const WORK_PAY = 20;
/** Jobs from the elder per day. */
export const WORK_PER_DAY = 1;
/** A shop buys back at price / SELL_DIVISOR, rounded down. Items with no price cannot be sold. */
export const SELL_DIVISOR = 2;
export const VIRTUE_MIN = -100;
export const VIRTUE_MAX = 100;

// ---------------------------------------------------------------------------
// Derived combat values

/** Size of the casting qi bar per point of the core stat qi, before equipment. */
export const CASTING_QI_PER_QI_STAT = 10;
/**
 * Speed before equipment. Neither the GDD extract in P1-01 nor realms.json
 * gives one; 0 is a placeholder until the combat formulas of phase 2.
 */
export const BASE_SPD = 0;

// ---------------------------------------------------------------------------
// The tester

/**
 * Written into GameState.flags by every tester action and never removed: the
 * game remembers for good that it used the tester's panel, so the phase 6
 * ladder can refuse its result. A flag rather than a new field keeps the save
 * format at version 1.
 */
export const TESTER_FLAG = "used_tester_panel";
