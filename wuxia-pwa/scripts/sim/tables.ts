// The simulator's two tables, as data: who the standard players are, and which
// opponent each one is measured against with which target. Balance work edits
// these and nothing else in scripts/. Ids and numbers are those of the P2-02
// work order; the targets come from the build plan.
import type { CoreStats } from "../../src/engine/state";

// ---------------------------------------------------------------------------
// Standard players

export interface PlayerSpec {
  /** Short name shown in the report. */
  name: string;
  realm: number;
  stats: CoreStats;
  /** The loadout, in slot order; these are also the only skills learned. */
  skills: string[];
  weapon: string | null;
  armor: string;
  /** Knowledge level of every opponent faced (bought news, as a reader of the bestiary would have). */
  knowledge: number;
}

const stats = (body: number, qi: number, mind: number, wit: number, luck: number): CoreStats => ({ body, qi, mind, wit, luck });

const R1_SKILLS = ["s_basic_strike", "s_iron_palm"];
const R4_SKILLS = ["s_iron_palm", "s_lion_roar", "s_rock_fall"];
const R5_SKILLS = ["s_iron_palm", "s_lion_roar", "s_rock_fall", "s_stone_skin"];
const R6_SKILLS = ["s_iron_palm", "s_lion_roar", "s_qi_needle", "s_stone_skin"];

/**
 * The "right-realm player without pills" every balance target is measured
 * against. Each starts a fight with full hp and casting qi, an empty belt and
 * no accessory.
 */
export const PLAYERS = {
  R1: { name: "R1", realm: 1, stats: stats(5, 5, 5, 5, 5), skills: R1_SKILLS, weapon: null, armor: "a_cloth_robe", knowledge: 2 },
  R2: { name: "R2", realm: 2, stats: stats(5, 5, 5, 5, 5), skills: R1_SKILLS, weapon: "w_wood_sword", armor: "a_cloth_robe", knowledge: 2 },
  R3: { name: "R3", realm: 3, stats: stats(6, 5, 6, 5, 5), skills: R1_SKILLS, weapon: "w_wood_sword", armor: "a_leather_armor", knowledge: 2 },
  R4: { name: "R4", realm: 4, stats: stats(6, 6, 8, 6, 5), skills: R4_SKILLS, weapon: "w_iron_sword", armor: "a_leather_armor", knowledge: 2 },
  R5: { name: "R5", realm: 5, stats: stats(7, 6, 8, 6, 5), skills: R5_SKILLS, weapon: "w_iron_sword", armor: "a_sect_robe", knowledge: 2 },
  R6: { name: "R6", realm: 6, stats: stats(7, 7, 8, 7, 5), skills: R6_SKILLS, weapon: "w_jade_sword", armor: "a_sect_robe", knowledge: 2 },
  /** R6 who knows the boss's weakness: the wood skill instead of the metal one, and knowledge level 3. */
  R6W: {
    name: "R6 รู้จุดอ่อน",
    realm: 6,
    stats: stats(7, 7, 8, 7, 5),
    skills: ["s_vine_whip", "s_lion_roar", "s_qi_needle", "s_stone_skin"],
    weapon: "w_jade_sword",
    armor: "a_sect_robe",
    knowledge: 3,
  },
} as const satisfies Record<string, PlayerSpec>;

export type PlayerKey = keyof typeof PLAYERS;

// ---------------------------------------------------------------------------
// Matchups and targets

export type PolicyKey = "aware" | "novice";

/** A range, both ends inclusive; null for an open end. */
export interface Range {
  min: number | null;
  max: number | null;
}

export interface Target {
  /** Share of fights won, 0 to 1. A foe that got away is not a win here (it is counted on its own). */
  win: Range;
  /** Median rounds per fight; null when the work order sets none. */
  rounds: Range | null;
}

export interface Side {
  player: PlayerKey;
  policy: PolicyKey;
  /** null: a comparison row shown for information only. */
  target: Target | null;
}

export interface Matchup {
  /** Opponent ids: each gets the same main row and extra rows. */
  foes: string[];
  main: Side;
  extra: Side[];
}

