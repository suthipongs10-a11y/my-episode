import { useMemo, useState } from "react";
import { exploreView, huntView } from "../../engine";
import { Art } from "../components/Art";
import { ScreenHeader } from "../components/ScreenHeader";
import { data } from "../store/instance";
import { P } from "../world/places";
import { slotNote } from "../store/slots";
import { gameActions, useGame } from "../store/useGame";
import { reasonSentence, reasonShort, SEEK_TEXT as T } from "../text/thai";
import "../styles/events.css";

// The explore button's depth list: one card per forest depth with the engine's
// verdict on it. What exploring costs in time is on the button; what was found is told on the
// main screen, or, when a story begins, by the event screen itself.
export function ExploreScreen() {
  const game = useGame((s) => s.game);
  const [note, setNote] = useState<string | null>(null);
  const depths = useMemo(() => (game ? exploreView(game, data) : []), [game]);
  const arts = useMemo(() => new Map((game ? huntView(game, data).depths : []).map((d) => [d.depth, d.art])), [game]);
  if (!game) return null;
  const store = gameActions();
  return (
    <div className="info-screen explore">
      <ScreenHeader title={P(T.exploreTitle)} backLabel="กลับ" onBack={() => store.go("play")} />
      <p className="bag-hint explore-intro">{T.exploreIntro}</p>
      {note ? <p className="ev-notice explore-note" role="status">{note}</p> : null}
      <ul className="explore-list">
        {depths.map((d) => {
          const ok = d.verdict.ok;
          const art = arts.get(d.depth);
          return (
            <li key={d.depth} className={`explore-card${ok ? "" : " is-locked"}`}>
              {art ? <Art path={art} alt="" className="explore-art" /> : null}
              <div className="explore-body">
                <h3>{d.name}</h3>
                <button
                  type="button"
                  className={`btn btn-primary${ok ? "" : " is-blocked"}`}
                  aria-disabled={!ok}
                  data-depth={d.depth}
                  onClick={() => {
                    if (!d.verdict.ok) {
                      setNote(reasonSentence(d.verdict.reason, { data }));
                      return;
                    }
                    setNote(null);
                    if (store.perform({ type: "explore", depth: d.depth })) store.go("play");
                  }}
                >
                  <span>{T.go}</span>
                  <small>{d.verdict.ok ? slotNote(game, data, { type: "explore", depth: d.depth }) : reasonShort(d.verdict.reason, { data })}</small>
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
