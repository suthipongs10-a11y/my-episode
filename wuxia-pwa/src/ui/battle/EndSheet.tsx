import { useEffect, useState } from "react";
import { canDo, huntView, playerView } from "../../engine";
import { Art } from "../components/Art";
import { ConfirmSheet, Sheet } from "../components/Sheet";
import { data } from "../store/instance";
import { P } from "../world/places";
import { slotNote } from "../store/slots";
import { gameActions, useGame } from "../store/useGame";
import type { FightReport, ItemTotal } from "../store/fightReport";
import {
  HUNT_TEXT,
  itemNameOf,
  monsterNameOf,
  reasonShort,
  REPORT_TEXT as R,
} from "../text/thai";
import { FOREST_EXIT, LOW_HP_RATIO, RISK_LOUD_KINDS } from "./constants";
import { ExamEnd, TournamentEnd } from "./SectEnd";
import { PET_UI } from "../text/phase4";
import { markTipSeen, tipSeen } from "./prefs";

const itemArt = (id: string): string | null => data.items.find((i) => i.id === id)?.art ?? null;

function ItemRows({ items }: { items: readonly ItemTotal[] }) {
  return (
    <>
      {items.map((x) => (
        <li key={x.item} className="end-row">
          {itemArt(x.item) ? <Art path={itemArt(x.item) ?? ""} alt="" className="icon icon-32" /> : <i className="icon icon-32" />}
          <span className="end-name">{itemNameOf(data, x.item)}</span>
          <strong className="end-qty">{R.qty(x.qty)}</strong>
        </li>
      ))}
    </>
  );
}

function Gains({ report }: { report: FightReport }) {
  const any = report.items.length > 0 || report.coins > 0 || report.qi > 0 || report.petBond > 0;
  return (
    <section className="end-gains" aria-label={R.gain}>
      <h4>{R.gain}</h4>
      <ul>
        {report.coins > 0 ? (
          <li className="end-row" data-kind="coins">
            <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-32" />
            <span className="end-name">{R.coins(report.coins)}</span>
          </li>
        ) : null}
        {report.qi > 0 ? (
          <li className="end-row" data-kind="qi">
            <Art path="icon/stat_qi.webp" alt="" className="icon icon-32" />
            <span className="end-name">{R.qi(report.qi)}</span>
          </li>
        ) : null}
        <ItemRows items={report.items} />
        {report.petBond > 0 ? (
          <li className="end-row" data-kind="pet-bond">
            <Art path="icon/nav_pet.webp" alt="" className="icon icon-32" />
            <span className="end-name">{PET_UI.winBond(report.petBond)}</span>
          </li>
        ) : null}
      </ul>
      {any ? null : <p className="end-none">{R.noItems}</p>}
    </section>
  );
}

/** The loot of this outing that is still carried and that a defeat would take, as the engine says (huntView.atRisk). */
export function AtRisk({ items, withLine = true }: { items: readonly ItemTotal[]; withLine?: boolean }) {
  if (items.length === 0) return null;
  return (
    <section className="end-risk" aria-label={R.atRisk.title}>
      <h4>{R.atRisk.title}</h4>
      <ul>
        <ItemRows items={items} />
      </ul>
      {withLine ? <p className="end-safe">{R.atRisk.line}</p> : null}
    </section>
  );
}

