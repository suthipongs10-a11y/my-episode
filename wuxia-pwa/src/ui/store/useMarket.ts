import { useStore } from "zustand";
import type { MarketState } from "./market";
import { marketStore } from "./instance";

/** Reads one piece of the market store. Pick a field; do not return a fresh object from the selector. */
export function useMarket<T>(selector: (s: MarketState) => T): T {
  return useStore(marketStore, selector);
}

export const marketActions = () => marketStore.getState();
