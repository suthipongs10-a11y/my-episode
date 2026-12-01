// The last moments of a fight, after its final command has been played: a win
// holds still for a breath and then a seal of victory is struck onto the stage
// before the sheet comes up; a defeat darkens the screen slowly before the
// picture of being carried home. All of it is a tap away from being over.
// Nothing here changes the game: the store already holds the end of the fight.
import { useCallback, useEffect, useState } from "react";
import type { ReportKind } from "../store/fightReport";

/** The quiet breath after the last blow, before the seal lands. */
export const WIN_PAUSE_MS = 400;
/** How long the seal is on the stage alone before the sheet slides up. */
export const WIN_STAMP_MS = 900;
/** The screen darkening after a defeat. */
export const LOSS_DARK_MS = 1400;
/** In reduced motion the seal is simply there for this long. */
export const WIN_STAMP_STILL_MS = 700;

export type FinalePhase = "none" | "wait" | "stamp" | "dark" | "done";

export interface Finale {
  phase: FinalePhase;
  /** Goes straight to the sheet. */
  skip: () => void;
}

/**
 * `kind` is how the fight ended (null while it goes on or when no sheet is
 * waiting); `busy` is a command still being played. The finale starts when the
 * last command has been played (or skipped) and ends with phase "done".
 */
export function useFinale(kind: ReportKind | null, busy: boolean, reduced: boolean): Finale {
  const [phase, setPhase] = useState<FinalePhase>("none");

  useEffect(() => {
    if (kind === null) {
      setPhase("none");
      return undefined;
    }
    if (busy) return undefined;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const at = (ms: number, next: FinalePhase) => timers.push(setTimeout(() => setPhase(next), ms));
    if (kind === "won") {
      if (reduced) {
        setPhase("stamp");
        at(WIN_STAMP_STILL_MS, "done");
      } else {
        setPhase("wait");
        at(WIN_PAUSE_MS, "stamp");
        at(WIN_PAUSE_MS + WIN_STAMP_MS, "done");
      }
    } else if (kind === "lost") {
      if (reduced) setPhase("done");
      else {
        setPhase("dark");
        at(LOSS_DARK_MS, "done");
      }
    } else {
      setPhase("done");
    }
    return () => timers.forEach(clearTimeout);
  }, [kind, busy, reduced]);

  const skip = useCallback(() => setPhase("done"), []);
  return { phase, skip };
}
