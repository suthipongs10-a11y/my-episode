import { useEffect } from "react";
import type { StepEvent } from "../../engine";
import { useReducedMotion } from "../battle/prefs";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { useReveal } from "../events/useReveal";
import { fitDelays, useSceneSpeed } from "../scene/pace";
import { gameActions, useGame } from "../store/useGame";
import { EXAM_UI as T } from "../text/phase4";
import "../styles/events.css";
import "../styles/phase4.css";

/**
 * The first two stages of the entrance exam, told one by one before the fight
 * of the third (P4-04). Both were decided by the action that began the exam;
 * this only paces how they are shown. A tap shows everything at once.
 */
export function ExamIntroScreen() {
  const intro = useGame((s) => s.examIntro);
  const reduced = useReducedMotion();
  const stages = (intro?.events ?? []).filter((e): e is Extract<StepEvent, { type: "sect_exam_stage" }> => e.type === "sect_exam_stage");
  const [speed] = useSceneSpeed();
  const paced = fitDelays([900, 900, 700], speed, reduced);
  const reveal = useReveal(intro?.seq ?? 0, paced.delays, reduced || paced.instant);
  useEffect(() => {
    gameActions().setTelling(!reveal.done);
    return () => gameActions().setTelling(false);
  }, [reveal.done]);
  if (!intro) return null;
  return (
    <div className="event-screen exam-intro" data-playing={!reveal.done} onClick={reveal.done ? undefined : reveal.skip}>
      <div className="ev-scroll">
        <figure className="ev-art">
          <Art path="cg/cg_sect_exam.webp" alt="" />
        </figure>
        <div className="ev-body">
          <Panel className="ev-story" label={T.introTitle} live>
            <h2 className="ev-title">{T.introTitle}</h2>
            <ul className="exam-rows">
              {stages.map((s, i) =>
                reveal.stage > i ? (
                  <li key={s.stage} className={s.passed ? "is-pass" : "is-fail"} data-stage={s.stage} data-passed={s.passed}>
                    <strong>
                      {T.stage[s.stage]} · {s.passed ? T.passed : T.failed}
                    </strong>
                    <span>{s.stage === "qi" ? T.qiTold(s.passed) : T.witTold(s.passed, s.chance)}</span>
                  </li>
                ) : null,
              )}
            </ul>
            {reveal.stage >= 2 ? <p className="ev-outcome">{T.toBody}</p> : null}
          </Panel>
        </div>
      </div>
      <div className="ev-dock">
        {reveal.done ? (
          <button type="button" className="btn btn-primary ev-next" data-act="exam-body" onClick={() => gameActions().finishExamIntro()}>
            {T.goBody}
          </button>
        ) : (
          <p className="ev-hint">แตะที่ใดก็ได้เพื่อข้าม</p>
        )}
      </div>
    </div>
  );
}
