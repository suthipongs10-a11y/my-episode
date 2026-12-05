// Every number and fixed id the engine's rules use, in one place. Balance work
// in later phases edits this file and nothing else. Content (monsters, items,
// prices, house levels) stays in src/data/*.json; what lives here are the
// rules the data does not carry.
import type { Element, PetGrade, PillGrade, Slot, Tier } from "../schema";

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
/**
 * ON-02: the home city (world/cities.json) and its branch sect. A local game
 * is always born here, and a save from before ON-02 is moved here (with its
 * disciples in this sect). The data must agree: tests/on02_world.test.ts.
 */
export const WORLD = {
  homeCity: "c_jade_stream",
  homeSect: "f_jade_cloud",
  /**
   * ON-02C: the story flag a life gets on meeting the hidden sect (set by an
   * event; the content comes in its own order). Without it the hidden sect is
   * in no list, its exam cannot be taken and its face shows nothing.
   */
  hiddenFlag: "met_hidden_sect",
  /** ON-02C: what a sect not yet met is called on any screen. */
  unknownName: "???",
} as const;

/**
 * ON-02C: the placeholder in the story's text that stands for each place of
 * the village (locations.json id -> placeholder), filled with the name the
 * player's city gives the place (world/cities.json `places`).
 */
export const PLACE_WORDS = {
  village_square: "square",
  home: "home",
  inn: "inn",
  market: "market",
  apothecary: "apothecary",
  sect_yard: "sectYard",
  forest: "forest",
  tomb: "tomb",
} as const;
export type PlaceWord = (typeof PLACE_WORDS)[keyof typeof PLACE_WORDS];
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
/** Speed = BASE_SPD + wit, then equipment (P2-01; was the placeholder 0 in phase 1). */
export const BASE_SPD = 8;
/** The core stat value at which every stat formula gives exactly the realm table's numbers. */
export const STAT_PIVOT = 5;
/** Each point of body above (or below) STAT_PIVOT: +2% max hp, attack and defence of the realm. */
export const BODY_STEP = 0.02;
/** Each point of the core stat qi above STAT_PIVOT: +2% to a skill's multiplier (not the attack command). */
export const SKILL_QI_STEP = 0.02;

// ---------------------------------------------------------------------------
// Combat (P2-01). Every number a fight uses is here or in the data files. The
// tuning work orders change these, never the logic in src/engine/combat/.

export const COMBAT = {
  /** Multiplier of the attack command. */
  attackMult: 1,
  /** Damage = max(minDamage, atk x mult - def x defFactor) x element x variance (x crit). */
  defFactor: 0.5,
  minDamage: 1,
  varianceMin: 0.9,
  varianceMax: 1.1,
  critBase: 0.05,
  critPerMind: 0.005,
  critMult: 1.5,
  /** Attacking with the element that beats the target's, and with the one it loses to. */
  elementStrong: 1.3,
  elementWeak: 0.75,
  /** Guarding takes this fraction off the damage taken that round. */
  guardReduction: 0.6,
  /**
   * ON-03: the share of the next blow a companion beast takes when a skill
   * tells it to guard (a skill effect `pet` "guard") and it is not a beast
   * that shields by nature (that one takes its own `absorb`).
   */
  petGuardAbsorb: 0.3,
  /** Dodge command: base + wit x perWit, plus gear and effects; every dodge chance is capped. */
  dodgeBase: 0.3,
  dodgePerWit: 0.02,
  dodgeCap: 0.8,
  /** Running away: base + (own speed - opponent speed) x perSpd. */
  runBase: 0.5,
  runPerSpd: 0.01,
  /** Tiers that cannot be run from. */
  noRunTiers: ["boss"] as readonly Tier[],
  /** The player's chance to shrug off a status: mind x resistPerMind. */
  resistPerMind: 0.02,
  /** Slots counted as evening and night: opponents hit harder and drop more. */
  nightSlots: ["evening", "night"] as readonly Slot[],
  nightAtk: 1.15,
  nightDrop: 1.25,
  /** Drop chance x (1 + (luck - STAT_PIVOT) x dropPerLuck), capped at 1. */
  dropPerLuck: 0.02,
  /** Damage an interrupt must deal, as a fraction of the opponent's max hp. 0.08 until P2-05: out of reach of the right-realm player. */
  interruptThreshold: 0.04,
  /**
   * Actions an interrupted opponent loses after the one its cancelled move
   * would have taken (P2-02: the cancelled release itself is lost too).
   */
  interruptStun: 1,
  /** Pills the steal effect takes from one belt slot (P2-02). */
  stealQty: 1,
  /** Burn: fraction of the victim's max hp lost each turn. */
  burnFraction: 0.03,
  /** Speed multiplier while slowed. */
  slowFactor: 0.7,
  /** Extra chance to miss while blinded. */
  blindMiss: 0.25,
  /** A monster's poison with no number of its own: max(poisonMin, round(atk x poisonAtk)) a turn. */
  poisonMin: 5,
  poisonAtk: 0.4,
  /** A status effect without `turns` lasts this long. */
  defaultStatusTurns: 1,
  /** A monster skill that does not attack waits this many of its own turns before it is used again. */
  nonDamageCooldown: 3,
  /** Losing: carried home with this hp, and this fraction of coins gone (rounded down). */
  lossHp: 1,
  lossCoinFraction: 0.1,
  /** An elite or stronger can be challenged again this many days after it was beaten. */
  respawnDays: 3,
  /** hpPercent in views and events is out of this. */
  percent: 100,
} as const;

