import { useEffect, useMemo, useState } from "react";
import { breakthroughView, type BreakthroughView, type CoreStats, type StepEvent } from "../../engine";
import { useReducedMotion } from "../battle/prefs";
import { Art } from "../components/Art";
import { Meter } from "../components/Meter";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { useReveal } from "../events/useReveal";
import { data } from "../store/instance";
import type { BreakthroughStep } from "../store/gameStore";
import { slotNote } from "../store/slots";
import { gameActions, useGame } from "../store/useGame";
import {
  BREAKTHROUGH_UI as T,
  CORE_STAT_NAME,
  itemNameOf,
  reasonSentence,
  reasonShort,
  requirementLine,
  STAT_GIVES,
} from "../text/thai";
import "../styles/events.css";

const STATS = Object.keys(CORE_STAT_NAME) as (keyof CoreStats)[];
const statusOf = (id: string) => data.statuses.find((s) => s.id === id);
const realmNameOf = (order: number) => data.realms.find((r) => r.order === order)?.name ?? "";
const qualityNameOf = (id: string) => data.realms.flatMap((r) => r.qualities ?? []).find((q) => q.id === id)?.name ?? "";

/** What the screen shows before an attempt: where the player stands, what the step needs, what it risks. */
function Planning({ view }: { view: BreakthroughView }) {
  const [pill, setPill] = useState<string | null>(null);
  const [stat, setStat] = useState<keyof CoreStats | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const game = useGame((st) => st.game);
  const next = view.next;
  if (!next) {
    return (
      <Panel className="bt-card">
        <p className="bt-top">{T.top}</p>
      </Panel>
    );
  }
  const minor = view.statGain?.kind === "one";
  const option = view.chance.pills.find((p) => p.item === pill && p.have > 0) ?? null;
  const chance = option ? option.chance : view.chance.withoutPill;
  const status = statusOf(view.failure.status);
  const qiOk = view.qi.need !== null && view.qi.have >= view.qi.need;
  const needStat = minor && stat === null;
  // The time the attempt takes is the engine's answer for the very action the button sends.
  const goNote = game ? slotNote(game, data, { type: "breakthrough", pill: option ? option.item : null, stat: minor ? stat : null, foundation: view.foundationChoice }) : null;

  const attempt = () => {
    // The engine decides whether the attempt can be made; a missing stat is asked for once nothing else stands in the way.
    if (!view.verdict.ok) {
      setNotice(reasonSentence(view.verdict.reason, { data }));
      return;
    }
    if (needStat) {
      setNotice(reasonSentence({ code: "stat_not_chosen" }, { data }));
      return;
    }
    setNotice(null);
    gameActions().perform({ type: "breakthrough", pill: option ? option.item : null, stat: minor ? stat : null, foundation: view.foundationChoice });
  };
  // A missing stat is the only thing the verdict (asked with any stat) does not know.
  const blocked = !view.verdict.ok || needStat;
  const why = !view.verdict.ok ? reasonShort(view.verdict.reason, { data }) : needStat ? reasonShort({ code: "stat_not_chosen" }, { data }) : null;

  return (
    <>
      <div className="bt-body">
        {/* What is read, not decided: where the step leads, how far the qi has gathered, what it asks. */}
        <Panel className="bt-card bt-realms" label={T.now}>
          <div className="bt-compare">
            <div>
              <small>{T.now}</small>
              <h3>{view.realm.name}</h3>
            </div>
            <span className="bt-arrow" aria-hidden="true">
              ›
            </span>
            <div>
              <small>{T.next}</small>
              <h3 data-part="next-realm">{next.name}</h3>
            </div>
          </div>
          <Meter
            label={T.qiTitle}
            tone="cultivation"
            value={view.qi.have}
            max={view.qi.need ?? view.qi.have}
            text={T.qiText(view.qi.have, view.qi.need ?? view.qi.have)}
          />
          {qiOk ? null : (
            <p className="bt-note" data-part="qi-note">
              {T.qiMissing((view.qi.need ?? 0) - view.qi.have)}
            </p>
          )}
          <details className="bt-more" data-part="power-more">
            <summary>{T.powerTitle}</summary>
            <table className="bt-power" aria-label={T.powerTitle}>
              <tbody>
                {(["maxHp", "atk", "def"] as const).map((k) => (
                  <tr key={k}>
                    <th scope="row">{T.power[k]}</th>
                    <td data-power={`${k}-before`}>{view.power.before[k]}</td>
                    <td aria-hidden="true">›</td>
                    <td data-power={`${k}-after`}>
                      <strong>{view.power.after ? view.power.after[k] : "-"}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="bt-gain">{view.statGain?.kind === "all" ? T.gainAll : T.gainOne}</p>
            {view.foundation ? <p className="bt-gain">{T.foundation(qualityNameOf(view.foundation.quality))}</p> : null}
          </details>
          {/* Conditions that are met fold away; one that is missing stays open, since it is what stops the attempt. */}
          <details className="bt-more" open={view.requirements.some((r) => !r.met)} data-part="reqs">
            <summary>
              {T.reqTitle}
              <span className="bt-sum">{view.requirements.length === 0 ? T.reqNone : view.requirements.every((r) => r.met) ? T.reqAllMet : T.reqSomeMissing}</span>
            </summary>
            <ul className="bt-reqs">
              {view.requirements.map((r, i) => {
                const line = requirementLine(r, { data });
                return (
                  <li key={i} className={r.met ? "is-met" : "is-unmet"} data-met={r.met}>
                    <span className="bt-req-mark">{r.met ? T.met : T.unmet}</span>
                    <span className="bt-req-text">{line.text}</span>
                    {line.progress ? <span className="bt-req-progress">{line.progress}</span> : null}
                  </li>
                );
              })}
            </ul>
            {view.usedOnSuccess.map((u) => (
              <p key={u.item} className="bt-note">
                {T.usedUp(itemNameOf(data, u.item))}
              </p>
            ))}
          </details>
        </Panel>

        {/* What is decided sits together, above the button: the chance, the pill, the stat. */}
        <Panel className="bt-card bt-chance-card" label={T.chanceTitle}>
          <div className="bt-chance-head">
            <h3>{T.chanceTitle}</h3>
            <strong className="bt-chance" data-part="chance">
              {chance}%
            </strong>
          </div>
          <p className="bt-note">
            {T.capped(view.chance.cap)}
            {view.fails > 0 ? ` · ${T.failsSoFar(view.fails)}` : ""}
          </p>
          <details className="bt-more" data-part="parts-more">
            <summary>{T.partsTitle}</summary>
            <ul className="bt-parts">
              {view.chance.parts.map((p) => (
                <li key={p.source} data-source={p.source}>
                  <span>{T.part[p.source]}</span>
                  <strong>{`+${p.percent}%`}</strong>
                </li>
              ))}
              {option ? (
                <li data-source="pill">
                  <span>{T.part.pill}</span>
                  <strong>{`+${option.percent}%`}</strong>
                </li>
              ) : null}
            </ul>
          </details>
          {view.chance.pills.map((p) => {
            const name = itemNameOf(data, p.item);
            const have = p.have > 0;
            const on = pill === p.item && have;
            return (
              <div key={p.item} className="bt-pill">
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-disabled={!have}
                  className={`bt-switch${on ? " is-on" : ""}${have ? "" : " is-blocked"}`}
                  onClick={() => have && setPill(on ? null : p.item)}
                >
                  <span className="bt-knob" aria-hidden="true" />
                  <span className="bt-switch-text">{T.pillSwitch(name)}</span>
                </button>
                <p className="bt-note" data-part="pill-note">
                  {have ? `${T.pillHave(p.have)} · ${T.pillChance(p.chance)}${on ? ` · ${T.pillUsed}` : ""}` : T.pillNone(name)}
                </p>
              </div>
            );
          })}
          {minor ? (
            <div className="bt-statpick">
              <strong className="bt-statpick-title">{T.statTitle}</strong>
              <div className="bt-stats" role="radiogroup" aria-label={T.statTitle}>
                {STATS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={stat === k}
                    className={`bt-stat${stat === k ? " is-on" : ""}`}
                    data-stat={k}
                    onClick={() => setStat(k)}
                  >
                    <Art path={`icon/stat_${k}.webp`} alt="" className="icon icon-28" />
                    <span className="bt-stat-name">{CORE_STAT_NAME[k]}</span>
                  </button>
                ))}
              </div>
              <p className="bt-note" data-part="stat-gives">
                {stat ? STAT_GIVES[stat] : T.statPickHint}
              </p>
            </div>
          ) : null}
        </Panel>
      </div>

      <div className="bt-dock">
        <div className="bt-fail" data-part="fail-price">
          <p>
            <strong>{T.failTitle}</strong> {T.failQi(view.failure.qiLost)}
            {status ? ` · ${T.failStatus(status.name, view.failure.days, status.desc)}` : ""}. {T.failBonus(view.failure.nextBonus)}
          </p>
        </div>
        {notice ? (
          <p className="ev-notice" role="status">
            {notice}
          </p>
        ) : null}
        <button type="button" className={`btn btn-primary bt-go${blocked ? " is-blocked" : ""}`} aria-disabled={blocked} onClick={attempt}>
          <span>{T.go}</span>
          <small>{why ?? goNote}</small>
        </button>
      </div>
    </>
  );
}

/** The attempt told: the qi gathers, then the result, then what changed. */
function Result({ step }: { step: BreakthroughStep }) {
  const reduced = useReducedMotion();
  const events = step.events as StepEvent[];
  const rolled = events.find((e): e is Extract<StepEvent, { type: "breakthrough_rolled" }> => e.type === "breakthrough_rolled");
  const success = rolled?.success ?? false;
  const lines: { key: string; text: string; kind: string }[] = [];
  for (const e of events) {
    switch (e.type) {
      case "item":
        if (e.delta < 0) lines.push({ key: `item:${e.item}`, kind: `item:${e.item}`, text: T.usedPill(itemNameOf(data, e.item)) });
        break;
      case "stat":
        lines.push({ key: `stat:${e.stat}`, kind: `stat:${e.stat}`, text: T.statGain(CORE_STAT_NAME[e.stat], e.delta) });
        break;
      case "foundation_set":
        lines.push({ key: "foundation", kind: "foundation", text: T.foundation(qualityNameOf(e.quality)) });
        break;
      case "cultivated_qi":
        if (e.delta < 0) lines.push({ key: "qi", kind: "qi", text: T.failLost(-e.delta) });
        break;
      case "status_added":
        lines.push({ key: `status:${e.status}`, kind: `status:${e.status}`, text: T.failedStatus(statusOf(e.status)?.name ?? "", e.days) });
        break;
      case "chapter_ended":
        lines.push({ key: "chapter", kind: "chapter", text: T.chapterEnd });
        break;
      default:
        break;
    }
  }
  const after = useMemo(() => breakthroughView(step.after, data), [step]);
  const reached = events.find((e): e is Extract<StepEvent, { type: "realm_reached" }> => e.type === "realm_reached");
  const nextCard = step.view?.next ?? null;
  const art = !success
    ? "cg/cg_breakthrough_fail.webp"
    : nextCard?.stage === "foundation"
      ? "cg/cg_foundation_complete.webp"
      : nextCard?.major && nextCard.stage === "qi_gathering"
        ? "cg/cg_first_qi.webp"
        : "cg/cg_breakthrough_success.webp";
  // gather, result, then one step per line
  const delays = [1500, 700, ...lines.map(() => 320)];
  const reveal = useReveal(step.seq, delays, reduced);
  const stage = reveal.stage;
  const gathering = stage === 0;
  const telling = !reveal.done;
  useEffect(() => {
    gameActions().setTelling(telling);
    return () => gameActions().setTelling(false);
  }, [telling]);
  return (
    <div className="bt-result" data-playing={!reveal.done} data-success={success} onClick={reveal.done ? undefined : reveal.skip}>
      <div className="ev-scroll">
        {gathering ? (
          <div className="bt-gather" data-part="gather">
            <span className="bt-rings" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <h2>{T.gather}</h2>
            <p>{T.gatherLine}</p>
          </div>
        ) : (
          <>
            <figure className="ev-art bt-art">
              <Art path={art} alt="" />
            </figure>
            <div className="ev-body">
              <Panel className="ev-story bt-tale" live label={success ? T.successTitle : T.failedTitle}>
                <h2 className={`ev-title bt-title ${success ? "is-success" : "is-fail"}`} data-part="result-title">
                  {success ? T.successTitle : T.failedTitle}
                </h2>
                {success && reached ? (
                  <>
                    <p className="bt-reached" data-part="reached">
                      {T.reached(realmNameOf(reached.realm))}
                    </p>
                    {step.view && after ? (
                      <table className="bt-power bt-power-result">
                        <tbody>
                          {(["maxHp", "atk", "def"] as const).map((k) => (
                            <tr key={k}>
                              <th scope="row">{T.power[k]}</th>
                              <td data-power={`${k}-before`}>{step.view?.power.before[k]}</td>
                              <td aria-hidden="true">›</td>
                              <td data-power={`${k}-after`}>
                                <strong>{after.power.before[k]}</strong>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : null}
                    <p className="bt-note">{T.fillLine}</p>
                  </>
                ) : null}
                <ul className="ev-ledger">
                  {lines.map((l, i) =>
                    stage >= 2 + i ? (
                      <li key={l.key} className="ev-line tone-note" data-kind={l.kind}>
                        <span className="ev-dot" aria-hidden="true" />
                        <span className="ev-line-label">{l.text}</span>
                      </li>
                    ) : null,
                  )}
                </ul>
                {!success && after && stage >= 1 ? (
                  <p className="bt-next-chance" data-part="next-chance">
                    {T.nextChance(after.chance.withoutPill)}
                  </p>
                ) : null}
              </Panel>
            </div>
          </>
        )}
      </div>
      <div className="ev-dock">
        {reveal.done ? (
          <button type="button" className="btn btn-primary ev-next" onClick={() => gameActions().finishBreakthrough()}>
            {success ? T.done : T.again}
          </button>
        ) : (
          <p className="ev-hint">{T.tapSkip}</p>
        )}
      </div>
    </div>
  );
}

/** The breakthrough screen (P3-03): the step, its price, one button; the result takes the screen over after it. */
export function BreakthroughScreen() {
  const game = useGame((s) => s.game);
  const step = useGame((s) => s.breakthroughStep);
  const previous = useGame((s) => s.previous);
  const view = useMemo(() => (game ? breakthroughView(game, data) : null), [game]);
  if (!game || !view) return null;
  if (step) return <Result step={step} />;
  return (
    <div className="bt-screen">
      <ScreenHeader title={T.title} backLabel="กลับ" onBack={() => gameActions().go(previous === "breakthrough" ? "play" : previous)} />
      <Planning key={`${view.realm.order}-${view.fails}`} view={view} />
    </div>
  );
}
