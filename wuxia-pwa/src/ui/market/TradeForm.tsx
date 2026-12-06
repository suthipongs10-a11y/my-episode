// The sell flow of the central market and the deposit flow of the auction house:
// pick goods from the bag or the stable, set a quantity and a price, read the
// fee breakdown (the engine's own quote), confirm. The two share everything but
// the numbers they quote, so one sheet serves both (`mode`).
import { useMemo, useState } from "react";
import {
  bagView,
  depositQuote,
  fixedBounds,
  type GoodsRef,
  listingQuote,
  marketOf,
  type Offer,
  offerGoods,
  referencePrice,
  roundFor,
  stableView,
  stigmaSurcharge,
  tradeRefusal,
  type GameState,
} from "../../engine";
import { Sheet } from "../components/Sheet";
import { data } from "../store/instance";
import { marketActions, useMarket } from "../store/useMarket";
import { AUCTION_UI as A, clockText, MARKET_UI as U, refusalText } from "../text/market";
import { GoodsArt, Line, NumberField, Stepper, wholeNumber } from "./parts";

export interface Choice {
  tag: string;
  offer: Offer;
  ref: GoodsRef;
  name: string;
  /** How many the run holds (a beast: 1). */
  have: number;
  /** The most that may be offered now (a worn single piece: 0). */
  max: number;
  worn: boolean;
  follower: boolean;
  /** The sentence for why these goods cannot be offered; null when they can. */
  why: string | null;
}

/** Everything the run holds that could be offered, with the reason for each that cannot. Tradable first. */
export function pickables(game: GameState, mode: "list" | "deposit"): { bag: Choice[]; beasts: Choice[] } {
  const rules = marketOf(data);
  const cap = mode === "list" ? rules.fixed.maxQty : rules.auction.maxQty;
  const why = (code: string, reason: { [k: string]: unknown } | null) => refusalText(data, code, reason);
  const bag: Choice[] = bagView(game, data).entries.flatMap((e) => {
    if (!e.item) return [];
    const ref: GoodsRef = { kind: "item", item: e.id };
    const worn = e.worn !== null;
    const refusal = tradeRefusal(data, ref);
    const max = Math.min(cap, e.qty - (worn ? 1 : 0));
    const offer: Offer = { kind: "item", item: e.id, qty: 1 };
    let reason: string | null = refusal ? why(refusal.code, refusal) : null;
    if (!reason && max < 1) reason = why("item_equipped", { code: "item_equipped" });
    return [{ tag: e.id, offer, ref, name: e.item.name, have: e.qty, max: reason ? 0 : max, worn, follower: false, why: reason }];
  });
  const beasts: Choice[] = stableView(game, data).pets.map((p) => {
    const ref: GoodsRef = { kind: "beast", pet: p.id };
    const refusal = tradeRefusal(data, ref);
    const found = offerGoods(game, { kind: "beast", key: p.key });
    const reason = refusal ? why(refusal.code, refusal) : found.ok ? null : why(found.reason.code, found.reason);
    return { tag: `beast-${p.key}`, offer: { kind: "beast", key: p.key }, ref, name: p.pet.name, have: 1, max: reason ? 0 : 1, worn: false, follower: p.following, why: reason };
  });
  const byOk = (a: Choice, b: Choice) => Number(a.why !== null) - Number(b.why !== null);
  return { bag: [...bag].sort(byOk), beasts: [...beasts].sort(byOk) };
}

function PickRow({ p, onPick }: { p: Choice; onPick: (p: Choice) => void }) {
  const ok = p.why === null;
  return (
    <li>
      <button type="button" className={`mk-pick${ok ? "" : " is-blocked"}`} data-pick={p.tag} aria-disabled={!ok} onClick={() => ok && onPick(p)}>
        <GoodsArt kind={p.ref.kind} id={p.ref.kind === "item" ? p.ref.item : p.ref.pet} />
        <span className="mk-pick-text">
          <strong>{p.name}</strong>
          <small>
            {p.ref.kind === "item" ? U.sellHave(p.have) : U.beast}
            {p.worn ? ` · ${U.sellWorn}` : ""}
            {p.follower ? ` · ${U.sellFollower}` : ""}
          </small>
          {p.why ? <small className="mk-why">{p.why}</small> : null}
        </span>
      </button>
    </li>
  );
}