/** Which element each element beats. "none" beats nothing and loses to nothing. */
export const ELEMENT_BEATS: Readonly<Record<Element, Element | null>> = {
  metal: "wood",
  wood: "earth",
  earth: "water",
  water: "fire",
  fire: "metal",
  none: null,
};

// ---------------------------------------------------------------------------
// Skills, belt, hunting, knowledge

/** Active skill slots and belt slots. */
export const LOADOUT_SIZE = 4;
export const BELT_SIZE = 4;
/** Skills a new game knows; the first ones are also set in the loadout. */
export const START_SKILLS: readonly string[] = ["s_basic_strike"];
/** Pill effects that may go on the belt. */
export const BELT_EFFECTS = ["healHp", "restoreQi", "cure"] as const;

export const FOREST = "forest";
export const INN = "inn";
/** The item that reveals knowledge level 3 of one opponent already met. */
export const HUNTER_NOTES = "it_hunter_notes";

export const STREAK = {
  /** Wins against a normal monster before it can be hunted in a streak. */
  minWins: 3,
  fightsMin: 3,
  fightsMax: 5,
  /** A streak fight that lasts this many rounds ends as if the player ran. */
  roundLimit: 200,
  /** The fixed chooser drinks a healing pill below this fraction of max hp. */
  healBelow: 0.35,
} as const;

export const KNOWLEDGE = {
  max: 3,
  /** Normal monsters: wins needed for levels 1, 2, 3. */
  winsFor: [1, 3, 10],
  /** Elite and stronger: fights (won or lost) needed for levels 1, 2, 3. */
  fightsFor: [1, 2, 4],
  /** Price of news at the inn for levels 1 and 2: normal monsters, and elite or stronger. */
  newsPrice: { normal: [10, 30], strong: [30, 80] },
  /** The highest level the inn sells. */
  newsMaxLevel: 2,
  /** The level that reveals each part of an opponent (level 0 is picture, name and tier). */
  reveal: { basics: 1, moves: 2, secrets: 3 },
} as const;

/** The phase a monster with `phase2` enters below its line (it starts in phase 1). */
export const SECOND_PHASE = 2;

// ---------------------------------------------------------------------------
// Events (P3-01). The GDD fixes only the 10-day rule; the work order P3-01
// decided the rest. Tuning edits these numbers, never src/engine/events/.

