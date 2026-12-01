// Plays one fight command's beats on a timer. The engine has already answered;
// this only decides what the screen shows while the player looks.
//
//   - It starts the moment the store records a command (`step`), before the
//     first frame is drawn, so the end of the command is never seen early.
//   - Each beat applies its events to a `Shown`, adds its cues, and waits.
//   - Skipping (a tap anywhere) applies every remaining event at once and ends.
//   - When it ends it tells the store, which clears `step`; the screen then
//     draws the engine's own view again.
//   - Reduced motion keeps the numbers, the words, the bars and the log, and
//     drops every picture, shake and flash.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type FightView, fightView } from "../../engine";
import type { gameData } from "../../data";
import type { StepRecord } from "../store/gameStore";
import { applyEvent, type Shown, shownFromView } from "./shown";
import { type Beat, buildLog, type Cue, type LogEntry, type PlanEnv, planBeats } from "./timeline";

export interface ActiveCue {
  id: number;
  cue: Cue;
}

export interface Playback {
  /** A command is being played: the screen is busy and a tap skips. */
  playing: boolean;
  /** The screen's numbers right now; null when nothing is playing. */
  shown: Shown | null;
  /** The fight screen of the state before the command (what the cards and buttons show while it plays). */
  before: FightView | null;
  /** The last thing shown when a playback ended, kept for a fight that is over and has no view. */
  held: Shown | null;
  cues: ActiveCue[];
  /** The command's log sentences revealed so far. */
  entries: LogEntry[];
  skip: () => void;
}

interface Run {
  seq: number;
  shown: Shown;
  cues: ActiveCue[];
  revealed: number;
}

const REDUCED_BEAT_MS = 320;

export function usePlayback(opts: {
  step: StepRecord | null;
  /** The engine's view now (the end of the command); null when the fight is over. */
  after: FightView | null;
  data: typeof gameData;
  env: (before: FightView | null) => PlanEnv;
  reduced: boolean;
  onDone: (seq: number) => void;
}): Playback {
  const { step, after, data, env, reduced, onDone } = opts;
  const seq = step?.seq ?? 0;

  const prepared = useMemo(() => {
    if (!step) return null;
    const before = fightView(step.before, data);
    const plan = planBeats(step.events, env(before));
    const beats: Beat[] = reduced
      ? plan.beats.map((b) => {
          const keep = b.cues.filter((c) => c.kind === "number" || c.kind === "word");
          return { ...b, cues: keep, ms: keep.length > 0 ? REDUCED_BEAT_MS : 0 };
        })
      : plan.beats;
    return { before, beats, entries: plan.entries };
  }, [seq, reduced]);

  const [run, setRun] = useState<Run | null>(null);
  const [held, setHeld] = useState<Shown | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef<{ seq: number; index: number; shown: Shown; id: number; revealed: number } | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const afterRef = useRef(after);
  afterRef.current = after;

  const finish = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const l = live.current;
    live.current = null;
    if (l) {
      setHeld(l.shown);
      setRun(null);
      doneRef.current(l.seq);
    }
  }, []);

  useLayoutEffect(() => {
    if (!step || !prepared) return undefined;
    const beats = prepared.beats;
    const start: Shown = prepared.before ? shownFromView(prepared.before) : (afterRef.current ? shownFromView(afterRef.current) : blank());
    live.current = { seq: step.seq, index: 0, shown: start, id: 0, revealed: 0 };
    setHeld(null);
    setRun({ seq: step.seq, shown: start, cues: [], revealed: 0 });

    const runBeat = () => {
      const l = live.current;
      if (!l || l.seq !== step.seq) return;
      const beat = beats[l.index];
      if (!beat) {
        finish();
        return;
      }
      let shown = l.shown;
      for (const e of beat.apply) shown = applyEvent(shown, e, afterRef.current);
      const added: ActiveCue[] = beat.cues.map((cue) => ({ id: ++l.id, cue }));
      l.shown = shown;
      l.revealed = Math.max(l.revealed, beat.revealed);
      l.index += 1;
      setRun((r) =>
        r && r.seq === step.seq
          ? { seq: r.seq, shown, cues: [...r.cues, ...added].slice(-40), revealed: Math.max(r.revealed, beat.revealed) }
          : r,
      );
      if (beat.ms <= 0) runBeat();
      else timer.current = setTimeout(runBeat, beat.ms);
    };
    runBeat();
    return () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      // A new command, or the screen going away: this run is over without telling anyone.
      if (live.current?.seq === step.seq) live.current = null;
    };
  }, [seq]);

  const skip = useCallback(() => {
    const l = live.current;
    if (!l || !prepared) return;
    let shown = l.shown;
    for (let i = l.index; i < prepared.beats.length; i++) {
      for (const e of prepared.beats[i]?.apply ?? []) shown = applyEvent(shown, e, afterRef.current);
    }
    l.shown = shown;
    finish();
  }, [finish, prepared]);

  const active = step !== null && prepared !== null;
  const mine = run && run.seq === seq ? run : null;
  const shown = active
    ? (mine?.shown ?? (prepared.before ? shownFromView(prepared.before) : afterRef.current ? shownFromView(afterRef.current) : null))
    : null;
  const revealed = mine?.revealed ?? 0;

  return {
    playing: active,
    shown,
    before: active ? prepared.before : null,
    held,
    cues: active ? (mine?.cues ?? []) : [],
    entries: active ? prepared.entries.slice(0, revealed) : [],
    skip,
  };
}

function blank(): Shown {
  return {
    round: 1,
    player: { hp: 0, castingQi: 0, statuses: [], mods: [], down: false },
    foe: { hp: null, hpPercent: 100, statuses: [], mods: [], phase: 1, charging: null, gone: false, replaced: false },
  };
}

/** The log sentences of everything that happened in a fight so far. */
export function logOf(events: Parameters<typeof buildLog>[0], env: PlanEnv): LogEntry[] {
  return buildLog(events, env).entries;
}
