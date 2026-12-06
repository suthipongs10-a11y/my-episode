// A row of the central market and its buy sheet. Drawn from the server's
// ListingView; nothing here decides a price or a stock.
import { useState } from "react";
import type { ListingView } from "../../platform/marketApi";
import { Sheet } from "../components/Sheet";
import { marketActions, useMarket } from "../store/useMarket";
import { leftText, MARKET_UI as U } from "../text/market";
import { Coin, goodsInfo, Stepper } from "./parts";
import { GoodsArt } from "./parts";

export function ListingRow({
  listing,
  now,
  onBuy,
  onSeller,
  onCancel,
}: {
  listing: ListingView;
  now: number;
  onBuy?: (l: ListingView) => void;
  onSeller?: (publicId: string) => void;
  onCancel?: (l: ListingView) => void;
}) {
  const info = goodsInfo(listing.kind, listing.item);
  const sellerId = listing.seller.publicId;
  return (
    <li className="mk-row" data-listing={listing.id} data-mine={listing.mine ? "1" : undefined}>
      <div className="mk-row-head">
        <GoodsArt kind={listing.kind} id={listing.item} />
        <span className="mk-pick-text">
          <strong>{info.name}</strong>
          <small>
            {listing.kind === "beast" ? U.beast : U.stackLeft(listing.qty)}
            {listing.qty !== listing.qtyListed && listing.kind === "item" ? ` · ${U.sold(listing.qtyListed - listing.qty)}` : ""}
          </small>
          {listing.mine ? (
            <small>{U.expires(leftText(listing.expiresAt, now))}</small>
          ) : sellerId ? (
            <button type="button" className="mk-seller" aria-label={U.openCard(listing.seller.name)} onClick={() => onSeller?.(sellerId)}>
              {U.sellerLabel(listing.seller.name)}
            </button>
          ) : (
            <small>{U.sellerLabel(listing.seller.name)}</small>
          )}
        </span>
      </div>
      <div className="mk-row-foot">
        <span className="mk-price">
          <Coin>{listing.unitPrice}</Coin>
          <small>{listing.kind === "beast" ? "" : U.unit(listing.unitPrice)}</small>
        </span>
        {listing.mine ? (
          onCancel ? (
            <button type="button" className="btn btn-small" data-act={`cancel-${listing.id}`} onClick={() => onCancel(listing)}>
              {U.cancel}
            </button>
          ) : (
            <span className="mk-tag">{U.yours}</span>
          )
        ) : (
          <button type="button" className="btn btn-primary btn-small" data-act={`buy-${listing.id}`} aria-label={`${U.buy} ${info.name}`} onClick={() => onBuy?.(listing)}>
            {U.buy}
          </button>
        )}
      </div>
    </li>
  );
}

/** Draws the buy sheet from numbers; `onConfirm` sends. */
export function BuyBody({ listing, coins, error, busy, onConfirm }: { listing: ListingView; coins: number; error: string | null; busy: boolean; onConfirm: (qty: number) => void }) {
  const [qty, setQty] = useState(1);
  const total = listing.unitPrice * qty;
  const short = coins < total;
  return (
    <>
      <div className="mk-chosen">
        <GoodsArt kind={listing.kind} id={listing.item} />
        <span className="mk-pick-text">
          <strong>{goodsInfo(listing.kind, listing.item).name}</strong>
          <small>{U.unit(listing.unitPrice)}</small>
          <small>{listing.kind === "beast" ? U.beast : U.stackLeft(listing.qty)}</small>
        </span>
      </div>
      {listing.qty > 1 ? (
        <div className="mk-field">
          <span className="mk-label">{U.buyQty}</span>
          <Stepper value={qty} min={1} max={listing.qty} onChange={setQty} label={U.buyQty} />
        </div>
      ) : null}
      <div className="mk-breakdown" data-part="buy-total">
        <div className="mk-line is-strong">
          <span>{U.buyTotal}</span>
          <b>{U.coins(total)}</b>
        </div>
        <small>{U.coinsHave(coins)}</small>
      </div>
      <p className="sheet-body">{listing.kind === "beast" ? `${U.buyToMail} ${U.buyBeastNote}` : U.buyToMail}</p>
      {short ? (
        <p className="mk-error" role="status" data-part="problem">
          อีแปะของเจ้าไม่พอ
        </p>
      ) : null}
      {error ? (
        <p className="mk-error" role="alert" data-part="error">
          {error}
        </p>
      ) : null}
      <div className="sheet-buttons">
        <button type="button" className="btn btn-primary" data-act="confirm-buy" aria-disabled={busy || short} onClick={() => !busy && !short && onConfirm(qty)}>
          {busy ? U.working : U.buyConfirm}
        </button>
      </div>
    </>
  );
}

export function BuySheet({ listing, coins, onClose, onDone }: { listing: ListingView; coins: number; onClose: () => void; onDone: (text: string) => void }) {
  const busy = useMarket((s) => s.busy);
  const [error, setError] = useState<string | null>(null);
  const name = goodsInfo(listing.kind, listing.item).name;
  const confirm = async (qty: number) => {
    setError(null);
    const told = await marketActions().buy(listing.id, qty, name);
    if (told.ok) onDone(told.text);
    else setError(told.text);
  };
  return (
    <Sheet label={U.buyTitle(name)} onClose={onClose}>
      <h3 className="sheet-title">{U.buyTitle(name)}</h3>
      <BuyBody listing={listing} coins={coins} error={error} busy={busy} onConfirm={(q) => void confirm(q)} />
      <div className="sheet-buttons">
        <button type="button" className="btn" onClick={onClose}>
          {U.close}
        </button>
      </div>
    </Sheet>
  );
}
