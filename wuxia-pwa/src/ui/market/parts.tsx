// Small pieces the market screens share: a read that reloads when the tab comes
// back, the server's clock, a goods picture, a number field, and the row of a
// fee breakdown. None holds a rule: numbers are the server's or the engine's quote.
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { MarketProblem } from "../../platform/marketApi";
import { Art } from "../components/Art";
import { data } from "../store/instance";
import { MARKET_PROBLEM_TEXT, MARKET_UI as U } from "../text/market";
import "../styles/market.css";

export type Read<T> = { state: "loading" } | { state: "ready"; value: T } | { state: "error"; problem: MarketProblem } | { state: "refused"; text: string };

/** What a market read answers: ok with a value, or a failure/refusal. */
type Reply<T> = ({ kind: "ok" } & T) | { kind: "fail"; problem: MarketProblem } | { kind: "refused"; code: string };

/**
 * Runs one request when `key` changes and again on `reload`, and once more when
 * the tab becomes visible after being hidden. Nothing runs on a timer, so a
 * hidden tab sends nothing. An answer to a request left behind is dropped.
 */
export function useRead<T>(key: string, run: () => Promise<Reply<T>>, enabled = true): { read: Read<T>; reload: () => void } {
  const [read, setRead] = useState<Read<T>>({ state: "loading" });
  const [tick, setTick] = useState(0);
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    // Keep what is on screen while a reload is out; only a changed key shows the loading line.
    void runRef.current().then((r) => {
      if (!live) return;
      if (r.kind === "ok") setRead({ state: "ready", value: r as unknown as T });
      else if (r.kind === "refused") setRead({ state: "refused", text: data.world.empire.market.refusals[r.code] ?? U.stale });
      else setRead({ state: "error", problem: r.problem });
    });
    return () => {
      live = false;
    };
  }, [key, tick, enabled]);
  useEffect(() => {
    setRead({ state: "loading" });
  }, [key]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") setTick((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { read, reload };
}

/** What a screen says while a read is out or after it failed. null once ready. */
export function ReadNote({ read, reload }: { read: Read<unknown>; reload: () => void }) {
  if (read.state === "ready") return null;
  if (read.state === "loading") {
    return (
      <p className="mk-note" role="status" data-part="loading">
        {U.loading}
      </p>
    );
  }
  return (
    <div className="mk-note is-error" role="alert" data-part="error">
      <p>{read.state === "refused" ? read.text : MARKET_PROBLEM_TEXT[read.problem]}</p>
      <button type="button" className="btn btn-small" onClick={reload}>
        {U.retry}
      </button>
    </div>
  );
}

/**
 * The server's clock: `serverNow` (from the last answer) plus the time passed on
 * this device since. Ticks once a second while the tab is visible, and not at all while hidden.
 */
export function useServerNow(serverNow: number | null): number {
  const base = useRef<{ server: number; local: number } | null>(null);
  if (serverNow !== null && (base.current === null || base.current.server !== serverNow)) base.current = { server: serverNow, local: Date.now() };
  const [, setTick] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer === null) timer = setInterval(() => setTick((n) => n + 1), 1000);
    };
    const stop = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    const onVis = () => {
      if (document.visibilityState === "visible") {
        setTick((n) => n + 1);
        start();
      } else stop();
    };
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  const b = base.current;
  return b === null ? Date.now() : b.server + (Date.now() - b.local);
}

/** The picture and name of goods: an item of items.json or a beast of pets.json. */
export function goodsInfo(kind: "item" | "beast", id: string): { name: string; art: string } {
  if (kind === "beast") {
    const p = data.pets.find((x) => x.id === id);
    return { name: p?.name ?? id, art: p?.art[0] ?? "" };
  }
  const it = data.items.find((x) => x.id === id);
  return { name: it?.name ?? id, art: it?.art ?? "" };
}

export function GoodsArt({ kind, id, size = 48 }: { kind: "item" | "beast"; id: string; size?: 48 | 28 }) {
  const info = goodsInfo(kind, id);
  return <Art path={info.art} alt="" className={`icon icon-${size}`} />;
}

export function Coin({ children }: { children: ReactNode }) {
  return (
    <span className="mk-coin">
      <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-22" />
      <strong>{children}</strong>
    </span>
  );
}

/** A whole-number field with a label. `value` is the text the player typed. */
export function NumberField({ label, value, onChange, hint, id }: { label: string; value: string; onChange: (v: string) => void; hint?: ReactNode; id: string }) {
  return (
    <div className="mk-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="text" inputMode="numeric" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, ""))} />
      {hint ? <small>{hint}</small> : null}
    </div>
  );
}

/** A quantity stepper: minus, the number, plus. Every button is 44px or more. */
export function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  return (
    <div className="mk-stepper" role="group" aria-label={label}>
      <button type="button" className="btn" aria-label={U.stepDown} aria-disabled={value <= min} onClick={() => onChange(clamp(value - 1))}>
        −
      </button>
      <output aria-live="polite" data-part="qty">
        {value}
      </output>
      <button type="button" className="btn" aria-label={U.stepUp} aria-disabled={value >= max} onClick={() => onChange(clamp(value + 1))}>
        +
      </button>
    </div>
  );
}

/** One line of a breakdown: the label and its amount. */
export function Line({ label, amount, strong, part }: { label: string; amount: string; strong?: boolean; part?: string }) {
  return (
    <div className={`mk-line${strong ? " is-strong" : ""}`} data-part={part}>
      <span>{label}</span>
      <b>{amount}</b>
    </div>
  );
}

/** A whole number from what was typed; null when empty or not a number. */
export function wholeNumber(text: string): number | null {
  if (!/^\d{1,9}$/.test(text)) return null;
  return Number(text);
}
