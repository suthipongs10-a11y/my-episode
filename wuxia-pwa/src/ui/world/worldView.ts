// ON-02 part B: what the world's screens draw, as plain data. Every name,
// colour, picture and number comes from world/*.json through the engine's
// lookups; nothing here names a city or a sect.
import {
  type City,
  citySects,
  findCity,
  findSectProfile,
  type ExamView,
  type GameState,
  memberSectId,
  priceKind,
  type PriceKind,
  type SectProfile,
  type SectView,
  WORLD,
} from "../../engine";
import type { gameData } from "../../data";
import { isRegisteredArt } from "../components/Art";
import { priceText, WORLD_UI } from "../text/world";
import { CORE_STAT_NAME, RESOURCE_NAME } from "../text/thai";

type GameData = typeof gameData;

/** Whether a picture can be drawn; the real registry unless a test says otherwise. */
export type ArtExists = (path: string) => boolean;

/** `path` if it is registered, else `fallback` (the home city's or sect's picture): the game plays without the new art. */
export function artOrHome(path: string, fallback: string | undefined, exists: ArtExists = isRegisteredArt): string {
  return exists(path) || fallback === undefined ? path : fallback;
}

export interface PriceView {
  kind: PriceKind;
  text: string;
}

export interface SectFace {
  id: string;
  name: string;
  nine: boolean;
  /** ON-02C: where the sect stands: one of the nine, an outer sect, or the hidden one. */
  standing: SectProfile["standing"];
  /** The kind of sect, in words: one of the nine, an outer sect, or the hidden one. */
  kindLabel: string;
  robe: string;
  colors: { main: string; trim: string };
  stat: string;
  style: string;
  intro: string;
  seat: string;
  gate: string;
  emblem: string;
  price: PriceView | null;
}

export interface BirthView {
  city: string;
  village: string;
  art: string;
  intro: readonly string[];
}

const statName = (s: SectProfile["stat"]): string => (s === "fame" ? RESOURCE_NAME.fame : CORE_STAT_NAME[s]);

function homeSect(data: GameData): SectProfile | undefined {
  return findSectProfile(data, WORLD.homeSect);
}

function homeCity(data: GameData): City | undefined {
  return findCity(data, WORLD.homeCity);
}

export function priceView(profile: SectProfile): PriceView | null {
  return profile.price ? { kind: priceKind(profile.price), text: priceText(profile.price) } : null;
}

export function sectFace(data: GameData, id: string, exists: ArtExists = isRegisteredArt): SectFace | null {
  const p = findSectProfile(data, id);
  if (!p) return null;
  const home = homeSect(data);
  return {
    id: p.id,
    name: p.name,
    nine: p.standing === "nine",
    standing: p.standing,
    kindLabel: WORLD_UI[p.standing],
    robe: p.robe,
    colors: p.colors,
    stat: statName(p.stat),
    style: p.style,
    intro: p.intro,
    seat: p.seat,
    gate: artOrHome(p.art.gate, home?.art.gate, exists),
    emblem: artOrHome(p.art.emblem, home?.art.emblem, exists),
    price: priceView(p),
  };
}

/** The scene of the birth city; null when the data lacks the city. */
export function birthView(state: GameState, data: GameData, exists: ArtExists = isRegisteredArt): BirthView | null {
  const c = findCity(data, state.city);
  if (!c) return null;
  return { city: c.name, village: c.village, art: artOrHome(c.art, homeCity(data)?.art, exists), intro: c.intro };
}

/** The player's sect once they are a disciple (or sitting its exam); null for someone in none. */
export function memberFace(state: GameState, data: GameData, exists: ArtExists = isRegisteredArt): SectFace | null {
  if (state.sect.rank === "none" && state.sect.exam === null) return null;
  const id = memberSectId(state, data);
  return id === null ? null : sectFace(data, id, exists);
}

export interface SectCard {
  face: SectFace;
  exam: ExamView;
}

/** One card per sect of the player's city, in the order of the data. */
export function sectCards(view: SectView, data: GameData, exists: ArtExists = isRegisteredArt): SectCard[] {
  return view.examChoices.flatMap((exam) => {
    const face = sectFace(data, exam.sect, exists);
    return face ? [{ face, exam }] : [];
  });
}

/** The sects of a city, by data order (for tests and the cards' count). */
export function cityFaces(data: GameData, city: string): SectFace[] {
  return citySects(data, city).flatMap((p) => {
    const f = sectFace(data, p.id);
    return f ? [f] : [];
  });
}

/** What the status bar and the character page say of the player's place in the world. */
export function placeView(state: GameState, data: GameData): { city: string; village: string; sect: SectFace | null } | null {
  const c = findCity(data, state.city);
  if (!c) return null;
  return { city: c.name, village: c.village, sect: memberFace(state, data) };
}

/** A two-colour stripe for a sect's robe and trim, as a CSS value. */
export const robeStripe = (c: { main: string; trim: string }): string => `linear-gradient(90deg, ${c.main} 0 62%, ${c.trim} 62% 100%)`;
