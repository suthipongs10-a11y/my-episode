import { useEffect, useMemo, useState } from "react";
import { alchemyView, type AlchemyView, type BrewOption, type BrewSize, canDo, type Fire, playerView, type RecipeView, type StepEvent } from "../../engine";
import { useReducedMotion } from "../battle/prefs";
import { Art } from "../components/Art";
import { itemInfo } from "../components/Parts";
import { Meter } from "../components/Meter";
import { Panel } from "../components/Panel";
import { heroSceneArt } from "../layout/sceneArt";
import { ScreenHeader } from "../components/ScreenHeader";
import { Sheet } from "../components/Sheet";
import { useReveal } from "../events/useReveal";
import { fitDelays, useSceneSpeed } from "../scene/pace";
import type { BrewPick, BrewStep } from "../store/gameStore";
import { data } from "../store/instance";
import { P } from "../world/places";
import { slotNote } from "../store/slots";
import { gameActions, useGame } from "../store/useGame";
import { FURNACE_UI as T } from "../text/phase4";
import { alchemyLevelName, BREW_SIZE_NAME, FIRE_NAME, itemNameOf, reasonSentence, reasonShort } from "../text/thai";
import "../styles/events.css";
import "../styles/phase4.css";

const FIRE_ORDER: readonly Fire[] = ["low", "mid", "high"];
const SIZES_ALL: readonly BrewSize[] = ["small", "full"];

const signed = (n: number): string => (n > 0 ? `+${n}%` : `${n}%`);

