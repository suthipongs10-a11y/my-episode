// The realm's chat (ON-04): three channels (the empire, the player's city, the
// player's sect), the lines of the open one, a box to write in with a counter,
// and, for each line, a card, a mute and a report. Online only. Every refusal is
// the server's and is told in Thai; muting is kept on this device.
import { useEffect, useRef, useState } from "react";
import { CHAT_CHANNELS, type ChatChannel, memberSectId } from "../../engine";
import type { ChatEntry } from "../../platform/feedApi";
import { cityName, sectName } from "../arena/names";
import { LoadNote } from "../arena/parts";
import { ProfileSheet } from "../arena/ProfileSheet";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { Sheet } from "../components/Sheet";
import { mute, type MutedPlayer, useMuted } from "../feed/prefs";
import { usePolling } from "../feed/usePolling";
import { chatActions, feedActions, useChat } from "../store/useFeed";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { CHAT_UI as T, FEED_UI as F } from "../text/feed";
import "../styles/arena.css";
import "../styles/feed.css";

const cfg = data.world.empire.chat;

/** The lines of a channel, oldest first, with the ones the player has muted or reported left out. Returns how many were left out for being muted. */
export function visibleLines(entries: readonly ChatEntry[], muted: ReadonlySet<string>, reported: ReadonlySet<number>): { lines: ChatEntry[]; mutedCount: number } {
  let mutedCount = 0;
  const lines = entries.filter((e) => {
    if (reported.has(e.id)) return false;
    if (!e.you && e.publicId !== null && muted.has(e.publicId)) {
      mutedCount += 1;
      return false;
    }
    return true;
  });
  return { lines, mutedCount };
}

