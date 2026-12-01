// Two small per-player conveniences. Neither is game state, so neither is in
// the save: the player's setting for reduced motion comes from the device, and
// "one tap uses the card" is remembered in the browser and works without it.
import { useCallback, useEffect, useState } from "react";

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