export const EVENTS = {
  /** Chance of a wayside event after an action that uses time, or on arriving at a place. */
  waysideChance: 0.25,
  /** Wayside events at most per day. */
  waysidePerDay: 2,
  /** GameState.daily key that counts today's wayside events. */
  waysideKey: "wayside_events",
  /** An event does not happen again until this many days after the day it last happened (GDD 7). */
  repeatDays: 10,
  /**
   * A repeatable event rests this many days (P3-06: with no rest at all the
   * same small scene came up two days out of three for anyone who sought events).
   */
  repeatableDays: 3,
  /** Stat check: chance in percent = base + (value - dc) x perPoint (perFamePoint for fame). */
  checkBase: 50,
  checkPerPoint: 10,
  checkPerFamePoint: 2,
  /** Each point of luck above luckPivot adds luckPerPoint percent, unless luck itself is checked. */
  luckPivot: 5,
  luckPerPoint: 1,
  checkMin: 5,
  checkMax: 95,
  /** Looking for an event (talk, rumors, explore) and finding none: this much cultivated qi instead. */
  consolationQi: 5,
} as const;

// ---------------------------------------------------------------------------
// The tester

/**
 * Written into GameState.flags by every tester action and never removed: the
 * game remembers for good that it used the tester's panel, so the phase 6
 * ladder can refuse its result. A flag rather than a new field keeps the save
 * format at version 1.
 */
export const TESTER_FLAG = "used_tester_panel";

// ---------------------------------------------------------------------------
// Breakthroughs (P3-02). GDD 4 fixes the chances, the cap, the 30% loss, the
// qi turmoil and the +10% compensation; the work order P3-02 decided the rest
// (where, how long, rounding, what is used up, the stat rise, the flag).
// Chances are whole percents.

export const BREAKTHROUGH = {
  /** Done at home, in one slot. */
  place: HOME,
  slots: SLOTS_PER_ACTION,
  /** Base chance of a step inside a stage, and of a major breakthrough (a new stage). */
  baseMinor: 70,
  baseMajor: 50,
  /** Percent per point of mind (with equipment). */
  perMind: 1,
  /** Percent added per failure since the last success; back to 0 on a success. */
  perFailure: 10,
  /** No chance goes above this, whatever the parts add up to. */
  cap: 95,
  /** A failure loses this fraction of the cultivated qi gathered since the current realm, rounded down. */
  failQiLoss: 0.3,
  /** And puts this out-of-combat status (statuses.json) on the player for this many days. */
  failStatus: "qi_turmoil",
  failStatusDays: 1,
  /** A step inside a stage raises the one core stat the player picks by this; a major one raises every core stat. */
  minorStatGain: 1,
  majorStatGain: 1,
  /** The grade of a foundation pill whose data names none (schema item.ts). */
  defaultPillGrade: "low",
} as const satisfies { defaultPillGrade: PillGrade } & Record<string, unknown>;

/**
 * Reaching a realm that has foundation `qualities` (realms.json) ends this
 * chapter: the quality is recorded for good and this flag is set.
 */
export const CHAPTER = {
  number: 1,
  endFlag: "chapter_1_done",
} as const;

/** Pill effects the use_item action takes outside a fight (P3-02 added cultivate and statUp). */
export const USE_EFFECTS = ["healHp", "restoreQi", "cure", "cultivate", "statUp"] as const;
/** GameState.daily key that counts today's uses of a pill with a dailyLimit: prefix + item id. */
export const PILL_DAY_KEY_PREFIX = "used_";

// ---------------------------------------------------------------------------
// Relationships (P3-02). The GDD speaks of "relationship level 3" without
// defining levels; the work order P3-02 did.

export const RELATION = {
  min: -100,
  max: 100,
  /**
   * Levels other than 0, the default. A positive level is reached at a value
   * of `at` or more, a negative one at a value of `at` or less. Sorted by level.
   */
  levels: [
    { level: -1, at: -20 },
    { level: 1, at: 10 },
    { level: 2, at: 30 },
    { level: 3, at: 60 },
  ],
} as const;

// ---------------------------------------------------------------------------
// Alchemy (P4-01). GDD 10 fixes the chance formula (recipe base + skill level x
// 5% + mind x 1% + the fire) and the skill's 1 to 5 levels; the work order
// P4-01 decided the rest. Recipes' own numbers (base chance, price, skill
// needed) are in recipes.json. Chances are whole percents.

