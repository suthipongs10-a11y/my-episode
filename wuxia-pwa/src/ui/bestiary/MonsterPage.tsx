import { useMemo, useState } from "react";
import { type BestiaryEntry, bestiaryView, canDo, KNOWLEDGE, newsView, type Reason } from "../../engine";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { data } from "../store/instance";
import { P } from "../world/places";
import { gameActions, useGame } from "../store/useGame";
import { BESTIARY_TEXT as T, reasonSentence, reasonShort } from "../text/thai";
import { CardSections, ElementChip, KnowledgeBar, TierTag } from "./parts";

/**
 * The entry of one opponent: from the bestiary when the player has met it or
 * heard of it, else (an opponent standing in the hunting list but never met)
 * from what the inn offers about it. A page opened from the hunting screen
 * must work for a boss the player has not fought yet.
 */
export function entryFor(game: Parameters<typeof bestiaryView>[0], id: string): { entry: BestiaryEntry; unmet: boolean } | null {
  const known = bestiaryView(game, data).find((e) => e.card.id === id);
  if (known) return { entry: known, unmet: false };
  const offer = newsView(game, data).find((o) => o.monster.id === id);
  if (!offer) return null;
  return {
    entry: {
      card: offer.monster,
      wins: 0,
      fights: 0,
      next: null,
      news: { level: offer.level, price: offer.price, verdict: offer.verdict },
      hunterNotes: canDo(game, data, { type: "use_hunter_notes", monster: id }),
    },
    unmet: true,
  };
}

const notesWhy = (reason: Reason): string =>
  reason.code === "not_enough_items" ? T.noNotes : reason.code === "not_met" ? T.notMet : reasonShort(reason, { data });

/** The page of one opponent: what the player knows, how to know more, and what is still sealed. */
export function MonsterPage({ id }: { id: string }) {
  const game = useGame((s) => s.game);
  const [note, setNote] = useState<string | null>(null);
  const found = useMemo(() => (game ? entryFor(game, id) : null), [game, id]);
  if (!game) return null;
  const store = gameActions();
  const back = () => store.closeMonster();

  if (!found) {
    return (
      <div className="info-screen bestiary">
        <ScreenHeader title={T.title} backLabel={T.back} onBack={back} />
        <Panel className="bestiary-empty">
          <p>{P(T.emptyBody)}</p>
        </Panel>
      </div>
    );
  }

  const { entry, unmet } = found;
  const { card } = entry;
  const level = card.level;
  const complete = level >= KNOWLEDGE.max;
  const next = entry.next;
  const left = next ? Math.max(1, next.need - next.have) : 0;
  // What the page shows came from news when the player has neither won nor fought yet: the line says the news counted.
  const fromNews = level > 0 && entry.wins === 0 && entry.fights === 0;
  const nextLine = unmet
    ? T.unmetLine
    : next
      ? next.by === "wins"
        ? (fromNews ? T.nextAfterNews : T.nextWins)(left, next.level)
        : (fromNews ? T.nextAfterNewsFights : T.nextFights)(left, next.level)
      : T.complete;

  const buy = () => {
    if (!entry.news) return;
    const v = entry.news.verdict;
    if (!v.ok) return setNote(reasonSentence(v.reason, { data }));
    setNote(null);
    store.perform({ type: "buy_news", monster: card.id, level: entry.news.level });
  };
  const notes = () => {
    const v = entry.hunterNotes;
    if (!v.ok) return setNote(reasonSentence(v.reason, { data }));
    setNote(null);
    store.perform({ type: "use_hunter_notes", monster: card.id });
  };

  return (
    <div className="info-screen bestiary" data-monster={card.id}>
      <ScreenHeader title={T.title} backLabel={T.back} onBack={back} />

      <figure className="bz-hero">
        <Art path={card.art} alt={card.name} className="bz-hero-img" />
        <figcaption className="bz-hero-cap">
          <h3 className="bz-name">{card.name}</h3>
          <div className="bz-row">
            <TierTag tier={card.tier} />
            {card.element ? <ElementChip element={card.element} /> : null}
          </div>
        </figcaption>
      </figure>

      <Panel className="bz-know" label={T.pageLabel}>
        <p className="bz-record">{T.record(entry.wins, entry.fights)}</p>
        <KnowledgeBar level={level} />
        <p className="bz-next" data-next={next ? `${next.by}:${left}` : complete ? "complete" : "unmet"}>
          {nextLine}
        </p>
      </Panel>

      <CardSections card={card} />

      {!complete && (entry.news || entry.next !== null || unmet) ? (
        <Panel className="bz-short" label={T.shortcutTitle}>
          <h4>{T.shortcutTitle}</h4>
          {entry.news ? (
            <button
              type="button"
              className={`btn bz-short-btn${entry.news.verdict.ok ? " btn-primary" : " is-blocked"}`}
              aria-disabled={!entry.news.verdict.ok}
              onClick={buy}
            >
              <span>
                <Art path="icon/it_news_slip.webp" alt="" className="icon icon-22" /> {T.buyNews(entry.news.price)}
              </span>
              <small>{entry.news.verdict.ok ? T.buyNewsGives(entry.news.level) : reasonShort(entry.news.verdict.reason, { data })}</small>
            </button>
          ) : null}
          <button
            type="button"
            className={`btn bz-short-btn${entry.hunterNotes.ok ? " btn-primary" : " is-blocked"}`}
            aria-disabled={!entry.hunterNotes.ok}
            onClick={notes}
          >
            <span>
              <Art path="icon/it_hunter_notes.webp" alt="" className="icon icon-22" /> {T.useNotes}
            </span>
            <small>{entry.hunterNotes.ok ? T.useNotesGives : notesWhy(entry.hunterNotes.reason)}</small>
          </button>
          {note ? (
            <p className="bz-note" role="status">
              {note}
            </p>
          ) : null}
        </Panel>
      ) : null}
    </div>
  );
}
