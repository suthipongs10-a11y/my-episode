// Save text <-> GameState. Pure: no storage here (src/platform/ stores the
// text). A save is JSON:
//
//   { "game": "wuxia-pwa", "version": <SAVE_VERSION>, "state": { ... } }
//
// Loading never throws and never returns a half-valid state. It reads the
// envelope, runs the migrations from the save's version up to the current one
// in order, then checks the result with gameStateSchema. Any failure is an
// error value with a reason.
//
// Changing GameState's shape (CLAUDE.md rule 5): raise SAVE_VERSION by one,
// and add MIGRATIONS[old] that turns a version-`old` state into a
// version-`old + 1` one. Chains run one step at a time, so every old save
// still loads.
import { BELT_SIZE, LOADOUT_SIZE, PET, RELATION, START_SKILLS } from "./rules";
import { type GameState, gameStateSchema, newSectState } from "./state";

export const SAVE_GAME_ID = "wuxia-pwa";
export const SAVE_VERSION = 9;

/** Turns the `state` of a version-N save into the `state` of a version N+1 save. */
export type Migration = (state: unknown) => unknown;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * 1 -> 2 (P2-01, combat): a phase 1 game knows only the starting skills, has
 * them set, an empty belt, no fights, no bought knowledge and no fight in
 * progress. Everything else is unchanged; a state that is not an object is
 * passed on for the shape check to report.
 */
export function migrateV1toV2(state: unknown): unknown {
  if (!isObject(state)) return state;
  return {
    ...state,
    skills: [...START_SKILLS],
    loadout: Array.from({ length: LOADOUT_SIZE }, (_, i) => START_SKILLS[i] ?? null),
    belt: Array.from({ length: BELT_SIZE }, () => null),
    fights: {},
    knowledge: {},
    defeatedOn: {},
    outing: {},
    fight: null,
  };
}

/**
 * 2 -> 3 (P3-01, events): no event waiting, none happened yet, no
 * relationships, no out-of-combat status and nothing unlocked by an event.
 * Wayside events of the day are counted in `daily`, which already exists.
 */
export function migrateV2toV3(state: unknown): unknown {
  if (!isObject(state)) return state;
  return {
    ...state,
    pendingEvent: null,
    eventDays: {},
    relations: {},
    dayStatuses: {},
    unlocked: { recipes: [], locations: [], pets: [] },
  };
}

/**
 * 3 -> 4 (P3-02, breakthroughs): no failed attempts, no foundation and no
 * limited pill taken yet. Relationships were unbounded integers in version 3;
 * they are pinned to RELATION.min..max now. A relationships value that is not
 * an object is left for the shape check to report.
 */
export function migrateV3toV4(state: unknown): unknown {
  if (!isObject(state)) return state;
  const relations = isObject(state.relations)
    ? Object.fromEntries(
        Object.entries(state.relations).map(([npc, v]) => [
          npc,
          typeof v === "number" ? Math.min(RELATION.max, Math.max(RELATION.min, v)) : v,
        ]),
      )
    : state.relations;
  return { ...state, relations, breakthroughFails: 0, foundation: null, pillUses: {} };
}

/**
 * 4 -> 5 (P3-08, people met): everyone the player already has a relationship
 * value with counts as met, sorted. A relationships value that is not an
 * object gives an empty list and is left for the shape check to report.
 */
export function migrateV4toV5(state: unknown): unknown {
  if (!isObject(state)) return state;
  const met = isObject(state.relations) ? Object.keys(state.relations).sort() : [];
  return { ...state, met };
}

/**
 * 5 -> 6 (P4-01, alchemy): no alchemy experience yet (skill level 1). Recipes
 * an event already gave stay in `unlocked.recipes`, which brewing reads.
 */
export function migrateV5toV6(state: unknown): unknown {
  if (!isObject(state)) return state;
  return { ...state, alchemyXp: 0 };
}

/**
 * 6 -> 7 (P4-02, the sect): not a disciple, no points earned, no exam or
 * tournament. A fight in progress gets the rules every fight had before:
 * no round limit, a loss carries the player home.
 */