/** The three fires: their chance modifier and the extra pills a success gives. */
export const FIRES = ["low", "mid", "high"] as const;
/** Brew sizes: one set of ingredients, or a full furnace. */
export const BREW_SIZES = ["small", "full"] as const;

export const ALCHEMY = {
  /** The apothecary: where recipes are taught. Brewing is done wherever there is a furnace. */
  teacher: "apothecary",
  /** Brewing takes one slot. */
  slots: SLOTS_PER_ACTION,
  perLevel: 5,
  perMind: 1,
  fire: {
    low: { percent: 15, extra: 0 },
    mid: { percent: 0, extra: 0 },
    high: { percent: -15, extra: 1 },
  },
  size: {
    small: { sets: 1, pills: 1, xpMult: 1 },
    full: { sets: 3, pills: 3, xpMult: 2 },
  },
  min: 5,
  max: 95,
  /** Skill level 1 at 0 experience; xpFor[n] is the total for level n + 1 (levels 2 to 5). */
  startLevel: 1,
  xpFor: [4, 10, 20, 35],
  /**
   * P4-06: tending the fire is practice too. A brew that succeeds gives stored
   * qi: `qiBase` plus `qiPerLevel` for each alchemy level (the level before the
   * brew). A failed brew gives none. Without it every slot at the furnace was a
   * slot of cultivation lost, and the alchemy line fell a third behind the others.
   */
  qiBase: 10,
  qiPerLevel: 4,
} as const;

// ---------------------------------------------------------------------------
// Crafting (P4-01): the market's craftsman makes gear from the player's
// materials and a labour fee, at once, never failing. What each piece needs is
// the item's `craft` in items.json.

export const CRAFT = {
  place: MARKET,
  slots: 0,
} as const;

// ---------------------------------------------------------------------------
// The branch sect (P4-02). GDD 11 fixes the three exam stages, passing two of
// three, and the half of max hp between tournament rounds; the work order P4-02
// decided the rest. What the sect costs and gives (points, thresholds,
// exchange, prizes, opponents) is the `sect` table of the sect yard in
// locations.json; these are the rules around it.

export const SECT = {
  /** The phase a data set without a sect says the sect opens in (not_open_yet). */
  phase: 4,
  /** The entrance exam takes this many slots (its fight is played inside them). */
  examSlots: 2,
  /** Stages passed (of three) to pass the exam. */
  examPass: 2,
  /** After a failed exam, the next one can be taken this many days after the day it failed. */
  examRetryDays: 5,
  /** The day's duty, the training room and a training-room breakthrough take one slot each. */
  dutySlots: SLOTS_PER_ACTION,
  trainSlots: SLOTS_PER_ACTION,
  /** GameState.daily key that counts today's duty; and how many a day. */
  dutyKey: "sect_duty",
  dutyPerDay: 1,
  /** A disciple who has done no duty for this many whole days in a row loses `neglectPenalty` points (never below 0). */
  neglectDays: 7,
  neglectPenalty: 10,
  /** The tournament can be entered from dawn up to and including this slot. */
  tournamentLastSlot: "noon",
  /** Between rounds: this fraction of max hp back (rounded down, never above max); casting qi comes back by nothing. */
  tournamentHeal: 0.5,
  /** Actions allowed between two rounds of the tournament (a fight or an event holds the game on its own). */
  betweenRounds: ["tournament_next", "set_skill", "set_belt", "use_item", "equip", "unequip", "choose"],
} as const satisfies { tournamentLastSlot: Exclude<Slot, "any"> } & Record<string, unknown>;

/**
 * ON-03: the picture a sect skill's battle effect falls back to while the
 * sect's own (art/ART_PACK_18_sect_gear.md) is not drawn yet: the effect of
 * the skill's element. The pieces fall back to the sect's `art` (sects.json).
 */
export const SECT_ART = {
  effectOf: (element: string): string => `ui/fx_${element === "none" ? "strike" : element}.webp`,
} as const;

