import { useMemo } from "react";
import { alchemyView, playerView, type RecipeView } from "../../engine";
import { ActBanner } from "../components/ActBanner";
import { Art } from "../components/Art";
import { heroSceneArt } from "../layout/sceneArt";
import { itemInfo, NoteBox, Purse, useNote, VerdictButton } from "../components/Parts";
import { Meter } from "../components/Meter";
import { Panel } from "../components/Panel";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { ACT_CAPTION, RECIPES_UI as T } from "../text/phase4";
import { alchemyLevelName, itemNameOf, reasonSentence, requirementLine } from "../text/thai";

/** What one recipe takes, as words: each ingredient, and which of two it may be. */
function ingredientText(r: RecipeView): string {
  return r.ingredients
    .map((g) => {
      const name = g.item !== null ? itemNameOf(data, g.item) : T.anyOf(g.anyOf.map((id) => itemNameOf(data, id)).join(" หรือ "));
      return `${name} ${g.qty}`;
    })
    .join(" · ");
}

function RecipeCard({ r, level, onLearn }: { r: RecipeView; level: number; onLearn: (r: RecipeView) => void }) {
  const info = itemInfo(r.product);
  const grades = r.choices.length > 0 ? r.options.filter((o) => o.fire === "mid" && o.size === "small") : [];
  return (
    <Panel className="trade-row recipe-card" label={info.name}>
      <div className="trade-head">
        <Art path={info.art} alt="" className="icon icon-48" />
        <div className="trade-text">
          <strong>{info.name}</strong>
          {info.desc ? (
            <small>
              <span className="recipe-k">{T.effect}</span> {info.desc}
            </small>
          ) : null}
        </div>
      </div>
      <p className={`recipe-line${r.minSkill > level ? " is-lack" : ""}`}>
        {T.minSkill(r.minSkill, alchemyLevelName(r.minSkill))} · {r.minSkill > level ? T.skillLow(level) : T.skillOk}
      </p>
      <p className="recipe-line">
        <span className="recipe-k">{T.needs}</span> {ingredientText(r)}
      </p>
      {grades.length > 0 ? (
        <p className="recipe-line">
          {T.choicesNote} · {grades.map((o) => T.grade(itemNameOf(data, o.product))).join(" / ")}
        </p>
      ) : null}
      {r.learn && r.learn.requires.length > 0 ? (
        <ul className="recipe-reqs" aria-label={T.conditionTitle}>
          {r.learn.requires.map((p, i) => {
            const line = requirementLine(p, { data });
            return (
              <li key={i} className={p.met ? "is-met" : "is-unmet"} data-met={p.met}>
                <span>{p.met ? "✓" : "✗"}</span>
                <span className="recipe-req-text">{line.text}</span>
                {line.progress ? <strong>{line.progress}</strong> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {!r.learnVerdict.ok ? <p className="trade-why">{reasonSentence(r.learnVerdict.reason, { data })}</p> : null}
      {r.learn ? (
        <div className="trade-foot">
          <span className="trade-price">
            <Art path="icon/it_coin_pouch.webp" alt="" className="icon icon-22" />
            <strong>{T.price(r.learn.coins)}</strong>
          </span>
          <VerdictButton verdict={r.learnVerdict} label={T.learn(r.learn.coins)} tag={`learn-${r.id}`} onPress={() => onLearn(r)} />
        </div>
      ) : (
        <p className="recipe-line is-lack">{T.notTaught}</p>
      )}
    </Panel>
  );
}

/** The apothecary's recipes: what each makes, what it takes, what it costs to learn, and why not yet. */
export function RecipesScreen() {
  const game = useGame((s) => s.game);
  const view = useMemo(() => (game ? alchemyView(game, data) : null), [game]);
  const { note, say } = useNote(T.hint);
  if (!game || !view) return null;
  const known = view.recipes.filter((r) => r.known);
  const teachable = view.recipes.filter((r) => !r.known && r.learn !== null);
  const hidden = view.recipes.filter((r) => !r.known && r.learn === null);
  const learn = (r: RecipeView) => {
    const store = gameActions();
    if (!r.learnVerdict.ok) store.refuse(r.learnVerdict.reason);
    else store.perform({ type: "learn_recipe", recipe: r.id });
    say();
  };
  const level = view.skill.level;
  return (
    <div className="info-screen market recipes-screen">
      <div className="screen-header market-header">
        <h2>{T.title}</h2>
        <Purse coins={game.coins} />
        <button type="button" className="btn btn-small" onClick={() => gameActions().go("play")}>
          กลับ
        </button>
      </div>
      <ActBanner art={heroSceneArt("learn_recipe", playerView(game, data))} caption={ACT_CAPTION.learnRecipe} part="learn-art" />
      <Panel className="craft-skill" label={T.skill}>
        <div className="skill-head">
          <strong>{T.skill}</strong>
          <span>{T.level(level, view.skill.maxLevel, alchemyLevelName(level))}</span>
        </div>
        <Meter
          label={T.skill}
          tone="cultivation"
          value={view.skill.next === null ? 1 : view.skill.xp - view.skill.from}
          max={view.skill.next === null ? 1 : view.skill.next - view.skill.from}
          text={T.xp(view.skill.xp, view.skill.next)}
        />
      </Panel>
      {note ? <NoteBox note={note} /> : null}

      <h3 className="section-title">{T.learnTitle}</h3>
      {teachable.length === 0 ? <p className="empty-note">{T.noKnown}</p> : null}
      <ul className="bag-list">
        {teachable.map((r) => (
          <li key={r.id}>
            <RecipeCard r={r} level={level} onLearn={learn} />
          </li>
        ))}
      </ul>

      {hidden.length > 0 ? (
        <>
          <h3 className="section-title">{T.otherTitle}</h3>
          <ul className="bag-list">
            {hidden.map((r) => (
              <li key={r.id}>
                <RecipeCard r={r} level={level} onLearn={learn} />
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <details className="known-recipes" open={known.length > 0 && teachable.length === 0}>
        <summary>
          {T.knownTitle} ({known.length})
        </summary>
        <ul className="bag-list">
          {known.map((r) => {
            const info = itemInfo(r.product);
            return (
              <li key={r.id}>
                <Panel className="trade-row recipe-known" label={info.name}>
                  <div className="trade-head">
                    <Art path={info.art} alt="" className="icon icon-32" />
                    <div className="trade-text">
                      <strong>{info.name}</strong>
                      <small>
                        {T.minSkill(r.minSkill, alchemyLevelName(r.minSkill))} · {ingredientText(r)}
                      </small>
                    </div>
                    <span className="tag">{T.known}</span>
                  </div>
                </Panel>
              </li>
            );
          })}
        </ul>
        {view.furnace ? (
          <button type="button" className="btn btn-primary" onClick={() => gameActions().openPanel({ id: "brew", title: "ปรุงยา" })}>
            {T.toFurnace}
          </button>
        ) : null}
      </details>
    </div>
  );
}
