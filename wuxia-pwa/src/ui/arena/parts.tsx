// Small pieces the arena screens share: a portrait, a board row, a load state.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ArenaProblem, BoardEntryView, Reply } from "../../platform/arenaApi";
import { Art } from "../components/Art";
import { data } from "../store/instance";
import { ARENA_COMMON as C, HALL_UI, LADDER_UI, PROBLEM_TEXT } from "../text/arena";
import { realmName, sectName } from "./names";
import "../styles/arena.css";

/** A player's picture. A missing file falls back to the art placeholder (<Art> does it). */
export function Portrait({ path, name, size = "row" }: { path: string; name: string; size?: "row" | "card" }) {
  return <Art path={path} alt={C.portraitOf(name)} className={`arena-portrait is-${size}`} />;
}

export type Load<T> = { state: "loading" } | { state: "ready"; value: T } | { state: "error"; problem: ArenaProblem };

/**
 * Runs one request when `key` changes and again on `reload`. The answer of a
 * request that was left behind (the key changed meanwhile) is dropped.
 */
export function useLoad<T>(key: string, run: () => Promise<Reply<T>>): { load: Load<T>; reload: () => void } {
  const [load, setLoad] = useState<Load<T>>({ state: "loading" });
  const [tick, setTick] = useState(0);
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    let live = true;
    setLoad({ state: "loading" });
    void runRef.current().then((r) => {
      if (!live) return;
      setLoad(r.ok ? { state: "ready", value: r } : { state: "error", problem: r.problem });
    });
    return () => {
      live = false;
    };
  }, [key, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { load, reload };
}

/** What a screen says while a request is out or after it failed. null once it is ready. */
export function LoadNote({ load, reload }: { load: Load<unknown>; reload: () => void }) {
  if (load.state === "ready") return null;
  if (load.state === "loading") {
    return (
      <p className="arena-note" role="status" data-part="loading">
        {C.loading}
      </p>
    );
  }
  return (
    <div className="arena-note is-error" role="alert" data-part="error" data-problem={load.problem}>
      <p>{PROBLEM_TEXT[load.problem]}</p>
      <button type="button" className="btn btn-small" onClick={reload}>
        {C.retry}
      </button>
    </div>
  );
}

interface RowProps {
  entry: BoardEntryView;
  /** Print the score (a board), or not (the ladder has an order, not a score). */
  score: boolean;
  onOpen: (entry: BoardEntryView) => void;
  onChallenge?: (entry: BoardEntryView) => void;
  /** The challenge button is held back while another request is out. */
  locked?: boolean;
}

/** One place on a ladder or a board: its number, a portrait, the name, and a challenge button where the server says so. */
export function BoardRow({ entry, score, onOpen, onChallenge, locked }: RowProps) {
  const openable = entry.publicId !== null;
  const sect = sectName(data, entry.sect);
  const sub = [realmName(data, entry.realm), sect].filter((x) => x !== "").join(" · ");
  const body = (
    <>
      <span className="arena-rank" aria-label={C.rank(entry.rank)}>
        {entry.rank}
      </span>
      <Portrait path={entry.portrait} name={entry.name} />
      <span className="arena-who">
        <strong>{entry.name}</strong>
        <small>{sub}</small>
        {entry.publicId === null ? <small className="arena-tag">{C.npc}</small> : null}
      </span>
      {entry.you ? <span className="arena-you">{C.you}</span> : null}
      {score && entry.score !== null ? <span className="arena-score">{HALL_UI.score(entry.score)}</span> : null}
    </>
  );
  return (
    <li className={`arena-row${entry.you ? " is-you" : ""}`} data-rank={entry.rank} data-you={entry.you ? "1" : undefined} data-challenge={entry.challenge ? "1" : undefined}>
      {openable ? (
        <button type="button" className="arena-open" aria-label={C.openCard(entry.name)} onClick={() => onOpen(entry)}>
          {body}
        </button>
      ) : (
        <div className="arena-open is-static">{body}</div>
      )}
      {entry.challenge && onChallenge ? (
        <button type="button" className="btn btn-primary btn-small arena-challenge" data-act="challenge" aria-disabled={locked} aria-label={LADDER_UI.challengeFor(entry.name, entry.rank)} onClick={() => !locked && onChallenge(entry)}>
          {LADDER_UI.challenge}
        </button>
      ) : null}
    </li>
  );
}
