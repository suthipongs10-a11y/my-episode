import { useMemo, useState } from "react";
import { playerView, sectView, type TournamentRoundView, type TournamentView } from "../../engine";
import { ElementChip, KnowledgeBar, TierTag } from "../bestiary/parts";
import { Art } from "../components/Art";
import { NoteBox, useNote, VerdictButton, Why } from "../components/Parts";
import { Meter } from "../components/Meter";
import { Panel } from "../components/Panel";
import { PetWarning } from "../components/PetWarning";
import { ScreenHeader } from "../components/ScreenHeader";
import { ConfirmSheet } from "../components/Sheet";
import { data } from "../store/instance";
import { P, placeNameOf } from "../world/places";
import { gameActions, useGame } from "../store/useGame";
import { SECT_UI, TOURNAMENT_UI as T } from "../text/phase4";
import { itemNameOf, SECT_RANK_NAME, TIME_SLOT_NAME, TOURNAMENT_RESULT_NAME } from "../text/thai";
import "../styles/phase4.css";

const realmName = (order: number) => data.realms.find((r) => r.order === order)?.name ?? "";

const STATE_NAME: Record<TournamentRoundView["state"], string> = { won: T.stateWon, lost: T.stateLost, current: T.stateCurrent, ahead: "" };

/** One opponent of the bracket, as far as the player knows it: a shadow when never met, then as much as the engine's card holds. */
function FoeCard({ r, withNews }: { r: TournamentRoundView; withNews: boolean }) {
  const card = r.card;
  const known = r.level > 0;
  return (
    <div className={`bracket-card is-${r.state}`} data-round={r.round} data-level={r.level} data-state={r.state}>
      <div className="bracket-head">
        <span className="bracket-no">{T.round(r.round)}</span>
        {STATE_NAME[r.state] ? <span className={`tag bracket-state is-${r.state}`}>{STATE_NAME[r.state]}</span> : null}
      </div>
      <div className="bracket-body">
        {card ? <Art path={card.art} alt="" className={`bracket-img${known ? "" : " is-shadow"}`} /> : <i className="bracket-img" />}
        <div className="bracket-text">
          <strong data-part="foe-name">{known && card ? card.name : T.unknownFoe}</strong>
          <div className="bracket-chips">
            {card ? <TierTag tier={card.tier} /> : null}
            {card?.element ? <ElementChip element={card.element} /> : null}
          </div>
          <KnowledgeBar level={r.level} />
          {card?.hp !== undefined ? <small data-part="foe-hp">{T.foeHp(card.hp)}</small> : null}
          {card?.traits && card.traits.length > 0 ? (
            <small>
              {T.foeTraits}: {card.traits.join(" · ")}
            </small>
          ) : null}
        </div>
      </div>
      {withNews ? (
        r.news ? (
          <p className="bracket-news" data-part="news">
            {P(T.newsLine(r.news.level, r.news.price))}
            {!r.news.verdict.ok ? <em> · {T.newsWhere(placeNameOf("inn", data))}</em> : null}
          </p>
        ) : (
          <p className="bracket-news is-none">{T.newsNone}</p>
        )
      ) : null}
    </div>
  );
}

function PrizeList({ t }: { t: TournamentView }) {
  return (
    <ul className="prize-list" data-part="prizes">
      {(["champion", "runner_up", "out"] as const).map((place) => {
        const p = t.prizes[place];
        const items = p.items.map((i) => `${itemNameOf(data, i.item)} ${i.qty}`).join(" ");
        return (
          <li key={place} data-place={place} className={t.result === place ? "is-mine" : ""}>
            {T.prizeLine(TOURNAMENT_RESULT_NAME[place], items, p.fame)}
          </li>
        );
      })}
    </ul>
  );
}

