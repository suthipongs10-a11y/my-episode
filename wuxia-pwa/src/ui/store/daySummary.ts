// What the new-day sheet says about the day that just ended. Pure; no React.
//
// The numbers are not counted by the screen while it plays. They are read back
// from the engine: the log is replayed up to the start of the day that ended,
// and the state then is compared with the state when the player went to sleep.
// So they stay right after a reload in the middle of a day, and they include
// every coin and every point of cultivated qi, whatever caused it.
import type { gameData } from "../../data";
import { type GameState, replay } from "../../engine";

export interface DaySummary {
  /** The day that has just begun. */
  day: number;
  /** Coins gained (negative: spent) over the day that ended. null when it could not be worked out. */
  coinsChange: number | null;
  /** Cultivated qi gained over the day that ended. */
  qiGained: number | null;
}

/** Actions that start a new day; the log is cut after the last of them. */
const DAY_STARTERS: readonly string[] = ["sleep", "tester_next_day"];

/** `before` is the state just before the action that began the new day, `after` the state just after. */
export function summarizeDay(before: GameState, after: GameState, data: typeof gameData): DaySummary {
  let cut = 0;
  for (let i = before.log.length - 1; i >= 0; i--) {
    if (DAY_STARTERS.includes(before.log[i]?.type ?? "")) {
      cut = i + 1;
      break;
    }
  }
  const start = replay(data, before.origin, before.log.slice(0, cut));
  if (!start.ok) return { day: after.day, coinsChange: null, qiGained: null };
  return {
    day: after.day,
    coinsChange: before.coins - start.state.coins,
    qiGained: before.cultivatedQi - start.state.cultivatedQi,
  };
}
