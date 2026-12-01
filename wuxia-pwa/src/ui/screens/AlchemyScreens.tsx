import { useMemo, useState } from "react";
import { alchemyView, type BrewSize, craftView, type Fire, type RecipeView } from "../../engine";
import { Art } from "../components/Art";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import type { Narration } from "../store/gameStore";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import {
  ALCHEMY_TEXT as T,
  BREW_SIZE_NAME,
  COMBAT_STAT_NAME,
  CRAFT_TEXT as C,
  FIRE_NAME,
  itemNameOf,
  reasonSentence,
  reasonShort,
} from "../text/thai";

// P4-01: interim screens for learning recipes, brewing and crafting. Plain
// lists on the existing styles; every number and verdict comes from
// alchemyView() / craftView(), so nothing here is a rule. P4-03 replaces them.

function useNote(initial: string) {
  const [note, setNote] = useState<Narration>({ tone: "info", lines: [initial] });
  const say = () => {
    const n = gameActions().narration;
    if (n) setNote(n);
  };
  return { note, setNote, say };
}

function NoteBox({ note }: { note: Narration }) {
  return (
    <Panel className={`narration narration-${note.tone} market-note`} label="ผลล่าสุด" live>
      {note.lines.map((line, i) => (
        <p key={`${i}-${line}`}>{line}</p>
      ))}
    </Panel>
  );
}

function Purse({ coins }: { coins: number }) {
  return (
    <span className="market-purse" role="status" aria-label={`อีแปะของเจ้า ${coins}`}>
      <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-28" />
      <strong>{coins}</strong>
    </span>
  );
}

// ---------------------------------------------------------------------------