// ---------------------------------------------------------------------------
// Companion beasts (P4-03). GDD 11 fixes one pet in chapter 1, five bond
// levels, the grown form at level 3, the second ability at level 5, and hunger
// after three days unfed; the work order P4-03 decided the numbers. Each pet's
// own numbers (how often it acts, how hard, what it likes) are pets.json; what
// an item is worth as food is items.json `petFood`.

export const PET = {
  /** Bond points needed for levels 1, 2, 3, 4, 5 (one entry per level of schema PET_LEVELS). */
  levelAt: [0, 10, 25, 45, 70],
  /** The level from which the pet shows its grown form (its second image), for good even if the level drops again. */
  grownAt: 3,
  /** The level from which its second ability works. */
  secondAt: 5,
  /** A liked item that every pet eats gives this much more, as a fraction of its points, rounded down. */
  likedBonus: 0.5,
  /** Bond points from feeding that count in one day; feeding is refused once they are used up. */
  feedPerDay: 12,
  /** GameState.daily key counting today's bond points from feeding. */
  feedKey: "pet_feed",
  /** Bond points for a won fight in which the pet acted at least once, and how many such points a day. */
  winBond: 1,
  winsPerDay: 3,
  /** GameState.daily key counting today's bond points from won fights. */
  winKey: "pet_wins",
  /** Whole days unfed after which the pet is hungry when a new day begins (the day it joined counts as fed). */
  hungryAfterDays: 3,
  /** Bond points lost at the start of every day the pet is hungry. */
  hungerLoss: 3,
} as const;

// ---------------------------------------------------------------------------
// The stable (ON-08). Several beasts are kept at home; one follows the player
// and fights. Each beast's own keeping (how fast it bonds, how soon it is
// hungry) is pets.json `care`, defaulting to PET above.

export const STABLE = {
  /** Where the follower is changed and an egg is laid. */
  place: HOME,
  /** Beasts (an egg in the nest counts as one) the stable holds at each house level, level 1 first; the last entry holds above it. */
  capacity: [2, 4, 6],
} as const;

/**
 * ON-08: what each grade means beyond the beast's own numbers. `sellMult`
 * multiplies the sale price. `sulkUntil`: a beast of this grade that went
 * hungry will not fight, even fed, until its bond is back at this level
 * (null: it fights again as soon as it is fed).
 */
export const PET_GRADES: Readonly<Record<PetGrade, { sellMult: number; sulkUntil: number | null }>> = {
  common: { sellMult: 1, sulkUntil: null },
  rare: { sellMult: 3, sulkUntil: null },
  superb: { sellMult: 8, sulkUntil: null },
  legend: { sellMult: 20, sulkUntil: 2 },
};

/**
 * ON-08: selling a beast at the market. Price = floor(base x the grade's
 * sellMult x (1 + perLevel x (bond level - 1))).
 */
export const PET_SALE = {
  place: MARKET,
  base: 40,
  perLevel: 0.25,
} as const;

// ---------------------------------------------------------------------------
// Training a core stat (P4-08). GDD 3: any core stat can be trained by choice,
// one slot at a time, at home and (for a disciple) at the sect yard. A slot
// gives training points; enough points raise the stat by one and the count
// starts again. Which places train, and what a place gives for which stat, is
// the place's `statTraining` in locations.json; these are the rules around it.

export const TRAINING = {
  /** One slot per session. */
  slots: SLOTS_PER_ACTION,
  /** Points a session gives where the place's data names no other number for the stat. */
  pointsPerSlot: 1,
  /**
   * Points to raise a stat from n to n + 1: n - thresholdOffset, never below
   * thresholdMin. The work order's starting value was n - 2; P4-08's pacing
   * check (a player who picked body at both minor steps must meet realm 4's
   * mind 8 within 6 sessions) needs n - 4; `npx tsx scripts/pacing.ts` prints the table.
   */
  thresholdOffset: 4,
  thresholdMin: 1,
  /** A stat can be trained up to capBase + the realm's order (realm 1: 7; realm 7: 13). Other sources ignore it. */
  capBase: 6,
} as const;
