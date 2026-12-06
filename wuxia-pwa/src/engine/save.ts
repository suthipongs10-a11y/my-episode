// Save text <-> GameState. Pure: no storage here (src/platform/ stores the
// text). Since A0 a game is saved in two parts, each with its own version and
// its own migrations: the run (one life) and the legacy (what lasts across
// lives, owned by the account). A save is JSON:
//
//   { "game": "wuxia-pwa",
//     "run":    { "version": <RUN_SAVE_VERSION>,    "state": { ... } },
//     "legacy": { "version": <LEGACY_SAVE_VERSION>, "state": { ... } } }
//
// Each part can also be written and read alone (serializeRun / loadRun,
// serializeLegacy / loadLegacy), for a server that keeps them in separate rows:
//
//   { "game": "wuxia-pwa", "part": "run" | "legacy", "version": N, "state": { ... } }
//
// Saves before A0 hold one state, `{ "game", "version": 1..9, "state" }`.
// They are migrated up to version 9 by MIGRATIONS, then split (splitV9) into
// a run of version 10 and a legacy of version 1. Every reader accepts them.
//
// Loading never throws and never returns a half-valid state. Any failure is
// an error value with a reason.
//
// Changing the run's shape (CLAUDE.md rule 5): raise RUN_SAVE_VERSION by one
// and add RUN_MIGRATIONS[old]. The legacy likewise, with LEGACY_SAVE_VERSION
// and LEGACY_MIGRATIONS. Chains run one step at a time, so every old save
// still loads.
import { BELT_SIZE, LOADOUT_SIZE, PET, RELATION, START_SKILLS, WORLD } from "./rules";
import { type LegacyState, legacyStateSchema, newLegacy } from "./legacy";
import { type GameState, joinGame, newSectState, type RunState, runOf, runStateSchema } from "./state";

export const SAVE_GAME_ID = "wuxia-pwa";
/** The last version of the single-state save, before A0 split it. */
export const SINGLE_SAVE_LAST_VERSION = 9;
/** The versions splitV9 gives: the run and legacy parts as A0 first wrote them. */
export const SPLIT_RUN_VERSION = 10;
export const SPLIT_LEGACY_VERSION = 1;
/** The run part's version. It goes on from the single save's numbers. */
export const RUN_SAVE_VERSION = 15;
/** The legacy part's version. */
export const LEGACY_SAVE_VERSION = 1;
/** The run's version, the one the game's saves are known by. */
export const SAVE_VERSION = RUN_SAVE_VERSION;

/** Turns the `state` of a version-N save (or part) into the `state` of a version N+1 one. */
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

/** MIGRATIONS[n] upgrades a single-state save (before A0) of version n to n + 1. */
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

/**
 * 9 -> run 10 + legacy 1 (A0, the save split). What lasts across lives moves
 * to the legacy: bought knowledge (`knowledge`), the recipes learned
 * (`unlocked.recipes`), the fights and wins the bestiary counts (copied: the
 * run keeps its own for the rules of one life), and the events that ever
 * began (the ids of `eventDays`, sorted). A version-9 game is a first life,
 * so the legacy it began with, which its origin now holds, is newLegacy().
 * Parts that are not what they should be are passed on for the shape check
 * to report.
 */
export function splitV9(state: unknown): { run: unknown; legacy: unknown } {
  if (!isObject(state)) return { run: state, legacy: newLegacy() };
  const { knowledge, ...rest } = state;
  let unlocked: unknown = state.unlocked;
  let recipes: unknown = [];
  if (isObject(unlocked)) {
    const { recipes: learned, ...others } = unlocked;
    recipes = learned;
    unlocked = others;
  }
  const copy = (v: unknown): unknown => (isObject(v) ? { ...v } : v);
  const legacy = {
    ...newLegacy(),
    knowledge: copy(knowledge),
    fights: copy(state.fights),
    defeats: copy(state.defeats),
    recipes: Array.isArray(recipes) ? [...(recipes as unknown[])] : recipes,
    eventsSeen: isObject(state.eventDays) ? Object.keys(state.eventDays).sort() : [],
  };
  const origin = isObject(state.origin) ? { ...state.origin, legacy: newLegacy() } : state.origin;
  return { run: { ...rest, origin, unlocked }, legacy };
}

/**
 * run 10 -> 11 (ON-02, the world): every life before the world was born in
 * the home city, and every disciple (or exam in progress) belongs to its
 * branch sect. `city` goes into the run and its origin; `sect.id` is the home
 * sect for a disciple or an exam in progress, null for anyone else. Parts
 * that are not objects are passed on for the shape check to report.
 */
