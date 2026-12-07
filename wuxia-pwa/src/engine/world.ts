// ON-02: the world. Which city a player was born in, which sects that city
// has, which one the player belongs to, the working table of each sect, the
// words the story's placeholders stand for, and the draw of a birth city.
//
// Everything here reads world/*.json and the branch table of the sect yard
// (locations.json); no city, village, sect or place of a city is named in code
// (WORLD in rules.ts holds only the ids a save from before ON-02 is moved to).
//
// ON-02C: each city gives the places of the village its own name and
// pictures (cities.json `places`, `map`, `homeArt`); a place works the same
// everywhere. The hidden sect is seen only by a life that has met it
// (WORLD.hiddenFlag): until then it is in no list, its exam is refused as an
// unknown sect, and its face is "???" and nothing else.
//
// A sect's working table is the branch table with the sect's own changes laid
// over it. The home sect has none (exam factor 1, no signature, no price), so
// its table is the branch table itself and a game in the home city plays
// exactly as before ON-02.
import type { City, Empire, ExchangeOffer, GameData, Location, Sect, SectPrice, SectProfile, SectSignature, SectStanding, SectStat } from "../schema";
import { COMBAT, PLACE_WORDS, type PlaceWord, SECT, WORLD } from "./rules";
import type { GameState } from "./state";

// ---------------------------------------------------------------------------
// Lookups

export function findCity(data: GameData, id: string): City | undefined {
  return data.world.cities.find((c) => c.id === id);
}

export function findSectProfile(data: GameData, id: string): SectProfile | undefined {
  return data.world.sects.find((s) => s.id === id);
}

/** The sects of a city, in the order of world/sects.json (all of them, the hidden one too: the data's view). */
export function citySects(data: GameData, city: string): SectProfile[] {
  return data.world.sects.filter((s) => s.city === city);
}

/**
 * ON-02C: whether this life sees `profile`: every sect but the hidden one; the
 * hidden one once the life has met it (the flag), or belongs to it.
 */
export function sectSeen(state: GameState, profile: SectProfile): boolean {
  return profile.standing !== "hidden" || state.flags.includes(WORLD.hiddenFlag) || state.sect.id === profile.id || state.sect.past.some((p) => p.id === profile.id);
}

/**
 * ON-04: a sect that takes disciples from every birth city, once this life has
 * met it (the hidden sect). Every other sect takes its own city's only.
 */
export const takesEveryCity = (profile: SectProfile): boolean => profile.standing === "hidden";

/**
 * ON-02C: the sects this life may sit the exam of, in the order of world/sects.json:
 * those of its birth city it sees; ON-04: and a sect that takes every city, once met.
 */
export function citySectsFor(state: GameState, data: GameData): SectProfile[] {
  return data.world.sects.filter((p) => (p.city === state.city || takesEveryCity(p)) && sectSeen(state, p));
}

/** The player's birth (home) city; undefined when the data does not have it. ON-09: where they stand is `cityNow`. */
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

/**
 * The sect an exam is taken for: `asked`, or the city's branch sect; undefined
 * when it is not a sect of the player's city (ON-04: or one that takes every
 * city), or (ON-02C) one this life has not seen.
 */
export function examSectOf(state: GameState, data: GameData, asked: string | undefined): SectProfile | undefined {
  const id = asked ?? cityOf(state, data)?.branchSect;
  const profile = id === undefined ? undefined : findSectProfile(data, id);
  return profile && (profile.city === state.city || takesEveryCity(profile)) && sectSeen(state, profile) ? profile : undefined;
}

// ---------------------------------------------------------------------------
// ON-02C: what a sect shows

/**
 * A sect as a screen may show it to this life. A hidden sect not yet met
 * shows only "???" (WORLD.unknownName): no colours, no style, no crest, no
 * price. Once met it shows as any sect, but its exam is `opaque` (examView
 * gives no thresholds) and its intro is a hint.
 */
export interface SectFaceView {
  id: string;
  standing: SectStanding;
  /** false only for a hidden sect this life has not met. */
  known: boolean;
  /** The exam is told in hints only (the hidden sect). */
  opaque: boolean;
  name: string;
  city: string;
  robe: string | null;
  seat: string | null;
  colors: { main: string; trim: string } | null;
  stat: SectStat | null;
  style: string | null;
  intro: string | null;
  gate: string | null;
  emblem: string | null;
  price: SectPrice | null;
}

/** Whether the exam of `profile` is told in hints only. */
export const examOpaque = (profile: SectProfile): boolean => profile.standing === "hidden";

/** The face of sect `id` for this life; null when the data has no such sect. */
export function sectFaceView(state: GameState, data: GameData, id: string): SectFaceView | null {
  const p = findSectProfile(data, id);
  if (!p) return null;
  if (!sectSeen(state, p)) {
    return {
      id: p.id,
      standing: p.standing,
      known: false,
      opaque: true,
      name: WORLD.unknownName,
      city: p.city,
      robe: null,
      seat: null,
      colors: null,
      stat: null,
      style: null,
      intro: null,
      gate: null,
      emblem: null,
      price: null,
    };
  }
  return {
    id: p.id,
    standing: p.standing,
    known: true,
    opaque: examOpaque(p),
    name: p.name,
    city: p.city,
    robe: p.robe,
    seat: p.seat,
    colors: { ...p.colors },
    stat: p.stat,
    style: p.style,
    intro: p.intro,
    gate: p.art.gate,
    emblem: p.art.emblem,
    price: p.price,
  };
}

// ---------------------------------------------------------------------------
// ON-02C: how the places of the village look in a city

