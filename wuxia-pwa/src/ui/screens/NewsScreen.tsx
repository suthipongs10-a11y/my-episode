import { useMemo, useState } from "react";
import { bestiaryView, newsView, playerView, type NewsOffer } from "../../engine";
import { CardSections, type SectionId, TierTag } from "../bestiary/parts";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { NEWS_TEXT as T, reasonSentence, reasonShort } from "../text/thai";
import "../styles/bestiary.css";

/** The section of a card that a piece of news of this level opens. */
const OPENED: Readonly<Record<number, SectionId>> = { 1: "basics", 2: "moves" };

function Offer({ offer, onBuy }: { offer: NewsOffer; onBuy: (o: NewsOffer) => void }) {
  const ok = offer.verdict.ok;
  return (
    <li className="news-row" data-monster={offer.monster.id} data-level={offer.level}>
      <Art path={offer.monster.art} alt="" className="news-art" />
      <div className="news-text">
        <strong className="news-name">{offer.monster.name}</strong>
        <span className="news-meta">
          <TierTag tier={offer.tier} />
          <span>{T.kind(offer.level)}</span>
        </span>
        <small className="news-gives">{T.gives(offer.level)}</small>
      </div>
      <div className="news-side">
        <button
          type="button"
          className={`btn btn-small news-buy${ok ? " btn-primary" : " is-blocked"}`}
          aria-disabled={!ok}
          aria-label={`${T.kind(offer.level)} ${offer.monster.name} ${offer.price}`}
          onClick={() => onBuy(offer)}
        >
          <span>
            <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-22" /> {T.buy(offer.price)}
          </span>
          {ok ? null : <small>{reasonShort(offer.verdict.reason, { data })}</small>}
        </button>
        {offer.next ? <small className="news-or">{offer.next.by === "wins" ? T.orWins(Math.max(1, offer.next.need - offer.next.have)) : T.orFights(Math.max(1, offer.next.need - offer.next.have))}</small> : null}
      </div>
    </li>
  );
}

// The inn's news stall. Every row, price and refusal is the engine's (newsView);
// what a purchase opened is shown at once from the same card the bestiary draws.
export function NewsScreen() {
  const game = useGame((s) => s.game);
  const [note, setNote] = useState<string | null>(null);
  const [just, setJust] = useState<{ monster: string; level: number } | null>(null);
  const offers = useMemo(() => (game ? newsView(game, data) : []), [game]);
  const me = useMemo(() => (game ? playerView(game, data) : null), [game]);
  const learned = useMemo(
    () => (game && just ? (bestiaryView(game, data).find((e) => e.card.id === just.monster) ?? null) : null),
    [game, just],
  );
  if (!game || !me) return null;
  const store = gameActions();

  const buy = (o: NewsOffer) => {
    if (!o.verdict.ok) return setNote(reasonSentence(o.verdict.reason, { data }));
    setNote(null);
    if (store.perform({ type: "buy_news", monster: o.monster.id, level: o.level })) setJust({ monster: o.monster.id, level: o.level });
    else setNote(gameActions().narration?.lines[0] ?? null);
  };

  // One group for each forest depth the engine says the opponent lives in (its depthName), shallowest first.
  // P4-02: the tournament's opponents that live in no open depth (depth null) come last, under the sect's place.
  const depths = [...new Set(offers.map((o) => o.depth))].sort((x, y) => (x ?? Infinity) - (y ?? Infinity));
  const groups = depths.map((depth) => {
    const list = offers.filter((o) => o.depth === depth);
    const name = list[0]?.depthName ?? "";
    return { id: `d${depth ?? "sect"}`, title: depth === null ? T.placeGroup(name) : T.depthGroup(name), list };
  });
  const opened = just ? OPENED[just.level] : undefined;

  return (
    <div className="info-screen news">
      <div className="market-top news-top">
        <ScreenHeader title={T.title} backLabel={T.back} onBack={() => store.go("play")} />
        <p className="news-purse" aria-label={T.purse}>
          <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-28" />
          <strong>{me.coins}</strong>
          <span>{T.purse}</span>
        </p>
      </div>

      <p className="news-greet">{T.greeting}</p>

      {note ? (
        <Panel className="narration narration-warn news-note" label="ผลล่าสุด" live>
          <p>{note}</p>
        </Panel>
      ) : null}

      {just && learned && opened ? (
        <Panel className="news-learned" label={T.learned(learned.card.name)} live>
          <h3>{T.learned(learned.card.name)}</h3>
          <p className="news-learned-line">{T.learnedLevel(just.level)}</p>
          <CardSections card={learned.card} only={[opened]} />
          <button type="button" className="btn btn-primary" onClick={() => store.openMonster(just.monster)}>
            {T.openPage}
          </button>
        </Panel>
      ) : null}

      {offers.length === 0 ? (
        <Panel className="news-empty">
          <p className="news-empty-line">{T.empty}</p>
          <p>{T.emptyHow}</p>
        </Panel>
      ) : (
        groups.map((g) => (
          <section key={g.id} className="news-group" aria-label={g.title}>
            <h3 className="hunt-heading">{g.title}</h3>
            <Panel className="news-panel">
              <ul className="news-list">
                {g.list.map((o) => (
                  <Offer key={o.monster.id} offer={o} onBuy={buy} />
                ))}
              </ul>
            </Panel>
          </section>
        ))
      )}
    </div>
  );
}
