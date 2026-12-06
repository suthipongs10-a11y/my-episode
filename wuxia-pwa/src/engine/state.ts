// GameState: everything about one game, as plain JSON-safe data (no classes,
// functions, Map, Set or Date). The Zod schema below is the single source of
// its type, and the same schema checks a save's shape when it is loaded.
//
// "Qi" means three different things, and each has its own name here:
//   stats.qi      the core stat
//   castingQi     the bar spent on skills (current; its max is derived)
//   cultivatedQi  the total gathered toward the next breakthrough
//
// Values that follow from others (max hp, attack, bag capacity ...) are not
// stored; derived.ts computes them. A field that may be empty holds null,
// never undefined, so a JSON round trip gives back exactly the same object.
import { z } from "zod";
import type { GameData } from "../schema";
import { idSchema, sectRankSchema, tournamentResultSchema } from "../schema";
import { actionSchema } from "./action";
import { fightStateSchema } from "./combat/fightState";
import { combatStats } from "./derived";
import { type LegacyState, legacyStateSchema, newLegacy } from "./legacy";
import { normalizeSeed } from "./rng";
import {
  BELT_SIZE,
  DAY_SLOTS,
  FIRST_DAY,
  LOADOUT_SIZE,
  RELATION,
  START_ARMOR,
  START_COINS,
  START_HOME_LEVEL,
  START_LOCATION,
  START_REALM,
  START_SKILLS,
  START_STAT,
  VIRTUE_MAX,
  VIRTUE_MIN,
  WORLD,
} from "./rules";

export const PROTAGONISTS = ["p_male", "p_female"] as const;
export const protagonistSchema = z.enum(PROTAGONISTS);
export type Protagonist = z.infer<typeof protagonistSchema>;

const uint32 = z.int().min(0).max(0xffffffff);
const count = z.int().nonnegative();
const itemCounts = z.record(idSchema, z.int().positive());

export const coreStatsSchema = z.strictObject({
  body: count,
  qi: count,
  mind: count,
  wit: count,
  luck: count,
});
export type CoreStats = z.infer<typeof coreStatsSchema>;

export const equipmentSchema = z.strictObject({
  weapon: idSchema.nullable(),
  armor: idSchema.nullable(),
  accessory: idSchema.nullable(),
  /**
   * ON-03 (save version 12): the sect's token (items.json kind token), given
   * on passing the exam and taken back on leaving. Never emptied by the player.
   */
  sectToken: idSchema.nullable(),
  /** ON-07a (save version 14): the relic worn, which awakens skills (src/engine/relic.ts). */
  relic: idSchema.nullable(),
});
export type Equipment = z.infer<typeof equipmentSchema>;

/** The active skill slots, and the belt: LOADOUT_SIZE / BELT_SIZE entries, each an id or null. */
export const loadoutSchema = z.array(idSchema.nullable()).length(LOADOUT_SIZE);
export const beltSchema = z.array(idSchema.nullable()).length(BELT_SIZE);

// legacy.ts imports newGame from this file, so the legacy schema is reached
// lazily: either module may be loaded first.
const legacySchema = z.lazy(() => legacyStateSchema);

/**
 * What a new game was started with. Replaying the log from this gives the
 * same game. `legacy` is the legacy as it stood when this life began (A0).
 */
export const originSchema = z.strictObject({
  seed: uint32,
  protagonist: protagonistSchema,
  /** ON-02: the birth city (world/cities.json id). */
  city: idSchema,
  legacy: legacySchema,
});
export type Origin = z.infer<typeof originSchema>;

/** How an event came to be waiting for the player's choice. */
export const EVENT_VIAS = ["story", "wayside", "seek", "goto", "tester"] as const;
export type EventVia = (typeof EVENT_VIAS)[number];

/** An event waiting for the player's choice (P3-01). */
export const pendingEventSchema = z.strictObject({
  /** Event id in src/data/events/. */
  id: idSchema,
  via: z.enum(EVENT_VIAS),
  /** The forest depth it happened at, null elsewhere; a fight it starts is fought there. */
  depth: z.int().positive().nullable(),
});
export type PendingEvent = z.infer<typeof pendingEventSchema>;

/**
 * What `unlock` effects opened, besides skills (which go into `skills`) and
 * recipes (which go into `legacy.recipes`, A0). Each list in the order
 * unlocked, no repeats.
 */
export const unlockedSchema = z.strictObject({
  locations: z.array(idSchema),
  pets: z.array(idSchema),
});
export type Unlocked = z.infer<typeof unlockedSchema>;