/** The lines as a list. Pure of the store, so a test or a screenshot can hand it entries. */
export function ChatLines({ lines, onMore }: { lines: readonly ChatEntry[]; onMore?: (line: ChatEntry) => void }) {
  if (lines.length === 0) {
    return (
      <p className="arena-note" data-part="chat-empty">
        {T.empty}
      </p>
    );
  }
  return (
    <ol className="chat-lines" data-part="chat-lines" aria-label={T.title}>
      {lines.map((l) => (
        <li key={l.id} className={`chat-line${l.you ? " is-you" : ""}`} data-id={l.id} data-you={l.you ? "1" : undefined}>
          <div className="chat-body">
            <strong className="chat-name">{l.you ? `${l.name} (${T.you})` : l.name}</strong>
            <p className="chat-text">{l.text}</p>
          </div>
          {onMore && !l.you ? (
            <button type="button" className="chat-more" data-act="chat-more" aria-label={T.moreFor(l.name)} onClick={() => onMore(l)}>
              <span aria-hidden="true">⋯</span>
            </button>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/** The box to write in, with the counter. `error` is what the server's refusal said, in Thai. */
export function ChatComposer({ draft, onDraft, onSend, sending, error }: { draft: string; onDraft: (v: string) => void; onSend: () => void; sending: boolean; error: string | null }) {
  const n = Array.from(draft.replace(/\s+/gu, " ").trim()).length;
  const over = n > cfg.maxChars;
  const blocked = sending || n === 0 || over;
  return (
    <form
      className="chat-composer"
      data-part="chat-composer"
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocked) onSend();
      }}
    >
      {error ? (
        <p className="chat-error" role="alert" data-part="chat-error">
          {error}
        </p>
      ) : null}
      <div className="chat-input-row">
        <textarea className="chat-input" rows={2} value={draft} placeholder={T.placeholder} aria-label={T.inputLabel} onChange={(e) => onDraft(e.target.value)} data-part="chat-input" />
        <button type="submit" className="btn btn-primary chat-send" data-act="chat-send" aria-disabled={blocked} disabled={blocked}>
          {sending ? T.sending : T.send}
        </button>
      </div>
      <small className={`chat-counter${over ? " is-over" : ""}`} data-part="chat-counter" aria-live="polite">
        {T.counter(n, cfg.maxChars)}
      </small>
    </form>
  );
}

/** The sheet of what can be done with one line. */
export function LineActions({ line, onCard, onMute, onReport, onClose }: { line: ChatEntry; onCard: () => void; onMute: () => void; onReport: () => void; onClose: () => void }) {
  return (
    <Sheet label={T.actionsTitle} onClose={onClose}>
      <h3 className="sheet-title">{T.actionsTitle}</h3>
      <p className="chat-quote" data-part="chat-quote">
        {T.reportQuote(line.name, line.text)}
      </p>
      <div className="sheet-buttons">
        {line.publicId ? (
          <button type="button" className="btn" data-act="line-card" onClick={onCard}>
            {T.openCard}
          </button>
        ) : (
          <p className="arena-muted">{T.noCard}</p>
        )}
        {line.publicId ? (
          <button type="button" className="btn" data-act="line-mute" onClick={onMute}>
            {T.mute}
          </button>
        ) : null}
        <button type="button" className="btn" data-act="line-report" onClick={onReport}>
          {T.report}
        </button>
        <button type="button" className="btn btn-primary" data-act="line-close" onClick={onClose}>
          {T.close}
        </button>
      </div>
    </Sheet>
  );
}

/** The report: why, and send. `result` is what was told once it was sent. */
export function ReportSheet({ line, reasons, onSend, onClose, sending, result }: { line: ChatEntry; reasons: readonly string[]; onSend: (reason: string) => void; onClose: () => void; sending: boolean; result: { ok: boolean; text: string } | null }) {
  const [reason, setReason] = useState(reasons[0] ?? "other");
  return (
    <Sheet label={T.reportTitle} onClose={onClose}>
      <h3 className="sheet-title">{T.reportTitle}</h3>
      <p className="chat-quote" data-part="chat-quote">
        {T.reportQuote(line.name, line.text)}
      </p>
      {result ? (
        <p className={result.ok ? "arena-note" : "arena-note is-error"} role="status" data-part="report-result">
          {result.text}
        </p>
      ) : (
        <div className="chat-reasons" role="radiogroup" aria-label={T.reportTitle} data-part="report-reasons">
          {reasons.map((r) => (
            <button key={r} type="button" role="radio" aria-checked={reason === r} className={`arena-tab chat-reason${reason === r ? " is-on" : ""}`} data-reason={r} onClick={() => setReason(r)}>
              {T.reportReasons[r] ?? T.reportReasons.other}
            </button>
          ))}
        </div>
      )}
      <div className="sheet-buttons">
        {result ? null : (
          <button type="button" className="btn btn-primary" data-act="report-send" aria-disabled={sending} onClick={() => !sending && onSend(reason)}>
            {sending ? T.reportSending : T.reportSend}
          </button>
        )}
        <button type="button" className={result ? "btn btn-primary" : "btn"} data-act="report-close" onClick={onClose}>
          {T.close}
        </button>
      </div>
    </Sheet>
  );
}

export function ChatScreen() {
  const online = useGame((s) => s.mode === "online" && s.game !== null);
  const game = useGame((s) => s.game);
  const channel = useChat((s) => s.channel);
  const state = useChat((s) => s.channels[s.channel]);
  const reported = useChat((s) => s.reported);
  const sending = useChat((s) => s.sending);
  const mutedList = useMuted();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [acting, setActing] = useState<ChatEntry | null>(null);
  const [reporting, setReporting] = useState<ChatEntry | null>(null);
  const [reportSending, setReportSending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [card, setCard] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const sect = game && game.sect.rank !== "none" ? memberSectId(game, data) : null;
  const available = (c: ChatChannel) => c !== "sect" || sect !== null;
  const place: Record<ChatChannel, string> = {
    empire: data.world.empire.name,
    city: game ? cityName(data, game.city) : "",
    sect: sectName(data, sect),
  };
  const open = available(channel);
  // The first look at a channel is the newest page; after that only what is new.
  useEffect(() => {
    if (online && open) void chatActions().refresh(channel, true);
  }, [online, open, channel]);
  usePolling(() => void chatActions().refresh(channel), cfg.pollSeconds, online && open);

  const muted = new Set(mutedList.map((m) => m.publicId));
  const { lines, mutedCount } = visibleLines(state.entries, muted, reported);
  const last = lines.at(-1)?.id ?? 0;
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [last, channel]);

  const pick = (c: ChatChannel) => {
    chatActions().select(c);
    setError(null);
    setNote(null);
  };
  const send = async () => {
    const text = draft;
    setError(null);
    const told = await chatActions().say(channel, text);
    if (told === null) setDraft("");
    else setError(told);
  };
  const doReport = async (reason: string) => {
    if (!reporting) return;
    setReportSending(true);
    const r = await chatActions().report(reporting.id, reason);
    setReportSending(false);
    setResult(r);
  };
  const closeReport = () => {
    setReporting(null);
    setResult(null);
  };
  const doMute = (line: ChatEntry) => {
    if (!line.publicId) return;
    const who: MutedPlayer = { publicId: line.publicId, name: line.name };
    mute(who);
    setNote(T.mutedDone(line.name));
    setActing(null);
  };

  return (
    <div className="info-screen arena-screen chat-screen" data-part="chat-screen">
      <ScreenHeader title={T.title} backLabel={T.back} onBack={() => gameActions().go("play")} />
      {!online ? (
        <Panel className="arena-panel" label={T.title}>
          <p data-part="offline">{T.offline}</p>
        </Panel>
      ) : (
        <>
          <div className="arena-tabs is-three" role="tablist" aria-label={T.tabsLabel} data-part="chat-tabs">
            {CHAT_CHANNELS.map((c) => (
              <button key={c} type="button" role="tab" aria-selected={channel === c} className={`arena-tab${channel === c ? " is-on" : ""}`} data-channel={c} onClick={() => pick(c)}>
                {T.channels[c]}
              </button>
            ))}
          </div>
          <h3 className="arena-board-title chat-heading" data-part="chat-heading">
            {T.heading(channel, place[channel])}
          </h3>
          {!open ? (
            <p className="arena-note" data-part="no-sect">
              {T.noSect}
            </p>
          ) : state.state !== "ready" ? (
            <LoadNote load={state.state === "failed" ? { state: "error", problem: state.problem ?? "server" } : { state: "loading" }} reload={() => void chatActions().refresh(channel, true)} />
          ) : (
            <>
              <div className="chat-scroll" data-part="chat-scroll">
                <ChatLines lines={lines} onMore={setActing} />
                <div ref={endRef} />
              </div>
              {mutedCount > 0 ? (
                <small className="arena-muted chat-muted-note" data-part="muted-count">
                  {T.mutedHidden(mutedCount)}
                </small>
              ) : null}
            </>
          )}
          {note ? (
            <p className="arena-note" role="status" data-part="chat-note">
              {note}
            </p>
          ) : null}
          {open ? <ChatComposer draft={draft} onDraft={setDraft} onSend={() => void send()} sending={sending} error={error} /> : null}
          <button type="button" className="btn feed-open chat-link" data-act="open-feed" onClick={() => feedActions().openList()}>
            {F.tickerOpen}
          </button>
        </>
      )}
      {acting ? (
        <LineActions
          line={acting}
          onClose={() => setActing(null)}
          onCard={() => {
            setCard(acting.publicId);
            setActing(null);
          }}
          onMute={() => doMute(acting)}
          onReport={() => {
            setReporting(acting);
            setActing(null);
          }}
        />
      ) : null}
      {reporting ? <ReportSheet line={reporting} reasons={cfg.reports.reasons} onSend={(r) => void doReport(r)} onClose={closeReport} sending={reportSending} result={result} /> : null}
      {card ? <ProfileSheet publicId={card} onClose={() => setCard(null)} /> : null}
    </div>
  );
}