/** Step one: choose what to offer. Pure of any request. */
export function PickList({ game, mode, onPick }: { game: GameState; mode: "list" | "deposit"; onPick: (p: Choice) => void }) {
  const { bag, beasts } = useMemo(() => pickables(game, mode), [game, mode]);
  if (bag.length === 0 && beasts.length === 0) {
    return (
      <p className="sheet-body" data-part="pick-none">
        {U.sellNothing}
      </p>
    );
  }
  return (
    <div className="mk-picks" data-part="picks">
      {bag.length > 0 ? (
        <>
          <h4>{U.sellBag}</h4>
          <ul>
            {bag.map((p) => (
              <PickRow key={p.tag} p={p} onPick={onPick} />
            ))}
          </ul>
        </>
      ) : null}
      {beasts.length > 0 ? (
        <>
          <h4>{U.sellBeasts}</h4>
          <ul>
            {beasts.map((p) => (
              <PickRow key={p.tag} p={p} onPick={onPick} />
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

/** Step two: quantity, price, the breakdown. Pure of any request: `onConfirm` is what sends. */
export function TradeFormBody({
  game,
  mode,
  pick,
  nowMs,
  busy,
  error,
  onConfirm,
  onBack,
}: {
  game: GameState;
  mode: "list" | "deposit";
  pick: Choice;
  nowMs: number;
  busy: boolean;
  error: string | null;
  onConfirm: (offer: Offer, price: number) => void;
  onBack: () => void;
}) {
  const ref = pick.ref;
  const refPrice = referencePrice(data, ref) ?? 1;
  const [qty, setQty] = useState(1);
  const bounds0 = mode === "list" ? fixedBounds(data, ref) : null;
  const [priceText, setPriceText] = useState(() => String(mode === "list" ? Math.min(Math.max(refPrice, bounds0?.min ?? 1), bounds0?.max ?? refPrice) : Math.max(1, Math.ceil(refPrice * marketOf(data).auction.openMin))));
  const price = wholeNumber(priceText);
  const stigma = game.stigma;
  const extra = stigmaSurcharge(data, stigma);
  const offer: Offer = pick.offer.kind === "item" ? { kind: "item", item: pick.offer.item, qty } : pick.offer;
  const lq = mode === "list" ? listingQuote(data, ref, qty, price ?? 0, stigma) : null;
  const dq = mode === "deposit" ? depositQuote(data, ref, qty, price ?? 0, stigma) : null;
  const bounds = lq?.bounds ?? dq?.bounds ?? null;
  // The bounds of a listing are per piece; an auction's cover the whole stack.
  const inRange = price !== null && bounds !== null && price >= bounds.min && price <= bounds.max;
  const fee = lq?.listFee ?? dq?.depositFee ?? 0;
  const afford = game.coins >= fee;
  const round = roundFor(data, nowMs);
  const rules = marketOf(data);
  const problem = price === null ? U.sellBadPrice : !inRange && bounds ? (mode === "list" ? U.sellRange(bounds.min, bounds.max) : `${A.depositMin(bounds.min)} ${A.depositMax(bounds.max)}`) : !afford ? refusalText(data, "not_enough_coins", { need: fee, have: game.coins }) : null;
  const go = () => {
    if (busy || problem !== null || price === null) return;
    onConfirm(offer, price);
  };

  return (
    <div className="mk-form" data-part="trade-form" data-mode={mode}>
      <div className="mk-chosen">
        <GoodsArt kind={ref.kind} id={ref.kind === "item" ? ref.item : ref.pet} />
        <span className="mk-pick-text">
          <strong>{pick.name}</strong>
          <small>{U.sellRef(refPrice)}</small>
        </span>
        <button type="button" className="btn btn-small" onClick={onBack}>
          {U.sellBackToPick}
        </button>
      </div>

      {pick.max > 1 ? (
        <div className="mk-field">
          <span className="mk-label">{U.sellQty}</span>
          <Stepper value={qty} min={1} max={pick.max} onChange={setQty} label={U.sellQty} />
        </div>
      ) : null}

      <NumberField
        id={`mk-price-${mode}`}
        label={mode === "list" ? U.sellPrice : A.depositOpening}
        value={priceText}
        onChange={setPriceText}
        hint={bounds ? (mode === "list" ? U.sellRange(bounds.min, bounds.max) : `${A.depositMin(bounds.min)} ${A.depositMax(bounds.max)}`) : null}
      />

      {lq || dq ? (
        <div className="mk-breakdown" data-part="breakdown" aria-label={mode === "list" ? U.sellBreakdown : A.depositBreakdown}>
          {lq ? (
            <>
              <Line label={U.sellTotal} amount={U.coins(lq.total)} part="total" />
              <Line label={U.sellListFee} amount={`− ${lq.listFee}`} part="list-fee" />
              <Line label={U.sellSaleFee(lq.salePercent)} amount={`− ${lq.saleFee}`} part="sale-fee" />
              <Line label={U.sellNet} amount={U.coins(lq.net)} strong part="net" />
            </>
          ) : null}
          {dq ? (
            <>
              <Line label={A.depositFee} amount={`− ${dq.depositFee}`} part="list-fee" />
              <Line label={A.depositClose(dq.closePercent)} amount={`− ${dq.feeAtOpening}`} part="sale-fee" />
              <Line label={A.depositNet} amount={U.coins(dq.netAtOpening)} strong part="net" />
            </>
          ) : null}
          {extra > 0 ? <small className="mk-stigma">{U.sellStigma(extra)}</small> : null}
          <Line label={U.sellDeduct} amount={U.coins(fee)} part="pay-now" />
          <small>{U.coinsHave(game.coins)}</small>
        </div>
      ) : null}

      <p className="sheet-body">{mode === "list" ? U.sellHours(rules.fixed.hours) : `${A.depositRound(clockText(round.closesAt))} ${A.depositNoReturn}`}</p>
      {error ? (
        <p className="mk-error" role="alert" data-part="error">
          {error}
        </p>
      ) : problem && price !== null ? (
        <p className="mk-error" role="status" data-part="problem">
          {problem}
        </p>
      ) : null}
      <div className="sheet-buttons">
        <button type="button" className="btn btn-primary" data-act="confirm" aria-disabled={busy || problem !== null} onClick={go}>
          {busy ? U.working : mode === "list" ? U.sellConfirm : A.depositConfirm}
        </button>
      </div>
    </div>
  );
}

/** The whole sheet: pick, then the form. `onDone` gets the sentence after a success. */
export function TradeSheet({ game, mode, nowMs, onClose, onDone }: { game: GameState; mode: "list" | "deposit"; nowMs: number; onClose: () => void; onDone: (text: string) => void }) {
  const [pick, setPick] = useState<Choice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useMarket((s) => s.busy);
  const title = mode === "list" ? U.sellTitle : A.depositTitle;
  const confirm = async (offer: Offer, price: number) => {
    if (!pick) return;
    setError(null);
    const told = mode === "list" ? await marketActions().list(offer, price, pick.name) : await marketActions().deposit(offer, price, pick.name);
    if (told.ok) onDone(told.text);
    else setError(told.text);
  };
  return (
    <Sheet label={title} onClose={onClose}>
      <h3 className="sheet-title">{title}</h3>
      {pick ? (
        <TradeFormBody game={game} mode={mode} pick={pick} nowMs={nowMs} busy={busy} error={error} onConfirm={(o, p) => void confirm(o, p)} onBack={() => setPick(null)} />
      ) : (
        <>
          <p className="sheet-body">{mode === "list" ? U.sellPick : A.depositPick}</p>
          <PickList game={game} mode={mode} onPick={setPick} />
        </>
      )}
      <div className="sheet-buttons">
        <button type="button" className="btn" onClick={onClose}>
          {U.close}
        </button>
      </div>
    </Sheet>
  );
}
