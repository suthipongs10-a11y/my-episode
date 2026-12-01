// Two small per-player conveniences. Neither is game state, so neither is in
// the save: the player's setting for reduced motion comes from the device, and
// "one tap uses the card" is remembered in the browser and works without it.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

/** Whether the device asks for less motion. Follows the setting while the page is open. */
export function useReducedMotion(): boolean {
  const read = () => {
    try {
      return typeof matchMedia === "function" && matchMedia(QUERY).matches;
    } catch {
      return false;
    }
  };
  const [reduced, setReduced] = useState(read);
  useEffect(() => {
    let list: MediaQueryList | null = null;
    try {
      list = typeof matchMedia === "function" ? matchMedia(QUERY) : null;
    } catch {
      list = null;
    }
    if (!list) return undefined;
    const on = () => setReduced(read());
    list.addEventListener("change", on);
    return () => list?.removeEventListener("change", on);
    // `read` only reads the media query.
  }, []);
  return reduced;
}

const ONE_TAP_KEY = "wuxia.oneTapCards";

function readOneTap(): boolean {
  try {
    return globalThis.localStorage?.getItem(ONE_TAP_KEY) === "1";
  } catch {
    return false;
  }
}

/** The "tap once to use" switch of the expanded card, remembered where the browser lets it be. */
export function useOneTap(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(readOneTap);
  const set = useCallback((value: boolean) => {
    setOn(value);
    try {
      globalThis.localStorage?.setItem(ONE_TAP_KEY, value ? "1" : "0");
    } catch {
      // Private window or blocked storage: the switch still works for this visit.
    }
  }, []);
  return [on, set];
}

// ---------------------------------------------------------------------------
// The first-time hints. "Seen" is remembered per device in the same place as the
// switch above, never in the save. When the browser lets nothing be stored the
// hint is told once per visit instead (kept in memory), so it neither nags on
// every fight nor breaks the game.

export type TipId = "fight" | "ultimate" | "defeat";

const TIP_KEY = (id: TipId) => `wuxia.tip.${id}`;
const TIP_IDS: readonly TipId[] = ["fight", "ultimate", "defeat"];

/** What this visit has been told, for when the storage is not available. */
const toldThisVisit = new Set<TipId>();
const tipListeners = new Set<() => void>();
let tipVersion = 0;

function readTip(id: TipId): boolean {
  if (toldThisVisit.has(id)) return true;
  try {
    return globalThis.localStorage?.getItem(TIP_KEY(id)) === "1";
  } catch {
    return false;
  }
}

/** Whether this hint has been shown and closed on this device. */
export function tipSeen(id: TipId): boolean {
  return readTip(id);
}

function bump() {
  tipVersion += 1;
  tipListeners.forEach((l) => l());
}

/** Remembers that the hint has been read. */
export function markTipSeen(id: TipId): void {
  toldThisVisit.add(id);
  try {
    globalThis.localStorage?.setItem(TIP_KEY(id), "1");
  } catch {
    // Blocked storage: the in-memory note above keeps it quiet for this visit.
  }
  bump();
}

/** Makes every hint come again, as on a new device. */
export function resetTips(): void {
  toldThisVisit.clear();
  for (const id of TIP_IDS) {
    try {
      globalThis.localStorage?.removeItem(TIP_KEY(id));
    } catch {
      // Nothing stored, nothing to remove.
    }
  }
  bump();
}

/** Re-renders when any hint is read or reset. */
export function useTipVersion(): number {
  return useSyncExternalStore(
    (cb) => {
      tipListeners.add(cb);
      return () => tipListeners.delete(cb);
    },
    () => tipVersion,
    () => 0,
  );
}
