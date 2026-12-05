import { useStore } from "zustand";
import type { ArenaState } from "./arena";
import { arenaStore } from "./instance";

/** Reads one piece of the arena store. Pick a field; do not return a fresh object from the selector. */
export function useArena<T>(selector: (s: ArenaState) => T): T {
  return useStore(arenaStore, selector);
}

export const arenaActions = () => arenaStore.getState();
