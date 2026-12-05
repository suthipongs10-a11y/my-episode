// A duel (ON-03) on the battle board: the server holds the fight, the board draws
// the views it sends, turn by turn. Giving up asks first; the end is a sheet that
// says who won and what happened to the places on the ladder.
import { useMemo, useState } from "react";
import { duelData } from "../../engine";
import type { DuelView, QuotaView } from "../../platform/arenaApi";
import { ConfirmSheet, Sheet } from "../components/Sheet";
import { data } from "../store/instance";
import { arenaActions, useArena } from "../store/useArena";
import { useGame } from "../store/useGame";
import { DUEL_UI as D, RESULT_UI as R } from "../text/arena";
import { type BattleSource, BattleBoard } from "./BattleScreen";
import "../styles/arena.css";

/** What the end of a duel says, one sentence per thing that happened. */
export function resultLines(duel: DuelView): string[] {
  const r = duel.result;
  if (!r) return [];
  const lines: string[] = [];
  if (duel.mode === "hunt") {
    lines.push(r.outcome === "won" ? R.huntWon : R.keptHunt);
    return lines;
  }
  if (r.outcome === "won") {
    if (r.swapped) lines.push(duel.myRank !== null && r.rank !== null ? R.swapped(duel.myRank, r.rank) : R.swappedNoFrom(r.rank ?? 0));
    else if (r.ladderMoved) lines.push(R.ladderMoved);
  } else {
    lines.push(R.keptLost);
  }
  if (r.rank !== null) lines.push(R.rankNow(r.rank));
  return lines;
}

/** The result sheet, drawn from a finished duel and the day's quota. */
export function DuelResultSheet({ duel, quota, onClose }: { duel: DuelView; quota: QuotaView | null; onClose: () => void }) {
  const r = duel.result;
  if (!r) return null;
  const title = r.outcome === "won" ? R.won : r.forfeit ? R.forfeit : R.lost;
  const left = quota ? Math.max(0, quota.daily - quota.used) : null;
  return (
    <Sheet label={title} onClose={onClose}>
      <div className="duel-result" data-part="duel-result" data-outcome={r.outcome} data-swapped={r.swapped ? "1" : "0"} data-moved={r.ladderMoved ? "1" : "0"}>
        <h3 className="sheet-title end-title">{title}</h3>
        <p className="sheet-body">{R.sub(duel.opponent.name)}</p>
        {resultLines(duel).map((l) => (
          <p key={l} className="sheet-body">
            {l}
          </p>
        ))}
        {quota && left !== null ? <p className="sheet-body">{R.quotaLeft(left, quota.daily)}</p> : null}
      </div>
      <div className="sheet-buttons">
        <button type="button" className="btn btn-primary" data-act="duel-done" onClick={onClose}>
          {R.done}
        </button>
      </div>
    </Sheet>
  );
}

/** Drawn by App whenever a duel is on screen. */
export function DuelScreen() {
  const duel = useArena((s) => s.duel);
  const events = useArena((s) => s.events);
  const step = useArena((s) => s.step);
  const stage = useArena((s) => s.stage);
  const waiting = useArena((s) => s.waiting);
  const quota = useArena((s) => s.quota);
  const game = useGame((s) => s.game);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const ddata = useMemo(() => (duel ? duelData(data, duel.foe) : data), [duel?.foe]);
  if (!duel || !game) return null;

  const active = duel.status === "active";
  const src: BattleSource = {
    data: ddata,
    view: duel.fight,
    step,
    events,
    ended: duel.status === "done" && duel.result ? { kind: duel.result.outcome, stage } : null,
    protagonist: game.origin.protagonist,
    armed: game.equipment.weapon != null,
    location: game.location,
    city: game.city,
    waiting,
    send: (command, say) => {
      setNote(null);
      void arenaActions()
        .command(command)
        .then((text) => say(text));
    },
    stepDone: (seq) => arenaActions().finishStep(seq),
    topAction:
      active && !step && !waiting ? (
        <button type="button" className="duel-forfeit" data-act="forfeit" onClick={() => setAsking(true)}>
          {D.forfeit}
        </button>
      ) : (
        <span className="duel-forfeit-gap" aria-hidden="true" />
      ),
    sheet: <DuelResultSheet duel={duel} quota={quota} onClose={() => arenaActions().closeDuel()} />,
    extra: (
      <>
        {note ? (
          <p className="duel-note" role="alert">
            {note}
          </p>
        ) : null}
        {asking ? (
          <ConfirmSheet
            title={D.forfeitTitle}
            body={D.forfeitBody}
            yes={D.forfeitYes}
            no={D.forfeitNo}
            onYes={() => {
              setAsking(false);
              void arenaActions()
                .forfeit()
                .then((t) => setNote(t));
            }}
            onNo={() => setAsking(false)}
          />
        ) : null}
      </>
    ),
  };
  return <BattleBoard src={src} />;
}
