// Plays a told scene as a row of steps on a timer (P3-03). The scene is already
// decided by the engine; this only paces how it is shown.
//
//   - `delays[i]` is how long step i stays before step i + 1 comes.
//   - `stage` counts the steps reached; `stage === delays.length` is the end.
//   - skip() goes to the end at once; reduced motion starts at the end, so no
//     waiting beat is ever drawn.
import { useCallback, useEffect, useRef, useState } from "react";

export interface Reveal {
  stage: number;
  /** The last stage: everything is shown. */
  done: boolean;
  skip: () => void;
}

export function useReveal(key: string | number, delays: readonly number[], reduced: boolean): Reveal {
  const last = delays.length;
  const [stage, setStage] = useState(reduced ? last : 0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const delaysRef = useRef(delays);
  delaysRef.current = delays;

  useEffect(() => {
    const total = delaysRef.current.length;
    if (reduced) {
      setStage(total);
      return undefined;
    }
    setStage(0);
    let i = 0;
    const next = () => {
      if (i >= total) return;
      timer.current = setTimeout(() => {
        i += 1;
        setStage(i);
        next();
      }, delaysRef.current[i] ?? 0);
    };
    next();
    return () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [key, reduced]);

  const skip = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setStage(delaysRef.current.length);
  }, []);

  return { stage, done: stage >= last, skip };
}
