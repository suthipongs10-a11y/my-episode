// The central market (ON-07c): the whole server's fixed-price listings. Browse
// with a category and a sort, buy, sell, and look after one's own listings.
// Every number is the server's or the engine's quote; this draws it.
import { useState } from "react";
import { marketOf } from "../../engine";
import type { ListingView, MarketQuery } from "../../platform/marketApi";
import { ProfileSheet } from "../arena/ProfileSheet";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { ConfirmSheet } from "../components/Sheet";
import { stallsArt } from "../market/art";
import { BuySheet, ListingRow } from "../market/Listing";
import { MailboxButton } from "../market/Mailbox";
import { goodsInfo, ReadNote, useRead, useServerNow } from "../market/parts";
import { TradeSheet } from "../market/TradeForm";
import { data, marketApi } from "../store/instance";
import { marketActions } from "../store/useMarket";
import { gameActions, useGame } from "../store/useGame";
import { ITEM_KIND_NAME } from "../text/thai";
import { MARKET_UI as U } from "../text/market";
import type { Told } from "../store/market";

type Tab = "browse" | "mine";
type SortId = "priceAsc" | "priceDesc" | "newest" | "oldest";

const SORT_QUERY: Record<SortId, Pick<MarketQuery, "sort" | "order">> = {
  priceAsc: { sort: "price", order: "asc" },
  priceDesc: { sort: "price", order: "desc" },
  newest: { sort: "time", order: "desc" },
  oldest: { sort: "time", order: "asc" },
};

const kindName = (id: string): string => (id === "beast" ? U.beast : ((ITEM_KIND_NAME as Record<string, string>)[id] ?? id));

