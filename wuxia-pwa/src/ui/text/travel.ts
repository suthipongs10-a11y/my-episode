// ON-09: the words of travel between the cities. Every line is the data's
// (world/empire.json `travel.words`); this file only fills its %placeholders%.
import type { gameData } from "../../data";

type Data = typeof gameData;
/** A key of the data's travel words. */
export type TravelWord = keyof Data["world"]["empire"]["travel"]["words"];

/** A city's name from the data; empty when it has none. */
export const cityNameOf = (data: Data, id: string): string => data.world.cities.find((c) => c.id === id)?.name ?? "";

/** The travel line `key` with its %name% placeholders filled. */
export function travelText(data: Data, key: TravelWord, fill: Readonly<Record<string, string | number>> = {}): string {
  return data.world.empire.travel.words[key].replace(/%(\w+)%/g, (m, name: string) => (Object.hasOwn(fill, name) ? String(fill[name]) : m));
}

/** The line a city says when the player arrives in it: the first line of its intro. */
export const arrivalLine = (data: Data, city: string): string => data.world.cities.find((c) => c.id === city)?.intro[0] ?? "";
