import { useEffect, useMemo } from "react";
import { petView, type PetView, type StepEvent } from "../../engine";
import { useReducedMotion } from "../battle/prefs";
import { Art } from "../components/Art";
import { Meter } from "../components/Meter";
import { NoteBox, useNote, VerdictButton, Why } from "../components/Parts";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { useReveal } from "../events/useReveal";
import type { PetBeat } from "../store/gameStore";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { PET_UI as T } from "../text/phase4";
import { bondLevelName, itemNameOf, petAbilityLine } from "../text/thai";
import "../styles/phase4.css";

const FLOAT_MS = 1100;

/** What a feeding did, from the engine's own events: the points it gave and whether the beast grew. */
function beatFacts(beat: PetBeat | null): { gained: number; grown: boolean; levelUp: number | null; liked: boolean } {
  const out = { gained: 0, grown: false, levelUp: null as number | null, liked: false };
  if (!beat) return out;
  for (const e of beat.events as StepEvent[]) {
    if (e.type === "pet_fed") {
      out.gained = e.gained;
      out.liked = e.liked;
    } else if (e.type === "pet_grown") out.grown = true;
    else if (e.type === "pet_level" && e.level > e.from) out.levelUp = e.level;
  }
  return out;
}

/** The new form shown large for a moment when feeding makes the beast grow. Tap to skip. */
function GrowthBeat({ beat, view }: { beat: PetBeat; view: PetView }) {
  const reveal = useReveal(beat.seq, [1000, 1800], false);
  useEffect(() => {
    gameActions().setTelling(!reveal.done);
    return () => gameActions().setTelling(false);
  }, [reveal.done]);
  const before = petView(beat.before, data);
  const old = before?.art ?? view.art;
  return (
    <div className="pet-growth" role="dialog" aria-modal="true" aria-label={T.growTitle} data-part="growth" onClick={reveal.done ? undefined : reveal.skip}>
      <div className="pet-growth-art">
        <Art path={reveal.stage === 0 ? old : view.art} alt="" className={`pet-growth-img${reveal.stage === 0 ? " is-old" : " is-new"}`} />
      </div>
      <h2>{T.growTitle}</h2>
      {reveal.stage >= 1 ? <p>{T.growBody}</p> : null}
      {reveal.done ? (
        <button type="button" className="btn btn-primary" data-act="growth-done" onClick={() => gameActions().finishPetBeat()}>
          ตกลง
        </button>
      ) : (
        <p className="ev-hint">{T.skip}</p>
      )}
    </div>
  );
}