/** ON-03: how a disciple left a sect. */
export const SECT_DEPARTURES = ["left", "betrayed"] as const;

/** P4-02: the player and the branch sect. */
export const sectStateSchema = z.strictObject({
  /**
   * ON-02: the sect (world/sects.json id) the player is a disciple of, or
   * whose exam is being taken. null otherwise. A disciple whose id is null (a
   * state made by hand) belongs to the branch sect of their city.
   */
  id: idSchema.nullable(),
  rank: sectRankSchema,
  /** Points ever earned (handed-in items, duty, tournament wins); spending and penalties do not lower it. Promotion reads it. */
  earned: count,
  /**
   * The last day counted as served: the day of the last duty, of joining, or
   * the day before a penalty. null for someone who is not a disciple.
   */
  servedDay: z.int().min(FIRST_DAY).nullable(),
  /** The day the last exam was failed, null when none was (or it was passed). */
  examFailedDay: z.int().min(FIRST_DAY).nullable(),
  /** The exam in progress (its body stage is the fight on): the two stages already decided. */
  exam: z.strictObject({ qi: z.boolean(), wit: z.boolean() }).nullable(),
  /** The tournament in progress: the round being fought (`fighting`) or to be fought next. null when none is on. */
  tournament: z.strictObject({ round: z.int().positive(), fighting: z.boolean() }).nullable(),
  /** How the tournament went; "none" until it is over. */
  result: tournamentResultSchema,
  // ON-03 (save version 12): leaving and betraying
  /** Every sect this life left, in order: openly ("left") or as a traitor ("betrayed"). None takes the player back. */
  past: z.array(z.strictObject({ id: idSchema, how: z.enum(SECT_DEPARTURES), day: z.int().min(FIRST_DAY) })),
  /** After leaving openly: the first day a new exam may be taken; null when there is no wait. */
  rejoinDay: z.int().min(FIRST_DAY).nullable(),
  /** Skills still known but sealed (a sect left keeps its own): never usable in a fight, never set in the loadout. */
  sealed: z.array(idSchema),
  /** The day the stigma last rose or fell (redemption counts from it); null while there is none. */
  redeemDay: z.int().min(FIRST_DAY).nullable(),
});
export type SectState = z.infer<typeof sectStateSchema>;
export type SectDeparture = (typeof SECT_DEPARTURES)[number];

/** The sect state of a new game (and of an older save). */
export function newSectState(): SectState {
  return {
    id: null,
    rank: "none",
    earned: 0,
    servedDay: null,
    examFailedDay: null,
    exam: null,
    tournament: null,
    result: "none",
    past: [],
    rejoinDay: null,
    sealed: [],
    redeemDay: null,
  };
}

/**
 * P4-03: a companion beast; ON-08: one of the beasts of the stable. Its bond
 * level follows from `bond` (pet.ts petLevel); today's points from feeding
 * are counted in `daily` per beast (pet.ts feedKeyOf), from wins (the
 * follower's only) under rules.ts PET.winKey.
 */
export const petStateSchema = z.strictObject({
  /** ON-08: tells this beast from the others of the stable (two of a kind may be kept); never reused while it is kept. */
  key: z.int().positive(),
  /** pets.json id; also in unlocked.pets. */
  id: idSchema,
  /** Bond points, from the points of level 1 up to those of the top level. */
  bond: count,
  /** The last day it was fed (the day it joined counts as one). */
  fedDay: z.int().min(FIRST_DAY),
  /** Showing its grown form; once true it stays true. */
  grown: z.boolean(),
  /** Hungry: it does not fight and loses bond each new day until it is fed. */
  hungry: z.boolean(),
  /**
   * ON-08: a beast of a grade that sulks (rules.ts PET_GRADES sulkUntil) went
   * hungry: it does not fight, even fed, until its bond is back at that level.
   */
  sulking: z.boolean(),
});
export type PetState = z.infer<typeof petStateSchema>;

/** ON-08: the egg in the stable's nest. */
export const nestSchema = z.strictObject({
  /** items.json id of an egg. */
  egg: idSchema,
  /** The day it was laid, and the first day it hatches on waking. */
  laidDay: z.int().min(FIRST_DAY),
  hatchDay: z.int().min(FIRST_DAY),
});
export type Nest = z.infer<typeof nestSchema>;

