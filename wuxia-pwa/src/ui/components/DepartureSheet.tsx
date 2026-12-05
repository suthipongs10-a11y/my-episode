import { useState } from "react";
import { findSectProfile, type DepartureOption, type DepartureView } from "../../engine";
import { data } from "../store/instance";
import { gameActions } from "../store/useGame";
import { LEAVE_UI as L } from "../text/sectgear";
import { Sheet } from "./Sheet";
import { VerdictButton, Why } from "./Parts";

/** The two ways out of a sect, as two buttons that say why they are shut; each opens its own sheet. */
export function DepartureEntry({ view, onOpen }: { view: DepartureView; onOpen: (how: DepartureOption["how"]) => void }) {
  return (
    <div className="leave-entry" data-part="departure">
      <p className="bt-note">{L.intro}</p>
      {view.options.map((o) => {
        const grave = o.how === "betrayed";
        return (
          <div key={o.how} className={`leave-option${grave ? " is-grave" : ""}`} data-how={o.how}>
            <p className="leave-note">
              {grave ? <span className="grave-tag">{L.graveMark}</span> : null}
              {grave ? L.betrayNote : L.openNote}
            </p>
            <Why verdict={o.verdict} />
            <VerdictButton
              verdict={o.verdict}
              label={grave ? L.betray : L.open}
              tag={`leave-${o.how}`}
              className={grave ? "is-grave" : "is-leave"}
              onPress={() => (o.verdict.ok ? onOpen(o.how) : gameActions().refuse(o.verdict.reason))}
            />
          </div>
        );
      })}
    </div>
  );
}

export interface DepartureSheetViewProps {
  sectName: string;
  option: DepartureOption;
  /** Betrayal only: 1 lists every consequence, 2 asks again behind a ticked box. */
  step: 1 | 2;
  ticked: boolean;
  onTick: (on: boolean) => void;
  onStep: (step: 1 | 2) => void;
  onGo: () => void;
  onClose: () => void;
}

/**
 * The confirmation sheet, as a function of its props. Every consequence the
 * engine lists is shown before the player can confirm. Leaving is one
 * deliberate button; betraying takes a second sheet and a ticked box, so it
 * can never be a stray double tap.
 */
export function DepartureSheetView({ sectName, option, step, ticked, onTick, onStep, onGo, onClose }: DepartureSheetViewProps) {
  const grave = option.how === "betrayed";
  if (grave && step === 2) {
    return (
      <Sheet label={L.stepTwoHead} onClose={onClose}>
        <div className="leave-sheet is-grave" data-part="betray-confirm" data-step="2">
          <h3 className="sheet-title">{L.stepTwoHead}</h3>
          <p className="sheet-body leave-warn">{L.stepTwoBody(sectName)}</p>
          <label className="leave-tick" data-part="tick">
            <input type="checkbox" checked={ticked} onChange={(e) => onTick(e.target.checked)} />
            <span>{L.hold}</span>
          </label>
          <div className="sheet-buttons">
            <button type="button" className="btn btn-primary is-grave" data-act="betray-final" aria-disabled={!ticked} onClick={() => (ticked ? onGo() : undefined)}>
              <span>{L.confirmBetray}</span>
              {!ticked ? <small>{L.needTick}</small> : null}
            </button>
            <button type="button" className="btn" data-act="betray-back" onClick={() => onStep(1)}>
              {L.back}
            </button>
            <button type="button" className="btn" data-act="leave-cancel" onClick={onClose}>
              {L.cancel}
            </button>
          </div>
        </div>
      </Sheet>
    );
  }

  const head = grave ? L.betrayHead(sectName) : L.leaveHead(sectName);
  return (
    <Sheet label={head} onClose={onClose}>
      <div className={`leave-sheet${grave ? " is-grave" : ""}`} data-part={grave ? "betray-sheet" : "leave-sheet"} data-step="1">
        {grave ? <span className="grave-tag">{L.graveMark}</span> : null}
        <h3 className="sheet-title">{head}</h3>
        {grave ? <p className="sheet-body leave-warn">{L.graveNote}</p> : null}
        <p className="leave-sub">{L.consequences}</p>
        <ul className="leave-lines" data-part="consequences">
          {option.lines.map((line, i) => (
            <li key={`${i}-${line}`}>{line}</li>
          ))}
        </ul>
        <div className="sheet-buttons">
          {grave ? (
            <button type="button" className="btn btn-primary is-grave" data-act="betray-next" onClick={() => onStep(2)}>
              {L.stepOne}
            </button>
          ) : (
            <button type="button" className="btn btn-primary" data-act="leave-confirm" onClick={onGo}>
              {L.confirmLeave}
            </button>
          )}
          <button type="button" className="btn" data-act="leave-cancel" onClick={onClose}>
            {L.cancel}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

/** The sheet with its own two steps and tick; `onDone` is called once the engine has done it. */
export function DepartureSheet({ sect, option, onClose, onDone }: { sect: string; option: DepartureOption; onClose: () => void; onDone: () => void }) {
  const [step, setStep] = useState<1 | 2>(1);
  const [ticked, setTicked] = useState(false);
  const go = () => {
    if (!option.verdict.ok) return;
    if (gameActions().perform({ type: option.action })) onDone();
  };
  return (
    <DepartureSheetView
      sectName={findSectProfile(data, sect)?.name ?? ""}
      option={option}
      step={step}
      ticked={ticked}
      onTick={setTicked}
      onStep={setStep}
      onGo={go}
      onClose={onClose}
    />
  );
}
