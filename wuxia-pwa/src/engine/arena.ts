// ON-03 parts 2 to 4: shadows, the character card's portrait, the sects'
// ladders, challenges and the boards. Pure functions for the server (and the
// screens): nothing here touches a database, the clock or a random source of
// its own. Every number is the arena's (world/empire.json `arena`).
//
//   shadow    what a player leaves behind when they sleep: what a duel fights
//             and what the character card shows. No RNG, no bag, no coins.
//   ladder    one per sect and tier (the realm's stage): `size` places, filled
//             with disciples the server makes from its seed (npcShadow); a
//             player who sleeps as a disciple takes the place of the lowest of
//             them, and leaving gives the place back to a new one.
//   duel      the challenger's own state, copied and healed, against the
//             target's shadow made into an opponent (duelFoe): the same engine,
//             the same opponent AI, turn by turn. The copy is thrown away, so
//             nothing is lost or kept.
//   boards    each board's measure turns a step's results into a score
//             (stepScores); the client never sends one.
import type {
  Arena,
  ArtManifest,
  Board,
  ChallengeLine,
  CoreStat,
  Element,
  GameData,
  Monster,
  MonsterSkill,
  SectRank,
} from "../schema";
import { CORE_STATS } from "../schema";
import type { Action } from "./action";
import { type BeginResult, beginFight } from "./combat/auto";
import { findPlayerSkill } from "./combat/numbers";
import { findMonster } from "./combat/knowledge";
import { awakenSkill, findRelic, formOf, openingOf, relicAwakensFor, relicRulesOf } from "./relic";
import { type CombatStats, combatStats, findItem, findRealm } from "./derived";
import { newLegacy } from "./legacy";
import { follower, petLevel } from "./pet";
import type { StepEvent, StepResult } from "./results";
import { createRng, normalizeSeed } from "./rng";
import { KNOWLEDGE, LOADOUT_SIZE, START_REALM, START_SKILLS } from "./rules";
import { betrayals, betrayedSects, isOutlaw, isSealed } from "./sectLaw";
import { type GameState, newGame, newSectState, type Protagonist } from "./state";
import { step } from "./step";
import { findSectProfile, memberSectId } from "./world";

export const arenaOf = (data: GameData): Arena => data.world.empire.arena;

// ---------------------------------------------------------------------------
// Keys and small lookups

/** A sect's key in art file names: its id without "f_" (f_jade_cloud -> jade_cloud). */
export const sectKey = (sect: string): string => sect.replace(/^f_/, "");
/** A city's key in art file names: its id without "c_". */
export const cityKey = (city: string): string => city.replace(/^c_/, "");
/** The ladder tier of a realm: its stage (realms.json `stage`). */
export const tierOf = (data: GameData, realm: number): string => findRealm(data, realm)?.stage ?? "";

/** The tiers in realm order, each once. */
export function ladderTiers(data: GameData): string[] {
  return [...new Set([...data.realms].sort((a, b) => a.order - b.order).map((r) => r.stage))];
}

/** ON-02C's sealedLips: the sect's disciples go by an alias and stay off the cities' boards. */
export function sealedLips(data: GameData, sect: string | null): boolean {
  const price = sect === null ? null : (findSectProfile(data, sect)?.price ?? null);
  return price !== null && "sealedLips" in price;
}

export const hasArt = (manifest: ArtManifest, path: string): boolean => Object.hasOwn(manifest.files, path);

/** A stable alias for a public id from the alias pool (FNV-1a of the id). */
export function aliasFor(publicId: string, aliases: readonly string[]): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < publicId.length; i++) h = Math.imul(h ^ publicId.charCodeAt(i), 0x01000193) >>> 0;
  return aliases.length === 0 ? publicId : (aliases[h % aliases.length] ?? publicId);
}

/**
 * `text` with each {key} (a pool's placeholders) and %key% (the arena's words,
 * kept apart from the story's braces) of `words` filled; others are left as they are.
 */
