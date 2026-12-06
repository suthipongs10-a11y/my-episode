// The realm's announcements (ON-04): a one-line running band under the status
// bar, the list it opens, and the setting that turns the band off.
//
// The band asks the server only while the game is open in the online world and
// the page is in view (usePolling). With reduced motion it does not run: the
// line stays still and the next announcement replaces it after a while.
import { useEffect, useState } from "react";
import type { FeedEntry } from "../../platform/feedApi";
import { useReducedMotion } from "../battle/prefs";
import { Sheet } from "../components/Sheet";
import { ProfileSheet } from "../arena/ProfileSheet";
import { data } from "../store/instance";
import { feedActions, useFeed } from "../store/useFeed";
import { useGame } from "../store/useGame";
import { PROBLEM_TEXT } from "../text/arena";
import { FEED_SETTING, FEED_UI as F } from "../text/feed";
import { unmute, useMuted, useTickerOn, setTicker } from "./prefs";
import { usePolling } from "./usePolling";
import "../styles/feed.css";

const cfg = data.world.empire.feed;

/** Seconds a line runs across the band: at least the data's time, longer for a long line so it can be read. */
export const runSeconds = (text: string): number => Math.max(cfg.tickerSeconds, Math.ceil(Array.from(text).length * 0.2));

/** The band itself: the announcement now running, as one line. Pure of the store, so a test can hand it entries. */
export function TickerLine({ entry, still, onDone }: { entry: FeedEntry; still: boolean; onDone: () => void }) {
  const seconds = runSeconds(entry.text);
  return (
    <span className="feed-window" data-part="ticker-window">
      <span
        key={entry.id}
        className={`feed-text${still ? " is-still" : ""}`}
        style={still ? undefined : { animationDuration: `${seconds}s` }}
        data-part="ticker-text"
        data-id={entry.id}
        onAnimationEnd={onDone}
      >
        {entry.text}
      </span>
    </span>
  );
}

/** The running line. Shown only to a life in the online world, when the player has not turned it off. */
export function FeedTicker() {
  const online = useGame((s) => s.mode === "online" && s.game !== null);
  const on = useTickerOn();
  const open = useFeed((s) => s.listOpen);
  const entries = useFeed((s) => s.entries);
  const reduced = useReducedMotion();
  const [at, setAt] = useState(0);
  usePolling(() => void feedActions().refresh(), cfg.pollSeconds, online && (on || open));

  const round = entries.slice(0, cfg.tickerCount);
  const shown = round[round.length === 0 ? 0 : at % round.length];
  const next = () => setAt((n) => n + 1);

  // With reduced motion nothing runs; the line is replaced after the data's time.
  useEffect(() => {
    if (!reduced || round.length < 2) return;
    const t = setInterval(next, cfg.tickerSeconds * 1000);
    return () => clearInterval(t);
  }, [reduced, round.length]);

  // A newer announcement starts the round again from itself.
  const newest = entries[0]?.id ?? 0;
  useEffect(() => setAt(0), [newest]);

  if (!online || !on || !shown) return null;
  return (
    <button type="button" className="feed-ticker" data-part="ticker" aria-label={F.tickerOpen} onClick={() => feedActions().openList()}>
      <span className="feed-mark" aria-hidden="true">
        {F.tickerLabel}
      </span>
      <TickerLine entry={shown} still={reduced} onDone={next} />
    </button>
  );
}

// ---------------------------------------------------------------------------
// The list

const filters = ["all", "empire", "city"] as const;
type Filter = (typeof filters)[number];

