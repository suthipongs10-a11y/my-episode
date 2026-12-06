import { useMemo, useState } from "react";
import { bagView, canDo, petSaleView, playerView, type Reason, type SellOffer, type ShopOffer, shopView } from "../../engine";
import { DiffTable, diffAfter } from "../components/Diff";
import { ActBanner } from "../components/ActBanner";
import { Art } from "../components/Art";
import { heroSceneArt } from "../layout/sceneArt";
import { Panel } from "../components/Panel";
import { ConfirmSheet, Sheet } from "../components/Sheet";
import { MarketEntrances } from "../market/Entrances";
import { GradeBadge } from "../stable/parts";
import { GRADE_NAME, STABLE_UI as BT } from "../text/stable";
import type { Narration } from "../store/gameStore";
import { data } from "../store/instance";
import { P, placeNameOf } from "../world/places";
import { gameActions, useGame } from "../store/useGame";
import { ACT_CAPTION, CRAFT_UI, GEAR_TEXT, gearSpecialLine, SHOP_UI } from "../text/phase4";
import { ITEM_KIND_NAME, MARKET_TEXT as T, reasonSentence } from "../text/thai";

type Tab = "buy" | "sell" | "beasts";

/** Why a shop will not take a thing: where it can be sold instead, or that nobody buys it. */
function sellWhy(reason: Reason): string {
  if (reason.code === "wrong_location") return SHOP_UI.sellElsewhere(placeNameOf(reason.need, data));
  if (reason.code === "cannot_sell") return SHOP_UI.sellNowhere;
  return reasonSentence(reason, { data });
}

/** A purchase this big (half the coins in hand or more) is asked about first: a slip of the thumb is easy on a small screen. */
const ASK_FROM_FRACTION = 0.5;

