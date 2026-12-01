import { useEffect, useMemo, useRef, useState } from "react";
import { eventView, type EventChoiceView, type EventView, playerView, slotsLeft } from "../../engine";
import { useReducedMotion } from "../battle/prefs";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { ChoiceButton, type Purse } from "../events/ChoiceButton";
import { buildTale, type Tale } from "../events/tale";
import { useReveal } from "../events/useReveal";
import { sceneArtFor } from "../layout/sceneArt";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { PET_UI } from "../text/phase4";
import { EVENT_UI as T, layoutStory, reasonSentence, relationLevelName } from "../text/thai";
import "../styles/events.css";
import "../styles/phase4.css";

/** The picture of the event, with the character standing on it when there is one. */
function EventArt({ view, fallback }: { view: EventView; fallback: string | null }) {
  const art = view.art ?? fallback;
  // A scene of a place (bg/) has room for the character to stand in; an illustration (cg/) does not.
  const illustration = view.art !== null && view.art.startsWith("cg/");
  return (
    <figure className="ev-art">
      {art ? <Art path={art} alt="" /> : null}
      {view.npc ? (
        <div className={`ev-npc${view.npc.relation.level < 0 ? " is-cold" : ""}${illustration ? " is-named-only" : ""}`}>
          {illustration ? null : <Art path={view.npc.art} alt={view.npc.name} className="ev-npc-face" />}
          <figcaption>
            <strong>{view.npc.name}</strong>
            <span>{relationLevelName(view.npc.relation.level)}</span>
          </figcaption>
        </div>
      ) : null}
    </figure>
  );
}

/** The steps an outcome is told in: the chosen choice stays, a check holds its breath, then the verdict, the words, each change. */
function stepsOf(tale: Tale): { names: string[]; delays: number[] } {
  const names = ["chosen"];
  const delays = [380];
  if (tale.check) {
    names.push("suspense", "verdict");
    delays.push(900, 600);
  }
  names.push("outcome");
  delays.push(tale.lines.length > 0 ? 700 : 400);
  tale.lines.forEach((_, i) => {
    names.push(`line${i}`);
    delays.push(320);
  });
  if (tale.petJoined !== null) {
    names.push("pet");
    delays.push(900);
  }
  if (tale.fightFoe !== null) {
    names.push("fight");
    delays.push(300);
  }
  return { names, delays };
}