/** What the furnace shows before a brew: the recipe, the fire and the size, what goes in, the chance, and the price of failing. */
function Planning({ view, start }: { view: AlchemyView; start: BrewPick | null }) {
  const game = useGame((s) => s.game);
  const known = view.recipes.filter((r) => r.known);
  const first = known.find((r) => r.id === start?.recipe) ?? known[0] ?? null;
  const [recipeId, setRecipeId] = useState<string | null>(first?.id ?? null);
  const [fire, setFire] = useState<Fire>(start?.fire ?? "mid");
  const [size, setSize] = useState<BrewSize>(start?.size ?? "small");
  const [choice, setChoice] = useState<string | null>(start?.choice ?? null);
  const [notice, setNotice] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  if (!game) return null;

  if (!view.furnace) return <NoFurnace />;
  if (known.length === 0) {
    return (
      <div className="bt-body">
        <Panel className="bt-card">
          <h3>{T.title}</h3>
          <p className="bt-note">{P(T.noKnown)}</p>
        </Panel>
      </div>
    );
  }
  const recipe: RecipeView = known.find((r) => r.id === recipeId) ?? (known[0] as RecipeView);
  const sizeNow: BrewSize = recipe.sizes.includes(size) ? size : "small";
  const choiceNow = recipe.choices.length > 0 ? (choice !== null && recipe.choices.includes(choice) ? choice : (recipe.choices[0] ?? null)) : null;
  const optionAt = (f: Fire, z: BrewSize, c: string | null): BrewOption | undefined => recipe.options.find((o) => o.fire === f && o.size === z && o.choice === c);
  const option = optionAt(fire, sizeNow, choiceNow);
  if (!option) return null;
  const level = view.skill.level;
  const sum = option.parts.reduce((n, p) => n + p.percent, 0);
  const product = itemInfo(option.product);
  const action = { type: "brew", recipe: recipe.id, fire, size: sizeNow, choice: choiceNow } as const;
  const goNote = slotNote(game, data, action);

  const attempt = () => {
    if (!option.verdict.ok) {
      setNotice(reasonSentence(option.verdict.reason, { data }));
      return;
    }
    setNotice(null);
    gameActions().perform(action);
  };
  const failList = option.uses.map((u) => `${itemNameOf(data, u.item)} ${u.qty}`).join(" ");

  return (
    <>
      <div className="bt-body furnace-body">
        <Panel className="bt-card craft-skill furnace-recipe" label={T.pickRecipe}>
          <div className="furnace-recipe-row">
            <Art path={product.art} alt="" className="icon icon-48" />
            <div className="furnace-recipe-name">
              <small>{T.pickRecipe}</small>
              <strong data-part="recipe-name">{itemInfo(recipe.product).name}</strong>
            </div>
            <button type="button" className="btn btn-small" data-act="change-recipe" onClick={() => setPicking(true)}>
              {T.change}
            </button>
          </div>
          <div className="skill-head">
            <strong>{T.skill}</strong>
            <span data-part="skill-level">{T.level(level, view.skill.maxLevel, alchemyLevelName(level))}</span>
          </div>
          <Meter
            label={T.skill}
            tone="cultivation"
            value={view.skill.next === null ? 1 : view.skill.xp - view.skill.from}
            max={view.skill.next === null ? 1 : view.skill.next - view.skill.from}
            text={T.xp(view.skill.xp, view.skill.next)}
          />
          {recipe.minSkill > level ? <p className="recipe-line is-lack">{T.tooLow(recipe.minSkill)}</p> : null}
          {recipe.choices.length > 0 ? (
            <>
              <h4 className="pick-title">{T.choiceTitle}</h4>
              <div className="pick-grid two" role="radiogroup" aria-label={T.choiceTitle}>
                {recipe.choices.map((id) => {
                  const o = optionAt(fire, sizeNow, id);
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={choiceNow === id}
                      className={`pick${choiceNow === id ? " is-on" : ""}${(game.bag[id] ?? 0) === 0 ? " is-dim" : ""}`}
                      data-choice={id}
                      onClick={() => setChoice(id)}
                    >
                      <span className="pick-text">
                        <strong>{itemNameOf(data, id)}</strong>
                        <small>{o ? T.choiceGives(itemNameOf(data, o.product)) : ""}</small>
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          ) : null}
        </Panel>

        <Panel className="bt-card" label={T.fireTitle}>
          <h3>{T.fireTitle}</h3>
          <div className="pick-grid three" role="radiogroup" aria-label={T.fireTitle}>
            {FIRE_ORDER.map((f) => {
              const o = optionAt(f, sizeNow, choiceNow);
              return (
                <button key={f} type="button" role="radio" aria-checked={fire === f} className={`pick pick-stack${fire === f ? " is-on" : ""}`} data-fire={f} onClick={() => setFire(f)}>
                  <strong>{FIRE_NAME[f]}</strong>
                  <span className="pick-chance">{o ? `${o.chance}%` : ""}</span>
                  <small>{o ? T.firePills(o.pills) : ""}</small>
                </button>
              );
            })}
          </div>
          <h3 className="pick-title">{T.sizeTitle}</h3>
          <div className="pick-grid two" role="radiogroup" aria-label={T.sizeTitle}>
            {SIZES_ALL.map((z) => {
              const allowed = recipe.sizes.includes(z);
              const o = optionAt(fire, allowed ? z : "small", choiceNow);
              return (
                <button
                  key={z}
                  type="button"
                  role="radio"
                  aria-checked={sizeNow === z}
                  aria-disabled={!allowed}
                  className={`pick pick-stack${sizeNow === z ? " is-on" : ""}${allowed ? "" : " is-dim"}`}
                  data-size={z}
                  onClick={() => (allowed ? setSize(z) : setNotice(reasonSentence({ code: "single_brew", recipe: recipe.id }, { data })))}
                >
                  <strong>{BREW_SIZE_NAME[z]}</strong>
                  <small>{allowed && o ? T.firePills(o.pills) : reasonShort({ code: "single_brew", recipe: recipe.id }, { data })}</small>
                </button>
              );
            })}
          </div>
        </Panel>

        <Panel className="bt-card bt-chance-card" label={T.chanceTitle}>
          <div className="bt-chance-head">
            <h3>{T.chanceTitle}</h3>
            <strong className="bt-chance" data-part="chance">
              {option.chance}%
            </strong>
          </div>
          <div className="furnace-win" data-part="win">
            <Art path={product.art} alt="" className="icon icon-32" />
            <div>
              <strong>{T.win(product.name, option.pills)}</strong>
              <small>{T.winXp(option.xp)}</small>
            </div>
          </div>
          <details className="bt-more" data-part="parts-more">
            <summary>{T.partsTitle}</summary>
            <ul className="bt-parts">
              {option.parts.map((p) => (
                <li key={p.source} data-source={p.source}>
                  <span>{T.part[p.source]}</span>
                  <strong>{signed(p.percent)}</strong>
                </li>
              ))}
            </ul>
            {sum !== option.chance ? <p className="bt-note">{T.cap}</p> : null}
          </details>
        </Panel>

        <Panel className="bt-card" label={T.ingredients}>
          <h3>{T.ingredients}</h3>
          <ul className="furnace-ings" data-part="ingredients">
            {option.uses.map((u) => {
              const have = game.bag[u.item] ?? 0;
              const info = itemInfo(u.item);
              return (
                <li key={u.item} className={have >= u.qty ? "is-ok" : "is-lack"} data-item={u.item}>
                  <Art path={info.art} alt="" className="icon icon-32" />
                  <span className="furnace-ing-name">{info.name}</span>
                  <strong>{T.ingredientHave(have, u.qty)}</strong>
                </li>
              );
            })}
          </ul>
        </Panel>
      </div>

      {picking ? (
        <Sheet label={T.pickRecipe} onClose={() => setPicking(false)}>
          <h3 className="sheet-title">{T.pickRecipe}</h3>
          <div className="pick-grid one" role="radiogroup" aria-label={T.pickRecipe}>
            {known.map((r) => {
              const info = itemInfo(r.product);
              const low = r.minSkill > level;
              return (
                <button
                  key={r.id}
                  type="button"
                  role="radio"
                  aria-checked={r.id === recipe.id}
                  className={`pick${r.id === recipe.id ? " is-on" : ""}${low ? " is-dim" : ""}`}
                  data-recipe={r.id}
                  onClick={() => {
                    setRecipeId(r.id);
                    setNotice(null);
                    setPicking(false);
                  }}
                >
                  <Art path={info.art} alt="" className="icon icon-32" />
                  <span className="pick-text">
                    <strong>{info.name}</strong>
                    <small>{low ? T.tooLow(r.minSkill) : info.desc}</small>
                  </span>
                </button>
              );
            })}
          </div>
        </Sheet>
      ) : null}

      <div className="bt-dock">
        <div className="bt-fail" data-part="fail-price">
          <p>
            <strong>{T.failTitle}</strong> {T.fail(failList)}
          </p>
        </div>
        {notice ? (
          <p className="ev-notice" role="status">
            {notice}
          </p>
        ) : null}
        <button type="button" className={`btn btn-primary bt-go${option.verdict.ok ? "" : " is-blocked"}`} aria-disabled={!option.verdict.ok} data-act="brew" onClick={attempt}>
          <span>{T.go}</span>
          <small>{!option.verdict.ok ? reasonShort(option.verdict.reason, { data }) : goNote}</small>
        </button>
      </div>
    </>
  );
}

/** There is no furnace where the player stands: the engine's own reason, and the way to one. */
function NoFurnace() {
  const game = useGame((s) => s.game);
  if (!game) return null;
  const first = data.recipes[0];
  const verdict = first ? canDo(game, data, { type: "brew", recipe: first.id, fire: "mid", size: "small", choice: null }) : null;
  const atHome = game.location === "home";
  return (
    <div className="bt-body">
      <Panel className="bt-card" label={T.noFurnaceTitle}>
        <h3>{T.noFurnaceTitle}</h3>
        <p className="bt-note" data-part="no-furnace">
          {verdict && !verdict.ok ? reasonSentence(verdict.reason, { data }) : T.noFurnaceTitle}
        </p>
        {atHome ? (
          <button type="button" className="btn btn-primary" onClick={() => gameActions().go("upgrade")}>
            {T.toUpgrade}
          </button>
        ) : null}
      </Panel>
    </div>
  );
}

/** The three beats a brew is told in, before the verdict. */
const BEATS = ["prepare", "fire", "infuse"] as const;

/** The brew told: the fire catches, then the result, then what went in and what came out. */
function Result({ step }: { step: BrewStep }) {
  const reduced = useReducedMotion();
  const events = step.events as StepEvent[];
  const rolled = events.find((e): e is Extract<StepEvent, { type: "brew_rolled" }> => e.type === "brew_rolled");
  const success = rolled?.success ?? false;
  const lines: { key: string; kind: string; text: string; tone: "gain" | "loss" | "note" }[] = [];
  for (const e of events) {
    if (e.type === "item" && e.delta < 0) lines.push({ key: `lost-${e.item}`, kind: `lost:${e.item}`, text: T.lostOne(itemNameOf(data, e.item), -e.delta), tone: "loss" });
    else if (e.type === "item" && e.delta > 0) lines.push({ key: `got-${e.item}`, kind: `got:${e.item}`, text: T.got(itemNameOf(data, e.item), e.delta), tone: "gain" });
    else if (e.type === "cultivated_qi" && e.delta > 0) lines.push({ key: "qi", kind: "qi", text: T.qiGot(e.delta, e.total), tone: "gain" });
    else if (e.type === "alchemy_xp") lines.push({ key: "xp", kind: "xp", text: T.xpGot(e.delta), tone: "gain" });
    else if (e.type === "alchemy_level") lines.push({ key: `lv-${e.level}`, kind: `level:${e.level}`, text: T.levelUp(e.level, alchemyLevelName(e.level)), tone: "gain" });
  }
  if (!success) lines.push({ key: "noxp", kind: "noxp", text: T.noXp, tone: "note" });
  // Three beats of the work (prepare, fire, infuse), the verdict, then one step per line.
  const [speed] = useSceneSpeed();
  const paced = fitDelays([...BEATS.map(() => 450), 500, ...lines.map(() => 300)], speed, reduced);
  const reveal = useReveal(step.seq, paced.delays, reduced || paced.instant);
  const stage = reveal.stage;
  const beat = stage < BEATS.length ? BEATS[stage] : null;
  const view = playerView(step.before, data);
  // The picture of the hero at each beat; the result's picture is chosen only now that the engine has decided.
  const pictureOf = (kind: string, older: string) => heroSceneArt(kind, view) ?? older;
  const telling = !reveal.done;
  useEffect(() => {
    gameActions().setTelling(telling);
    return () => gameActions().setTelling(false);
  }, [telling]);
  const again = canDo(step.after, data, { type: "brew", recipe: step.pick.recipe, fire: step.pick.fire, size: step.pick.size, choice: step.pick.choice });
  const againNote = slotNote(step.after, data, { type: "brew", recipe: step.pick.recipe, fire: step.pick.fire, size: step.pick.size, choice: step.pick.choice });
  return (
    <div className="bt-result brew-result" data-playing={!reveal.done} data-success={success} onClick={reveal.done ? undefined : reveal.skip}>
      <div className="ev-scroll">
        {beat ? (
          <div className="brew-beat" data-part="gather" data-beat={beat}>
            <figure className="ev-art bt-art brew-art">
              <Art path={pictureOf(`brew_${beat}`, "cg/cg_alchemy_success.webp")} alt="" />
            </figure>
            <div className="bt-gather">
              <h2>{T.beat[beat].title}</h2>
              <p>{T.beat[beat].line}</p>
            </div>
          </div>
        ) : (
          <>
            <figure className="ev-art bt-art brew-art is-short" data-part="result-art">
              <Art path={success ? pictureOf("brew_done", "cg/cg_alchemy_success.webp") : pictureOf("brew_fail", "cg/cg_alchemy_fail.webp")} alt="" />
            </figure>
            <div className="ev-body">
              <Panel className="ev-story bt-tale" live label={success ? T.success : T.failed}>
                <h2 className={`ev-title bt-title ${success ? "is-success" : "is-fail"}`} data-part="result-title">
                  {success ? T.success : T.failed}
                </h2>
                {rolled ? <p className="bt-note">{T.rolled(rolled.chance)}</p> : null}
                <ul className="ev-ledger">
                  {lines.map((l, i) =>
                    stage >= BEATS.length + 1 + i ? (
                      <li key={l.key} className={`ev-line tone-${l.tone}`} data-kind={l.kind}>
                        <span className="ev-dot" aria-hidden="true" />
                        <span className="ev-line-label">{l.text}</span>
                      </li>
                    ) : null,
                  )}
                </ul>
              </Panel>
            </div>
          </>
        )}
      </div>
      <div className="ev-dock">
        {reveal.done ? (
          <>
            {!again.ok ? <p className="ev-notice" data-part="again-why">{T.againWhy(reasonShort(again.reason, { data }))}</p> : null}
            <button
              type="button"
              className={`btn btn-primary ev-next${again.ok ? "" : " is-blocked"}`}
              aria-disabled={!again.ok}
              data-act="again"
              onClick={() => {
                if (again.ok) gameActions().perform({ type: "brew", ...step.pick });
              }}
            >
              <span>{T.again}</span>
              {again.ok && againNote ? <small>{againNote}</small> : null}
            </button>
            <button type="button" className="btn ev-next" data-act="back" onClick={() => gameActions().finishBrew()}>
              {T.back}
            </button>
          </>
        ) : (
          <p className="ev-hint">{T.tapSkip}</p>
        )}
      </div>
    </div>
  );
}

/** The furnace (P4-04): chances, ingredients and the price of failing together above one button; the result takes the screen over after it. */
export function BrewScreen() {
  const game = useGame((s) => s.game);
  const step = useGame((s) => s.brewStep);
  const last = useGame((s) => s.lastBrew);
  const view = useMemo(() => (game ? alchemyView(game, data) : null), [game]);
  if (!game || !view) return null;
  if (step) return <Result step={step} />;
  return (
    <div className="bt-screen furnace-screen">
      <ScreenHeader title={T.title} backLabel="กลับ" onBack={() => gameActions().go("play")} />
      <Planning view={view} start={last} />
    </div>
  );
}