const NORMAL: Target = { win: { min: 0.85, max: null }, rounds: { min: 3, max: 6 } };
const ELITE: Target = { win: { min: 0.4, max: 0.6 }, rounds: { min: 8, max: 14 } };
const KING: Target = { win: { min: 0.3, max: 0.5 }, rounds: { min: 8, max: 16 } };
const BOSS_BLIND: Target = { win: { min: 0.2, max: 0.35 }, rounds: null };
const BOSS_KNOWING: Target = { win: { min: 0.6, max: 0.75 }, rounds: null };

const side = (player: PlayerKey, policy: PolicyKey = "aware", target: Target | null = null): Side => ({ player, policy, target });

/** The work order's table, row for row. The standard player plays "aware" unless a row says otherwise. */
export const MATCHUPS: Matchup[] = [
  {
    foes: ["m01_rat_ironfang", "m02_snake_mistgreen"],
    main: side("R1", "aware", NORMAL),
    // the first fight of the game
    extra: [side("R1", "novice", { win: { min: 0.75, max: null }, rounds: null })],
  },
  { foes: ["m03_boar_stonehide", "m04_crow_shadow", "h01_bandit_forest"], main: side("R2", "aware", NORMAL), extra: [side("R1")] },
  {
    foes: ["m05_wolf_silverfur", "m06_ape_cliff", "m07_spider_mistweb", "m08_deer_jadehorn"],
    main: side("R4", "aware", NORMAL),
    extra: [side("R3", "aware", { win: { min: 0.55, max: null }, rounds: null })],
  },
  {
    foes: ["m09_tiger_flamestripe", "m10_centipede_blackarmor", "m11_bat_bloodwing", "m12_wraith_mist", "h02_rival_disciple"],
    main: side("R5", "aware", NORMAL),
    extra: [side("R4"), side("R6")],
  },
  { foes: ["e01_alpha_silverwolf", "e02_queen_mistspider"], main: side("R4", "aware", ELITE), extra: [side("R4", "novice"), side("R5")] },
  { foes: ["e03_elder_flametiger", "e04_centipede_thousand", "h04_tomb_raider"], main: side("R6", "aware", ELITE), extra: [side("R6", "novice")] },
  { foes: ["h03_senior_arrogant"], main: side("R5", "aware", ELITE), extra: [side("R6")] },
  { foes: ["k01_ape_whitemist"], main: side("R6", "aware", KING), extra: [side("R6", "novice")] },
  { foes: ["b01_guardian_stone"], main: side("R6", "novice", BOSS_BLIND), extra: [side("R6W", "aware", BOSS_KNOWING)] },
  // P4-02: the sect. Last, so every row before keeps its place in sim_report.json.
  // The dummy is fought within the exam's round limit (the sect's data): "unfinished" there is "not destroyed in time".
  {
    foes: ["h05_training_dummy"],
    main: side("R3", "aware", { win: { min: 0.5, max: 0.7 }, rounds: null }),
    extra: [side("R4", "aware", { win: { min: 0.9, max: null }, rounds: null })],
  },
  { foes: ["h06_new_disciple"], main: side("R4", "aware", NORMAL), extra: [side("R3")] },
];

/** Opponents that also get a row with this item in the bag (the silver wolf's pack stays away from a torch). */
export const ITEM_ROWS: Record<string, string> = { m05_wolf_silverfur: "it_torch" };

/** The slot every row is fought in, and the slot of the extra night rows (opponents hit 15% harder). */
export const DAY_SLOT = "noon";
export const NIGHT_SLOT = "night";

/** Fights per row, and the most rounds a fight may last before it counts as unfinished. */
export const DEFAULT_RUNS = 1000;
export const ROUND_LIMIT = 200;

// ---------------------------------------------------------------------------
// Gear comparison rows (P4-01). No target: each is the main row of its
// opponent with the standard player wearing one new piece in place of the
// standard one, so the report shows what the piece changes. The standard
// players above do not change.

export interface GearRow {
  foe: string;
  player: PlayerKey;
  policy: PolicyKey;
  /** The pieces worn instead of the standard ones, by slot. */
  gear: { weapon?: string; armor?: string; accessory?: string };
}

/** A piece that raises the win rate of its main row by more than this (0 to 1) is reported (P4-01 task 6). */
export const GEAR_FLAG = 0.25;

