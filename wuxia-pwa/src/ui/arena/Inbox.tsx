// The news inbox (ON-03): what happened while the player was away. A button with
// the unread count, and the sheet that lists the lines.
import { useState } from "react";
import type { InboxEntry } from "../../platform/arenaApi";
import { Sheet } from "../components/Sheet";
import { unreadCount } from "../store/arena";
import { arenaActions, useArena } from "../store/useArena";
import { useGame } from "../store/useGame";
import { INBOX_UI as I } from "../text/arena";
import { ProfileSheet } from "./ProfileSheet";
import "../styles/arena.css";

/** The lines, newest first; the ones newer than `seen` are marked. */
export function InboxList({ entries, seen, onOpenPlayer }: { entries: readonly InboxEntry[]; seen: number; onOpenPlayer?: (publicId: string) => void }) {
  if (entries.length === 0) {
    return (
      <p className="arena-note" data-part="inbox-empty">
        {I.empty}
      </p>
    );
  }
  return (
    <ul className="inbox-list" data-part="inbox-list">
      {entries.map((e) => (
        <li key={e.id} className={`inbox-line${e.id > seen ? " is-new" : ""}`} data-id={e.id} data-new={e.id > seen ? "1" : undefined}>
          <small className="inbox-at">{I.at(e.at)}</small>
          <p>{e.text}</p>
          {e.by?.publicId ? (
            <button type="button" className="inbox-by" onClick={() => onOpenPlayer?.(e.by?.publicId ?? "")}>
              {I.by(e.by.name)}
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Opens the inbox. Shows nothing for a single-player game, which has none. */
export function InboxButton() {
  const online = useGame((s) => s.mode === "online");
  const unread = useArena(unreadCount);
  if (!online) return null;
  return (
    <button type="button" className="btn inbox-button" data-part="inbox-button" data-unread={unread} aria-label={unread > 0 ? I.openUnread(unread) : I.open} onClick={() => arenaActions().openInbox()}>
      <span>{I.open}</span>
      {unread > 0 ? (
        <b className="inbox-badge" data-part="inbox-badge" aria-hidden="true">
          {I.badge(unread)}
        </b>
      ) : null}
    </button>
  );
}

/** The sheet, drawn by App while the store says it is open. */
export function InboxSheet() {
  const open = useArena((s) => s.inboxOpen);
  const entries = useArena((s) => s.inbox);
  const seen = useArena((s) => s.seen);
  const state = useArena((s) => s.inboxState);
  const [card, setCard] = useState<string | null>(null);
  if (!open) return null;
  const close = () => arenaActions().closeInbox();
  return (
    <>
      <Sheet label={I.title} onClose={close}>
        <h3 className="sheet-title">{I.title}</h3>
        {state === "loading" ? <p className="arena-note">{I.loading}</p> : <InboxList entries={entries} seen={seen} onOpenPlayer={setCard} />}
        <div className="sheet-buttons">
          <button type="button" className="btn btn-primary" data-act="inbox-close" onClick={close}>
            {I.markRead}
          </button>
        </div>
      </Sheet>
      {card ? <ProfileSheet publicId={card} onClose={() => setCard(null)} /> : null}
    </>
  );
}
