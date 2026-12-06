// ON-08: which city a monster of the bestiary is hunted in, read from its habitats.
import { data } from "../store/instance";

/** The section of monsters that live in no city in particular. */
export const GENERAL_SECTION = "general";

/** The cities a monster is hunted in; empty for one that belongs to none (events, tombs, every city alike). */
export function citiesOf(id: string): string[] {
  const m = data.monsters.find((x) => x.id === id);
  return m ? [...new Set(m.habitats.flatMap((h) => (h.city === undefined ? [] : [h.city])))] : [];
}