export function fillLine(text: string, words: Readonly<Record<string, string | number>>): string {
  const fill = (m: string, key: string) => (Object.hasOwn(words, key) ? String(words[key]) : m);
  return text.replace(/\{([a-zA-Z]+)\}/g, fill).replace(/%([a-zA-Z]+)%/g, fill);
}

/** The server's calendar day of `nowMs`: whole days since the epoch at the arena's offset. */
export function serverDay(nowMs: number, arena: Arena): number {
  return Math.floor((nowMs + arena.calendar.offsetMinutes * 60_000) / 86_400_000);
}

/** When server day `day` ends (ms since the epoch): the daily challenges come back then. */
export function serverDayEnds(day: number, arena: Arena): number {
  return (day + 1) * 86_400_000 - arena.calendar.offsetMinutes * 60_000;
}

// ---------------------------------------------------------------------------
// Wealth and the purse look

/** Coins and the price of everything carried (worn things included). */
export function wealthOf(state: GameState, data: GameData): number {
  let total = state.coins;
  for (const [id, qty] of Object.entries(state.bag)) total += (findItem(data, id)?.price ?? 0) * qty;
  return total;
}

export type Purse = "poor" | "rich" | null;

export function purseOf(wealth: number, arena: Arena): Purse {
  if (wealth < arena.looks.poorBelow) return "poor";
  if (wealth >= arena.looks.richFrom) return "rich";
  return null;
}

// ---------------------------------------------------------------------------
// Shadows

/** The shadow's format; a shadow of another version is written again on the next sleep. */
export const SHADOW_VERSION = 1;

/**
 * What a player leaves in the arena: written by the server when they sleep.
 * Holds no RNG state, no seed, no bag and no coins (only the purse look).
 * `equipment` keeps every worn slot by name, the sect token's too and any
 * slot added later (a relic), so the card and the duel see them all.
 */
export interface ShadowPayload {
  v: number;
  name: string;
  protagonist: Protagonist;
  /** The birth city. */
  city: string;
  realm: number;
  tier: string;
  stats: Record<CoreStat, number>;
  /** The fighting numbers with everything worn, as combatStats gave them. */
  combat: CombatStats;
  /** The element of the shadow's first damaging skill ("none" when it has none). */
  element: Element;
  /** The skill slots; a sealed skill is left out (null). */
  loadout: (string | null)[];
  equipment: Record<string, string | null>;
  pet: { id: string; level: number; grown: boolean } | null;
  /** The sect it is a disciple of, null for none. */
  sect: string | null;
  rank: SectRank;
  stigma: number;
  /** The sects this life betrayed (their disciples may hunt it at any rank). */
  betrayed: string[];
  purse: Purse;
}

/** The shadow of `state`, under the character name `name`. */
export function shadowOf(state: GameState, data: GameData, name: string): ShadowPayload {
  const loadout = state.loadout.map((s) => (s !== null && !isSealed(state, s) ? s : null));
  const element =
    loadout
      .map((id) => (id === null ? undefined : findPlayerSkill(data, id)))
      .find((s) => s !== undefined && s.mult !== null && s.element !== "none")?.element ?? "none";
  const pet = follower(state);
  return {
    v: SHADOW_VERSION,
    name,
    protagonist: state.origin.protagonist,
    city: state.city,
    realm: state.realm,
    tier: tierOf(data, state.realm),
    stats: { ...state.stats },
    combat: combatStats(state, data),
    element,
    loadout,
    equipment: { ...state.equipment },
    // ON-08: the shadow keeps the follower only
    pet: pet ? { id: pet.id, level: petLevel(pet.bond), grown: pet.grown } : null,
    sect: state.sect.rank === "none" ? null : memberSectId(state, data),
    rank: state.sect.rank,
    stigma: state.stigma,
    betrayed: betrayedSects(state),
    purse: purseOf(wealthOf(state, data), arenaOf(data)),
  };
}

