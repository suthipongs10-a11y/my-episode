// ON-02: the world. Which city a player was born in, which sects that city
// has, which one the player belongs to, the working table of each sect, the
// words the story's placeholders stand for, and the draw of a birth city.
//
// Everything here reads world/*.json and the branch table of the sect yard
// (locations.json); no city, village or sect is named in code (WORLD in
// rules.ts holds only the ids a save from before ON-02 is moved to).
//
// A sect's working table is the branch table with the sect's own changes laid
// over it. The home sect has none (exam factor 1, no signature, no price), so
// its table is the branch table itself and a game in the home city plays
// exactly as before ON-02.
import type { City, Empire, ExchangeOffer, GameData, Location, Sect, SectPrice, SectProfile } from "../schema";
import { COMBAT, SECT, WORLD } from "./rules";
import type { GameState } from "./state";

// ---------------------------------------------------------------------------
// Lookups

export function findCity(data: GameData, id: string): City | undefined {
  return data.world.cities.find((c) => c.id === id);
}

export function findSectProfile(data: GameData, id: string): SectProfile | undefined {
  return data.world.sects.find((s) => s.id === id);
}

/** The sects of a city, in the order of world/sects.json. */
export function citySects(data: GameData, city: string): SectProfile[] {
  return data.world.sects.filter((s) => s.city === city);
}

/** The player's birth city; undefined when the data does not have it. */
export function cityOf(state: GameState, data: GameData): City | undefined {
  return findCity(data, state.city);
}

/**
 * The sect the player belongs to, or whose exam is on: `sect.id`, else (a
 * disciple made by hand, before the id existed) the branch sect of the city.
 * null for someone who is neither.
 */
export function memberSectId(state: GameState, data: GameData): string | null {
  if (state.sect.id !== null) return state.sect.id;
  if (state.sect.rank === "none" && state.sect.exam === null) return null;
  return cityOf(state, data)?.branchSect ?? null;
}

/** The sect an exam is taken for: `asked`, or the city's branch sect; undefined when it is not a sect of the player's city. */
export function examSectOf(state: GameState, data: GameData, asked: string | undefined): SectProfile | undefined {
  const id = asked ?? cityOf(state, data)?.branchSect;
  const profile = id === undefined ? undefined : findSectProfile(data, id);
  return profile && profile.city === state.city ? profile : undefined;
}

// ---------------------------------------------------------------------------
// Prices

/** The kind of a price: the one key it carries. */
export type PriceKind = SectPrice extends infer P ? (P extends unknown ? keyof P : never) : never;

export function priceKind(price: SectPrice): PriceKind {
  return Object.keys(price)[0] as PriceKind;
}

/** Coins the exam of `profile` costs (0 when it has no fee). */
export function examFee(profile: SectProfile): number {
  return profile.price !== null && "examFee" in profile.price ? profile.price.examFee.coins : 0;
}

/** Whole days without duty before a disciple of `profile` loses points. */
export function neglectDaysOf(profile: SectProfile | undefined): number {
  return profile?.price && "strictDuty" in profile.price ? profile.price.strictDuty.neglectDays : SECT.neglectDays;
}

/** Hp one training-room session costs a disciple of `profile` with `maxHp` (0 when it costs none). */
export function trainingHpCost(profile: SectProfile | undefined, maxHp: number): number {
  if (!profile?.price || !("trainingToll" in profile.price)) return 0;
  return Math.floor((maxHp * profile.price.trainingToll.hpPercent) / COMBAT.percent);
}

// ---------------------------------------------------------------------------
// The working table

/** The place that keeps the branch table (the sect yard), and the table; null when the data has none. */
export function branchOf(data: GameData): { place: Location; sect: Sect } | null {
  const place = data.locations.find((l) => l.sect !== undefined);
  return place?.sect ? { place, sect: place.sect } : null;
}

const scaled = (n: number, factor: number): number => Math.max(1, Math.ceil(n * factor));