const runShape = {
  origin: originSchema,
  /** State of the seeded random generator (rng.ts). */
  rng: uint32,

  day: z.int().min(FIRST_DAY),
  /**
   * Index into DAY_SLOTS of the current slot. DAY_SLOTS.length means the
   * night slot has been used: the day is over until the player sleeps.
   */
  slot: z.int().min(0).max(DAY_SLOTS.length),
  location: idSchema,
  /**
   * ON-02 (save version 11): the birth city (world/cities.json id). The
   * village's sect yard is the branch of this city's sects. Never changes in a life.
   * ON-09: the home city. What belongs to who the player is reads it: the
   * boards, the city's chat, the world's member row, the feed, the ladders,
   * the sect yard's exam and the house.
   */
  city: idSchema,
  /**
   * ON-09 (save version 15): the city the player is in now, changed only by a
   * journey (handlers/journey.ts). What belongs to where the player stands
   * reads it: the places' names and pictures, the hunting ground's beasts and
   * eggs, the wanderers, a quest's steps, the town's events.
   */
  cityNow: idSchema,

  /** Realm `order` in realms.json. */
  realm: z.int().min(1),
  /** Core stats before equipment. */
  stats: coreStatsSchema,
  hp: count,
  castingQi: count,
  cultivatedQi: count,

  coins: count,
  fame: z.int(),
  /** Sect contribution points. */
  contribution: count,
  virtue: z.int().min(VIRTUE_MIN).max(VIRTUE_MAX),

  /** House level, `level` in locations.json home.levels. */
  homeLevel: z.int().min(1),
  /**
   * Items carried: id -> quantity. A kind with quantity 0 is removed, so the
   * number of keys is the number of bag slots in use. Worn items stay here.
   */
  bag: itemCounts,
  equipment: equipmentSchema,

  /** Story flags that are set, sorted, each once. Written from phase 3. */
  flags: z.array(idSchema),
  /** Wins against each monster id in this life. Written from phase 2. Knowledge counts legacy.defeats instead. */
  defeats: itemCounts,
  /** Per-day counters (e.g. "work"), cleared when a new day starts. */
  daily: itemCounts,

  // Phase 2 (save version 2)
  /** Player skills learned, in the order learned. */
  skills: z.array(idSchema),
  /** The skills usable in a fight. Each a learned skill, none twice. */
  loadout: loadoutSchema,
  /** Pills reachable in a fight. Each a pill id, none twice; the quantity is the bag's. */
  belt: beltSchema,
  /** Finished fights against each opponent id in this life, won or lost. Knowledge counts legacy.fights instead. */
  fights: itemCounts,
  /** The day an elite or stronger was last beaten; it can be challenged again COMBAT.respawnDays later. */
  defeatedOn: z.record(idSchema, z.int().min(FIRST_DAY)),
  /** Items gained in fights since arriving at the forest. Lost on a defeat. */
  outing: itemCounts,
  /** The fight in progress, or null. While it is not null, only `fight` actions can be done. */
  fight: fightStateSchema.nullable(),

  // Phase 3 (save version 3)
  /** The event waiting for a choice, or null. While it is not null, only `choose` can be done. */
  pendingEvent: pendingEventSchema.nullable(),
  /** The day each event last happened (began). An event does not happen again for EVENTS.repeatDays days. */
  eventDays: z.record(idSchema, z.int().min(FIRST_DAY)),
  /** Relationship with each character (npcs.json id), RELATION.min..max (P3-02); a character never touched is absent (0). */
  relations: z.record(idSchema, z.int().min(RELATION.min).max(RELATION.max)),
  /** Out-of-combat statuses (statuses.json id) -> days left. A new day takes one off; at 0 it ends. */
  dayStatuses: z.record(idSchema, z.int().positive()),
  unlocked: unlockedSchema,

  // Phase 3, P3-02 (save version 4)
  /** Breakthrough attempts failed since the last success; each adds BREAKTHROUGH.perFailure to the next chance. */
  breakthroughFails: count,
  /** The foundation quality (an `id` of a realm's `qualities` in realms.json), null until a foundation is built. */
  foundation: idSchema.nullable(),
  /** Pills with a lifetime limit (statUp maxUses) taken so far: item id -> count. */
  pillUses: itemCounts,

  // Phase 3, P3-08 (save version 5)
  /**
   * Characters (npcs.json ids) the player has met, sorted, each once: an
   * event naming the character began, or the relationship with them changed.
   * The people list shows every one of them, even at relationship 0.
   */
  met: z.array(idSchema),

  // Phase 4, P4-01 (save version 6)
  /**
   * Alchemy experience gathered so far. The skill level (1 to 5) follows
   * from it (alchemy.ts alchemyLevel); recipes known are `legacy.recipes`.
   */
  alchemyXp: count,

  // Phase 4, P4-02 (save version 7)
  /** Rank, points earned, duty, the exam and the tournament. The current points are `contribution`. */
  sect: sectStateSchema,

  // Phase 4, P4-03 (save version 8); ON-08 (save version 13): the stable
  /** Every beast kept, in the order they came. */
  pets: z.array(petStateSchema),
  /** The `key` of the beast that follows the player and fights, or null for none. Changed at home only. */
  activePet: z.int().positive().nullable(),
  /** The egg being hatched (it takes one place of the stable), or null. */
  nest: nestSchema.nullable(),
  /**
   * Beasts that came while the stable was full (pets.json ids), first come
   * first: each waits for the player to take it in (giving up one kept) or
   * let it go (pet_arrival). None is lost unasked.
   */
  petArrivals: z.array(idSchema),

  // Phase 4, P4-08 (save version 9)
  /**
   * Training points toward the next +1 of each core stat (training.ts). A
   * point count is below the threshold of the stat's base value, except
   * where an event or pill raised the stat since; the next session settles it.
   */
  training: coreStatsSchema,

  // ON-03 (save version 12)
  /**
   * The stigma of betraying a sect: 0 for an honest life. It costs fame when
   * gained, keeps the nine sects' doors shut, makes the shops dearer and shows
   * on the character card. Redeemed slowly (world/empire.json `law`).
   */
  stigma: count,

  // ON-07a (save version 14)
  /**
   * Relics bound to this character: awakened once, they can no longer be
   * listed or deposited (src/engine/market.ts). Sorted, each once.
   */
  relicsBound: z.array(idSchema),

  /** Every action that succeeded, in order. */
  log: z.array(actionSchema),
};

