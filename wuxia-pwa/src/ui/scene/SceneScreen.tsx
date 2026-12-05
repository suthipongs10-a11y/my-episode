import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { useReducedMotion } from "../battle/prefs";
import { Art } from "../components/Art";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { SCENE_TEXT, SCENE_WORDS } from "../text/scenes";
import { useReveal } from "../events/useReveal";
import { playerView } from "../../engine";
import { heroSceneArt, sceneArtFor } from "../layout/sceneArt";
import type { GameStoreState } from "../store/gameStore";
import { ONLINE_TEXT } from "../text/online";
import { sceneMs, splitMs, useSceneSpeed } from "./pace";
import { buildScene, type SceneEffect, sceneKindOf } from "./plan";
import "../styles/scene.css";

/** How many little pieces each effect is drawn from. */
const PIECES: Record<SceneEffect, number> = { qi: 12, dust: 14, sky: 16, steps: 10, bubbles: 5, glow: 6, mist: 9, sweep: 10, slash: 6 };

/** A fixed scatter, so a scene looks the same each time it is told. */
function piece(i: number, n: number): CSSProperties {
  const a = (i * 7919 + 13) % 97;
  const b = (i * 104729 + 7) % 89;
  return {
    "--i": i,
    "--n": n,
    "--x": `${6 + (a % 88)}%`,
    "--y": `${8 + (b % 80)}%`,
    "--s": `${6 + (a % 11)}px`,
    "--w": `${((a + b) % 20) / 10}s`,
    "--d": `${2.4 + (b % 18) / 10}s`,
  } as CSSProperties;
}

function Effects({ effect }: { effect: SceneEffect }) {
  const n = PIECES[effect];
  return (
    <div className={`scene-fx fx-${effect}`} aria-hidden="true" data-part="effects">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} style={piece(i, n)} />
      ))}
    </div>
  );
}

/** The opening of a scene whose ending has not come from the server yet. A tap does nothing: the answer is on its way. */
function SceneWaiting({ step }: { step: NonNullable<GameStoreState["scene"]> }) {
  const kind = sceneKindOf(step.action);
  const view = playerView(step.before, data);
  const art = kind ? (heroSceneArt(kind, view, undefined, undefined) ?? sceneArtFor(view)) : null;
  return (
    <div className={`scene-screen scene-${kind ?? "work"}`} data-scene={kind ?? ""} data-waiting="true" role="status" aria-live="polite">
      {art ? <Art path={art} alt="" className="scene-bg" /> : <div className="scene-bg scene-bg-none" />}
      <div className="scene-shade" aria-hidden="true" />
      <div className="scene-head">
        <strong>{kind ? SCENE_WORDS[kind].title : ""}</strong>
        <span>{view.location?.name ?? ""}</span>
      </div>
      <div className="scene-foot">
        <p className="scene-skip">{ONLINE_TEXT.waiting}</p>
      </div>
    </div>
  );
}

/**
 * The scene between pressing a button that takes time and reading what it did
 * (P4-07). Covers the content area under the top bar, which keeps the numbers
 * from before. A tap anywhere ends it at once; the result is on the screen
 * behind, exactly as it would be had the scene run out.
 */
export function SceneScreen() {
  const step = useGame((s) => s.scene);
  const reduced = useReducedMotion();
  const [speed] = useSceneSpeed();
  const plan = useMemo(() => (step && step.after ? buildScene(step.action, step.before, step.after, data, step.turn) : null), [step]);
  const total = step && plan ? sceneMs(plan.kind === "sleep" ? "long" : plan.kind === "travel" ? "short" : "normal", speed, reduced) : 0;
  const delays = useMemo(() => splitMs(total, plan?.lines.length ?? 0), [total, plan]);
  // Online, the scene's timers start when its ending arrives, so they are keyed on that, not on the scene's opening.
  const playKey = step && step.after ? step.seq : 0;
  const reveal = useReveal(playKey, delays, false);
  // The bar starts empty one beat after it is drawn, so it has something to grow from.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    setArmed(false);
    const t = setTimeout(() => setArmed(true), 30);
    return () => clearTimeout(t);
  }, [playKey]);
  const finish = () => gameActions().finishScene();

  // Online, the scene opens before the server has answered: its picture holds the place until the answer gives it an ending.
  const waiting = step !== null && step.after === null;
  const over = !step || (!waiting && (!plan || total === 0 || reveal.done));
  useEffect(() => {
    if (over) gameActions().finishScene();
  }, [over]);
  if (step && waiting) return <SceneWaiting step={step} />;
  if (!step || !plan || over) return null;

  const shown = Math.min(plan.lines.length, reveal.stage + 1);
  const upTo = delays.slice(0, reveal.stage + 1).reduce((a, b) => a + b, 0);
  const pct = armed && total > 0 ? Math.min(100, Math.round((upTo / total) * 100)) : 0;
  const stepMs = delays[reveal.stage] ?? 0;

  return (
    <div
      className={`scene-screen scene-${plan.kind}`}
      data-scene={plan.kind}
      data-reduced={reduced}
      style={{ "--scene-ms": `${total}ms` } as CSSProperties}
      role="button"
      tabIndex={0}
      aria-label={`${plan.title} ${SCENE_TEXT.tapSkip}`}
      onClick={finish}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          finish();
        }
      }}
    >
      {plan.art ? <Art path={plan.art} alt="" className="scene-bg" /> : <div className="scene-bg scene-bg-none" />}
      <div className="scene-shade" aria-hidden="true" />
      {reduced ? null : <Effects effect={plan.effect} />}
      <div className="scene-head">
        <strong>{plan.title}</strong>
        <span>{plan.place}</span>
      </div>
      <div className="scene-foot">
        <div className="scene-card" aria-live="polite">
          {plan.lines.slice(0, shown).map((line, i) => (
            <p key={i} className="scene-line" data-line={i}>
              {line}
            </p>
          ))}
        </div>
        <div className="scene-time">
          <div className="scene-bar" role="progressbar" aria-label={SCENE_TEXT.barLabel} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div className="scene-bar-fill" style={{ width: `${pct}%`, transitionDuration: `${stepMs}ms` }} />
          </div>
          <div className="scene-ends">
            <span>{plan.from}</span>
            <span>{plan.to}</span>
          </div>
        </div>
        <p className="scene-skip">{SCENE_TEXT.tapSkip}</p>
      </div>
    </div>
  );
}