/** The table a sect works by: the branch table with the sect's exam factor, signature and price laid over it. */
export function sectTable(branch: Sect, profile: SectProfile): Sect {
  const price = profile.price;
  const markup = price !== null && "exchangeMarkup" in price ? price.exchangeMarkup.percent : 0;
  const toll = price !== null && "breakthroughToll" in price ? price.breakthroughToll.percent : 0;
  const offer = (o: ExchangeOffer): ExchangeOffer =>
    markup === 0 ? o : { ...o, cost: Math.ceil((o.cost * (COMBAT.percent + markup)) / COMBAT.percent) };
  const factor = profile.examFactor;
  return {
    ...branch,
    exam: {
      ...branch.exam,
      qi: { cultivatedQi: scaled(branch.exam.qi.cultivatedQi, factor) },
      wit: { ...branch.exam.wit, dc: scaled(branch.exam.wit.dc, factor) },
    },
    exchange: [...branch.exchange, ...(profile.signature ? [profile.signature] : [])].map(offer),
    breakthrough: { ...branch.breakthrough, percent: Math.max(0, branch.breakthrough.percent - toll) },
  };
}

// ---------------------------------------------------------------------------
// Words for the story's placeholders

/**
 * What the placeholders in the data's text stand for:
 *   {empire} {city} {village}   the empire, the birth city and its village
 *   {sect} {sectSeat} {sectRobe} the player's sect (before joining one: the
 *                                city's branch sect), its seat and its robe
 */
export interface WorldWords {
  empire: string;
  city: string;
  village: string;
  sect: string;
  sectSeat: string;
  sectRobe: string;
}

export const WORLD_PLACEHOLDERS: readonly (keyof WorldWords)[] = ["empire", "city", "village", "sect", "sectSeat", "sectRobe"];

/** The words of a city and one of its sects; null when the data lacks either. */
export function wordsOf(empire: Empire, city: City | undefined, sect: SectProfile | undefined): WorldWords | null {
  if (!city || !sect) return null;
  return { empire: empire.name, city: city.name, village: city.village, sect: sect.name, sectSeat: sect.seat, sectRobe: sect.robe };
}

/** The words for this player: their city, and their sect (the branch sect before they join one). */
export function worldWords(state: GameState, data: GameData): WorldWords | null {
  const city = cityOf(state, data);
  const sectId = memberSectId(state, data) ?? city?.branchSect;
  return wordsOf(data.world.empire, city, sectId === undefined ? undefined : findSectProfile(data, sectId));
}

/** The words of the home city and its branch sect: a local game's, and the default where no state is at hand. */
export function homeWorldWords(data: GameData): WorldWords | null {
  const city = findCity(data, WORLD.homeCity);
  return wordsOf(data.world.empire, city, city ? findSectProfile(data, city.branchSect) : undefined);
}

const PLACEHOLDER = /\{(empire|city|village|sect|sectSeat|sectRobe)\}/g;

/** `text` with every placeholder replaced by its word; unchanged without words. */
export function fillWorld(text: string, words: WorldWords | null): string {
  if (words === null || !text.includes("{")) return text;
  return text.replace(PLACEHOLDER, (_m, key: keyof WorldWords) => words[key]);
}

// ---------------------------------------------------------------------------
// The birth city

/** Each city's weight for a newcomer: 1 / (players + smoothing). */
export function birthWeights(data: GameData, players: Readonly<Record<string, number>>): { city: string; weight: number }[] {
  const smoothing = data.world.empire.birth.smoothing;
  return data.world.cities.map((c) => ({ city: c.id, weight: 1 / (Math.max(0, players[c.id] ?? 0) + smoothing) }));
}

const UINT32_RANGE = 0x100000000;

/**
 * The birth city for a roll: `roll` is a uniform uint32 the server draws
 * (never the client). Cities with fewer players are likelier. Deterministic:
 * the same counts and roll give the same city.
 */
export function drawBirthCity(data: GameData, players: Readonly<Record<string, number>>, roll: number): string {
  const weights = birthWeights(data, players);
  const total = weights.reduce((n, w) => n + w.weight, 0);
  let target = ((roll >>> 0) / UINT32_RANGE) * total;
  for (const w of weights) {
    if (target < w.weight) return w.city;
    target -= w.weight;
  }
  return weights[weights.length - 1]?.city ?? "";
}