export function RecipesScreen() {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? alchemyView(game, data) : null), [game]);
  const { note, say } = useNote(T.recipesHint);
  if (!game || !view) return null;
  const learn = (r: RecipeView) => {
    const store = gameActions();
    if (!r.learnVerdict.ok) store.refuse(r.learnVerdict.reason);
    else store.perform({ type: "learn_recipe", recipe: r.id });
    say();
  };
  return (
    <div className="info-screen market">
      <div className="screen-header market-header">
        <h2>{T.recipesTitle}</h2>
        <Purse coins={game.coins} />
        <button type="button" className="btn btn-small" onClick={() => gameActions().go("play")}>
          กลับ
        </button>
      </div>
      <p className="bag-hint">{T.skill(view.skill.level, view.skill.maxLevel)}</p>
      <NoteBox note={note} />
      <ul className="bag-list">
        {view.recipes.map((r) => (
          <li key={r.id}>
            <Panel className="trade-row">
              <div className="trade-head">
                <Art path={data.items.find((i) => i.id === r.product)?.art ?? ""} alt="" className="icon icon-48" />
                <div className="trade-text">
                  <strong>{itemNameOf(data, r.product)}</strong>
                  <small>
                    {T.minSkill(r.minSkill)} ·{" "}
                    {r.ingredients.map((g) => `${g.item ? itemNameOf(data, g.item) : g.anyOf.map((id) => itemNameOf(data, id)).join("หรือ")} ${g.qty}`).join(" ")}
                  </small>
                </div>
              </div>
              {!r.learnVerdict.ok && !r.known ? <p className="trade-why">{reasonSentence(r.learnVerdict.reason, { data })}</p> : null}
              <div className="trade-foot">
                <span className="trade-price">{r.known ? T.known : r.learn ? T.learnFor(r.learn.coins) : T.notTaught}</span>
                {r.known || !r.learn ? null : (
                  <button
                    type="button"
                    className={`btn btn-primary trade-button${r.learnVerdict.ok ? "" : " is-blocked"}`}
                    aria-disabled={!r.learnVerdict.ok}
                    data-recipe={r.id}
                    onClick={() => learn(r)}
                  >
                    {T.learnFor(r.learn.coins)}
                  </button>
                )}
              </div>
            </Panel>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function BrewScreen() {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? alchemyView(game, data) : null), [game]);
  const { note, say } = useNote(T.pick);
  const [picked, setPicked] = useState<string | null>(null);
  const [fire, setFire] = useState<Fire>("mid");
  const [size, setSize] = useState<BrewSize>("small");
  const [choice, setChoice] = useState<string | null>(null);
  if (!game || !view) return null;
  const known = view.recipes.filter((r) => r.known);
  const recipe = known.find((r) => r.id === picked) ?? known[0] ?? null;
  const sizeNow: BrewSize = recipe && recipe.sizes.includes(size) ? size : "small";
  const choiceNow = recipe && recipe.choices.length > 0 ? (choice !== null && recipe.choices.includes(choice) ? choice : (recipe.choices[0] ?? null)) : null;
  const option = recipe?.options.find((o) => o.fire === fire && o.size === sizeNow && o.choice === choiceNow) ?? null;
  const brew = () => {
    if (!recipe || !option) return;
    const store = gameActions();
    if (!option.verdict.ok) store.refuse(option.verdict.reason);
    else store.perform({ type: "brew", recipe: recipe.id, fire, size: sizeNow, choice: choiceNow });
    say();
  };
  const chip = (active: boolean) => `tab${active ? " is-active" : ""}`;
  return (
    <div className="info-screen market">
      <ScreenHeader title={T.brewTitle} backLabel="กลับ" onBack={() => gameActions().go("play")} />
      <p className="bag-hint">
        {T.skill(view.skill.level, view.skill.maxLevel)} · {T.progress(view.skill.xp, view.skill.next)}
      </p>
      {!view.furnace ? <p className="trade-why">{T.noFurnace}</p> : null}
      <NoteBox note={note} />
      {recipe === null ? (
        <Panel>
          <p className="empty-note">{T.noKnown}</p>
        </Panel>
      ) : (
        <>
          <div className="tabs" role="tablist" aria-label={T.pick}>
            {known.map((r) => (
              <button key={r.id} type="button" role="tab" aria-selected={r.id === recipe.id} className={chip(r.id === recipe.id)} onClick={() => setPicked(r.id)}>
                {itemNameOf(data, r.product)}
              </button>
            ))}
          </div>
          <Panel className="trade-row">
            <p>{T.fire}</p>
            <div className="tabs" role="tablist" aria-label={T.fire}>
              {(["low", "mid", "high"] as const).map((f) => {
                const o = recipe.options.find((x) => x.fire === f && x.size === sizeNow && x.choice === choiceNow);
                return (
                  <button key={f} type="button" role="tab" aria-selected={fire === f} className={chip(fire === f)} onClick={() => setFire(f)}>
                    {FIRE_NAME[f]} {o ? `${o.chance}%` : ""}
                  </button>
                );
              })}
            </div>
            <p>{T.size}</p>
            <div className="tabs" role="tablist" aria-label={T.size}>
              {recipe.sizes.map((z) => (
                <button key={z} type="button" role="tab" aria-selected={sizeNow === z} className={chip(sizeNow === z)} onClick={() => setSize(z)}>
                  {BREW_SIZE_NAME[z]}
                </button>
              ))}
            </div>
            {recipe.choices.length > 0 ? (
              <>
                <p>{T.choice}</p>
                <div className="tabs" role="tablist" aria-label={T.choice}>
                  {recipe.choices.map((id) => (
                    <button key={id} type="button" role="tab" aria-selected={choiceNow === id} className={chip(choiceNow === id)} onClick={() => setChoice(id)}>
                      {itemNameOf(data, id)}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
            {option ? (
              <div className="trade-text">
                <strong>{T.successChance(option.chance)}</strong>
                <small>{option.uses.map((u) => `${itemNameOf(data, u.item)} ${T.have(game.bag[u.item] ?? 0, u.qty)}`).join(" · ")}</small>
                <small>{T.gives(itemNameOf(data, option.product), option.pills)}</small>
                <small>{T.loses(option.uses.map((u) => `${itemNameOf(data, u.item)} ${u.qty}`).join(" "))}</small>
                {!option.verdict.ok ? <p className="trade-why">{reasonSentence(option.verdict.reason, { data })}</p> : null}
              </div>
            ) : null}
            <div className="trade-foot">
              <span />
              <button
                type="button"
                className={`btn btn-primary trade-button${option?.verdict.ok ? "" : " is-blocked"}`}
                aria-disabled={!option?.verdict.ok}
                data-brew={recipe.id}
                onClick={brew}
              >
                {T.brew}
                {option && !option.verdict.ok ? <small> {reasonShort(option.verdict.reason, { data })}</small> : null}
              </button>
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

export function CraftScreen() {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? craftView(game, data) : null), [game]);
  const { note, say } = useNote(C.hint);
  if (!game || !view) return null;
  return (
    <div className="info-screen market">
      <div className="screen-header market-header">
        <h2>{C.title}</h2>
        <Purse coins={game.coins} />
        <button type="button" className="btn btn-small" onClick={() => gameActions().go("play")}>
          กลับ
        </button>
      </div>
      <NoteBox note={note} />
      <ul className="bag-list">
        {view.offers.map((o) => {
          const changes = (["atk", "def", "spd"] as const)
            .filter((k) => o.change[k] !== 0)
            .map((k) => `${COMBAT_STAT_NAME[k]} ${o.change[k] > 0 ? "+" : ""}${o.change[k]}`);
          const worn = o.worn === null ? null : itemNameOf(data, o.worn);
          return (
            <li key={o.item.id}>
              <Panel className="trade-row">
                <div className="trade-head">
                  <Art path={o.item.art} alt="" className="icon icon-48" />
                  <div className="trade-text">
                    <strong>{o.item.name}</strong>
                    <small>{o.item.desc}</small>
                    <small>{o.materials.map((m) => C.material(itemNameOf(data, m.item), m.qty, m.have)).join(" · ")}</small>
                    <small>
                      {C.worn(worn)} · {C.change} {changes.length > 0 ? changes.join(" ") : C.noChange}
                    </small>
                    {o.have > 0 ? <small>{C.owned(o.have)}</small> : null}
                  </div>
                </div>
                {!o.verdict.ok ? <p className="trade-why">{reasonSentence(o.verdict.reason, { data })}</p> : null}
                <div className="trade-foot">
                  <span className="trade-price">
                    <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-22" />
                    <strong>{C.labor(o.labor)}</strong>
                  </span>
                  <button
                    type="button"
                    className={`btn btn-primary trade-button${o.verdict.ok ? "" : " is-blocked"}`}
                    aria-disabled={!o.verdict.ok}
                    data-craft={o.item.id}
                    onClick={() => {
                      const store = gameActions();
                      if (!o.verdict.ok) store.refuse(o.verdict.reason);
                      else store.perform({ type: "craft", item: o.item.id });
                      say();
                    }}
                  >
                    {C.make}
                  </button>
                </div>
              </Panel>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