export function migrateV6toV7(state: unknown): unknown {
  if (!isObject(state)) return state;
  const fight = isObject(state.fight) ? { ...state.fight, roundLimit: null, onLoss: "carried_home" } : state.fight;
  return { ...state, fight, sect: newSectState() };
}

/**
 * 7 -> 8 (P4-03, companion beasts): an event could already unlock a pet, but
 * it did nothing. The first pet in `unlocked.pets` becomes the companion, at
 * the bond of level 1, fed today (the day it joins counts as fed), young and not hungry;
 * none when the list is empty. A fight in progress goes on without it (it
 * fights from the next one).
 */
export function migrateV7toV8(state: unknown): unknown {
  if (!isObject(state)) return state;
  const unlocked = state.unlocked;
  const first = isObject(unlocked) && Array.isArray(unlocked.pets) ? (unlocked.pets[0] as unknown) : undefined;
  const pet = typeof first === "string" ? { id: first, bond: PET.levelAt[0], fedDay: state.day, grown: false, hungry: false } : null;
  const fight = isObject(state.fight) ? { ...state.fight, pet: null } : state.fight;
  return { ...state, fight, pet };
}

/** 8 -> 9 (P4-08, training core stats): no training points yet. */
export function migrateV8toV9(state: unknown): unknown {
  if (!isObject(state)) return state;
  return { ...state, training: { body: 0, qi: 0, mind: 0, wit: 0, luck: 0 } };
}

/** MIGRATIONS[n] upgrades version n to n + 1. */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {
  1: migrateV1toV2,
  2: migrateV2toV3,
  3: migrateV3toV4,
  4: migrateV4toV5,
  5: migrateV5toV6,
  6: migrateV6toV7,
  7: migrateV7toV8,
  8: migrateV8toV9,
};

/** The version a loader writes and reads up to, and how it upgrades older saves. */
export interface SaveFormat {
  version: number;
  migrations: Readonly<Record<number, Migration>>;
}

export const CURRENT_SAVE_FORMAT: SaveFormat = { version: SAVE_VERSION, migrations: MIGRATIONS };

export type LoadError =
  /** Not JSON, not a save of this game, a version that is not a positive integer, or a migration that failed. */
  | { code: "corrupt"; detail: string }
  /** A save of this game whose state does not have the right shape. `issues` lists up to 10 problems. */
  | { code: "invalid_shape"; issues: string[] }
  /** Written by a newer version of the game than this one. */
  | { code: "too_new"; version: number; supported: number };

export type LoadErrorCode = LoadError["code"];

export type LoadResult =
  | { ok: true; state: GameState; /** The version the save was written as. */ fromVersion: number }
  | { ok: false; error: LoadError };

/** The save text of a state. */
export function serializeGame(state: GameState, format: SaveFormat = CURRENT_SAVE_FORMAT): string {
  return JSON.stringify({ game: SAVE_GAME_ID, version: format.version, state });
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const corrupt = (detail: string): LoadResult => ({ ok: false, error: { code: "corrupt", detail } });

/** A state from save text, or why it cannot be loaded. Never throws. */
export function loadGame(text: string, format: SaveFormat = CURRENT_SAVE_FORMAT): LoadResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return corrupt("not valid JSON");
  }
  if (!isRecord(raw) || raw.game !== SAVE_GAME_ID) return corrupt("not a save of this game");
  const version = raw.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    return corrupt("the save version is missing or not a positive integer");
  }
  if (version > format.version) {
    return { ok: false, error: { code: "too_new", version, supported: format.version } };
  }

  let state: unknown = raw.state;
  for (let v = version; v < format.version; v++) {
    const migrate = format.migrations[v];
    if (!migrate) return corrupt(`no migration from version ${v}`);
    try {
      state = migrate(state);
    } catch (err) {
      return corrupt(`migration from version ${v} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const parsed = gameStateSchema.safeParse(state);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 10)
      .map((i) => `${i.path.length > 0 ? i.path.join(".") : "state"}: ${i.message}`);
    return { ok: false, error: { code: "invalid_shape", issues } };
  }
  return { ok: true, state: parsed.data, fromVersion: version };
}