export const GEAR_ROWS: GearRow[] = [
  // weapon elements against the element they beat
  { foe: "m06_ape_cliff", player: "R4", policy: "aware", gear: { weapon: "w_vine_staff" } },
  { foe: "e04_centipede_thousand", player: "R6", policy: "aware", gear: { weapon: "w_vine_staff" } },
  { foe: "h03_senior_arrogant", player: "R5", policy: "aware", gear: { weapon: "w_flame_saber" } },
  { foe: "e01_alpha_silverwolf", player: "R4", policy: "aware", gear: { weapon: "w_flame_saber" } },
  { foe: "k01_ape_whitemist", player: "R6", policy: "aware", gear: { weapon: "w_sect_sword" } },
  // immunities against the opponent that relies on the status
  { foe: "e02_queen_mistspider", player: "R4", policy: "aware", gear: { accessory: "acc_antidote_sachet" } },
  { foe: "e04_centipede_thousand", player: "R6", policy: "aware", gear: { accessory: "acc_antidote_sachet" } },
  { foe: "e03_elder_flametiger", player: "R6", policy: "aware", gear: { armor: "a_flame_fur_cloak" } },
  { foe: "b01_guardian_stone", player: "R6W", policy: "aware", gear: { accessory: "acc_calm_beads" } },
  // seeing, interrupting, qi
  { foe: "e01_alpha_silverwolf", player: "R4", policy: "aware", gear: { accessory: "acc_hawk_eye_ring" } },
  { foe: "e01_alpha_silverwolf", player: "R4", policy: "aware", gear: { accessory: "acc_thunder_bell" } },
  { foe: "b01_guardian_stone", player: "R6W", policy: "aware", gear: { accessory: "acc_thunder_bell" } },
  { foe: "e02_queen_mistspider", player: "R4", policy: "aware", gear: { accessory: "acc_spirit_gourd" } },
  { foe: "k01_ape_whitemist", player: "R6", policy: "aware", gear: { accessory: "acc_spirit_gourd" } },
  // dodge, weight, speed
  { foe: "e01_alpha_silverwolf", player: "R4", policy: "aware", gear: { armor: "a_mist_silk_robe" } },
  { foe: "e03_elder_flametiger", player: "R6", policy: "aware", gear: { armor: "a_carapace_armor" } },
  { foe: "e01_alpha_silverwolf", player: "R4", policy: "aware", gear: { weapon: "w_fang_dagger" } },
  { foe: "m04_crow_shadow", player: "R2", policy: "aware", gear: { weapon: "w_fang_dagger" } },
];

// ---------------------------------------------------------------------------
// Companion beast comparison rows (P4-03). The standard players keep no pet;
// these rows fight the main row of each opponent again with one pet at one
// bond level beside them. No target: a pet at level 5 that raises the main
// row's win rate by more than PET_FLAG is reported, not tuned (P4-03).

/** Opponents of the pet rows: two elites and the boss, each with its main row's player and policy. */
export const PET_FOES: string[] = ["e01_alpha_silverwolf", "e03_elder_flametiger", "b01_guardian_stone"];
/** Bond levels of the pet rows. */
export const PET_ROW_LEVELS: number[] = [1, 3, 5];
/** A pet at level 5 raising its main row's win rate by more than this (0 to 1) is reported. */
export const PET_FLAG = 0.25;

// ---------------------------------------------------------------------------
// Regional beasts (ON-08). `npm run sim -- --city <id>` fights every wild
// beast of that city's forest, and the home city's of the same depth and tier,
// with the same player. A city's depth is right when its mean win rate is
// within CITY_FLAG of the home city's. No target of its own: the home rows
// above keep theirs.

/** The home city every other city is compared with. */
export const HOME_CITY = "c_jade_stream";
/** The player of each tier and forest depth ("tier:depth"), as the home rows above use them. */
export const CITY_PLAYERS: Record<string, PlayerKey> = {
  "normal:1": "R2",
  "normal:2": "R4",
  "normal:3": "R5",
  "elite:2": "R4",
  "elite:3": "R6",
  "king:3": "R6",
};
/** Home opponents met by an event, not a hunt, that still stand for their tier and depth (the white-mist ape is the home king). */
export const HOME_EXTRA: Record<string, string[]> = { "king:3": ["k01_ape_whitemist"] };
/** A city's tier and depth whose mean win rate is further than this (0 to 1) from the home city's is reported. */
export const CITY_FLAG = 0.1;