// ---------------------------------------------------------------------------
// The disciples the server makes

/** The name pools the server draws from (src/data/pools). */
export interface ArenaPools {
  male: readonly string[];
  female: readonly string[];
  alias: readonly string[];
  challenge: readonly ChallengeLine[];
}

/** A place on a ladder: a player (`a`, the account) or a made disciple (`n`, its number; `p`, its strength 0..1000). */
export type LadderEntry = { a: string } | { n: number; p: number };

export interface Ladder {
  sect: string;
  tier: string;
  /** The server's seed for its disciples, drawn when the ladder was made. */
  seed: number;
  /** The number the next made disciple gets. */
  nextNpc: number;
  /** Rank 1 first. */
  entries: LadderEntry[];
}

export const STRENGTH_MAX = 1000;

const mixSeed = (seed: number, n: number): number => (seed ^ Math.imul(n + 1, 0x9e3779b1)) >>> 0;

/** The strength of a made disciple put at `rank` (1 strongest). */
export const strengthAt = (rank: number, arena: Arena): number =>
  Math.max(0, Math.round(STRENGTH_MAX * (1 - (rank - 1) / arena.ladder.size)));

/** A new ladder: `size` made disciples, the strongest first. */
export function newLadder(data: GameData, sect: string, tier: string, seed: number): Ladder {
  const arena = arenaOf(data);
  const entries: LadderEntry[] = Array.from({ length: arena.ladder.size }, (_, i) => ({ n: i, p: strengthAt(i + 1, arena) }));
  return { sect, tier, seed: normalizeSeed(seed), nextNpc: entries.length, entries };
}

/** The shadow of made disciple `n` of a ladder: the same seed, number and strength always give the same one. */
export function npcShadow(data: GameData, pools: ArenaPools, ladder: Pick<Ladder, "sect" | "tier" | "seed">, npc: { n: number; p: number }): ShadowPayload {
  const arena = arenaOf(data);
  const rules = arena.npc;
  const rng = createRng(mixSeed(ladder.seed, npc.n));
  const profile = findSectProfile(data, ladder.sect);
  const female = rng.chance(rules.femaleShare);
  const pool = sealedLips(data, ladder.sect) ? pools.alias : female ? pools.female : pools.male;
  const name = pool[rng.int(0, pool.length - 1)] ?? "";
  const strength = Math.min(1, Math.max(0, npc.p / STRENGTH_MAX));
  const realms = data.realms.filter((r) => r.stage === ladder.tier).sort((a, b) => a.order - b.order);
  const realm = realms[Math.min(realms.length - 1, Math.floor(strength * realms.length))]?.order ?? START_REALM;
  const base = rules.statFrom + Math.round(strength * (rules.statTo - rules.statFrom));
  const favored = profile?.stat;
  const stats = Object.fromEntries(
    CORE_STATS.map((s) => [s, Math.max(1, base + rng.int(-1, 1) + (s === favored ? rules.favoredBonus : 0))]),
  ) as Record<CoreStat, number>;

  const s = newGame(data, { seed: 0, protagonist: female ? "p_female" : "p_male", ...(profile ? { city: profile.city } : {}) });
  s.realm = realm;
  s.stats = stats;
  s.sect = { ...newSectState(), id: ladder.sect, rank: strength >= rules.guardFrom ? "inner" : "outer" };
  const sig = profile?.signature;
  const wear = (slot: "weapon" | "armor" | "sectToken", id: string | undefined, from: number) => {
    if (id === undefined || !findItem(data, id) || strength < from) return;
    s.bag[id] = 1;
    s.equipment[slot] = id;
  };
  wear("sectToken", sig?.token, 0);
  wear("armor", sig?.robe, rules.robeFrom);
  wear("weapon", sig?.weapon, rules.weaponFrom);
  const known = [sig?.attack, strength >= rules.guardFrom ? sig?.guard : undefined, ...START_SKILLS].filter(
    (id): id is string => id !== undefined && findPlayerSkill(data, id) !== undefined,
  );
  s.skills = [...new Set([...START_SKILLS, ...known])];
  s.loadout = Array.from({ length: LOADOUT_SIZE }, (_, i) => known[i] ?? null);
  return { ...shadowOf(s, data, name), purse: null };
}

