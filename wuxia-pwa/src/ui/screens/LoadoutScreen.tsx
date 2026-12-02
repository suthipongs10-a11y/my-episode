import { useMemo, useState } from "react";
import { loadoutView } from "../../engine";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { SkillCardView } from "../components/SkillCardView";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { resetTips, useOneTap } from "../battle/prefs";
import { SCENE_SPEEDS, useSceneSpeed } from "../scene/pace";
import { SCENE_TEXT } from "../text/scenes";
import { BATTLE_TEXT, LOADOUT_TEXT as T } from "../text/thai";
import "../styles/battle.css";
import "../styles/scene.css";

/** What the player has picked up and not yet put down: a slot or a thing, of skills or of pills. */
type Pick = { kind: "slot"; slot: number } | { kind: "skill"; id: string } | { kind: "bslot"; slot: number } | { kind: "bitem"; id: string };

// Four skill slots and four belt slots, filled from what the player has. Two
// taps place one thing: pick a slot and then what goes in it, or the other way
// round. The engine does the placing (and moves a thing out of its old slot).
export function LoadoutScreen() {
  const game = useGame((s) => s.game);
  const previous = useGame((s) => s.previous);
  const [pick, setPick] = useState<Pick | null>(null);
  const [note, setNote] = useState<string[]>([]);
  const [oneTap, setOneTap] = useOneTap();
  const [sceneSpeed, setSceneSpeed] = useSceneSpeed();
  const [tipsReset, setTipsReset] = useState(false);
  const view = useMemo(() => (game ? loadoutView(game, data) : null), [game]);
  if (!game || !view) return null;
  const store = gameActions();

  const back = () => store.go(previous === "loadout" ? "play" : previous);

  const placeSkill = (slot: number, skill: string | null) => {
    store.perform({ type: "set_skill", slot, skill });
    setNote(gameActions().narration?.lines ?? []);
    setPick(null);
  };
  const placeBelt = (slot: number, item: string | null) => {
    store.perform({ type: "set_belt", slot, item });
    setNote(gameActions().narration?.lines ?? []);
    setPick(null);
  };

  const onSlot = (slot: number) => {
    if (pick?.kind === "skill") placeSkill(slot, pick.id);
    else setPick(pick?.kind === "slot" && pick.slot === slot ? null : { kind: "slot", slot });
  };
  const onSkill = (id: string) => {
    if (pick?.kind === "slot") placeSkill(pick.slot, id);
    else setPick(pick?.kind === "skill" && pick.id === id ? null : { kind: "skill", id });
  };
  const onBeltSlot = (slot: number) => {
    if (pick?.kind === "bitem") placeBelt(slot, pick.id);
    else setPick(pick?.kind === "bslot" && pick.slot === slot ? null : { kind: "bslot", slot });
  };
  const onBeltItem = (id: string) => {
    if (pick?.kind === "bslot") placeBelt(pick.slot, id);
    else setPick(pick?.kind === "bitem" && pick.id === id ? null : { kind: "bitem", id });
  };

  const nameOfSkill = (id: string) => view.learned.find((l) => l.skill.id === id)?.skill.name ?? "";
  const nameOfItem = (id: string) => view.beltable.find((b) => b.item.id === id)?.item.name ?? "";
  let hint: string = T.hintIdle;
  if (pick?.kind === "slot") hint = T.hintSlot(pick.slot + 1);
  else if (pick?.kind === "skill") hint = T.hintSkill(nameOfSkill(pick.id));
  else if (pick?.kind === "bslot") hint = T.hintBeltSlot(pick.slot + 1);
  else if (pick?.kind === "bitem") hint = T.hintBeltItem(nameOfItem(pick.id));

  const filledPick = pick?.kind === "slot" && view.slots[pick.slot] ? pick.slot : null;
  const filledBelt = pick?.kind === "bslot" && view.belt[pick.slot]?.item ? pick.slot : null;

  return (
    <div className="info-screen loadout">
      <ScreenHeader title={T.title} backLabel={T.back} onBack={back} />
      <Panel className="loadout-hint" label={T.hintIdle} live>
        <p>{hint}</p>
        <p className="loadout-fight-note">{T.fightNote}</p>
        <button
          type="button"
          className={`dock-switch loadout-switch${oneTap ? " is-on" : ""}`}
          role="switch"
          aria-checked={oneTap}
          onClick={() => setOneTap(!oneTap)}
        >
          <span className="dock-knob" aria-hidden="true" />
          <span>{BATTLE_TEXT.oneTapLong}</span>
        </button>
        <div className="loadout-speed" role="radiogroup" aria-label={SCENE_TEXT.speedTitle}>
          <p className="loadout-fight-note">{SCENE_TEXT.speedTitle}</p>
          <div className="loadout-speed-row">
            {SCENE_SPEEDS.map((sp) => (
              <button
                key={sp}
                type="button"
                role="radio"
                aria-checked={sceneSpeed === sp}
                data-speed={sp}
                className={`btn loadout-speed-btn${sceneSpeed === sp ? " btn-primary" : ""}`}
                onClick={() => setSceneSpeed(sp)}
              >
                {SCENE_TEXT.speed[sp]}
              </button>
            ))}
          </div>
          <p className="loadout-fight-note">{SCENE_TEXT.speedNote}</p>
        </div>
        <button
          type="button"
          className="btn loadout-tips"
          onClick={() => {
            resetTips();
            setTipsReset(true);
          }}
        >
          {T.tipsAgain}
        </button>
        {tipsReset ? <p className="loadout-fight-note">{T.tipsAgainDone}</p> : null}
      </Panel>
      {note.length > 0 ? (
        <Panel className="narration narration-ok loadout-note" label="ผลล่าสุด" live>
          {note.map((l, i) => (
            <p key={`${i}-${l}`}>{l}</p>
          ))}
        </Panel>
      ) : null}

      <h3 className="hunt-heading">{T.skills}</h3>
      <div className="tray loadout-tray" role="group" aria-label={T.skills}>
        {view.slots.map((skill, slot) => (
          <div className="card-slot" key={slot}>
            <SkillCardView
              skill={skill}
              selected={pick?.kind === "slot" && pick.slot === slot}
              onPress={() => onSlot(slot)}
              ariaLabel={`${T.slotNo(slot + 1)} ${skill?.name ?? T.empty}`}
            />
            <span className="slot-no">{T.slotNo(slot + 1)}</span>
          </div>
        ))}
      </div>
      {filledPick !== null ? (
        <button type="button" className="btn loadout-take" onClick={() => placeSkill(filledPick, null)}>
          {T.takeOut}
        </button>
      ) : null}

      <h3 className="hunt-heading">{T.learned}</h3>
      {view.learned.length === 0 ? (
        <Panel>
          <p className="empty-note">{T.noSkills}</p>
        </Panel>
      ) : (
        <div className="tray loadout-learned" role="group" aria-label={T.learned}>
          {view.learned.map(({ skill, slot }) => (
            <div className="card-slot" key={skill.id}>
              <SkillCardView skill={skill} selected={pick?.kind === "skill" && pick.id === skill.id} onPress={() => onSkill(skill.id)} />
              <span className="slot-no">{slot === null ? "" : T.inSlot(slot + 1)}</span>
            </div>
          ))}
        </div>
      )}

      <h3 className="hunt-heading">{T.belt}</h3>
      <div className="belt-tiles" role="group" aria-label={T.belt}>
        {view.belt.map((b) => (
          <button
            key={b.slot}
            type="button"
            className={`belt-tile${pick?.kind === "bslot" && pick.slot === b.slot ? " is-selected" : ""}${b.item ? "" : " is-empty"}`}
            aria-pressed={pick?.kind === "bslot" && pick.slot === b.slot}
            onClick={() => onBeltSlot(b.slot)}
          >
            {b.item ? <Art path={b.item.art} alt="" className="icon icon-48" /> : <Art path="icon/ui_slot_empty.webp" alt="" className="icon icon-48" />}
            <span className="belt-tile-name">{b.item ? b.item.name : T.empty}</span>
            <span className="belt-tile-qty">{b.item ? T.qty(b.qty) : T.slotNo(b.slot + 1)}</span>
          </button>
        ))}
      </div>
      {filledBelt !== null ? (
        <button type="button" className="btn loadout-take" onClick={() => placeBelt(filledBelt, null)}>
          {T.takeOut}
        </button>
      ) : null}

      <h3 className="hunt-heading">{T.beltable}</h3>
      {view.beltable.length === 0 ? (
        <Panel>
          <p className="empty-note">{T.noPills}</p>
        </Panel>
      ) : (
        <ul className="belt-pills">
          {view.beltable.map(({ item, qty, slot }) => (
            <li key={item.id}>
              <button
                type="button"
                className={`belt-pill${pick?.kind === "bitem" && pick.id === item.id ? " is-selected" : ""}`}
                aria-pressed={pick?.kind === "bitem" && pick.id === item.id}
                onClick={() => onBeltItem(item.id)}
              >
                <Art path={item.art} alt="" className="icon icon-48" />
                <span className="belt-text">
                  <strong>{item.name}</strong>
                  {"desc" in item ? <small>{item.desc}</small> : null}
                </span>
                <span className="belt-qty">{slot === null ? T.qty(qty) : `${T.qty(qty)} · ${T.inSlot(slot + 1)}`}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