/** The companion beast's page (P4-04): its form, its bond, what it does, whether it is hungry, and what it eats. */
export function PetScreen() {
  const game = useGame((s) => s.game);
  const beat = useGame((s) => s.petBeat);
  const reduced = useReducedMotion();
  const view = useMemo(() => (game ? petView(game, data) : null), [game]);
  const { note, say } = useNote(null);
  const facts = beatFacts(beat);
  // The short reaction after a feeding: a bounce and the points rising, then it goes by itself.
  useEffect(() => {
    if (!beat || reduced || facts.grown) return undefined;
    const t = setTimeout(() => gameActions().finishPetBeat(), FLOAT_MS);
    return () => clearTimeout(t);
  }, [beat?.seq, reduced, facts.grown]);
  // A growth shown while the page itself is already the new form: reduced motion has no overlay, just the beat cleared.
  useEffect(() => {
    if (beat && reduced) gameActions().finishPetBeat();
  }, [beat?.seq, reduced]);
  if (!game) return null;
  if (!view) {
    return (
      <div className="info-screen pet-screen">
        <ScreenHeader title={T.title} backLabel="กลับ" onBack={() => gameActions().go("stable")} />
        <Panel>
          <p className="empty-note" data-part="no-pet">
            {T.none}
          </p>
        </Panel>
      </div>
    );
  }
  const foods = [...view.foods].sort((a, b) => (b.have > 0 ? 1 : 0) - (a.have > 0 ? 1 : 0));
  const nextLine = view.nextAbility ? petAbilityLine(view.nextAbility) : null;
  const nowLine = petAbilityLine(view.ability);
  const nextSame = nextLine !== null && nextLine === nowLine && !view.nextGrows && !view.nextSecond;
  const bouncing = beat !== null && !reduced;
  return (
    <div className="info-screen pet-screen" data-pet={view.id} data-grown={view.grown} data-level={view.level}>
      <ScreenHeader title={T.title} backLabel="กลับ" onBack={() => gameActions().go("stable")} />

      <figure className={`pet-figure${view.hungry ? " is-hungry" : ""}${bouncing ? " is-fed" : ""}`}>
        <Art path={view.art} alt={view.pet.name} className="pet-img" />
        <figcaption>
          <small>{view.grown ? T.formGrown : T.formYoung}</small>
          <strong data-part="pet-name">{view.pet.name}</strong>
        </figcaption>
        {bouncing && facts.gained > 0 ? (
          <span className="pet-float" key={beat?.seq} data-part="float">
            {T.gainFloat(facts.gained)}
          </span>
        ) : null}
      </figure>

      <Panel className="stat-panel pet-bond" label={T.bondTitle}>
        <div className="skill-head">
          <h3>{T.bondTitle}</h3>
          <span data-part="bond-level">{T.bond(view.level, view.maxLevel, bondLevelName(view.level))}</span>
        </div>
        <Meter
          label={T.bondTitle}
          tone="cultivation"
          value={view.next === null ? 1 : view.bond - view.from}
          max={view.next === null ? 1 : view.next - view.from}
          text={T.bondBar(view.bond, view.next)}
        />
      </Panel>

      <Panel className={`stat-panel pet-hunger${view.hungry ? " is-hungry" : ""}`} label={T.fullTitle}>
        <h3>{T.fullTitle}</h3>
        {view.hungry ? (
          <p className="trade-why" data-part="hungry">
            {T.hungry}
          </p>
        ) : (
          <p data-part="fed">
            {view.fedToday ? `${T.fedToday} · ` : ""}
            {view.hungryIn === null ? "" : T.hungryIn(view.hungryIn)}
          </p>
        )}
      </Panel>

      {note ? <NoteBox note={note} /> : null}

      <Panel className="stat-panel" label={T.abilityTitle}>
        <h3>{T.abilityTitle}</h3>
        <p data-part="ability-now">{nowLine}</p>
        <p className="bt-note">
          <strong>{T.second}</strong>: {view.second ? view.pet.ability.second.desc : `${view.pet.ability.second.desc} (${T.secondLocked(view.secondAt)})`}
        </p>
        {view.nextAbility ? (
          <div className="pet-next" data-part="ability-next">
            <h4>{T.nextTitle(view.level + 1)}</h4>
            {nextSame ? <p>{T.nextSame}</p> : <p>{nextLine}</p>}
            {view.nextGrows ? <p className="bt-note">{T.nextGrows}</p> : null}
            {view.nextSecond ? <p className="bt-note">{T.nextSecond}</p> : null}
          </div>
        ) : (
          <p className="bt-note">{T.maxed}</p>
        )}
      </Panel>

      <Panel className="stat-panel" label={T.foodsTitle}>
        <h3>{T.foodsTitle}</h3>
        <p className="bt-note">{T.foodsNote}</p>
        <p className="exam-now" data-part="quota">
          {view.feedLeft > 0 ? T.quota(view.feedLeft, view.feedLimit) : T.quotaOut}
        </p>
        <p className="bt-note">{T.wins(view.winsToday, view.winLimit)}</p>
      </Panel>
      <ul className="bag-list pet-foods">
        {foods.map((f) => (
          <li key={f.item}>
            <Panel className="trade-row" label={itemNameOf(data, f.item)}>
              <div className="trade-head">
                <Art path={data.items.find((i) => i.id === f.item)?.art ?? ""} alt="" className="icon icon-48" />
                <div className="trade-text">
                  <strong>
                    {itemNameOf(data, f.item)}
                    {f.liked ? <span className="tag pet-liked"> ★ {T.liked}</span> : null}
                  </strong>
                  <small data-part={`food-${f.item}`}>
                    {T.food(f.points)}
                    {f.gain !== f.points ? ` · ${T.foodGain(f.gain)}` : ""}
                  </small>
                  <small>{T.have(f.have)}</small>
                </div>
              </div>
              <Why verdict={f.verdict} />
              <div className="trade-foot">
                <span />
                <VerdictButton
                  verdict={f.verdict}
                  label={T.feed}
                  tag={`feed-${f.item}`}
                  onPress={() => {
                    const store = gameActions();
                    if (!f.verdict.ok) store.refuse(f.verdict.reason);
                    else store.perform({ type: "feed_pet", item: f.item });
                    say();
                  }}
                />
              </div>
            </Panel>
          </li>
        ))}
      </ul>

      {beat && facts.grown && !reduced ? <GrowthBeat beat={beat} view={view} /> : null}
    </div>
  );
}