// ---------------------------------------------------------------------------
// Ladders

/** The 1-based rank of an account on the ladder, null when it is not on it. */
export function rankOf(entries: readonly LadderEntry[], accountId: string): number | null {
  const i = entries.findIndex((e) => "a" in e && e.a === accountId);
  return i < 0 ? null : i + 1;
}

/**
 * The ladder with the account on it: in the place of the lowest made
 * disciple, or after the last place when there is none. null when it is
 * already on it (nothing to write).
 */
export function placeOn(ladder: Ladder, accountId: string): Ladder | null {
  if (rankOf(ladder.entries, accountId) !== null) return null;
  const entries = [...ladder.entries];
  let low = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    if ("n" in entries[i]!) {
      low = i;
      break;
    }
  }
  if (low >= 0) entries[low] = { a: accountId };
  else entries.push({ a: accountId });
  return { ...ladder, entries };
}

/** The ladder without the account: a new made disciple takes its place. null when it is not on it. */
export function takeOff(ladder: Ladder, accountId: string, arena: Arena): Ladder | null {
  const rank = rankOf(ladder.entries, accountId);
  if (rank === null) return null;
  const entries = [...ladder.entries];
  entries[rank - 1] = { n: ladder.nextNpc, p: strengthAt(rank, arena) };
  return { ...ladder, entries, nextNpc: ladder.nextNpc + 1 };
}

/** The entries with ranks `a` and `b` (1-based) changed over. */
export function swapRanks(entries: readonly LadderEntry[], a: number, b: number): LadderEntry[] {
  const out = [...entries];
  const x = out[a - 1];
  const y = out[b - 1];
  if (x === undefined || y === undefined) return out;
  out[a - 1] = y;
  out[b - 1] = x;
  return out;
}

/** Same holder of a place (a player by account, a made disciple by number). */
export function sameEntry(x: LadderEntry | undefined, y: LadderEntry | undefined): boolean {
  if (x === undefined || y === undefined) return false;
  if ("a" in x) return "a" in y && x.a === y.a;
  return "n" in y && x.n === y.n;
}

// ---------------------------------------------------------------------------
// Challenges

export type ChallengeRefusal =
  | { code: "not_on_ladder" }
  | { code: "no_such_rank"; rank: number }
  | { code: "not_above"; rank: number; mine: number }
  | { code: "out_of_reach"; rank: number; mine: number; reach: number }
  | { code: "not_a_traitor" }
  /** ON-04: a traitor below the hunter's tier may not be hunted. */
  | { code: "below_tier" }
  | { code: "self" }
  | { code: "quota"; used: number; daily: number; resetsAt: number };

/**
 * Whether a disciple at `mine` may challenge the place `target` of their own
 * ladder: only a place above, at most `reach` places up. A traitor of the
 * challenger's sect may be challenged at any rank (`traitor`).
 */
export function ladderChallengeRefusal(arena: Arena, mine: number | null, target: number, size: number, traitor: boolean): ChallengeRefusal | null {
  if (mine === null) return { code: "not_on_ladder" };
  if (target < 1 || target > size) return { code: "no_such_rank", rank: target };
  if (target === mine) return { code: "self" };
  if (traitor) return null;
  if (target > mine) return { code: "not_above", rank: target, mine };
  if (mine - target > arena.ladder.reach) return { code: "out_of_reach", rank: target, mine, reach: arena.ladder.reach };
  return null;
}

/** A shadow betrayed `sect`: that sect's disciples may challenge it with no rank limit. */
export const traitorTo = (shadow: Pick<ShadowPayload, "betrayed" | "stigma">, sect: string | null): boolean =>
  sect !== null && shadow.stigma > 0 && shadow.betrayed.includes(sect);

