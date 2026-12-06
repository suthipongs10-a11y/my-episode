// The auction house (ON-07c): the round that closes next, with a countdown from
// the server's clock; the open lots, the player's own, the ones they bid on, and
// the results of the round before. Bids and deposits go through the market store.
import { useEffect, useState } from "react";
import type { AuctionQuery, LotView } from "../../platform/marketApi";
import { ProfileSheet } from "../arena/ProfileSheet";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { ConfirmSheet } from "../components/Sheet";
import { hallArt } from "../market/art";
import { BidSheet, LotRow } from "../market/Lot";
import { MailboxButton } from "../market/Mailbox";
import { goodsInfo, ReadNote, useRead, useServerNow } from "../market/parts";
import { TradeSheet } from "../market/TradeForm";
import type { Told } from "../store/market";
import { marketApi } from "../store/instance";
import { marketActions } from "../store/useMarket";
import { gameActions, useGame } from "../store/useGame";
import { AUCTION_UI as A, clockText, leftText, MARKET_UI as U } from "../text/market";

type View = NonNullable<AuctionQuery["view"]>;
const VIEWS: readonly View[] = ["open", "mine", "bidding", "past"];

export function AuctionScreen() {
  const game = useGame((s) => s.game);
  const mode = useGame((s) => s.mode);
  const online = mode === "online" && game !== null;
  const [view, setView] = useState<View>("open");
  const [page, setPage] = useState(1);
  const [bidding, setBidding] = useState<LotView | null>(null);
  const [depositing, setDepositing] = useState(false);
  const [withdrawing, setWithdrawing] = useState<LotView | null>(null);
  const [card, setCard] = useState<string | null>(null);
  const [note, setNote] = useState<Told | null>(null);

  const { read, reload } = useRead(`${view}|${page}`, () => marketApi.lots({ view, page }), online);
  const ready = read.state === "ready" ? read.value : null;
  const now = useServerNow(ready?.now ?? null);
  const hero = game?.origin.protagonist === "p_female" ? "f" : "m";
  const art = hallArt(hero);

  // When the round's clock runs out, read once more: the server closes it on the first request after.
  const closesAt = ready?.round.closesAt ?? null;
  const [closedFor, setClosedFor] = useState<number | null>(null);
  useEffect(() => {
    if (closesAt !== null && now >= closesAt && closedFor !== closesAt) {
      setClosedFor(closesAt);
      reload();
    }
  }, [now, closesAt, closedFor, reload]);

  const done = (text: string) => {
    setBidding(null);
    setDepositing(false);
    setNote({ ok: true, text });
    reload();
  };

  const withdraw = async () => {
    const l = withdrawing;
    if (!l) return;
    setWithdrawing(null);
    setNote(await marketActions().withdrawLot(l.id, goodsInfo(l.kind, l.item).name));
    reload();
  };

  return (
    <div className="info-screen mk-screen" data-part="auction-screen">
      <ScreenHeader title={A.title} backLabel={A.back} onBack={() => gameActions().go("panel")} />
      {!online ? (
        <Panel className="mk-panel" label={A.title}>
          <p data-part="offline">{U.localBody}</p>
        </Panel>
      ) : (
        <>
          {art ? (
            <figure className="act-banner mk-banner" data-part="auction-art">
              <Art path={art} alt={A.title} />
            </figure>
          ) : null}
          <div className="mk-bar">
            <span className="mk-purse" role="status" aria-label={U.coinsHave(game.coins)}>
              <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-28" />
              <strong>{game.coins}</strong>
            </span>
            <MailboxButton compact />
          </div>

          {ready ? (
            <Panel className="mk-round" label={A.roundTitle}>
              <h3>{A.roundTitle}</h3>
              <p className="mk-countdown" data-part="countdown" aria-live="off">
                {A.roundLeft(leftText(ready.round.closesAt, now))}
              </p>
              <small>{A.roundClose(clockText(ready.round.closesAt))}</small>
              <small>{A.roundCutoff(clockText(ready.round.cutoffAt))}</small>
              {ready.round.lastClosedAt > 0 ? <small>{A.roundLast(clockText(ready.round.lastClosedAt))}</small> : null}
            </Panel>
          ) : null}

          <div className="tabs tabs-four" role="tablist">
            {VIEWS.map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={view === id}
                className={`tab${view === id ? " is-active" : ""}`}
                data-tab={id}
                onClick={() => {
                  setView(id);
                  setPage(1);
                }}
              >
                {A.tabs[id]}
              </button>
            ))}
          </div>

          {note ? (
            <p className={`mk-note${note.ok ? "" : " is-error"}`} role="status" data-part="note">
              {note.text}
            </p>
          ) : null}

          <ReadNote read={read} reload={reload} />
          {ready ? (
            ready.entries.length === 0 ? (
              <p className="mk-note" data-part="empty">
                {A.empty[view]}
              </p>
            ) : (
              <ul className="mk-list" data-part="lots">
                {ready.entries.map((l) => (
                  <LotRow key={l.id} lot={l} now={now} view={view} onBid={setBidding} onSeller={setCard} onWithdraw={setWithdrawing} />
                ))}
              </ul>
            )
          ) : null}
          {ready && (page > 1 || ready.more) ? (
            <div className="mk-pager" data-part="pager">
              <button type="button" className="btn btn-small" aria-disabled={page <= 1} onClick={() => page > 1 && setPage(page - 1)}>
                {A.prev}
              </button>
              <span>{A.pageOf(page)}</span>
              <button type="button" className="btn btn-small" aria-disabled={!ready.more} onClick={() => ready.more && setPage(page + 1)}>
                {A.more}
              </button>
            </div>
          ) : null}

          <button type="button" className="btn btn-primary mk-sell" data-act="deposit" onClick={() => setDepositing(true)}>
            {A.depositButton}
          </button>
        </>
      )}

      {bidding && game ? <BidSheet lot={bidding} coins={game.coins} now={now} onClose={() => setBidding(null)} onDone={done} /> : null}
      {depositing && game ? <TradeSheet game={game} mode="deposit" nowMs={now} onClose={() => setDepositing(false)} onDone={done} /> : null}
      {withdrawing ? (
        <ConfirmSheet title={A.withdrawTitle(goodsInfo(withdrawing.kind, withdrawing.item).name)} body={A.withdrawBody} yes={A.withdrawYes} no={A.withdrawNo} onYes={() => void withdraw()} onNo={() => setWithdrawing(null)} />
      ) : null}
      {card ? <ProfileSheet publicId={card} onClose={() => setCard(null)} /> : null}
    </div>
  );
}
