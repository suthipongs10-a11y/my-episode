import { useStore } from "zustand";
import { gameStore } from "./instance";
import type { GameStoreState } from "./gameStore";

/** Reads one piece of the store. Pick a field; do not return a fresh object from the selector. */
export function useGame<T>(selector: (s: GameStoreState) => T): T {
  return useStore(gameStore, selector);
}

export const gameActions = () => gameStore.getState();