/**
 * ON-04: a traitor is hunted only by a disciple at their tier or below it: the
 * prey's tier must be the hunter's or higher (ladderTiers order).
 */
export function huntBelowTier(data: GameData, hunterTier: string, preyTier: string): boolean {
  const tiers = ladderTiers(data);
  return tiers.indexOf(preyTier) < tiers.indexOf(hunterTier);
}

/** Challenges used today: the stored count when it is today's, else none. */
export const quotaUsed = (stored: { day: number; used: number } | null, today: number): number =>
  stored !== null && stored.day === today ? stored.used : 0;

// ---------------------------------------------------------------------------
// Duels

/** The opponent id of a duel; only a duel's own data holds it. */
export const DUEL_FOE = "shadow_foe";
const DUEL_SKILL_PREFIX = "shadow_";
/** ON-07a: a shadow's relic opening, before the skill id. */
const OPENING_PREFIX = "open_";

export interface DuelFoe {
  monster: Monster;
  skills: MonsterSkill[];
}

/**
 * A shadow as an opponent the engine fights: its numbers, and its skill slots
 * as the opponent's skills (the same multipliers and effects; one that costs
 * casting qi waits `duel.skillCooldown` turns). The opponent AI picks among
 * them as it does for any opponent. `art` is the picture the fight shows.
 */
export function duelFoe(shadow: ShadowPayload, data: GameData, art: string): DuelFoe {
  const arena = arenaOf(data);
  const skills: MonsterSkill[] = [];
  // ON-07a: the shadow's relic awakens its skills as it would the player's
  const relicId = shadow.equipment.relic ?? null;
  const relic = relicId === null ? undefined : findRelic(data, relicId);
  const awake = relic !== undefined && relicAwakensFor(relic, shadow.sect);
  for (const id of shadow.loadout) {
    const plain = id === null ? undefined : findPlayerSkill(data, id);
    if (!plain || skills.some((x) => x.id === DUEL_SKILL_PREFIX + plain.id)) continue;
    const form = awake ? formOf(relic, plain.id) : undefined;
    const s = form ? awakenSkill(plain, form, relicRulesOf(data)) : plain;
    // its opening: the same move, harder, once a fight and as soon as it can
    if (form && openingOf(form) > 0 && s.mult !== null) {
      const o = awakenSkill(plain, form, relicRulesOf(data), true);
      skills.push({
        id: DUEL_SKILL_PREFIX + OPENING_PREFIX + plain.id,
        owner: "monster",
        name: o.name,
        note: "",
        mult: o.mult,
        effects: o.effects.filter((e) => e.kind !== "pet"),
        use: { oncePerFight: true },
        priority: true,
      });
    }
    skills.push({
      id: DUEL_SKILL_PREFIX + s.id,
      owner: "monster",
      name: s.name,
      note: "",
      mult: s.mult,
      effects: s.effects.filter((e) => e.kind !== "pet"),
      ...(s.qiCost > 0 ? { cooldown: arena.duel.skillCooldown } : {}),
    });
  }
  const c = shadow.combat;
  const monster: Monster = {
    id: DUEL_FOE,
    name: shadow.name,
    tier: "elite",
    element: shadow.element,
    stats: { hp: Math.max(1, c.maxHp), atk: Math.max(1, c.atk), def: Math.max(1, c.def), spd: Math.max(1, c.spd) },
    spawn: "scripted",
    habitats: [{ location: "sect_yard", slots: ["any"] }],
    traits: [arena.words.shadowTrait],
    hiddenWeakness: arena.words.shadowTrait,
    skills: skills.map((s) => s.id),
    ultimates: [],
    drops: [],
    qiReward: 0,
    art: art as Monster["art"],
  };
  return { monster, skills };
}