export function migrateRunV10toV11(state: unknown): unknown {
  if (!isObject(state)) return state;
  const origin = isObject(state.origin) ? { ...state.origin, city: WORLD.homeCity } : state.origin;
  const sect = isObject(state.sect)
    ? { id: state.sect.rank !== "none" || isObject(state.sect.exam) ? WORLD.homeSect : null, ...state.sect }
    : state.sect;
  return { ...state, origin, city: WORLD.homeCity, sect };
}

/**
 * ON-03: version 12 adds the sect token slot, the stigma and the sect's
 * departure record. A run saved before it never left a sect and was never a
 * traitor; a disciple's token is given on the next day (passSectDay).
 */
export function migrateRunV11toV12(state: unknown): unknown {
  if (!isObject(state)) return state;
  const equipment = isObject(state.equipment) ? { sectToken: null, ...state.equipment } : state.equipment;
  const sect = isObject(state.sect) ? { past: [], rejoinDay: null, sealed: [], redeemDay: null, ...state.sect } : state.sect;
  return { stigma: 0, ...state, equipment, sect };
}

/**
 * ON-08: version 13 keeps a stable instead of one beast. The beast a run had
 * becomes the first of the stable (key 1) and its follower, not sulking; no
 * egg in the nest and no beast waiting. Every other field is unchanged.
 */
export function migrateRunV12toV13(state: unknown): unknown {
  if (!isObject(state)) return state;
  const { pet, ...rest } = state;
  const pets = isObject(pet) ? [{ key: 1, ...pet, sulking: false }] : [];
  return { ...rest, pets, activePet: pets.length > 0 ? 1 : null, nest: null, petArrivals: [] };
}

/**
 * ON-07a: version 14 adds the relic slot and the relics bound to the
 * character. A run saved before it wore no relic and had bound none.
 */
export function migrateRunV13toV14(state: unknown): unknown {
  if (!isObject(state)) return state;
  const equipment = isObject(state.equipment) ? { relic: null, ...state.equipment } : state.equipment;
  return { relicsBound: [], ...state, equipment };
}

/**
 * ON-09: version 15 tells the city the player is in (`cityNow`) from the home
 * city (`city`). A run saved before it never left home: it stands there.
 * cityNow goes right after city, the schema's order.
 */
export function migrateRunV14toV15(state: unknown): unknown {
  if (!isObject(state) || !Object.hasOwn(state, "city")) return state;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(state)) {
    out[k] = v;
    if (k === "city") out.cityNow = v;
  }
  return out;
}

/** RUN_MIGRATIONS[n] upgrades a run of version n (10 and up) to n + 1. */
export const RUN_MIGRATIONS: Readonly<Record<number, Migration>> = {
  10: migrateRunV10toV11,
  11: migrateRunV11toV12,
  12: migrateRunV12toV13,
  13: migrateRunV13toV14,
  14: migrateRunV14toV15,
};

/** LEGACY_MIGRATIONS[n] upgrades a legacy of version n to n + 1. */
export const LEGACY_MIGRATIONS: Readonly<Record<number, Migration>> = {};

/** The version a loader writes and reads up to, and how it upgrades older parts. */
export interface SaveFormat {
  version: number;
  migrations: Readonly<Record<number, Migration>>;
}

export const RUN_FORMAT: SaveFormat = { version: RUN_SAVE_VERSION, migrations: RUN_MIGRATIONS };
export const LEGACY_FORMAT: SaveFormat = { version: LEGACY_SAVE_VERSION, migrations: LEGACY_MIGRATIONS };

/** The formats of both parts. Tests may pass others to try the migration machinery. */
export interface SaveFormats {
  run: SaveFormat;
  legacy: SaveFormat;
}

export const CURRENT_SAVE_FORMATS: SaveFormats = { run: RUN_FORMAT, legacy: LEGACY_FORMAT };

/** The two parts of a save. */
export type SavePart = "run" | "legacy";

export type LoadError =
  /** Not JSON, not a save of this game, a version that is not a positive integer, or a migration that failed. */
  | { code: "corrupt"; detail: string }
  /** A save of this game whose state does not have the right shape. `issues` lists up to 10 problems, each prefixed by its part. */
  | { code: "invalid_shape"; issues: string[] }
  /** A part written by a newer version of the game than this one. */
  | { code: "too_new"; part: SavePart; version: number; supported: number };

export type LoadErrorCode = LoadError["code"];

export type LoadResult =
  | { ok: true; state: GameState; /** The run version the save was written as (1 to 9 for a save before A0). */ fromVersion: number }
  | { ok: false; error: LoadError };

export type RunLoadResult =
  | { ok: true; run: RunState; /** The version the run was written as. */ fromVersion: number }
  | { ok: false; error: LoadError };