/** The announcements, newest first, with the time each was told. Pure of the store. */
export function FeedList({ entries, now, onOpenPlayer }: { entries: readonly FeedEntry[]; now: number; onOpenPlayer?: (publicId: string) => void }) {
  if (entries.length === 0) {
    return (
      <p className="arena-note" data-part="feed-empty">
        {F.empty}
      </p>
    );
  }
  return (
    <ul className="feed-list" data-part="feed-list">
      {entries.map((e) => (
        <li key={e.id} className="feed-line" data-id={e.id} data-kind={e.kind} data-scope={e.scope}>
          <small className="feed-meta">
            <b className={`feed-tag is-${e.scope}`}>{F.scopeTag[e.scope]}</b> {F.at(e.at, now)}
          </small>
          <p>{e.text}</p>
          {e.by?.publicId ? (
            <button type="button" className="feed-by" aria-label={F.by(e.by.name)} onClick={() => onOpenPlayer?.(e.by?.publicId ?? "")}>
              {F.by(e.by.name)}
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** The list as a sheet, drawn while the store says it is open. */
export function FeedSheet() {
  const open = useFeed((s) => s.listOpen);
  const entries = useFeed((s) => s.entries);
  const state = useFeed((s) => s.state);
  const hasMore = useFeed((s) => s.hasMore);
  const loadingOlder = useFeed((s) => s.loadingOlder);
  const [filter, setFilter] = useState<Filter>("all");
  const [card, setCard] = useState<string | null>(null);
  if (!open) return null;
  const close = () => feedActions().closeList();
  const shown = filter === "all" ? entries : entries.filter((e) => e.scope === filter);
  return (
    <>
      <Sheet label={F.title} onClose={close}>
        <h3 className="sheet-title">{F.title}</h3>
        <div className="arena-tabs is-three" role="tablist" aria-label={F.scopeLabel} data-part="feed-scope">
          {filters.map((f) => (
            <button key={f} type="button" role="tab" aria-selected={filter === f} className={`arena-tab${filter === f ? " is-on" : ""}`} data-scope={f} onClick={() => setFilter(f)}>
              {F.scopes[f]}
            </button>
          ))}
        </div>
        {state === "loading" || state === "idle" ? (
          <p className="arena-note" role="status" data-part="loading">
            {F.loading}
          </p>
        ) : state === "failed" ? (
          <div className="arena-note is-error" role="alert" data-part="error">
            <p>{PROBLEM_TEXT.unreachable}</p>
            <button type="button" className="btn btn-small" onClick={() => void feedActions().refresh()}>
              {FEED_RETRY}
            </button>
          </div>
        ) : (
          <FeedList entries={shown} now={Date.now()} onOpenPlayer={setCard} />
        )}
        {state === "ready" && entries.length > 0 ? (
          hasMore ? (
            <button type="button" className="btn btn-small feed-more" data-act="feed-older" aria-disabled={loadingOlder} onClick={() => void feedActions().loadOlder()}>
              {loadingOlder ? F.loading : F.more}
            </button>
          ) : (
            <p className="arena-muted">{F.noMore}</p>
          )
        ) : null}
        <div className="sheet-buttons">
          <button type="button" className="btn btn-primary" data-act="feed-close" onClick={close}>
            {F.close}
          </button>
        </div>
      </Sheet>
      {card ? <ProfileSheet publicId={card} onClose={() => setCard(null)} /> : null}
    </>
  );
}

const FEED_RETRY = "ลองใหม่";

// ---------------------------------------------------------------------------
// The setting

/** In the character page's settings: the band on or off, and the players the player has muted. */
export function FeedSetting() {
  const online = useGame((s) => s.mode === "online");
  const on = useTickerOn();
  const muted = useMuted();
  if (!online) return null;
  return (
    <div className="feed-setting" data-part="feed-setting">
      <p className="loadout-fight-note">{FEED_SETTING.title}</p>
      <label className="feed-switch">
        <input type="checkbox" checked={on} onChange={(e) => setTicker(e.target.checked)} data-act="ticker-toggle" />
        <span>{on ? FEED_SETTING.tickerOn : FEED_SETTING.tickerOff}</span>
      </label>
      <p className="loadout-fight-note">{FEED_SETTING.note}</p>
      <p className="loadout-fight-note">{FEED_SETTING.mutedTitle}</p>
      {muted.length === 0 ? (
        <p className="arena-muted" data-part="muted-none">
          {FEED_SETTING.mutedNone}
        </p>
      ) : (
        <ul className="feed-muted" data-part="muted-list">
          {muted.map((m) => (
            <li key={m.publicId}>
              <span>{m.name}</span>
              <button type="button" className="btn btn-small" aria-label={FEED_SETTING.unmute(m.name)} onClick={() => unmute(m.publicId)}>
                {FEED_SETTING.unmuteShort}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="loadout-fight-note">{FEED_SETTING.mutedNote}</p>
    </div>
  );
}