/** The data a duel is fought with: the game's, and the shadow as one more opponent. */
export function duelData(data: GameData, foe: DuelFoe): GameData {
  return {
    ...data,
    monsters: [...data.monsters.filter((m) => m.id !== DUEL_FOE), foe.monster],
    skills: [...data.skills.filter((s) => !foe.skills.some((f) => f.id === s.id)), ...foe.skills],
  };
}

/**
 * The duel's state: the challenger's game copied, healed to full, with its
 * own seed (the server's) and no history, already in the fight against the
 * shadow. The opponent is known in full. A loss leaves it standing; the copy
 * is never saved as the player's game.
 */
export function beginDuel(challenger: GameState, data: GameData, foe: DuelFoe, seed: number): BeginResult {
  const ddata = duelData(data, foe);
  const copy = structuredClone(challenger);
  const s = normalizeSeed(seed);
  copy.legacy = { ...newLegacy(), knowledge: { [DUEL_FOE]: KNOWLEDGE.max } };
  copy.origin = { ...copy.origin, seed: s, legacy: newLegacy() };
  copy.rng = s;
  copy.log = [];
  copy.fight = null;
  copy.pendingEvent = null;
  copy.slot = 0;
  copy.outing = {};
  copy.sect = { ...copy.sect, exam: null, tournament: null };
  const max = combatStats(copy, ddata);
  copy.hp = max.maxHp;
  copy.castingQi = max.maxCastingQi;
  return beginFight(copy, ddata, {
    opponents: [DUEL_FOE],
    kind: "scripted",
    depth: null,
    roundLimit: arenaOf(data).ladder.roundLimit,
    onLoss: "stay",
  });
}

/** One turn of a duel: a fight command through step(), on the duel's own data. */
export function duelTurn(state: GameState, data: GameData, foe: DuelFoe, command: Extract<Action, { type: "fight" }>["command"]): StepResult {
  return step(state, duelData(data, foe), { type: "fight", command });
}

/** How a duel ended in these events: "won" (beaten or fled), "lost" (fallen, time up, ran), or null while it goes on. */
export function duelOutcome(events: readonly StepEvent[]): "won" | "lost" | null {
  const end = events.find((e) => e.type === "fight_ended");
  if (!end || end.type !== "fight_ended") return null;
  return end.outcome === "won" || end.outcome === "foe_fled" ? "won" : "lost";
}

// ---------------------------------------------------------------------------
// The portrait

/** The situational looks a card may show, first that applies and is drawn wins. */
export const LOOK_ORDER = ["stigma", "champion", "sect", "purse", "city"] as const;
export type LookKind = (typeof LOOK_ORDER)[number];

export interface LookInput {
  protagonist: Protagonist;
  /** The sect whose robe is worn, null when none is. */
  robeOf: string | null;
  stigma: number;
  /** First on some ladder. */
  champion: boolean;
  purse: Purse;
  /** The birth city. */
  city: string;
}

/**
 * The full-length picture of a player's card: the first of LOOK_ORDER that
 * applies and whose file is in the art manifest. A traitor's mark, then a
 * ladder's first place, then the sect's robe (char/p_<gender>_<sect>.webp),
 * then the purse (poor or rich), then the birth city; the hero's own
 * picture when none is drawn.
 */
export function portraitOf(look: LookInput, manifest: ArtManifest): string {
  const g = look.protagonist === "p_female" ? "female" : "male";
  const key: Record<LookKind, string | null> = {
    stigma: look.stigma > 0 ? "stigma" : null,
    champion: look.champion ? "champion" : null,
    sect: look.robeOf === null ? null : sectKey(look.robeOf),
    purse: look.purse,
    city: cityKey(look.city),
  };
  for (const kind of LOOK_ORDER) {
    const k = key[kind];
    const path = k === null ? null : `char/p_${g}_${k}.webp`;
    if (path !== null && hasArt(manifest, path)) return path;
  }
  return `char/${look.protagonist}.webp`;
}

/**
 * ON-07a: the worn slots another player is shown. The hidden sect's disciples
 * (sealedLips) show no relic.
 */