export type LegacyLoadResult =
  | { ok: true; legacy: LegacyState; /** The version the legacy was written as (1 for a save before A0). */ fromVersion: number }
  | { ok: false; error: LoadError };

// ---------------------------------------------------------------------------
// Writing

/** The save text of a game: both parts in one envelope. */
export function serializeGame(state: GameState): string {
  return JSON.stringify({
    game: SAVE_GAME_ID,
    run: { version: RUN_SAVE_VERSION, state: runOf(state) },
    legacy: { version: LEGACY_SAVE_VERSION, state: state.legacy },
  });
}

/** The save text of the run alone (`state.legacy` left out). */
export function serializeRun(state: GameState | RunState): string {
  const run = "legacy" in state ? runOf(state) : state;
  return JSON.stringify({ game: SAVE_GAME_ID, part: "run", version: RUN_SAVE_VERSION, state: run });
}

/** The save text of a legacy alone. */
export function serializeLegacy(legacy: LegacyState): string {
  return JSON.stringify({ game: SAVE_GAME_ID, part: "legacy", version: LEGACY_SAVE_VERSION, state: legacy });
}

// ---------------------------------------------------------------------------
// Reading

type Step<T> = { ok: true; value: T } | { ok: false; error: LoadError };

const fail = (error: LoadError): { ok: false; error: LoadError } => ({ ok: false, error });
const corrupt = (detail: string) => fail({ code: "corrupt", detail });

const isVersion = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1;

function parseJson(text: string): Step<Record<string, unknown>> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return corrupt("not valid JSON");
  }
  if (!isObject(raw) || raw.game !== SAVE_GAME_ID) return corrupt("not a save of this game");
  return { ok: true, value: raw };
}