/** The tournament page (P4-04): the bracket before it, the pause between rounds, and the result after. */
export function TournamentScreen() {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? sectView(game, data) : null), [game]);
  const me = useMemo(() => (game ? playerView(game, data) : null), [game]);
  const { note, say } = useNote(null);
  const [asking, setAsking] = useState(false);
  if (!game || !view || !me) return null;
  const t = view.tournament;
  const back = () => gameActions().go("play");
  const disciple = view.rank !== "none";

  const enter = () => {
    if (!t.enter.ok) {
      gameActions().refuse(t.enter.reason);
      say();
      return;
    }
    setAsking(true);
  };
  const confirmEnter = () => {
    setAsking(false);
    gameActions().perform({ type: "tournament_enter" });
  };
  const next = () => {
    if (!t.next.ok) {
      gameActions().refuse(t.next.reason);
      say();
    } else gameActions().perform({ type: "tournament_next" });
  };
  const nowRound = t.rounds.find((r) => r.state === "current");
  const lastWon = nowRound ? nowRound.round - 1 : 0;
  const slotName = TIME_SLOT_NAME[t.lastSlot];

  return (
    <div className="info-screen sect-screen tournament-page" data-status={t.status}>
      <ScreenHeader title={T.title} backLabel="กลับ" onBack={back} />
      <figure className="sect-scene">
        <Art path="bg/bg_arena.webp" alt="" />
      </figure>
      {note ? <NoteBox note={note} /> : null}

      {t.status === "between" ? (
        <>
          <Panel className="between-card" label={T.betweenTitle(lastWon)}>
            <h3 data-part="between-title">{T.betweenTitle(lastWon)}</h3>
            <Meter label="เลือด" tone="hp" value={t.hp} max={t.maxHp} text={T.betweenHp(t.hp, t.maxHp)} />
            <Meter label="ลมปราณ" tone="qi" value={t.castingQi} max={t.maxCastingQi} text={T.betweenQi(t.castingQi, t.maxCastingQi)} />
            <p className="bt-note">{T.betweenQiNote}</p>
            <p className="bt-note">{T.warnQi(Math.round(t.heal * 100))}</p>
          </Panel>
          <PetWarning />
          <h3 className="section-title">{T.betweenNext}</h3>
          {nowRound ? <FoeCard r={nowRound} withNews={false} /> : null}
          <div className="between-ways">
            <button type="button" className="btn" data-act="loadout" onClick={() => gameActions().go("loadout")}>
              {T.toLoadout}
            </button>
            <button type="button" className="btn" data-act="bag" onClick={() => gameActions().go("bag")}>
              {T.toBag}
            </button>
          </div>
          <Why verdict={t.next} />
          <div className="exam-go">
            <VerdictButton verdict={t.next} label={T.next} tag="next" onPress={next} />
          </div>
        </>
      ) : t.status === "fighting" ? (
        <Panel>
          <p>{T.fighting}</p>
        </Panel>
      ) : t.status === "done" ? (
        <>
          <Panel className="done-card" label={T.doneTitle}>
            <h3 data-part="done-title">{T.doneTitle}</h3>
            <p data-part="done-result">{t.result === "champion" ? T.doneChampion : t.result === "runner_up" ? T.doneRunner : T.doneOut(t.rounds.find((r) => r.state === "lost")?.round ?? 1)}</p>
            <p className="bt-note">{SECT_UI.tournamentDone(TOURNAMENT_RESULT_NAME[t.result])}</p>
            <p className="bt-note">{T.doneNote}</p>
          </Panel>
          <h3 className="section-title">{T.bracket}</h3>
          <div className="bracket">
            {t.rounds.map((r) => (
              <FoeCard key={r.round} r={r} withNews={false} />
            ))}
          </div>
          <Panel label={T.prizes}>
            <h3>{T.prizes}</h3>
            <PrizeList t={t} />
          </Panel>
        </>
      ) : (
        <>
          <Panel className="tournament-intro" label={T.title}>
            <p>{T.intro}</p>
          </Panel>
          <PetWarning />
          <Panel className="warn-card" label={T.warnTitle}>
            <h3>{T.warnTitle}</h3>
            <ul className="warn-list" data-part="warnings">
              <li>{T.warnOnce}</li>
              <li>{T.warnDay}</li>
              <li>{T.warnHours(slotName)}</li>
              <li>{T.warnWho(SECT_RANK_NAME[t.rank], realmName(t.realmMin))}</li>
              <li>{T.warnQi(Math.round(t.heal * 100))}</li>
              <li data-part="pill-warning">{T.warnPill}</li>
              <li className="is-hard">{T.warnHard}</li>
            </ul>
          </Panel>
          <h3 className="section-title">{T.bracket}</h3>
          <Panel className="you-card" label={T.you}>
            <strong>{T.you}</strong>
            <small data-part="you">{T.youLine(me.combat.maxHp, me.combat.atk, me.combat.def, me.combat.spd)}</small>
          </Panel>
          <div className="bracket" data-part="bracket">
            {t.rounds.map((r) => (
              <FoeCard key={r.round} r={r} withNews />
            ))}
          </div>
          <Panel label={T.prizes}>
            <h3>{T.prizes}</h3>
            <PrizeList t={t} />
            <p className="bt-note">{T.winPoints(t.winPoints)}</p>
          </Panel>
          <Panel className="ways-card" label={T.ways}>
            <h3>{T.ways}</h3>
            <div className="between-ways">
              <button type="button" className="btn" data-act="map" onClick={() => gameActions().go("map")}>
                {T.toMap}
              </button>
              <button type="button" className="btn" data-act="loadout" onClick={() => gameActions().go("loadout")}>
                {T.toLoadout}
              </button>
              <button type="button" className="btn" data-act="bag" onClick={() => gameActions().go("bag")}>
                {T.toBag}
              </button>
            </div>
          </Panel>
          {disciple ? <Why verdict={t.enter} /> : null}
          <div className="exam-go">
            <VerdictButton verdict={t.enter} label={T.enter} tag="enter" onPress={enter} />
          </div>
        </>
      )}

      {asking ? (
        <ConfirmSheet title={T.confirmTitle} body={T.confirmBody} yes={T.confirmYes} no={T.confirmNo} onYes={confirmEnter} onNo={() => setAsking(false)} />
      ) : null}
    </div>
  );
}