export function shownEquipment(shadow: Pick<ShadowPayload, "equipment" | "sect">, data: GameData): Record<string, string | null> {
  const equipment = { ...shadow.equipment };
  if (sealedLips(data, shadow.sect) && "relic" in equipment) equipment.relic = null;
  return equipment;
}

/** The sect whose robe the shadow wears (its armour is that sect's signature robe). */
export function robeOf(shadow: Pick<ShadowPayload, "equipment" | "sect">, data: GameData): string | null {
  if (shadow.sect === null) return null;
  const robe = findSectProfile(data, shadow.sect)?.signature.robe;
  return robe !== undefined && shadow.equipment.armor === robe ? shadow.sect : null;
}

/** A player's card picture from their shadow. */
export function shadowPortrait(shadow: ShadowPayload, data: GameData, champion: boolean): string {
  return portraitOf(
    { protagonist: shadow.protagonist, robeOf: robeOf(shadow, data), stigma: shadow.stigma, champion, purse: shadow.purse, city: shadow.city },
    data.artManifest,
  );
}

/** A made disciple's picture: its sect's (char/n_sect_<sect>.webp), else the hero's. */
export function npcPortrait(sect: string, protagonist: Protagonist, manifest: ArtManifest): string {
  const path = `char/n_sect_${sectKey(sect)}.webp`;
  return hasArt(manifest, path) ? path : `char/${protagonist}.webp`;
}

// ---------------------------------------------------------------------------
// Boards

/** One score a step writes: added to the board's score, or put in its place. */
export interface ScoreWrite {
  board: string;
  mode: "add" | "set";
  value: number;
}

const outlawScore = (state: GameState, m: { perStigma: number; perBetrayal: number }): number =>
  isOutlaw(state) ? state.stigma * m.perStigma + betrayals(state) * m.perBetrayal : 0;

/**
 * The scores one successful step writes, from its results only: opponents
 * beaten (defeats), pills brewed (brews), and on sleeping the night's
 * wealth and outlaw scores. Nothing is written for a score of 0 that was 0.
 */
export function stepScores(before: GameState, after: GameState, action: Action, events: readonly StepEvent[], data: GameData): ScoreWrite[] {
  const out: ScoreWrite[] = [];
  for (const board of arenaOf(data).boards) {
    const m = board.measure;
    switch (m.kind) {
      case "defeats": {
        let n = 0;
        for (const e of events) {
          if (e.type !== "foe_defeated") continue;
          const tier = findMonster(data, e.foe)?.tier;
          if (tier !== undefined) n += m.tiers[tier];
        }
        if (n > 0) out.push({ board: board.id, mode: "add", value: n });
        break;
      }
      case "brews": {
        let n = 0;
        for (const e of events) {
          if (e.type !== "brew_rolled" || !e.success || e.qty <= 0) continue;
          const price = findItem(data, e.product)?.price ?? 0;
          if (price >= m.minPrice) n += Math.floor(price / m.per) * e.qty;
        }
        if (n > 0) out.push({ board: board.id, mode: "add", value: n });
        break;
      }
      case "wealth":
        if (action.type === "sleep") out.push({ board: board.id, mode: "set", value: wealthOf(after, data) });
        break;
      case "outlaw": {
        if (action.type !== "sleep") break;
        const now = outlawScore(after, m);
        if (now > 0 || outlawScore(before, m) > 0) out.push({ board: board.id, mode: "set", value: now });
        break;
      }
      case "duelWins":
      case "ladder":
        break;
    }
  }
  return out;
}

/** The scores a won duel over another player's shadow writes. */
export function duelScores(data: GameData): ScoreWrite[] {
  return arenaOf(data)
    .boards.filter((b) => b.measure.kind === "duelWins")
    .map((b) => ({ board: b.id, mode: "add" as const, value: 1 }));
}

export const findBoard = (data: GameData, id: string): Board | undefined => arenaOf(data).boards.find((b) => b.id === id);
