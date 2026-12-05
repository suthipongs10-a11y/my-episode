import { useMemo } from "react";
import { type CoreStats, trainingView, type TrainingStatView } from "../../engine";
import { Art } from "../components/Art";
import { Meter } from "../components/Meter";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { data } from "../store/instance";
import { placeNameOf as placeName } from "../world/places";
import { slotNote } from "../store/slots";
import { gameActions, useGame } from "../store/useGame";
import { CORE_STAT_NAME, reasonSentence, reasonShort, STAT_GIVES } from "../text/thai";
import { statEffectLine, TRAINING_UI as T } from "../text/training";
import "../styles/events.css";
import "../styles/phase4.css";

const realmNameOf = (order: number) => data.realms.find((r) => r.order === order)?.name ?? "";
const placeNameOf = (id: string) => placeName(id, data);

/** One stat: where it stands, the bar of training points, what the next +1 gives, and its button. */
function StatCard({ s }: { s: TrainingStatView }) {
  const game = useGame((st) => st.game);
  const name = CORE_STAT_NAME[s.stat as keyof CoreStats];
  const action = { type: "train_stat", stat: s.stat } as const;
  const note = game && s.verdict.ok ? slotNote(game, data, action) : null;
  const why = s.verdict.ok ? null : reasonShort(s.verdict.reason, { data });
  const press = () => {
    if (!s.verdict.ok) {
      gameActions().refuse(s.verdict.reason);
      return;
    }
    gameActions().perform(action);
  };
  return (
    <Panel className={`bt-card train-card${s.atCap ? " is-cap" : ""}`} label={name}>
      <div className="train-head">
        <Art path={`icon/stat_${s.stat}.webp`} alt="" className="icon icon-28" />
        <h3>{name}</h3>
        <strong className="train-value" data-part="value">
          {s.base}
        </strong>
      </div>
      <p className="bt-note">{T.now(s.base, s.effective)} · {STAT_GIVES[s.stat as keyof CoreStats]}</p>
      {s.need === null ? (
        <p className="bt-note is-lack" data-part="cap">
          {T.atCap(s.cap)}
        </p>
      ) : (
        <Meter label={`${T.title} ${name}`} tone="cultivation" value={s.points} max={s.need} text={T.points(s.points, s.need)} />
      )}
      {s.perSession !== null && s.sessions !== null ? (
        <p className="bt-note" data-part="sessions">
          {T.perSession(s.perSession)} · {T.sessions(s.sessions)}
        </p>
      ) : null}
      <div className="train-gains" data-part="gains">
        <small>{T.gainsTitle}</small>
        <ul>
          {s.gains.length === 0 ? <li>{T.noGain}</li> : s.gains.map((g) => <li key={g.kind} data-gain={g.kind}>{statEffectLine(g)}</li>)}
        </ul>
      </div>
      <button
        type="button"
        className={`btn btn-primary train-go${s.verdict.ok ? "" : " is-blocked"}`}
        aria-disabled={!s.verdict.ok}
        data-stat={s.stat}
        onClick={press}
      >
        <span>{T.go(name)}</span>
        <small>{why ?? note}</small>
      </button>
    </Panel>
  );
}

/** P4-08: training the five core stats, at home or (for a disciple) at the sect yard. */
export function TrainingScreen() {
  const game = useGame((s) => s.game);
  const previous = useGame((s) => s.previous);
  const view = useMemo(() => (game ? trainingView(game, data) : null), [game]);
  if (!game || !view) return null;
  return (
    <div className="bt-screen train-screen">
      <ScreenHeader title={T.title} backLabel="กลับ" onBack={() => gameActions().go(previous === "training" ? "play" : previous)} />
      <div className="bt-body">
        <Panel className="bt-card" label={T.title}>
          <p className="bt-note">{T.intro}</p>
          <p className="bt-note" data-part="cap-line">
            {T.capLine(view.cap, realmNameOf(view.realm))} {view.nextCap === null ? T.noNextCap : T.nextCapLine(view.nextCap)}
          </p>
          <p className="bt-note">{T.otherWays}</p>
          {view.here ? null : (
            <p className="bt-note is-lack" data-part="not-here">
              {view.why.ok ? T.place(placeNameOf(view.place)) : reasonSentence(view.why.reason, { data })}
            </p>
          )}
        </Panel>
        {view.stats.map((s) => (
          <StatCard key={s.stat} s={s} />
        ))}
      </div>
    </div>
  );
}