// The shop. Prices, what can be bought or sold and why not all come from
// shopView() and the engine's verdicts; this screen only draws them.
export function MarketScreen() {
  const game = useGame((s) => s.game);
  const shop = useMemo(() => (game ? shopView(game, data) : null), [game]);
  const wornIds = useMemo(
    () => new Set(game ? bagView(game, data).entries.filter((e) => e.worn !== null).map((e) => e.id) : []),
    [game],
  );
  const [tab, setTab] = useState<Tab>("buy");
  const [selling, setSelling] = useState<number | null>(null);
  const beasts = useMemo(() => (game ? petSaleView(game, data) : []), [game]);
  const [note, setNote] = useState<Narration>({ tone: "info", lines: [T.hint] });
  const [asking, setAsking] = useState<ShopOffer | null>(null);
  // P4-08: a piece of gear just bought, while the player is asked whether to wear it now (as the craftsman asks).
  const [bought, setBought] = useState<string | null>(null);
  if (!game || !shop) return null;

  const say = () => {
    const n = gameActions().narration;
    if (n) setNote(n);
  };

  const buy = (offer: ShopOffer) => {
    const store = gameActions();
    if (!offer.verdict.ok) {
      store.refuse(offer.verdict.reason);
      say();
      return;
    }
    if (offer.price >= game.coins * ASK_FROM_FRACTION) {
      setAsking(offer);
      return;
    }
    purchase(offer.item.id);
  };

  /** Buys one; gear that can be worn now is offered to be worn at once. */
  const purchase = (id: string) => {
    const done = gameActions().perform({ type: "buy", item: id, qty: 1 });
    say();
    // Whether it can be worn is the engine's answer about the state after the purchase (not gear, or already worn: no).
    const after = gameActions().game;
    if (done && after && canDo(after, data, { type: "equip", item: id }).ok) setBought(id);
  };

  const confirmBuy = () => {
    if (!asking) return;
    const id = asking.item.id;
    setAsking(null);
    purchase(id);
  };

  const boughtItem = bought === null ? null : (data.items.find((i) => i.id === bought) ?? null);
  const boughtSlot = boughtItem && (boughtItem.kind === "weapon" || boughtItem.kind === "armor" || boughtItem.kind === "accessory") ? boughtItem.kind : null;
  const occupant = boughtSlot === null ? null : playerView(game, data).equipment[boughtSlot];
  const boughtRows = bought === null ? null : diffAfter(game, { type: "equip", item: bought });
  const wearNow = () => {
    if (bought !== null) gameActions().perform({ type: "equip", item: bought });
    setBought(null);
    say();
  };

  const sell = (offer: SellOffer, qty: number) => {
    const store = gameActions();
    if (!offer.verdict.ok) {
      store.refuse(offer.verdict.reason);
      say();
      return;
    }
    store.perform({ type: "sell", item: offer.item.id, qty });
    say();
  };

  /** How many of a carried kind can go in one go: all, or all but the worn one. */
  const sellableAll = (offer: SellOffer): number => {
    for (const qty of [offer.qty, offer.qty - 1]) {
      if (qty >= 1 && canDo(game, data, { type: "sell", item: offer.item.id, qty }).ok) return qty;
    }
    return 0;
  };

  return (
    <div className="info-screen market">
      <div className="market-top">
        <div className="screen-header market-header">
          <h2>{placeNameOf(game.location, data) || P(T.title)}</h2>
          <span className="market-purse" role="status" aria-label={`${T.coinsLabel} ${game.coins}`}>
            <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-28" />
            <strong>{game.coins}</strong>
          </span>
          <button type="button" className="btn btn-small" onClick={() => gameActions().go("play")}>
            กลับ
          </button>
        </div>
        <div className="tabs tabs-three" role="tablist">
          {(["buy", "sell", "beasts"] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`tab${tab === id ? " is-active" : ""}`}
              onClick={() => setTab(id)}
            >
              {id === "buy" ? T.tabBuy : id === "sell" ? T.tabSell : BT.tabBeasts}
            </button>
          ))}
        </div>
      </div>

      <MarketEntrances />

      <ActBanner art={heroSceneArt(tab === "buy" ? "buy" : "sell", playerView(game, data))} caption={tab === "buy" ? ACT_CAPTION.buy : ACT_CAPTION.sell} part={`${tab}-art`} />

      <Panel className={`narration narration-${note.tone} market-note`} label="ผลล่าสุด" live>
        {note.lines.map((line, i) => (
          <p key={`${i}-${line}`}>{line}</p>
        ))}
      </Panel>

      {tab === "beasts" ? (
        beasts.length === 0 ? (
          <Panel>
            <p className="empty-note" data-part="beasts-none">
              {BT.beastsNone}
            </p>
          </Panel>
        ) : (
          <>
            <p className="bt-note beasts-hint">{BT.beastsHint}</p>
            <ul className="bag-list" data-part="beast-sales">
              {beasts.map((b) => {
                const pet = data.pets.find((p) => p.id === b.id);
                const art = game.pets.find((p) => p.key === b.key)?.grown ? pet?.art[1] : pet?.art[0];
                return (
                  <li key={b.key} data-sale={b.key}>
                    <Panel className="trade-row">
                      <div className="trade-head">
                        <Art path={art ?? ""} alt="" className="icon icon-48" />
                        <div className="trade-text">
                          <strong>{pet?.name ?? b.id}</strong>
                          <span className="beast-tags">
                            <GradeBadge grade={b.grade} />
                          </span>
                          <small>{BT.beastLevel(b.level)}</small>
                        </div>
                      </div>
                      {!b.verdict.ok ? <p className="trade-why">{reasonSentence(b.verdict.reason, { data })}</p> : null}
                      <div className="trade-foot">
                        <span className="trade-price">
                          <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-22" />
                          <strong>{BT.beastPrice(b.price)}</strong>
                        </span>
                        <button
                          type="button"
                          className={`btn btn-primary trade-button${b.verdict.ok ? "" : " is-blocked"}`}
                          aria-disabled={!b.verdict.ok}
                          aria-label={`${BT.beastSell}${pet?.name ?? ""}`}
                          data-act={`sell-beast-${b.key}`}
                          onClick={() => {
                            if (b.verdict.ok) setSelling(b.key);
                            else {
                              gameActions().refuse(b.verdict.reason);
                              say();
                            }
                          }}
                        >
                          {BT.beastSell}
                        </button>
                      </div>
                    </Panel>
                  </li>
                );
              })}
            </ul>
          </>
        )
      ) : tab === "buy" ? (
        shop.buy.length === 0 ? (
          <Panel>
            <p className="empty-note">{P(T.noBuy)}</p>
          </Panel>
        ) : (
          <ul className="bag-list">
            {shop.buy.map((offer) => {
              const { item, verdict } = offer;
              return (
                <li key={item.id}>
                  <Panel className="trade-row">
                    <div className="trade-head">
                      <Art path={item.art} alt="" className="icon icon-48" />
                      <div className="trade-text">
                        <strong>{item.name}</strong>
                        <small>{"desc" in item ? item.desc : ITEM_KIND_NAME[item.kind]}</small>
                        {item.kind === "weapon" || item.kind === "armor" || item.kind === "accessory" ? (
                          gearSpecialLine(item.special) ? (
                            <small className="craft-special" data-part="special">
                              <strong>{SHOP_UI.special}</strong> {gearSpecialLine(item.special)}
                            </small>
                          ) : null
                        ) : null}
                      </div>
                    </div>
                    {!verdict.ok ? <p className="trade-why">{reasonSentence(verdict.reason, { data })}</p> : null}
                    <div className="trade-foot">
                      <span className="trade-price">
                        <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-22" />
                        <strong>{T.price(offer.price)}</strong>
                      </span>
                      <button
                        type="button"
                        className={`btn btn-primary trade-button${verdict.ok ? "" : " is-blocked"}`}
                        aria-disabled={!verdict.ok}
                        aria-label={`${T.buy}${item.name}`}
                        onClick={() => buy(offer)}
                      >
                        {T.buy}
                      </button>
                    </div>
                  </Panel>
                </li>
              );
            })}
          </ul>
        )
      ) : shop.sell.length === 0 ? (
        <Panel>
          <p className="empty-note">{T.noSell}</p>
        </Panel>
      ) : (
        <ul className="bag-list">
          {shop.sell.map((offer) => {
            const { item, verdict } = offer;
            const all = sellableAll(offer);
            const worn = wornIds.has(item.id);
            return (
              <li key={item.id}>
                <Panel className="trade-row">
                  <div className="trade-head">
                    <Art path={item.art} alt="" className="icon icon-48" />
                    <div className="trade-text">
                      <strong>{item.name}</strong>
                      <small>
                        {T.held(offer.qty)}
                        {worn ? ` · ${T.worn}` : ""}
                      </small>
                    </div>
                  </div>
                  {!verdict.ok ? <p className="trade-why">{sellWhy(verdict.reason)}</p> : null}
                  <div className="trade-foot">
                    <span className="trade-price">
                      {offer.price === null ? null : (
                        <>
                          <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-22" />
                          <strong>{T.sellFor(offer.price)}</strong>
                        </>
                      )}
                    </span>
                    <span className="trade-buttons">
                      {all > 1 ? (
                        <button
                          type="button"
                          className="btn trade-button"
                          aria-label={`${T.sellAll(all)} ${item.name}`}
                          onClick={() => sell(offer, all)}
                        >
                          {T.sellAll(all)}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className={`btn btn-primary trade-button${verdict.ok ? "" : " is-blocked"}`}
                        aria-disabled={!verdict.ok}
                        aria-label={`${T.sell}${item.name}`}
                        onClick={() => sell(offer, 1)}
                      >
                        {T.sell}
                      </button>
                    </span>
                  </div>
                </Panel>
              </li>
            );
          })}
        </ul>
      )}

      {selling !== null
        ? (() => {
            const b = beasts.find((x) => x.key === selling);
            const name = b ? (data.pets.find((p) => p.id === b.id)?.name ?? b.id) : "";
            return b ? (
              <ConfirmSheet
                title={BT.sellTitle(name, b.price)}
                body={BT.sellBody(GRADE_NAME[b.grade])}
                yes={BT.sellYes}
                no={BT.sellNo}
                onYes={() => {
                  setSelling(null);
                  gameActions().perform({ type: "pet_sell", pet: b.key });
                  say();
                }}
                onNo={() => setSelling(null)}
              />
            ) : null;
          })()
        : null}

      {asking ? (
        <ConfirmSheet
          title={T.confirmBuyTitle(asking.item.name, asking.price)}
          body={T.confirmBuyBody(game.coins)}
          yes={T.confirmYes}
          no={T.confirmNo}
          onYes={confirmBuy}
          onNo={() => setAsking(null)}
        />
      ) : null}

      {boughtItem && boughtRows ? (
        <Sheet label={SHOP_UI.boughtTitle(boughtItem.name)} onClose={() => setBought(null)}>
          <h3 className="sheet-title">{SHOP_UI.boughtTitle(boughtItem.name)}</h3>
          <p className="sheet-body">{CRAFT_UI.doneAsk}</p>
          <DiffTable rows={boughtRows} title={occupant ? CRAFT_UI.wearNowReplace(occupant.name) : CRAFT_UI.wearNow} />
          {boughtSlot !== null && "special" in boughtItem && gearSpecialLine(boughtItem.special) ? (
            <p className="sheet-body craft-special" data-part="special">
              <strong>{GEAR_TEXT.special}</strong> {gearSpecialLine(boughtItem.special)}
            </p>
          ) : null}
          <div className="sheet-buttons">
            <button type="button" className="btn btn-primary" data-act="wear-now" onClick={wearNow}>
              {occupant ? CRAFT_UI.wearNowReplace(occupant.name) : CRAFT_UI.wearNow}
            </button>
            <button type="button" className="btn" data-act="keep" onClick={() => setBought(null)}>
              {CRAFT_UI.keep}
            </button>
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}