function Extras({ report }: { report: FightReport }) {
  return (
    <>
      {report.knowledge.length > 0 ? (
        <section className="end-know" aria-label={R.knowledgeTitle}>
          <h4>{R.knowledgeTitle}</h4>
          <ul>
            {report.knowledge.map((k) => (
              <li key={`${k.monster}-${k.level}`}>
                <button
                  type="button"
                  className="end-know-link"
                  aria-label={`${R.knowledge(monsterNameOf(data, k.monster), k.level)} ${R.knowledgeOpen}`}
                  onClick={() => {
                    // Close the sheet first: that sends the player to the hunting screen or home, which is where "back" returns to.
                    gameActions().closeEnded();
                    gameActions().openMonster(k.monster);
                  }}
                >
                  <span>{R.knowledge(monsterNameOf(data, k.monster), k.level)}</span>
                  <small>{R.knowledgeOpen}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {report.lootLost.length > 0 ? (
        <section className="end-lost" aria-label={R.lootLost}>
          <h4>{R.lootLost}</h4>
          <ul>
            <ItemRows items={report.lootLost} />
          </ul>
        </section>
      ) : null}
    </>
  );
}

/** The sheet at the end of a fight or a streak. Drawn over the stage (a fight) or the hunting screen (a streak). */
export function EndSheet() {
  const ended = useGame((s) => s.ended);
  const game = useGame((s) => s.game);
  const [asking, setAsking] = useState(false);
  // The first defeat on this device says where to find the way to win; it is told once.
  const lostNow = ended?.report.kind === "lost" || ended?.report.streak?.lost === true;
  const [tellWay] = useState(() => !tipSeen("defeat"));
  useEffect(() => {
    if (lostNow) markTipSeen("defeat");
  }, [lostNow]);
  if (!ended || !game) return null;
  const { report, stage } = ended;
  const store = gameActions();
  const T = R;

  // P4-04: the sect's fights end on their own sheets; nobody carries the player home from them.
  if (report.exam) return <ExamEnd report={report} />;
  if (report.tournament) return <TournamentEnd report={report} />;

  if (report.kind === "lost" || report.streak?.lost) {
    return (
      <div className="defeat" role="dialog" aria-modal="true" aria-label={T.lost.title}>
        <Art path="cg/cg_defeat_rescue.webp" alt="" className="defeat-art" />
        <div className="defeat-body">
          <h2>{T.lost.title}</h2>
          <p>{P(T.lost.body)}</p>
          {report.streak ? <p className="defeat-streak">{T.streak.rounds(report.streak.fought, report.streak.won)}</p> : null}
          <section className="defeat-lost" aria-label={T.lost.title}>
            <ul>
              <li className="end-row">
                <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-28" />
                <span className="end-name">{T.lost.coins(report.coinsLost)}</span>
              </li>
              {report.itemsTaken.length > 0 ? (
                <>
                  <li className="end-sub">{T.lost.items}</li>
                  <ItemRows items={report.itemsTaken} />
                </>
              ) : (
                <li className="end-none">{T.lost.nothing}</li>
              )}
            </ul>
          </section>
          <p className="defeat-note">{T.lost.dayOver}</p>
          {tellWay ? <p className="defeat-way">{P(T.lost.way)}</p> : null}
          <button type="button" className="btn btn-primary" onClick={() => store.closeEnded()}>
            {P(T.lost.button)}
          </button>
        </div>
      </div>
    );
  }

  if (report.kind === "streak" && report.streak) {
    const s = report.streak;
    return (
      <Sheet label={T.streak.title} onClose={() => store.closeEnded()}>
        <h3 className="sheet-title">{T.streak.title}</h3>
        <p className="sheet-body end-streak-line">
          {T.streak.rounds(s.fought, s.won)} · {T.streak.hpLost(s.hpLost)}
        </p>
        <p className="sheet-body">{monsterNameOf(data, report.foe)}</p>
        <Gains report={report} />
        {report.used.length > 0 ? (
          <section className="end-used" aria-label={T.streak.used}>
            <h4>{T.streak.used}</h4>
            <ul>
              <ItemRows items={report.used} />
            </ul>
          </section>
        ) : null}
        <Extras report={report} />
        <div className="sheet-buttons">
          <button type="button" className="btn btn-primary" onClick={() => store.closeEnded()}>
            {T.streak.button}
          </button>
        </div>
      </Sheet>
    );
  }

  if (report.kind === "fled" || report.kind === "foe_fled") {
    const text = report.kind === "fled" ? T.fled : T.foeFled;
    return (
      <Sheet label={text.title} onClose={() => store.closeEnded()}>
        <h3 className="sheet-title">{text.title}</h3>
        <p className="sheet-body">{text.body}</p>
        {report.coins > 0 || report.qi > 0 || report.items.length > 0 ? <Gains report={report} /> : null}
        <Extras report={report} />
        <div className="sheet-buttons">
          <button type="button" className="btn btn-primary" onClick={() => store.closeEnded()}>
            {game.location === "forest" ? T.backToHunt : T.home}
          </button>
        </div>
      </Sheet>
    );
  }

  // Won.
  const inForest = game.location === "forest";
  const depth = stage?.depth ?? null;
  const again = depth === null ? null : canDo(game, data, { type: "hunt", depth });
  const view = playerView(game, data);
  const low = view.hp < view.combat.maxHp * LOW_HP_RATIO;
  const huntAgain = () => {
    if (depth !== null) store.perform({ type: "hunt", depth });
  };
  const leave = () => {
    store.perform({ type: "travel", to: FOREST_EXIT });
    store.closeEnded();
  };
  const foeName = monsterNameOf(data, report.foe);
  const risk = inForest ? huntView(game, data).atRisk : [];
  const loud = risk.length >= RISK_LOUD_KINDS;

  return (
    <>
      <Sheet label={T.won.title} onClose={() => store.closeEnded()}>
        <h3 className="sheet-title end-title">{T.won.title}</h3>
        <p className="sheet-body">{T.won.sub(foeName)}</p>
        <Gains report={report} />
        <Extras report={report} />
        <AtRisk items={risk} />
        <div className="sheet-buttons">
          {again ? (
            <button
              type="button"
              className={`btn btn-primary${again.ok ? "" : " is-blocked"}`}
              aria-disabled={!again.ok}
              onClick={() => (again.ok ? (low ? setAsking(true) : huntAgain()) : store.refuse(again.reason))}
            >
              <span>{T.huntAgain}</span>
              <small>{again.ok ? (depth === null ? null : slotNote(game, data, { type: "hunt", depth })) : reasonShort(again.reason, { data })}</small>
            </button>
          ) : null}
          {inForest ? (
            <>
              <button type="button" className="btn" onClick={() => store.closeEnded()}>
                {T.backToHunt}
              </button>
              <button type="button" className={`btn${loud ? " btn-primary" : ""}`} onClick={leave} data-loud={loud ? "1" : undefined}>
                <span>{T.leaveForest}</span>
                {loud ? <small>{T.leaveForestNote}</small> : null}
              </button>
            </>
          ) : (
            <button type="button" className="btn" onClick={() => store.closeEnded()}>
              {T.home}
            </button>
          )}
        </div>
      </Sheet>
      {asking ? (
        <ConfirmSheet
          title={HUNT_TEXT.lowHpTitle}
          body={HUNT_TEXT.lowHpBody}
          yes={HUNT_TEXT.lowHpYes}
          no={HUNT_TEXT.lowHpNo}
          onYes={() => {
            setAsking(false);
            huntAgain();
          }}
          onNo={() => setAsking(false)}
        />
      ) : null}
    </>
  );
}
