// The sheets that end the sect's fights: the body stage of the entrance exam and
// the rounds of the tournament (P4-04). What they say comes from the events of
// the fight (the report), never from a guess about who won; and a defeat here
// never tells of anyone carrying the player home, because nobody does.
import { useEffect } from "react";
import { useReducedMotion } from "./prefs";
import { Art } from "../components/Art";
import { playerSkill } from "../components/Parts";
import { useReveal } from "../events/useReveal";
import type { ExamReport, FightReport, TournamentReport } from "../store/fightReport";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { EXAM_UI as E, TOURNAMENT_UI as T } from "../text/phase4";
import { itemNameOf, SECT_RANK_NAME } from "../text/thai";
import "../styles/phase4.css";

const itemArt = (id: string): string => data.items.find((i) => i.id === id)?.art ?? "";

function Gains({ report, children }: { report: FightReport; children?: React.ReactNode }) {
  return (
    <ul className="sect-end-gains" aria-label={T.prizeGot}>
      {children}
      {report.items.map((x) => (
        <li key={x.item} className="end-row" data-kind={`item:${x.item}`}>
          <Art path={itemArt(x.item)} alt="" className="icon icon-28" />
          <span className="end-name">{itemNameOf(data, x.item)}</span>
          <strong className="end-qty">× {x.qty}</strong>
        </li>
      ))}
    </ul>
  );
}

function PetBond({ report }: { report: FightReport }) {
  if (report.petBond <= 0) return null;
  return (
    <li className="end-row" data-kind="pet-bond">
      <Art path="icon/nav_pet.webp" alt="" className="icon icon-28" />
      <span className="end-name">ความผูกพันกับสัตว์คู่กาย +{report.petBond}</span>
    </li>
  );
}

