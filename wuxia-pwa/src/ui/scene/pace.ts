// How long a told scene lasts, and the player's choice of how fast (P4-07).
// Pure except for the one browser setting it reads and writes. Never part of the
// save: like the other per-device preferences (battle/prefs.ts) it lives in the
// browser, and the game works without it.
import { useCallback, useSyncExternalStore } from "react";

/** full: the whole scene. fast: a short one. off: no scene at all. */
export type SceneSpeed = "full" | "fast" | "off";
export const SCENE_SPEEDS: readonly SceneSpeed[] = ["full", "fast", "off"];

/** Every duration the scenes use, in milliseconds. No scene is ever longer than `limit`. */
export const SCENE_MS = {
  full: 5000,
  /** Sleeping is the one scene that may run longer. */
  sleep: 6000,
  /** Walking somewhere takes no slot and is done most often: its scene is brief. */
  travel: 2500,
  fast: 2000,
  /** With "reduce motion" on: no effects and a short bar. */
  reducedFull: 1200,
  reducedFast: 800,
  limit: 10_000,
} as const;

export type SceneLength = "normal" | "long" | "short";

/** How long a scene runs. 0 means no scene. */
export function sceneMs(length: SceneLength, speed: SceneSpeed, reduced: boolean): number {
  if (speed === "off") return 0;
  if (reduced) return speed === "fast" ? SCENE_MS.reducedFast : SCENE_MS.reducedFull;
  if (speed === "fast") return SCENE_MS.fast;
  if (length === "short") return SCENE_MS.travel;
  return length === "long" ? SCENE_MS.sleep : SCENE_MS.full;
}

/**
 * Splits `total` over `count` steps: the same share for each, a little more for
 * the last so the final line can be read. The parts add up to `total`.
 */
export function splitMs(total: number, count: number): number[] {
  if (count <= 0) return [];
  const weights = Array.from({ length: count }, (_, i) => (i === count - 1 ? 1.2 : 1));
  const sum = weights.reduce((a, b) => a + b, 0);
  const parts = weights.map((w) => Math.round((total * w) / sum));
  // Rounding must not move the end: whatever is left goes to the last step.
  parts[count - 1] = Math.max(0, (parts[count - 1] ?? 0) + (total - parts.reduce((a, b) => a + b, 0)));
  return parts;
}

/**
 * The beats a screen already had (the furnace, the breakthrough, the exam), made
 * to run as long as a scene does: the same proportions, scaled so they add up to
 * what the scene of that speed takes. With "off" or reduced motion the screen
 * shows its result at once, as it always did for reduced motion.
 */
export function fitDelays(delays: readonly number[], speed: SceneSpeed, reduced: boolean): { delays: number[]; instant: boolean } {
  if (speed === "off" || reduced) return { delays: [...delays], instant: true };
  const sum = delays.reduce((a, b) => a + b, 0);
  if (sum <= 0) return { delays: [...delays], instant: false };
  const target = speed === "fast" ? SCENE_MS.fast : SCENE_MS.full;
  return { delays: delays.map((d) => Math.max(60, Math.round((d * target) / sum))), instant: false };
}

// ---------------------------------------------------------------------------
// The setting

const KEY = "wuxia.sceneSpeed";

let memory: SceneSpeed | null = null;
const listeners = new Set<() => void>();

function isSpeed(v: unknown): v is SceneSpeed {
  return v === "full" || v === "fast" || v === "off";
}

/** The saved choice, "full" when nothing is saved or the browser lets nothing be read. */
export function readSceneSpeed(): SceneSpeed {
  if (memory) return memory;
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    return isSpeed(v) ? v : "full";
  } catch {
    return "full";
  }
}

export function writeSceneSpeed(speed: SceneSpeed): void {
  memory = speed;
  try {
    globalThis.localStorage?.setItem(KEY, speed);
  } catch {
    // Blocked storage: the choice still holds for this visit.
  }
  listeners.forEach((l) => l());
}

/** The player's scene speed, and a way to change it. Follows a change made anywhere on the page. */
export function useSceneSpeed(): [SceneSpeed, (speed: SceneSpeed) => void] {
  const speed = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    readSceneSpeed,
    () => "full" as SceneSpeed,
  );
  const set = useCallback((s: SceneSpeed) => writeSceneSpeed(s), []);
  return [speed, set];
}
