// ON-09: between the cities. The roads are data (world/empire.json `travel`):
// every two cities have one road, the same both ways, with its days and its
// coins. Nothing here names a city, a road or a price.
//
//   home and here   `city` is the home city (birth), `cityNow` the city the
//                   player stands in; only a journey changes `cityNow`
//   journey         from the village square, coins paid on leaving, each day
//                   on the road a day like any other (handlers/journey.ts)
//   away from home  the house is not there (not_home_city): the inn is the bed,
//                   for its price. The sect yard there is open to disciples of
//                   that city's sects only (not_your_sect).
//   no pump         a shop's prices are the same in every city (shops are
//                   kept by the place, never by the city), so a road can
//                   only cost coins, never make them.
import type { City, GameData, Travel, TravelRoute } from "../schema";
import { findLocation } from "./derived";
import type { Reason } from "./results";
import { DAY_SLOTS, HOME } from "./rules";
import type { GameState } from "./state";
import { findCity, findSectProfile, memberSectId } from "./world";

/** The travel rules of the data. */
export const travelOf = (data: GameData): Travel => data.world.empire.travel;

/** The road between two cities, either way; undefined for none (or a city to itself). */
export function routeBetween(data: GameData, a: string, b: string): TravelRoute | undefined {
  if (a === b) return undefined;
  return travelOf(data).routes.find((r) => (r.between[0] === a && r.between[1] === b) || (r.between[0] === b && r.between[1] === a));
}

/** Whether the player is away from their home city. */
export const awayFromHome = (state: Pick<GameState, "city" | "cityNow">): boolean => state.cityNow !== state.city;

/** The city the player stands in. */
export const cityHere = (state: GameState, data: GameData): City | undefined => findCity(data, state.cityNow);

/** Why the player cannot set out for `to` now, or null. step() has already refused a fight or a waiting event. */
export function journeyRefusal(state: GameState, data: GameData, to: string): Reason | null {
  const travel = travelOf(data);
  if (state.location !== travel.from) return { code: "wrong_location", need: travel.from };
  if (!findCity(data, to)) return { code: "unknown_city", city: to };
  if (to === state.cityNow) return { code: "same_city", city: to };
  const road = routeBetween(data, state.cityNow, to);
  if (!road) return { code: "unknown_city", city: to };
  if (state.sect.exam !== null || state.sect.tournament !== null) return { code: "busy" };
  if (state.coins < road.coins) return { code: "no_coins", need: road.coins, have: state.coins };
  return null;
}

/**
 * What a night at the inn takes: its price, or everything the player has when
 * the day is over and they cannot pay it (a player stranded far from home
 * is never left with no bed and no way on).
 */
export function innPrice(state: GameState, data: GameData): number {
  return Math.min(state.coins, travelOf(data).inn.coins);
}

/** Why the player cannot take a bed at the inn now, or null. */
export function innRestRefusal(state: GameState, data: GameData): Reason | null {
  const inn = travelOf(data).inn;
  if (state.location !== inn.place) return { code: "wrong_location", need: inn.place };
  const stranded = state.slot >= DAY_SLOTS.length;
  if (state.coins < inn.coins && !stranded) return { code: "no_coins", need: inn.coins, have: state.coins };
  return null;
}

/** The sect the player is a disciple of now (rank above "none"), or null. */
const discipleOf = (state: GameState, data: GameData): string | null => (state.sect.rank === "none" ? null : memberSectId(state, data));

/**
 * Why walking to place `to` of the village is refused for being away from
 * home, or null. Away from home: the house is not the player's (not_home_city),
 * and a sect yard is open only to a disciple of a sect of the city they are
 * in (not_your_sect). At home nothing changes.
 */
export function awayRefusal(state: GameState, data: GameData, to: string): Reason | null {
  if (!awayFromHome(state)) return null;
  if (to === HOME) return { code: "not_home_city", city: state.city };
  if (findLocation(data, to)?.sect !== undefined) {
    const sect = discipleOf(state, data);
    const sectCity = sect === null ? undefined : findSectProfile(data, sect)?.city;
    if (sectCity !== state.cityNow) return { code: "not_your_sect", city: state.cityNow };
  }
  return null;
}

/** Where a defeat carries the player: the house at home; the inn away from it. */
export const carriedTo = (state: GameState, data: GameData): string => (awayFromHome(state) ? travelOf(data).inn.place : HOME);