/** The exam's last stage and its verdict, told stage by stage, then the way back to the sect. */
export function ExamEnd({ report }: { report: FightReport }) {
  const reduced = useReducedMotion();
  const exam = report.exam as ExamReport;
  const passed = exam.ended?.passed ?? false;
  const how: "won" | "lost" | "time_up" = report.kind === "won" ? "won" : report.kind === "time_up" ? "time_up" : "lost";
  const roundsLimit = useGame((s) => s.ended?.stage?.roundLimit ?? null);
  const rows: { stage: "qi" | "wit" | "body"; ok: boolean | null; text: string }[] = [
    { stage: "qi", ok: exam.stages.qi?.passed ?? null, text: E.qiTold(exam.stages.qi?.passed ?? false) },
    { stage: "wit", ok: exam.stages.wit?.passed ?? null, text: E.witTold(exam.stages.wit?.passed ?? false, exam.stages.wit?.chance ?? null) },
    { stage: "body", ok: exam.stages.body?.passed ?? null, text: E.bodyTold(how, roundsLimit) },
  ];
  // the three stages, the verdict, then what came with it
  const delays = [500, 500, 500, 700];
  const reveal = useReveal("exam-end", delays, reduced);
  useEffect(() => {
    gameActions().setTelling(!reveal.done);
    return () => gameActions().setTelling(false);
  }, [reveal.done]);
  const stage = reveal.stage;
  return (
    <div className="sect-end" role="dialog" aria-modal="true" aria-label={passed ? E.endPassed : E.endFailed} data-part="exam-end" data-passed={passed} onClick={reveal.done ? undefined : reveal.skip}>
      <Art path="cg/cg_sect_exam.webp" alt="" className="sect-end-art" />
      <div className="sect-end-body">
        <h2 className={passed ? "is-win" : "is-lose"} data-part="exam-title">
          {stage >= 3 ? (passed ? E.endPassed : E.endFailed) : E.title}
        </h2>
        <ul className="exam-rows">
          {rows.map((r, i) =>
            stage >= i ? (
              <li key={r.stage} className={r.ok ? "is-pass" : "is-fail"} data-stage={r.stage} data-passed={r.ok}>
                <strong>
                  {E.stage[r.stage]} · {r.ok ? E.passed : E.failed}
                </strong>
                <span>{r.text}</span>
              </li>
            ) : null,
          )}
        </ul>
        {stage >= 3 ? (
          <>
            <p data-part="exam-verdict">{passed ? E.endPassBody : E.endFailBody}</p>
            {passed ? (
              <ul className="sect-end-gains">
                {exam.rank ? (
                  <li className="end-row" data-kind="rank">
                    <Art path="icon/res_contribution.webp" alt="" className="icon icon-28" />
                    <span className="end-name">{E.rank(SECT_RANK_NAME[exam.rank])}</span>
                  </li>
                ) : null}
                {exam.skill ? (
                  <li className="end-row" data-kind="skill">
                    <Art path={playerSkill(exam.skill)?.art ?? ""} alt="" className="icon icon-28" />
                    <span className="end-name">{E.skillLearned(playerSkill(exam.skill)?.name ?? "")}</span>
                  </li>
                ) : null}
                {exam.fame > 0 ? (
                  <li className="end-row" data-kind="fame">
                    <Art path="icon/res_fame.webp" alt="" className="icon icon-28" />
                    <span className="end-name">{E.fameGot(exam.fame)}</span>
                  </li>
                ) : null}
                <PetBond report={report} />
              </ul>
            ) : (
              <>
                {exam.ended?.retryDay != null ? (
                  <p data-part="exam-retry">{E.retryDay(exam.ended.retryDay)}</p>
                ) : null}
                <p className="sect-end-note">{E.endNoPunish}</p>
              </>
            )}
          </>
        ) : (
          <p className="ev-hint">{E.introWait}</p>
        )}
        {reveal.done ? (
          <button type="button" className="btn btn-primary" data-act="exam-back" onClick={() => gameActions().closeEnded()}>
            {E.back}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** A tournament round's end: a round won, the champion's seal, or the place the player fell at. */
export function TournamentEnd({ report }: { report: FightReport }) {
  const t = report.tournament as TournamentReport;
  const ended = t.ended;
  const store = gameActions();
  const win = ended?.place === "champion";
  if (ended === null) {
    // A round won with another to come.
    const round = t.wonRound ?? t.round ?? 1;
    return (
      <div className="sect-end" role="dialog" aria-modal="true" aria-label={T.roundWonTitle(round)} data-part="round-won">
        <Art path="bg/bg_arena.webp" alt="" className="sect-end-art" />
        <div className="sect-end-body">
          <h2 className="is-win">{T.roundWonTitle(round)}</h2>
          <p>{T.roundWonBody}</p>
          <ul className="sect-end-gains">
            {t.contribution > 0 ? (
              <li className="end-row" data-kind="contribution">
                <Art path="icon/res_contribution.webp" alt="" className="icon icon-28" />
                <span className="end-name">{T.contribution(t.contribution)}</span>
              </li>
            ) : null}
            <PetBond report={report} />
          </ul>
          <button type="button" className="btn btn-primary" data-act="to-tournament" onClick={() => store.closeEnded()}>
            {T.toTournament}
          </button>
        </div>
      </div>
    );
  }
  const title = win ? T.championTitle : ended.place === "runner_up" ? T.runnerTitle : T.outTitle(ended.round);
  const body = win ? T.championBody : ended.place === "runner_up" ? T.runnerBody : T.outBody;
  return (
    <div className="sect-end" role="dialog" aria-modal="true" aria-label={title} data-part="tournament-end" data-place={ended.place}>
      <Art path={win ? "cg/cg_arena_victory.webp" : "cg/cg_arena_defeat.webp"} alt="" className="sect-end-art" />
      <div className="sect-end-body">
        <h2 className={win ? "is-win" : "is-lose"} data-part="place-title">
          {title}
        </h2>
        <p>{body}</p>
        <Gains report={report}>
          {t.contribution > 0 ? (
            <li className="end-row" data-kind="contribution">
              <Art path="icon/res_contribution.webp" alt="" className="icon icon-28" />
              <span className="end-name">{T.contribution(t.contribution)}</span>
            </li>
          ) : null}
          {t.fame > 0 ? (
            <li className="end-row" data-kind="fame">
              <Art path="icon/res_fame.webp" alt="" className="icon icon-28" />
              <span className="end-name">{T.fame(t.fame)}</span>
            </li>
          ) : null}
          <PetBond report={report} />
        </Gains>
        {win ? null : (
          <p className="sect-end-note" data-part="no-punish">
            {T.noPunish}
          </p>
        )}
        <button type="button" className="btn btn-primary" data-act="to-tournament" onClick={() => store.closeEnded()}>
          {T.toTournament}
        </button>
      </div>
    </div>
  );
}
