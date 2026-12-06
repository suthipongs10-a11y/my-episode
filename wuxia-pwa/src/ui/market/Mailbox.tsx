// The mailbox (ON-07c): a button with the count of what waits, and the sheet that
// lists it. The button draws its own sheet, so a screen needs only the button.
// It reads the box once on showing and again when the tab comes back, never on a timer.
import { useEffect, useState } from "react";
import type { MailView } from "../../platform/marketApi";
import { Art } from "../components/Art";
import { Sheet } from "../components/Sheet";
import { marketActions, useMarket } from "../store/useMarket";
import { useGame } from "../store/useGame";
import { clockText, MAIL_UI as M } from "../text/market";
import { GoodsArt, goodsInfo } from "./parts";
import "../styles/market.css";

/** One entry of the box: what it holds, where it came from, and its claim button. */
export function MailRow({ mail, why, locked, onClaim }: { mail: MailView; why?: string; locked: boolean; onClaim: (id: number) => void }) {
  const kind = mail.kind;
  const info = kind === "coins" || mail.item === null ? null : goodsInfo(kind, mail.item);
  return (
    <li className={`mk-mail${why ? " has-why" : ""}`} data-mail={mail.id}>
      <div className="mk-mail-head">
        {kind === "coins" || mail.item === null ? <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-48" /> : <GoodsArt kind={kind} id={mail.item} />}
        <span className="mk-pick-text">
          <strong>{kind === "coins" ? M.coinsLine(mail.coins) : `${info?.name ?? ""}${kind === "item" ? ` × ${mail.qty}` : ""}`}</strong>
          <small>{mail.text}</small>
          <small>{M.at(clockText(mail.at))}</small>
        </span>
        <button type="button" className="btn btn-small btn-primary" data-act={`claim-${mail.id}`} aria-disabled={locked} aria-label={`${M.claim} ${kind === "coins" ? M.coinsLine(mail.coins) : (info?.name ?? "")}`} onClick={() => !locked && onClaim(mail.id)}>
          {M.claim}
        </button>
      </div>
      {why ? (
        <p className="mk-why" data-part="why" role="status">
          {why}
        </p>
      ) : null}
    </li>
  );
}

/** The list and its buttons, drawn from what it is given. */
export function MailList({ mail, more, left, busy, onClaim, onClaimAll }: { mail: readonly MailView[]; more: boolean; left: Record<number, string>; busy: boolean; onClaim: (id: number) => void; onClaimAll: () => void }) {
  if (mail.length === 0) {
    return (
      <p className="sheet-body" data-part="mail-empty">
        {M.empty}
      </p>
    );
  }
  return (
    <>
      <ul className="mk-mail-list" data-part="mail-list">
        {mail.map((m) => (
          <MailRow key={m.id} mail={m} why={left[m.id]} locked={busy} onClaim={onClaim} />
        ))}
      </ul>
      {more ? <small className="mk-muted">{M.more}</small> : null}
      <div className="sheet-buttons">
        <button type="button" className="btn btn-primary" data-act="claim-all" aria-disabled={busy} onClick={onClaimAll}>
          {M.claimAll}
        </button>
        <small className="mk-muted">{M.claimAllNote}</small>
      </div>
    </>
  );
}

export function MailboxSheet() {
  const mail = useMarket((s) => s.mail);
  const more = useMarket((s) => s.mailMore);
  const state = useMarket((s) => s.mailState);
  const left = useMarket((s) => s.left);
  const busy = useMarket((s) => s.busy);
  const note = useMarkNote();
  const close = () => marketActions().closeMail();
  return (
    <Sheet label={M.title} onClose={close}>
      <h3 className="sheet-title">{M.title}</h3>
      {note.text ? (
        <p className={`mk-note${note.ok ? "" : " is-error"}`} role="status" data-part="mail-note">
          {note.text}
        </p>
      ) : null}
      {state === "loading" || (state === "idle" && mail.length === 0) ? (
        <p className="mk-note" role="status">
          {M.loading}
        </p>
      ) : state === "failed" ? (
        <div className="mk-note is-error" role="alert">
          <p>{M.loadFailed}</p>
          <button type="button" className="btn btn-small" onClick={() => void marketActions().refreshMail()}>
            {M.retry}
          </button>
        </div>
      ) : (
        <MailList
          mail={mail}
          more={more}
          left={left}
          busy={busy}
          onClaim={(id) => void note.run(marketActions().claim([id]))}
          onClaimAll={() => void note.run(marketActions().claim("all"))}
        />
      )}
      <div className="sheet-buttons">
        <button type="button" className="btn" data-act="mail-close" onClick={close}>
          {M.close}
        </button>
      </div>
    </Sheet>
  );
}

function useMarkNote() {
  const [note, setNote] = useState<{ ok: boolean; text: string }>({ ok: true, text: "" });
  return {
    ...note,
    run: async (p: Promise<{ ok: boolean; text: string }>) => {
      setNote(await p);
    },
  };
}

/** Opens the box, with a badge for what waits. Nothing for a single-player game. */
export function MailboxButton({ compact }: { compact?: boolean }) {
  const online = useGame((s) => s.mode === "online" && s.game !== null);
  const count = useMarket((s) => s.mail.length);
  const more = useMarket((s) => s.mailMore);
  const open = useMarket((s) => s.mailOpen);
  useEffect(() => {
    if (!online) return;
    void marketActions().refreshMail();
    const onVisible = () => {
      if (document.visibilityState === "visible") void marketActions().refreshMail();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [online]);
  if (!online) return null;
  return (
    <>
      <button type="button" className={`btn mk-mail-button${compact ? " is-compact" : ""}`} data-part="mail-button" data-count={count} aria-label={count > 0 ? M.openUnread(count) : M.open} onClick={() => marketActions().openMail()}>
        <Art path="icon/it_news_slip.webp" alt="" className="icon icon-28" />
        <span>{M.open}</span>
        {count > 0 ? (
          <b className="mk-badge" data-part="mail-badge" aria-hidden="true">
            {M.badge(count, more)}
          </b>
        ) : null}
      </button>
      {open ? <MailboxSheet /> : null}
    </>
  );
}
