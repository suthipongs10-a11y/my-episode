import { useMemo, useState } from "react";
import { type Action, petView, type Verdict } from "../../engine";
import { Art } from "../components/Art";
import { Meter } from "../components/Meter";
import { Panel } from "../components/Panel";
import type { Narration } from "../store/gameStore";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { itemNameOf, PET_TEXT as T, petAbilityLine, reasonSentence, reasonShort } from "../text/thai";

// P4-03: the companion beast's temporary page, opened inside the character
// screen: form, bond, what it does now and next, hunger, and feeding. Every
// number and verdict comes from petView(); nothing here is a rule. P4-04
// replaces it.

export function PetPanel() {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? petView(game, data) : null), [game]);
  const [note, setNote] = useState<Narration>({ tone: "info", lines: [T.intro] });
  const act = (verdict: Verdict, action: Action) => {
    const store = gameActions();
    if (!verdict.ok) store.refuse(verdict.reason);
    else store.perform(action);
    const n = gameActions().narration;
    if (n) setNote(n);
  };
  if (!view) {
    return (
      <Panel className="stat-panel" label={T.title}>
        <h3>{T.title}</h3>
        <p className="hero-note">{T.none}</p>
      </Panel>
    );
  }
  const foods = [...view.foods].sort((a, b) => (b.have > 0 ? 1 : 0) - (a.have > 0 ? 1 : 0));
  return (
    <>
      <Panel className="hero" label={T.title}>
        <div className="hero-portrait" data-pet={view.id} data-grown={view.grown}>
          <Art path={view.art} alt={view.pet.name} />
        </div>
        <div className="hero-text">
          <small>{T.form(view.grown)}</small>
          <h3>{view.pet.name}</h3>
          <Meter
            label={T.level(view.level, view.maxLevel)}
            tone="cultivation"
            value={view.next === null ? 1 : view.bond - view.from}
            max={view.next === null ? 1 : view.next - view.from}
            text={T.bondBar(view.bond, view.next)}
          />
          <small data-pet-level={view.level}>{T.level(view.level, view.maxLevel)}</small>
        </div>
      </Panel>
      <Panel className="stat-panel" label={T.now}>
        <h3>{T.now}</h3>
        <p>{petAbilityLine(view.ability)}</p>
        <p className="hero-note">
          {view.second ? `${T.second}: ${view.pet.ability.second.desc}` : `${T.second} ${T.secondAt(view.secondAt)}: ${view.pet.ability.second.desc}`}
        </p>
        {view.nextAbility ? (
          <p className="hero-note">
            {`${T.next(view.level + 1)}: ${petAbilityLine(view.nextAbility)}${view.nextGrows ? ` ${T.nextGrows}` : ""}`}
          </p>
        ) : null}
        <p className={view.hungry ? "trade-why" : "hero-note"} data-pet-hungry={view.hungry}>
          {view.hungry ? T.hungry : T.hungryIn(view.hungryIn ?? 0, view.fedToday)}
        </p>
        <p className="hero-note">{T.quota(view.feedLeft, view.feedLimit)}</p>
        <p className="hero-note">{T.wins(view.winsToday, view.winLimit)}</p>
      </Panel>
      <Panel className={`narration narration-${note.tone} market-note`} label="ผลล่าสุด" live>
        {note.lines.map((line, i) => (
          <p key={`${i}-${line}`}>{line}</p>
        ))}
      </Panel>
      <Panel className="stat-panel" label={T.foodsTitle}>
        <h3>{T.foodsTitle}</h3>
      </Panel>
      {foods.map((f) => (
        <Panel key={f.item} className="trade-row">
          <strong>{itemNameOf(data, f.item)}</strong>
          <div className="trade-text">
            <small>{T.food(f.points, f.gain, f.liked)}</small>
            <small>{T.have(f.have)}</small>
          </div>
          {f.verdict.ok ? null : <p className="trade-why">{reasonSentence(f.verdict.reason, { data })}</p>}
          <div className="trade-foot">
            <span />
            <button
              type="button"
              className={`btn btn-primary trade-button${f.verdict.ok ? "" : " is-blocked"}`}
              aria-disabled={!f.verdict.ok}
              data-feed={f.item}
              onClick={() => act(f.verdict, { type: "feed_pet", item: f.item })}
            >
              {T.feed}
              {!f.verdict.ok ? <small> {reasonShort(f.verdict.reason, { data })}</small> : null}
            </button>
          </div>
        </Panel>
      ))}
    </>
  );
}