function Outcome({ view, tale, names, stage, scroll }: { view: EventView; tale: Tale; names: string[]; stage: number; scroll: React.RefObject<HTMLDivElement | null> }) {
  const at = (n: string) => names.indexOf(n);
  const reached = (n: string) => at(n) >= 0 && stage >= at(n);
  const suspense = tale.check !== null && stage >= at("suspense") && stage < at("verdict");
  useEffect(() => {
    const el = scroll.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [stage, scroll]);
  return (
    <Panel className="ev-story ev-tale" label={view.title} live>
      <h2 className="ev-title">{view.title}</h2>
      {suspense ? (
        <p className="ev-suspense" data-part="suspense">
          <span className="ev-ring" aria-hidden="true" />
          {T.suspense}
        </p>
      ) : null}
      {tale.check && reached("verdict") ? (
        <div className={`ev-verdict ${tale.check.success ? "is-success" : "is-fail"}`} data-part="verdict" data-success={tale.check.success}>
          <strong>{tale.check.success ? T.success : T.fail}</strong>
          <span>{T.verdictLine(tale.check.stat, tale.check.chance)}</span>
        </div>
      ) : null}
      {tale.outcome !== null && reached("outcome") ? (
        <p className="ev-outcome" data-part="outcome">
          {layoutStory(tale.outcome)}
        </p>
      ) : null}
      {tale.lines.length > 0 && reached("line0") ? <h3 className="ev-changes-title">{T.changes}</h3> : null}
      <ul className="ev-ledger" aria-label={T.changes}>
        {tale.lines.map((l, i) =>
          reached(`line${i}`) ? (
            <li key={l.key} className={`ev-line tone-${l.tone}`} data-kind={l.kind} data-delta={l.data}>
              {l.icon ? <Art path={l.icon} alt="" className={`icon ${l.face ? "icon-face" : "icon-28"}`} /> : <span className="ev-dot" aria-hidden="true" />}
              <span className="ev-line-label">{l.label}</span>
              {l.amount ? <strong className="ev-line-amount">{l.amount}</strong> : null}
            </li>
          ) : null,
        )}
      </ul>
      {tale.petJoined !== null && reached("pet") ? (
        <figure className="pet-join" data-part="pet-joined">
          <Art path="cg/cg_pet_bond.webp" alt="" />
          <figcaption>
            <strong>{PET_UI.joinedTitle(data.pets.find((p) => p.id === tale.petJoined)?.name ?? "")}</strong>
            <span>{PET_UI.joinedBody}</span>
          </figcaption>
        </figure>
      ) : null}
      {tale.fightFoe !== null && reached("fight") ? (
        <p className="ev-fight-line" data-part="fight">
          {T.fightLine(tale.fightFoe)}
        </p>
      ) : null}
      {tale.nextEvent && stage >= names.length - 1 ? <p className="ev-more">{T.moreStory}</p> : null}
    </Panel>
  );
}

/**
 * The screen of an event (P3-03). It holds the game whenever one waits: the
 * story and the choices; after a choice, the outcome told beat by beat from
 * the engine's own record. Nothing of an outcome is on the page before.
 */
export function EventScreen() {
  const game = useGame((s) => s.game);
  const step = useGame((s) => s.eventStep);
  const reduced = useReducedMotion();
  const scroll = useRef<HTMLDivElement>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const live = useMemo(() => (game && !step ? eventView(game, data) : null), [game, step]);
  const view = step ? step.view : live;
  const scene = useMemo(() => (game ? sceneArtFor(playerView(game, data)) : null), [game]);
  const tale = useMemo(() => (step ? buildTale(step, data) : null), [step]);
  const plan = useMemo(() => (tale ? stepsOf(tale) : { names: [] as string[], delays: [] as number[] }), [tale]);
  const reveal = useReveal(step ? step.seq : 0, plan.delays, reduced);

  // What a price is taken from, as it was before the choice (the numbers after it are told by the outcome).
  const purse = useMemo<Purse | null>(() => {
    const g = step ? step.before : game;
    if (!g) return null;
    const p = playerView(g, data);
    return { hp: p.hp, maxHp: p.combat.maxHp, slotsLeft: slotsLeft(g) };
  }, [game, step]);
  // The soft entrance of the special ways: any tap settles it at once.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    setNotice(null);
    setSettled(false);
    const t = setTimeout(() => setSettled(true), 1100);
    return () => clearTimeout(t);
  }, [view?.id]);
  const telling = step !== null && !reveal.done;
  useEffect(() => {
    gameActions().setTelling(telling);
    return () => gameActions().setTelling(false);
  }, [telling]);
  if (!view || !purse) return null;

  const press = (c: EventChoiceView) => {
    if (!c.verdict.ok) {
      // A choice that cannot be taken changes nothing; the player is only told why.
      setNotice(reasonSentence(c.verdict.reason, { data }));
      return;
    }
    setNotice(null);
    gameActions().perform({ type: "choose", event: view.id, choice: c.index });
  };

  const playing = step !== null && tale !== null && !reveal.done;
  const stage = reveal.stage;
  return (
    <div className="event-screen" data-playing={playing} onClick={playing ? reveal.skip : undefined} onPointerDownCapture={() => setSettled(true)}>
      <div className="ev-scroll" ref={scroll}>
        <EventArt view={view} fallback={scene} />
        <div className="ev-body">
          {step && tale ? (
            <Outcome view={view} tale={tale} names={plan.names} stage={stage} scroll={scroll} />
          ) : (
            <Panel className="ev-story" label={view.title}>
              <h2 className="ev-title">{view.title}</h2>
              <p className="ev-text">{layoutStory(view.text)}</p>
            </Panel>
          )}
        </div>
      </div>
      <div className={`ev-dock${settled ? " is-settled" : ""}`} role="group" aria-label={T.choices}>
        {notice ? (
          <p className="ev-notice" role="status">
            {notice}
          </p>
        ) : null}
        {step && tale ? (
          reveal.done ? (
            <button type="button" className="btn btn-primary ev-next" onClick={() => gameActions().finishEvent()}>
              {tale.fightFoe !== null ? T.toFight : T.next}
            </button>
          ) : (
            <>
              {view.choices.map((c) =>
                c.index === step.choice ? (
                  <ChoiceButton key={c.index} eventId={view.id} purse={purse} choice={{ ...c, verdict: { ok: true } }} state="chosen" onPress={() => undefined} />
                ) : stage === 0 ? (
                  <ChoiceButton key={c.index} eventId={view.id} purse={purse} choice={c} state="fading" onPress={() => undefined} />
                ) : null,
              )}
              <p className="ev-hint">{T.tapSkip}</p>
            </>
          )
        ) : (
          view.choices.map((c) => <ChoiceButton key={c.index} eventId={view.id} purse={purse} choice={c} onPress={press} />)
        )}
      </div>
    </div>
  );
}