type RunShape = { [K in keyof typeof runShape]: z.infer<(typeof runShape)[K]> };

function checkRun(s: RunShape, ctx: z.RefinementCtx): void {
  for (const [slot, item] of Object.entries(s.equipment)) {
    if (item !== null && !Object.hasOwn(s.bag, item)) {
      ctx.addIssue({ code: "custom", path: ["equipment", slot], message: `worn item "${item}" is not in the bag` });
    }
  }
  const sorted = [...new Set(s.flags)].sort();
  s.loadout.forEach((id, i) => {
    if (id !== null && !s.skills.includes(id)) {
      ctx.addIssue({ code: "custom", path: ["loadout", i], message: `skill "${id}" is set but not learned` });
    }
  });
  for (const [key, list] of [["loadout", s.loadout], ["belt", s.belt]] as const) {
    const set = list.filter((x) => x !== null);
    if (new Set(set).size !== set.length) ctx.addIssue({ code: "custom", path: [key], message: `${key} repeats an id` });
  }
  if (sorted.length !== s.flags.length || sorted.some((f, i) => f !== s.flags[i])) {
    ctx.addIssue({ code: "custom", path: ["flags"], message: "flags must be sorted and unique" });
  }
  const metSorted = [...new Set(s.met)].sort();
  if (metSorted.length !== s.met.length || metSorted.some((f, i) => f !== s.met[i])) {
    ctx.addIssue({ code: "custom", path: ["met"], message: "met must be sorted and unique" });
  }
  s.pets.forEach((p, i) => {
    if (!s.unlocked.pets.includes(p.id)) ctx.addIssue({ code: "custom", path: ["pets", i, "id"], message: `pet "${p.id}" is not in unlocked.pets` });
  });
  if (new Set(s.pets.map((p) => p.key)).size !== s.pets.length) {
    ctx.addIssue({ code: "custom", path: ["pets"], message: "two beasts of the stable share a key" });
  }
  if (s.activePet !== null && !s.pets.some((p) => p.key === s.activePet)) {
    ctx.addIssue({ code: "custom", path: ["activePet"], message: `no beast of the stable has key ${s.activePet}` });
  }
}

const { log: logField, ...runFieldsBeforeLog } = runShape;

/**
 * The run alone (A0): one life, as saved apart from the legacy. Same fields
 * as GameState without `legacy`.
 */
export const runStateSchema = z.strictObject(runShape).superRefine(checkRun);
export type RunState = z.infer<typeof runStateSchema>;

/**
 * The whole game the engine plays: the run, and the legacy it reads and
 * writes (`legacy`, just before `log`).
 */
