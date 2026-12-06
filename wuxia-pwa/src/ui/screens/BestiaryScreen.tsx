import { useEffect, useMemo, useRef, useState } from "react";
import { bestiaryView, KNOWLEDGE } from "../../engine";
import { ElementChip, KnowledgeBar, TierTag } from "../bestiary/parts";
import { citiesOf, GENERAL_SECTION as GENERAL } from "../bestiary/cities";
import { MonsterPage } from "../bestiary/MonsterPage";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { data } from "../store/instance";
import { P } from "../world/places";
import { gameActions, useGame } from "../store/useGame";
import { BESTIARY_TEXT as T } from "../text/thai";
import { CITY_BESTIARY as CB } from "../text/stable";
import "../styles/bestiary.css";

type Filter = "all" | "normal" | "strong";
const FILTERS: readonly Filter[] = ["all", "normal", "strong"];
// The bestiary: a grid of every opponent the player has met or heard of, or the
// page of one of them. Which of the two is the store's `bestiaryMonster`, so a
// page can be opened from the hunting screen or the end of a fight as well.
export function BestiaryScreen() {
  const game = useGame((s) => s.game);
  const monster = useGame((s) => s.bestiaryMonster);
  const [filter, setFilter] = useState<Filter>("all");
  // ON-08: the player's own city comes first and is the one opened.
  const [section, setSection] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const entries = useMemo(() => (game ? bestiaryView(game, data) : []), [game]);

  // A page opens at its top, whatever the list was scrolled to.
  useEffect(() => {
    top.current?.closest(".app-main")?.scrollTo?.({ top: 0 });
  }, [monster]);

  if (!game) return null;
  if (monster) return <div ref={top}><MonsterPage key={monster} id={monster} /></div>;

  const store = gameActions();
  const mastered = entries.filter((e) => e.card.level >= KNOWLEDGE.max).length;
  const cities = [...data.world.cities].sort((a, b) => Number(b.id === game.cityNow) - Number(a.id === game.cityNow));
  const current = section ?? game.cityNow;
  const inSection = entries.filter((e) => {
    const cs = citiesOf(e.card.id);
    return current === GENERAL ? cs.length === 0 : cs.includes(current);
  });
  const sectionName = current === GENERAL ? CB.general : (cities.find((c) => c.id === current)?.name ?? "");
  const shown = inSection.filter((e) => (filter === "all" ? true : filter === "normal" ? e.card.tier === "normal" : e.card.tier !== "normal"));

  return (
    <div className="info-screen bestiary bestiary-list" ref={top}>
      <ScreenHeader title={T.title} backLabel={T.back} onBack={() => store.go("play")} />
      {entries.length === 0 ? (
        <Panel className="bestiary-empty" label={T.emptyTitle}>
          <h3>{T.emptyTitle}</h3>
          <p>{P(T.emptyBody)}</p>
        </Panel>
      ) : (
        <>
          <p className="bestiary-summary" aria-live="polite">
            {T.summary(entries.length, mastered)}
          </p>
          <div className="tabs-scroll" role="tablist" aria-label={CB.tabsLabel}>
            {[...cities.map((c) => ({ id: c.id, name: c.name })), { id: GENERAL, name: CB.general }].map((c) => (
              <button
                key={c.id}
                type="button"
                role="tab"
                data-city={c.id}
                aria-selected={current === c.id}
                className={`tab${current === c.id ? " is-active" : ""}`}
                onClick={() => setSection(c.id)}
              >
                {c.name}
              </button>
            ))}
          </div>
          <p className="bestiary-summary" data-part="city-note">
            {current === GENERAL ? CB.generalNote : CB.cityNote(sectionName)}
          </p>
          <div className="tabs tabs-three" role="group" aria-label={T.filterLabel}>
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                className={`tab${filter === f ? " is-active" : ""}`}
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {T.filters[f]}
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="bestiary-none" data-part="city-empty">
              {inSection.length === 0 ? (current === GENERAL ? CB.generalEmpty : CB.cityEmpty(sectionName)) : T.filterEmpty}
            </p>
          ) : null}
          <ul className="bc-grid">
            {shown.map((e) => (
              <li key={e.card.id}>
                <button type="button" className="bc" aria-label={T.open(e.card.name)} onClick={() => store.openMonster(e.card.id)}>
                  <Art path={e.card.art} alt="" className="bc-img" />
                  <span className="bc-name">{e.card.name}</span>
                  <span className="bc-meta">
                    <TierTag tier={e.card.tier} />
                    {e.card.element ? <ElementChip element={e.card.element} /> : null}
                  </span>
                  <KnowledgeBar level={e.card.level} />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
