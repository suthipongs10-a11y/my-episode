// Calls `run` now and then every `seconds`, but never while the page is hidden:
// a tab nobody is looking at asks nothing of the server (ON-04). When the page
// comes back into view it asks once at once. A new `run` each render is fine.
import { useEffect, useRef } from "react";

/** The part of `document` polling reads; a test hands its own. */
export interface PageLike {
  visibilityState: string;
  addEventListener(type: "visibilitychange", fn: () => void): void;
  removeEventListener(type: "visibilitychange", fn: () => void): void;
}

/** Starts polling; returns the function that stops it. */
export function startPolling(run: () => void, seconds: number, page: PageLike | undefined = typeof document === "undefined" ? undefined : document): () => void {
  const tick = () => {
    if (page === undefined || page.visibilityState !== "hidden") run();
  };
  tick();
  const timer = setInterval(tick, Math.max(1, seconds) * 1000);
  page?.addEventListener("visibilitychange", tick);
  return () => {
    clearInterval(timer);
    page?.removeEventListener("visibilitychange", tick);
  };
}

export function usePolling(run: () => void, seconds: number, enabled: boolean): void {
  const ref = useRef(run);
  ref.current = run;
  useEffect(() => {
    if (!enabled) return;
    return startPolling(() => ref.current(), seconds);
  }, [seconds, enabled]);
}