/** Runs `migrations` from `from` up to `to`, one version at a time. */
function migrate(state: unknown, from: number, to: number, migrations: Readonly<Record<number, Migration>>, what: string): Step<unknown> {
  let s = state;
  for (let v = from; v < to; v++) {
    const m = migrations[v];
    if (!m) return corrupt(`no ${what}migration from version ${v}`);
    try {
      s = m(s);
    } catch (err) {
      return corrupt(`${what}migration from version ${v} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { ok: true, value: s };
}

/** A part `{ version, state }` brought up to `format.version`, not yet checked. */
function upgradePart(part: SavePart, version: unknown, state: unknown, format: SaveFormat): Step<unknown> {
  if (!isVersion(version)) return corrupt(`the ${part} version is missing or not a positive integer`);
  if (version > format.version) return fail({ code: "too_new", part, version, supported: format.version });
  return migrate(state, version, format.version, format.migrations, `${part} `);
}

/** A save before A0, migrated to version 9 and split. */
function upgradeSingle(version: unknown, state: unknown, formats: SaveFormats): Step<{ run: unknown; legacy: unknown; version: number }> {
  if (!isVersion(version)) return corrupt("the save version is missing or not a positive integer");
  if (version > SINGLE_SAVE_LAST_VERSION) {
    return fail({ code: "too_new", part: "run", version, supported: formats.run.version });
  }
  const v9 = migrate(state, version, SINGLE_SAVE_LAST_VERSION, MIGRATIONS, "");
  if (!v9.ok) return v9;
  let split: { run: unknown; legacy: unknown };
  try {
    split = splitV9(v9.value);
  } catch (err) {
    return corrupt(`splitting the version 9 save failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  const run = migrate(split.run, SPLIT_RUN_VERSION, formats.run.version, formats.run.migrations, "run ");
  if (!run.ok) return run;
  const legacy = migrate(split.legacy, SPLIT_LEGACY_VERSION, formats.legacy.version, formats.legacy.migrations, "legacy ");
  if (!legacy.ok) return legacy;
  return { ok: true, value: { run: run.value, legacy: legacy.value, version } };
}

function issuesOf(part: SavePart, error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }): string[] {
  return error.issues.map((i) => `${part}.${i.path.length > 0 ? i.path.map(String).join(".") : "state"}: ${i.message}`);
}

/** Checks both parts; the issues of both are reported together. */
function checkParts(run: unknown, legacy: unknown): Step<{ run: RunState; legacy: LegacyState }> {
  const r = runStateSchema.safeParse(run);
  const l = legacyStateSchema.safeParse(legacy);
  if (r.success && l.success) return { ok: true, value: { run: r.data, legacy: l.data } };
  const issues = [...(r.success ? [] : issuesOf("run", r.error)), ...(l.success ? [] : issuesOf("legacy", l.error))];
  return fail({ code: "invalid_shape", issues: issues.slice(0, 10) });
}

function checkRunPart(run: unknown): Step<RunState> {
  const r = runStateSchema.safeParse(run);
  return r.success ? { ok: true, value: r.data } : fail({ code: "invalid_shape", issues: issuesOf("run", r.error).slice(0, 10) });
}

function checkLegacyPart(legacy: unknown): Step<LegacyState> {
  const l = legacyStateSchema.safeParse(legacy);
  return l.success ? { ok: true, value: l.data } : fail({ code: "invalid_shape", issues: issuesOf("legacy", l.error).slice(0, 10) });
}

/** The `{ version, state }` of a part inside an envelope, or why not. */
function partOf(raw: Record<string, unknown>, part: SavePart): Step<{ version: unknown; state: unknown }> {
  const p = raw[part];
  return isObject(p) ? { ok: true, value: { version: p.version, state: p.state } } : corrupt(`the ${part} part is missing`);
}

/**
 * A game from save text: the two-part envelope, or a single-state save from
 * before A0. Never throws.
 */
export function loadGame(text: string, formats: SaveFormats = CURRENT_SAVE_FORMATS): LoadResult {
  const raw = parseJson(text);
  if (!raw.ok) return raw;
  const env = raw.value;

  if (!("run" in env) && !("legacy" in env)) {
    const single = upgradeSingle(env.version, env.state, formats);
    if (!single.ok) return single;
    const checked = checkParts(single.value.run, single.value.legacy);
    if (!checked.ok) return checked;
    return { ok: true, state: joinGame(checked.value.run, checked.value.legacy), fromVersion: single.value.version };
  }

  const runPart = partOf(env, "run");
  if (!runPart.ok) return runPart;
  const legacyPart = partOf(env, "legacy");
  if (!legacyPart.ok) return legacyPart;
  const run = upgradePart("run", runPart.value.version, runPart.value.state, formats.run);
  if (!run.ok) return run;
  const legacy = upgradePart("legacy", legacyPart.value.version, legacyPart.value.state, formats.legacy);
  if (!legacy.ok) return legacy;
  const checked = checkParts(run.value, legacy.value);
  if (!checked.ok) return checked;
  return { ok: true, state: joinGame(checked.value.run, checked.value.legacy), fromVersion: runPart.value.version as number };
}

/**
 * The run from save text: a run part (serializeRun), or the run of a whole
 * save (either envelope, or a save from before A0). Never throws.
 */
export function loadRun(text: string, formats: SaveFormats = CURRENT_SAVE_FORMATS): RunLoadResult {
  const raw = parseJson(text);
  if (!raw.ok) return raw;
  const env = raw.value;
  let version: unknown;
  let upgraded: Step<unknown>;
  if (env.part === "run") {
    version = env.version;
    upgraded = upgradePart("run", env.version, env.state, formats.run);
  } else if (env.part === undefined && "run" in env) {
    const p = partOf(env, "run");
    if (!p.ok) return p;
    version = p.value.version;
    upgraded = upgradePart("run", p.value.version, p.value.state, formats.run);
  } else if (env.part === undefined && !("legacy" in env)) {
    version = env.version;
    const single = upgradeSingle(env.version, env.state, formats);
    upgraded = single.ok ? { ok: true, value: single.value.run } : single;
  } else {
    return corrupt("not a run");
  }
  if (!upgraded.ok) return upgraded;
  const checked = checkRunPart(upgraded.value);
  return checked.ok ? { ok: true, run: checked.value, fromVersion: version as number } : checked;
}

/**
 * The legacy from save text: a legacy part (serializeLegacy), or the legacy
 * of a whole save (either envelope, or a save from before A0, whose legacy is
 * version 1). Never throws.
 */
export function loadLegacy(text: string, formats: SaveFormats = CURRENT_SAVE_FORMATS): LegacyLoadResult {
  const raw = parseJson(text);
  if (!raw.ok) return raw;
  const env = raw.value;
  let version: unknown;
  let upgraded: Step<unknown>;
  if (env.part === "legacy") {
    version = env.version;
    upgraded = upgradePart("legacy", env.version, env.state, formats.legacy);
  } else if (env.part === undefined && "legacy" in env) {
    const p = partOf(env, "legacy");
    if (!p.ok) return p;
    version = p.value.version;
    upgraded = upgradePart("legacy", p.value.version, p.value.state, formats.legacy);
  } else if (env.part === undefined && !("run" in env)) {
    version = LEGACY_SAVE_VERSION;
    const single = upgradeSingle(env.version, env.state, formats);
    upgraded = single.ok ? { ok: true, value: single.value.legacy } : single;
  } else {
    return corrupt("not a legacy");
  }
  if (!upgraded.ok) return upgraded;
  const checked = checkLegacyPart(upgraded.value);
  return checked.ok ? { ok: true, legacy: checked.value, fromVersion: version as number } : checked;
}