export const gameStateSchema = z
  .strictObject({ ...runFieldsBeforeLog, legacy: legacySchema, log: logField })
  .superRefine(checkRun);

export type GameState = z.infer<typeof gameStateSchema>;

/** The run part of a game: every field but `legacy`, in the same order. */
export function runOf(state: GameState): RunState {
  const { legacy, ...run } = state;
  void legacy;
  return run;
}

/** A game from a run and a legacy, keys in the order of gameStateSchema. */
export function joinGame(run: RunState, legacy: LegacyState): GameState {
  const { log, ...rest } = run;
  return { ...rest, legacy, log };
}

/**
 * ON-01: the state with its replay record emptied, for a server that keeps
 * only the current state (the log grows without bound). `log` becomes [] and
 * the origin keeps its seed and protagonist but a first life's legacy. The
 * result still passes gameStateSchema; replay() from it is no longer possible.
 */
export function withoutHistory(state: GameState): GameState {
  return {
    ...state,
    origin: { seed: state.origin.seed, protagonist: state.origin.protagonist, city: state.origin.city, legacy: newLegacy() },
    log: [],
  };
}

/** ON-01: the value that stands for the RNG state and the seed in a state sent to a client. */
export const MASKED_RNG = 0;

/**
 * ON-01: the state as a server sends it to a client: withoutHistory(), and the
 * RNG state and the origin's seed replaced by MASKED_RNG, so the client cannot
 * predict the next draw. Still passes gameStateSchema, so every view works on
 * it; stepping it locally does not give the server's results.
 */
export function withoutSecrets(state: GameState): GameState {
  const bare = withoutHistory(state);
  return { ...bare, rng: MASKED_RNG, origin: { ...bare.origin, seed: MASKED_RNG } };
}

export interface NewGameSetup {
  /** Any number; its low 32 bits are used. The screen chooses it, not the engine. */
  seed: number;
  protagonist: Protagonist;
  /**
   * ON-02: the birth city (world/cities.json id); WORLD.homeCity when absent.
   * The server draws it for an online life; a local game never sets it.
   */
  city?: string;
  /** The legacy this life starts with (A0); a first life's (newLegacy) when absent. */
  legacy?: LegacyState;
}

/**
 * A new game: day 1 at dawn, at home, with the starting values of rules.ts,
 * on top of `setup.legacy` (unchanged; copied into the state and the origin).
 */
export function newGame(data: GameData, setup: NewGameSetup): GameState {
  const seed = normalizeSeed(setup.seed);
  const legacy = setup.legacy ?? newLegacy();
  const city = setup.city ?? WORLD.homeCity;
  const state: GameState = {
    origin: { seed, protagonist: setup.protagonist, city, legacy: structuredClone(legacy) },
    rng: seed,
    day: FIRST_DAY,
    slot: 0,
    location: START_LOCATION,
    city,
    cityNow: city,
    realm: START_REALM,
    stats: { body: START_STAT, qi: START_STAT, mind: START_STAT, wit: START_STAT, luck: START_STAT },
    hp: 0,
    castingQi: 0,
    cultivatedQi: 0,
    coins: START_COINS,
    fame: 0,
    contribution: 0,
    virtue: 0,
    homeLevel: START_HOME_LEVEL,
    bag: { [START_ARMOR]: 1 },
    equipment: { weapon: null, armor: START_ARMOR, accessory: null, sectToken: null, relic: null },
    flags: [],
    defeats: {},
    daily: {},
    skills: [...START_SKILLS],
    loadout: Array.from({ length: LOADOUT_SIZE }, (_, i) => START_SKILLS[i] ?? null),
    belt: Array.from({ length: BELT_SIZE }, () => null),
    fights: {},
    defeatedOn: {},
    outing: {},
    fight: null,
    pendingEvent: null,
    eventDays: {},
    relations: {},
    dayStatuses: {},
    unlocked: { locations: [], pets: [] },
    breakthroughFails: 0,
    foundation: null,
    pillUses: {},
    met: [],
    alchemyXp: 0,
    sect: newSectState(),
    pets: [],
    activePet: null,
    nest: null,
    petArrivals: [],
    training: { body: 0, qi: 0, mind: 0, wit: 0, luck: 0 },
    stigma: 0,
    relicsBound: [],
    legacy: structuredClone(legacy),
    log: [],
  };
  const max = combatStats(state, data);
  state.hp = max.maxHp;
  state.castingQi = max.maxCastingQi;
  return state;
}