export function CentralMarketScreen() {
  const game = useGame((s) => s.game);
  const mode = useGame((s) => s.mode);
  const online = mode === "online" && game !== null;
  const [tab, setTab] = useState<Tab>("browse");
  const [category, setCategory] = useState<string>("");
  const [sort, setSort] = useState<SortId>("priceAsc");
  const [page, setPage] = useState(1);
  const [buying, setBuying] = useState<ListingView | null>(null);
  const [selling, setSelling] = useState(false);
  const [cancelling, setCancelling] = useState<ListingView | null>(null);
  const [card, setCard] = useState<string | null>(null);
  const [note, setNote] = useState<Told | null>(null);

  const query: MarketQuery = tab === "mine" ? { mine: true, page } : { ...(category ? { category } : {}), ...SORT_QUERY[sort], page };
  const key = `${tab}|${category}|${sort}|${page}`;
  const { read, reload } = useRead(key, () => marketApi.listings(query), online);
  const serverNow = read.state === "ready" ? read.value.now : null;
  const now = useServerNow(serverNow);

  const rules = marketOf(data);
  const categories = ["", ...rules.tradable.kinds, ...(rules.tradable.beasts ? ["beast"] : [])];
  const hero = game?.origin.protagonist === "p_female" ? "f" : "m";
  const art = stallsArt(hero);
  const back = () => gameActions().go("panel");
  const page0 = read.state === "ready" ? read.value : null;

  const done = (text: string) => {
    setBuying(null);
    setSelling(false);
    setNote({ ok: true, text });
    reload();
  };

  const cancel = async () => {
    const l = cancelling;
    if (!l) return;
    setCancelling(null);
    const told = await marketActions().cancel(l.id, goodsInfo(l.kind, l.item).name);
    setNote(told);
    reload();
  };

  return (
    <div className="info-screen mk-screen" data-part="central-screen">
      <ScreenHeader title={U.title} backLabel={U.back} onBack={back} />
      {!online ? (
        <Panel className="mk-panel" label={U.title}>
          <p data-part="offline">{U.localBody}</p>
        </Panel>
      ) : (
        <>
          {art ? (
            <figure className="act-banner mk-banner" data-part="central-art">
              <Art path={art} alt={U.centralName} />
            </figure>
          ) : null}
          <div className="mk-bar">
            <span className="mk-purse" role="status" aria-label={U.coinsHave(game.coins)}>
              <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-28" />
              <strong>{game.coins}</strong>
            </span>
            <MailboxButton compact />
          </div>
          <div className="tabs" role="tablist">
            {(["browse", "mine"] as const).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={`tab${tab === id ? " is-active" : ""}`}
                data-tab={id}
                onClick={() => {
                  setTab(id);
                  setPage(1);
                }}
              >
                {id === "browse" ? U.tabBrowse : U.tabMine}
              </button>
            ))}
          </div>

          {note ? (
            <p className={`mk-note${note.ok ? "" : " is-error"}`} role="status" data-part="note">
              {note.text}
            </p>
          ) : null}

          {tab === "browse" ? (
            <div className="mk-filters" data-part="filters">
              <div className="mk-chips" role="group" aria-label={U.filterLabel}>
                {categories.map((c) => (
                  <button
                    key={c || "all"}
                    type="button"
                    className={`mk-chip${c === category ? " is-on" : ""}`}
                    aria-pressed={c === category}
                    data-category={c || "all"}
                    onClick={() => {
                      setCategory(c);
                      setPage(1);
                    }}
                  >
                    {c === "" ? U.filterAll : kindName(c)}
                  </button>
                ))}
              </div>
              <label className="mk-sort">
                <span>{U.sortLabel}</span>
                <select
                  value={sort}
                  data-part="sort"
                  onChange={(e) => {
                    setSort(e.target.value as SortId);
                    setPage(1);
                  }}
                >
                  {(Object.keys(U.sorts) as SortId[]).map((s) => (
                    <option key={s} value={s}>
                      {U.sorts[s]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : (
            <small className="mk-muted" data-part="open-count">
              {page0 ? U.openCount(page0.entries.length, rules.fixed.maxOpen) : ""}
            </small>
          )}

          <ReadNote read={read} reload={reload} />
          {page0 ? (
            page0.entries.length === 0 ? (
              <p className="mk-note" data-part="empty">
                {tab === "mine" ? U.emptyMine : U.empty}
              </p>
            ) : (
              <ul className="mk-list" data-part="listings">
                {page0.entries.map((l) => (
                  <ListingRow key={l.id} listing={l} now={now} onBuy={setBuying} onSeller={setCard} onCancel={tab === "mine" ? setCancelling : undefined} />
                ))}
              </ul>
            )
          ) : null}
          {page0 && (page > 1 || page0.more) ? (
            <div className="mk-pager" data-part="pager">
              <button type="button" className="btn btn-small" aria-disabled={page <= 1} onClick={() => page > 1 && setPage(page - 1)}>
                {U.prev}
              </button>
              <span>{U.pageOf(page)}</span>
              <button type="button" className="btn btn-small" aria-disabled={!page0.more} onClick={() => page0.more && setPage(page + 1)}>
                {U.more}
              </button>
            </div>
          ) : null}

          <button type="button" className="btn btn-primary mk-sell" data-act="sell" onClick={() => setSelling(true)}>
            {U.sellButton}
          </button>
        </>
      )}

      {buying && game ? <BuySheet listing={buying} coins={game.coins} onClose={() => setBuying(null)} onDone={done} /> : null}
      {selling && game ? <TradeSheet game={game} mode="list" nowMs={now} onClose={() => setSelling(false)} onDone={done} /> : null}
      {cancelling ? (
        <ConfirmSheet title={U.cancelTitle(goodsInfo(cancelling.kind, cancelling.item).name)} body={U.cancelBody} yes={U.cancelYes} no={U.cancelNo} onYes={() => void cancel()} onNo={() => setCancelling(null)} />
      ) : null}
      {card ? <ProfileSheet publicId={card} onClose={() => setCard(null)} /> : null}
    </div>
  );
}
