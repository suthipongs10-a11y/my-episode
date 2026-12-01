import { useMemo } from "react";
import { eventView, type EventChoiceView } from "../../engine";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { CHECK_STAT_NAME, costPartText, EVENT_SCREEN_TEXT as T, reasonShort } from "../text/thai";

/** The small line under a choice: its chance, what it costs, or why it cannot be chosen. */
function noteOf(c: EventChoiceView): string | null {
  if (!c.verdict.ok) return reasonShort(c.verdict.reason, { data });
  if (c.check) return T.odds(CHECK_STAT_NAME[c.check.stat], c.check.chance);
  if (c.cost.length > 0) return T.cost(c.cost.map((p) => costPartText(p, { data })).join(" "));
  return null;
}

// An interim event screen (P3-01): the waiting event as text and one button per
// choice, drawn whenever an event waits. The real screen is P3-03's.
export function EventScreen() {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? eventView(game, data) : null), [game]);
  if (!view) return null;
  return (
    <div className="info-screen event">
      {view.art ? (
        <figure className="scene">
          <Art path={view.art} alt={view.title} />
        </figure>
      ) : null}
      <Panel className="narration" label={view.title}>
        <h3>{view.title}</h3>
        <p>{view.text}</p>
      </Panel>
      <div className="actions" role="group" aria-label={T.choices}>
        {view.choices.map((c) => {
          const note = noteOf(c);
          return (
            <button
              key={c.index}
              type="button"
              className={`btn${c.verdict.ok ? " btn-primary" : " is-blocked"}`}
              aria-disabled={!c.verdict.ok}
              onClick={() => gameActions().perform({ type: "choose", event: view.id, choice: c.index })}
            >
              {c.label}
              {note ? <small className="action-note">{` · ${note}`}</small> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
