// The store the app runs on: the real data, the real save slot, a random seed.
import { gameData } from "../../data";
import { createSaveStore } from "../../platform/saveStore";
import { readDevMode } from "../dev";
import { createGameStore } from "./gameStore";
import { trackWorld } from "../world/places";
import { createHttpApi } from "./online";

/** A seed for a new game. Made here, in the screens, never in the engine. */
function randomSeed(): number {
  try {
    return globalThis.crypto.getRandomValues(new Uint32Array(1))[0] ?? Date.now();
  } catch {
    return Date.now() >>> 0;
  }
}

/**
 * The test events of tests/fixtures/events/ (P3-01), added only on the dev
 * server opened with ?dev=1, so the tester can call them from the panel while
 * the game's own src/data/events/ has none. import.meta.env.DEV is false in a
 * build, so the files are never part of one.
 */
type GameEvent = (typeof gameData.events)[number];
const testEvents: GameEvent[] =
  import.meta.env.DEV && readDevMode()
    ? Object.values(
        import.meta.glob<GameEvent[]>("../../../tests/fixtures/events/*.json", { eager: true, import: "default" }),
      ).flat()
    : [];

export const data = testEvents.length === 0 ? gameData : { ...gameData, events: [...gameData.events, ...testEvents] };
export const gameStore = createGameStore({ data, saves: createSaveStore(), newSeed: randomSeed, dev: readDevMode(), online: createHttpApi() });

// Keep the place words of the life on screen where the text layer can read them.
gameStore.subscribe((s) => trackWorld(s.game, data));
