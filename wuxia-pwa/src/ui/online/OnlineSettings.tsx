import { useState } from "react";
import { ONLINE_TEXT } from "../text/online";
import { gameActions, useGame } from "../store/useGame";
import { Panel } from "../components/Panel";
import { EntryPanel } from "./EntryPanel";
import "../styles/online.css";

/** The settings group for the online world: the way in from a local game, and the account's keys from an online one. */
export function OnlineSettings() {
  const mode = useGame((s) => s.mode);
  const account = useGame((s) => s.account);
  const entry = useGame((s) => s.online);
  const [asking, setAsking] = useState(false);
  const [copy, setCopy] = useState<"idle" | "done" | "failed">("idle");
  const [shown, setShown] = useState<string | null>(null);
  const store = gameActions();

  const doCopy = async () => {
    const code = store.recoveryCode();
    if (!code) return;
    setShown(null);
    try {
      await navigator.clipboard.writeText(code);
      setCopy("done");
    } catch {
      setCopy("failed");
      setShown(code);
    }
  };

  if (mode === "local") {
    return (
      <Panel className="stat-panel online-settings">
        <p className="online-note">{ONLINE_TEXT.separateLives}</p>
        {entry.status === "connecting" ? <p className="online-note">{ONLINE_TEXT.connecting}</p> : null}
        <EntryPanel withLocal={false} />
        {asking ? (
          <div className="online-confirm" role="alertdialog" aria-label={ONLINE_TEXT.enterOnline}>
            <p>{ONLINE_TEXT.confirmEnter}</p>
            <button
              type="button"
              className="btn btn-primary btn-big"
              onClick={() => {
                setAsking(false);
                void store.enterOnline();
              }}
            >
              {ONLINE_TEXT.confirmYes}
            </button>
            <button type="button" className="btn btn-big" onClick={() => setAsking(false)}>
              {ONLINE_TEXT.confirmNo}
            </button>
          </div>
        ) : entry.status === "unavailable" || entry.status === "connecting" ? null : (
          <button type="button" className="btn btn-primary btn-big" onClick={() => setAsking(true)}>
            {account ? ONLINE_TEXT.returnOnline : ONLINE_TEXT.enterOnline}
          </button>
        )}
      </Panel>
    );
  }

  return (
    <Panel className="stat-panel online-settings">
      <p className="online-note">{ONLINE_TEXT.separateLives}</p>
      <dl className="online-account">
        {account?.name ? (
          <>
            <dt>{ONLINE_TEXT.accountName}</dt>
            <dd>{account.name}</dd>
          </>
        ) : null}
        <dt>{ONLINE_TEXT.accountCode}</dt>
        <dd data-part="account-code">{account?.accountId ? account.accountId.slice(0, 8) : "-"}</dd>
      </dl>
      <p className="online-note online-warning">{ONLINE_TEXT.codeWarning}</p>
      <button type="button" className="btn btn-big" data-part="copy-code" onClick={() => void doCopy()}>
        {ONLINE_TEXT.copyCode}
      </button>
      {copy === "done" ? (
        <p className="online-note" role="status">
          {ONLINE_TEXT.copied}
        </p>
      ) : null}
      {copy === "failed" ? <p className="online-note">{ONLINE_TEXT.copyFailed}</p> : null}
      {shown ? <input className="online-code" readOnly value={shown} aria-label={ONLINE_TEXT.copyCode} onFocus={(e) => e.currentTarget.select()} /> : null}
      <button type="button" className="btn btn-big" onClick={() => store.leaveOnline()}>
        {ONLINE_TEXT.leaveOnline}
      </button>
      <p className="online-note">{ONLINE_TEXT.leaveNote}</p>
    </Panel>
  );
}
