// A lot of the auction house and its bid sheet. Drawn from the server's LotView:
// its minimum bid, its end and who leads are the server's words, not ours.
import { useState } from "react";
import { endAfterBid } from "../../engine";
import type { LotView } from "../../platform/marketApi";
import { Sheet } from "../components/Sheet";
import { data } from "../store/instance";
import { marketActions, useMarket } from "../store/useMarket";
import { AUCTION_UI as A, leftText, MARKET_UI as U } from "../text/market";
import { Coin, GoodsArt, goodsInfo, NumberField, wholeNumber } from "./parts";

export function LotRow({ lot, now, view, onBid, onSeller, onWithdraw }: { lot: LotView; now: number; view: "open" | "mine" | "bidding" | "past"; onBid?: (l: LotView) => void; onSeller?: (publicId: string) => void; onWithdraw?: (l: LotView) => void }) {
  const info = goodsInfo(lot.kind, lot.item);
  const open = lot.status === "open" && lot.endsAt > now;
  const price = lot.topBid > 0 ? lot.topBid : lot.opening;
  const sellerId = lot.seller.publicId;
  return (
    <li className="mk-row" data-lot={lot.id} data-leading={lot.leading ? "1" : undefined} data-status={lot.status}>
      <div className="mk-row-head">
        <GoodsArt kind={lot.kind} id={lot.item} />
        <span className="mk-pick-text">
          <strong>
            {info.name}
            {lot.kind === "item" ? ` × ${lot.qty}` : ""}
          </strong>
          <small>{lot.topBid > 0 ? A.bids(lot.bids) : A.noBids}</small>
          {lot.topName ? <small>{A.leadBy(lot.topName)}</small> : null}
          {!lot.mine && sellerId ? (
            <button type="button" className="mk-seller" aria-label={U.openCard(lot.seller.name)} onClick={() => onSeller?.(sellerId)}>
              {U.sellerLabel(lot.seller.name)}
            </button>
          ) : !lot.mine ? (
            <small>{U.sellerLabel(lot.seller.name)}</small>
          ) : null}
        </span>
        <span className="mk-flags">
          {lot.leading && open ? <span className="mk-tag is-good">{A.leading}</span> : null}
          {view === "bidding" && !lot.leading && open ? <span className="mk-tag is-bad">{A.outbid}</span> : null}
          {lot.mine ? <span className="mk-tag">{A.yourLot}</span> : null}
        </span>
      </div>
      <div className="mk-row-foot">
        <span className="mk-price">
          <Coin>{price}</Coin>
          <small>{lot.topBid > 0 ? A.current : A.opening}</small>
        </span>
        {view === "past" || !open ? (
          <small className="mk-result" data-part="result">
            {lot.status === "sold" ? A.resultSold(lot.topBid) : lot.status === "unsold" ? A.resultUnsold : lot.status === "withdrawn" ? A.resultWithdrawn : A.ended}
          </small>
        ) : (
          <span className="mk-time" data-part="time-left">
            <small>
              {A.timeLeft(leftText(lot.endsAt, now))}
              {lot.endsAt > lot.roundAt ? ` · ${A.extended}` : ""}
            </small>
            {!lot.mine ? (
              <button type="button" className="btn btn-primary btn-small" data-act={`bid-${lot.id}`} aria-label={`${A.bid} ${info.name}`} onClick={() => onBid?.(lot)}>
                {A.bid}
              </button>
            ) : view === "mine" && lot.bids === 0 && onWithdraw ? (
              <button type="button" className="btn btn-small" data-act={`withdraw-${lot.id}`} onClick={() => onWithdraw(lot)}>
                {A.withdraw}
              </button>
            ) : null}
          </span>
        )}
      </div>
    </li>
  );
}

/** The bid sheet drawn from numbers; `onConfirm` sends. */
export function BidBody({ lot, coins, now, busy, error, onConfirm }: { lot: LotView; coins: number; now: number; busy: boolean; error: string | null; onConfirm: (amount: number) => void }) {
  const [text, setText] = useState(String(lot.minBid));
  const amount = wholeNumber(text);
  const tooLow = amount !== null && amount < lot.minBid;
  const tooHigh = amount !== null && amount > lot.bidMax;
  const short = amount !== null && amount > coins;
  const late = endAfterBid(data, lot.endsAt, now) !== lot.endsAt;
  const problem = amount === null ? A.bidBadAmount : tooLow ? `${A.bidMin(lot.minBid)}` : tooHigh ? A.bidMax(lot.bidMax) : short ? U.coinsHave(coins) : null;
  return (
    <>
      <div className="mk-chosen">
        <GoodsArt kind={lot.kind} id={lot.item} />
        <span className="mk-pick-text">
          <strong>{goodsInfo(lot.kind, lot.item).name}</strong>
          <small>
            {lot.topBid > 0 ? `${A.current} ${U.coins(lot.topBid)}` : `${A.opening} ${U.coins(lot.opening)}`}
          </small>
          <small>{A.timeLeft(leftText(lot.endsAt, now))}</small>
        </span>
      </div>
      <NumberField id="mk-bid" label={A.bidAmount} value={text} onChange={setText} hint={`${A.bidMin(lot.minBid)} ${A.bidMax(lot.bidMax)}`} />
      <div className="mk-breakdown">
        <small data-part="coins-have">{U.coinsHave(coins)}</small>
        {amount !== null && !short ? <small data-part="after">{A.bidAfter(coins - amount)}</small> : null}
      </div>
      <p className="sheet-body" data-part="held-note">
        {A.bidHeld}
        {late ? ` ${A.bidLateNote}` : ""}
      </p>
      {error ? (
        <p className="mk-error" role="alert" data-part="error">
          {error}
        </p>
      ) : problem && amount !== null ? (
        <p className="mk-error" role="status" data-part="problem">
          {problem}
        </p>
      ) : null}
      <div className="sheet-buttons">
        <button type="button" className="btn btn-primary" data-act="confirm-bid" aria-disabled={busy || problem !== null} onClick={() => !busy && problem === null && amount !== null && onConfirm(amount)}>
          {busy ? U.working : A.bidConfirm}
        </button>
      </div>
    </>
  );
}

export function BidSheet({ lot, coins, now, onClose, onDone }: { lot: LotView; coins: number; now: number; onClose: () => void; onDone: (text: string) => void }) {
  const busy = useMarket((s) => s.busy);
  const [error, setError] = useState<string | null>(null);
  const name = goodsInfo(lot.kind, lot.item).name;
  const confirm = async (amount: number) => {
    setError(null);
    const told = await marketActions().bid(lot.id, amount, name);
    if (told.ok) onDone(told.text);
    else setError(told.text);
  };
  return (
    <Sheet label={A.bidTitle(name)} onClose={onClose}>
      <h3 className="sheet-title">{A.bidTitle(name)}</h3>
      <BidBody lot={lot} coins={coins} now={now} busy={busy} error={error} onConfirm={(a) => void confirm(a)} />
      <div className="sheet-buttons">
        <button type="button" className="btn" onClick={onClose}>
          {U.close}
        </button>
      </div>
    </Sheet>
  );
}