/**
 * One place of the village as the player's city shows it. `art` is the
 * city's picture; `fallbackArt` is the home city's picture of the same place,
 * for a screen to draw while the city's own is not drawn yet. For the house,
 * both are the pictures of the level asked for.
 */
export interface PlaceLook {
  /** locations.json id. */
  location: string;
  /** The city (world/cities.json id) this look is of. */
  city: string;
  name: string;
  art: string;
  fallbackArt: string;
  /** The city's own picture of the place from dusk on, or null. */
  nightArt: string | null;
  intro: string | null;
}

/** A city's village map and the home city's, to fall back on. */
export interface MapLook {
  art: string;
  fallbackArt: string;
}

/** The picture of the house at `level` in `city`; undefined when neither the city nor the place has one. */
function houseArt(city: City | undefined, location: Location, level: number): string | undefined {
  return city?.homeArt[level - 1] ?? location.levels?.find((l) => l.level === level)?.art;
}

/**
 * Place `location` as city `cityId` shows it; `homeLevel` picks the house's
 * picture. null when the data has no such place. A city without an entry for
 * the place shows the place's own name and picture.
 */
export function placeLook(data: GameData, cityId: string, location: string, homeLevel: number): PlaceLook | null {
  const place = data.locations.find((l) => l.id === location);
  if (!place) return null;
  const city = findCity(data, cityId);
  const home = findCity(data, WORLD.homeCity);
  const face = city?.places[location];
  const own = place.levels ? houseArt(city, place, homeLevel) : face?.art;
  const fallback = (place.levels ? houseArt(home, place, homeLevel) : home?.places[location]?.art) ?? place.art;
  return {
    location,
    city: cityId,
    name: face?.name ?? place.name,
    art: own ?? fallback,
    fallbackArt: fallback,
    nightArt: face?.nightArt ?? null,
    intro: face?.intro ?? null,
  };
}

/** Every place of the village as the city the player is in (ON-09) shows it, in the order of locations.json. */
export function placesFor(state: GameState, data: GameData): PlaceLook[] {
  return data.locations.flatMap((l) => {
    const look = placeLook(data, state.cityNow, l.id, state.homeLevel);
    return look ? [look] : [];
  });
}

/** The village map of city `cityId`; null when neither it nor the home city is in the data. */
export function mapLook(data: GameData, cityId: string): MapLook | null {
  const fallback = findCity(data, WORLD.homeCity)?.map;
  const art = findCity(data, cityId)?.map ?? fallback;
  return art === undefined ? null : { art, fallbackArt: fallback ?? art };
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

/** ON-03: the sect's own skills and gear, in the order they are sold (the token is given, never sold). */
export function signatureOffers(sig: SectSignature): ExchangeOffer[] {
  return [
    { skill: sig.attack, ...sig.offers.attack },
    { skill: sig.guard, ...sig.offers.guard },
    { item: sig.weapon, qty: 1, ...sig.offers.weapon },
    { item: sig.robe, qty: 1, ...sig.offers.robe },
  ];
}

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
    exchange: [...branch.exchange, ...signatureOffers(profile.signature)].map(offer),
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
 *   {square} {home} {inn} {market} {apothecary} {sectYard} {forest} {tomb}
 *                                (ON-02C) the places of the village, by the
 *                                names the birth city gives them (PLACE_WORDS)
 */
export interface WorldWords extends Record<PlaceWord, string> {
  empire: string;
  city: string;
  village: string;
  sect: string;
  sectSeat: string;
  sectRobe: string;
}

const PLACE_ENTRIES = Object.entries(PLACE_WORDS) as [string, PlaceWord][];

export const WORLD_PLACEHOLDERS: readonly (keyof WorldWords)[] = [
  "empire",
  "city",
  "village",
  "sect",
  "sectSeat",
  "sectRobe",
  ...PLACE_ENTRIES.map(([, word]) => word),
];

/**
 * The words of a city and one of its sects; null when the data lacks either.
 * A place the city gives no name to is called by its own (`locations`), or
 * left empty when that is not given either.
 */
export function wordsOf(
  empire: Empire,
  city: City | undefined,
  sect: SectProfile | undefined,
  locations: readonly Location[] = [],
): WorldWords | null {
  if (!city || !sect) return null;
  const places = Object.fromEntries(
    PLACE_ENTRIES.map(([location, word]) => [word, city.places[location]?.name ?? locations.find((l) => l.id === location)?.name ?? ""]),
  ) as Record<PlaceWord, string>;
  return { empire: empire.name, city: city.name, village: city.village, sect: sect.name, sectSeat: sect.seat, sectRobe: sect.robe, ...places };
}

/**
 * The words for this player: the city they stand in (ON-09: its name, village
 * and places, where the story happens), and their sect (the branch sect of
 * their home city before they join one).
 */
export function worldWords(state: GameState, data: GameData): WorldWords | null {
  const sectId = memberSectId(state, data) ?? cityOf(state, data)?.branchSect;
  return wordsOf(data.world.empire, findCity(data, state.cityNow), sectId === undefined ? undefined : findSectProfile(data, sectId), data.locations);
}

/** The words of the home city and its branch sect: a local game's, and the default where no state is at hand. */
export function homeWorldWords(data: GameData): WorldWords | null {
  const city = findCity(data, WORLD.homeCity);
  return wordsOf(data.world.empire, city, city ? findSectProfile(data, city.branchSect) : undefined, data.locations);
}

const PLACEHOLDER = new RegExp(`\\{(${WORLD_PLACEHOLDERS.join("|")})\\}`, "g");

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
