// The store the app runs on: the real data, the real save slot, a random seed.
import { gameData } from "../../data";
import { createSaveStore } from "../../platform/saveStore";
import { readDevMode } from "../dev";
import { createGameStore } from "./gameStore";

/** A seed for a new game. Made here, in the screens, never in the engine. */
function randomSeed(): number {
  try {
    return globalThis.crypto.getRandomValues(new Uint32Array(1))[0] ?? Date.now();
  } catch {
    return Date.now() >>> 0;
  }
}

export const data = gameData;
export const gameStore = createGameStore({ data, saves: createSaveStore(), newSeed: randomSeed, dev: readDevMode() });
