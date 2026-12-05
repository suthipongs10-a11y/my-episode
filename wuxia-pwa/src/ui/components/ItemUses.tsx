import { useMemo } from "react";
import { alchemyView, type BagEntry, craftView, type GameState, petView, placesBuying, sectView, type Verdict } from "../../engine";
import { data } from "../store/instance";
import { placeNameOf } from "../world/places";
import { GEAR_TEXT, gearSpecialLine, USES_TEXT as T } from "../text/phase4";
import { itemNameOf, reasonShort } from "../text/thai";

type Item = NonNullable<BagEntry["item"]>;

interface Way {
  key: string;
  title: string;
  text: string;
  /** What the engine says about doing it now; null for a way that is only information. */
  verdict: Verdict | null;
}

const BREW_DEFAULT = { fire: "mid", size: "small" } as const;

/**
 * Every way one thing can go, from the engine's views: the shops that pay for
 * it, the recipes and the craftsman's orders that take it, the sect's
 * offerings and what a companion beast makes of it. A way the player cannot
 * reach (not a disciple, no beast) is left out; a recipe the player does not
 * know is counted, never named.
 */
export function waysOf(game: GameState, item: Item, sellPrice: number | null): { ways: Way[]; sellLine: string } {
  const ways: Way[] = [];
  let sellLine: string = T.noBuyer;
  if (sellPrice !== null) {
    // P4-08: which shops buy it is the engine's answer.
    const places = placesBuying(data, item).map((id) => placeNameOf(id, data));
    sellLine = places.length > 0 ? `${T.sell(sellPrice)} ${T.sellWhere(places.join(" "))}` : T.noBuyer;
  }

  const alchemy = alchemyView(game, data);
  let unknown = 0;
  for (const r of alchemy.recipes) {
    const ing = r.ingredients.find((i) => i.item === item.id || i.anyOf.includes(item.id));
    if (!ing) continue;
    if (!r.known) {
      unknown += 1;
      continue;
    }
    const option = r.options.find((o) => o.fire === BREW_DEFAULT.fire && o.size === BREW_DEFAULT.size && (o.choice === null || o.choice === item.id)) ?? r.options[0];
    ways.push({ key: `brew-${r.id}`, title: T.brew, text: T.brewKnown(itemNameOf(data, r.product), ing.qty), verdict: option?.verdict ?? null });
  }
  if (unknown > 0) ways.push({ key: "brew-unknown", title: T.brew, text: T.brewUnknown, verdict: null });

  for (const o of craftView(game, data).offers) {
    const m = o.materials.find((x) => x.item === item.id);
    if (!m) continue;
    ways.push({ key: `craft-${o.item.id}`, title: T.craft, text: T.craftLine(o.item.name, m.qty, o.labor), verdict: o.verdict });
  }

  const sect = sectView(game, data);
  if (sect && sect.rank !== "none") {
    const o = sect.offerings.find((x) => x.item === item.id);
    if (o) ways.push({ key: "sect", title: T.sect, text: T.sectLine(o.points), verdict: o.verdict });
  }

  const pet = petView(game, data);
  const food = pet?.foods.find((f) => f.item === item.id);
  if (pet && food) ways.push({ key: "pet", title: T.pet, text: T.petLine(pet.pet.name, food.points, food.liked), verdict: food.verdict });
  return { ways, sellLine };
}

/** "What can this be used for": the block of the bag's sheet that shows every way at once, and which are open to the player now. */
export function ItemUses({ game, item, price }: { game: GameState; item: Item; price: number | null }) {
  const { ways, sellLine } = useMemo(() => waysOf(game, item, price), [game, item, price]);
  const special = item.kind === "weapon" || item.kind === "armor" || item.kind === "accessory" ? gearSpecialLine(item.special) : "";
  return (
    <section className="uses" aria-label={T.title} data-part="uses">
      {special ? (
        <p className="uses-special" data-part="special">
          <strong>{GEAR_TEXT.special}</strong> {special}
        </p>
      ) : null}
      <h4>{T.title}</h4>
      <ul className="uses-list">
        <li className="uses-row" data-way="sell">
          <span className="uses-tag">{T.sellTag}</span>
          <span className="uses-text">{sellLine}</span>
        </li>
        {ways.map((w) => (
          <li key={w.key} className="uses-row" data-way={w.key}>
            <span className="uses-tag">{w.title}</span>
            <span className="uses-text">
              {w.text}
              {w.verdict === null ? null : w.verdict.ok ? (
                <em className="uses-ok"> · {T.canNow}</em>
              ) : (
                <em className="uses-not"> · {reasonShort(w.verdict.reason, { data })}</em>
              )}
            </span>
          </li>
        ))}
      </ul>
      {ways.length === 0 && price === null ? <p className="uses-none">{T.none}</p> : null}
    </section>
  );
}

