// What the training page draws (P4-08), and the ways a missing requirement can
// be met, which the breakthrough page shows beside each unmet line. Every
// number comes from the functions the actions themselves run.
import type { CoreStat, GameData, Item, SectRank } from "../schema";
import { CORE_STATS } from "../schema";
import { brewChance, chanceParts as brewChanceParts, knowsRecipe, productOf } from "./alchemy";
import { chanceOf, chanceParts, nextRealmOf } from "./breakthrough";
import { critChance, dodgeCommandChance, dropChance, resistChance, skillMult } from "./combat/formulas";
import type { ConditionPart } from "./conditions";
import { combatStats, effectiveStats, findItem } from "./derived";
import { checkChance } from "./events/choices";
import { pillUses } from "./handlers/items";
import type { Verdict } from "./results";
import { TRAINING } from "./rules";
import { sectOf, tableOf } from "./sect";
import { buyPrice } from "./sectLaw";
import { saleOf, saleOpen } from "./shop";
import type { GameState } from "./state";
import { canDo } from "./step";
import { sessionsTo, trainCap, trainingAt, trainingPlaces, trainPointsFor, trainThreshold } from "./training";

// ---------------------------------------------------------------------------
// What one more point of a stat gives

/**
 * Something a core stat changes, by `delta` for one more base point:
 *   maxHp, atk, def, maxCastingQi, spd   points, from combatStats()
 *   breakthrough   whole percent of the next breakthrough's chance (no pill), after the cap
 *   crit, resist, dodge                  percent points of those chances in a fight
 *   skillPower     percent of every skill's multiplier
 *   drops          percent more of every drop's chance (of the chance itself)
 *   check          percent of an event check of this very stat (dc = the value now)
 *   otherChecks    percent of an event check of any other stat (luck)
 *   brew           whole percent of brewing the first recipe at the middle fire
 */
export type StatEffectKind =
  | "maxHp"
  | "atk"
  | "def"
  | "maxCastingQi"
  | "spd"
  | "breakthrough"
  | "crit"
  | "resist"
  | "dodge"
  | "skillPower"
  | "drops"
  | "check"
  | "otherChecks"
  | "brew";

export interface StatEffect {
  kind: StatEffectKind;
  delta: number;
}

/** Hundredths of a percent are enough on a screen, and keep 0.1 + 0.2 from showing. */
const pct = (fraction: number): number => Math.round(fraction * 10000) / 100;

/** The numbers a stat moves, measured on `s`. */
function measure(s: GameState, data: GameData, stat: CoreStat): Record<StatEffectKind, number> {
  const c = combatStats(s, data);
  const e = effectiveStats(s, data);
  const next = nextRealmOf(s, data);
  const other: CoreStat = stat === "body" ? "qi" : "body";
  const recipe = data.recipes[0];
  // A tiny base chance keeps the drop measure clear of the cap at 1.
  const DROP_PROBE = 0.01;
  return {
    maxHp: c.maxHp,
    atk: c.atk,
    def: c.def,
    maxCastingQi: c.maxCastingQi,
    spd: c.spd,
    breakthrough: next ? chanceOf(chanceParts(s, data, next, null)) : 0,
    crit: pct(critChance(e.mind)),
    resist: pct(resistChance(e.mind)),
    dodge: pct(dodgeCommandChance(e.wit)),
    skillPower: pct(skillMult(1, e.qi)),
    drops: pct(dropChance(DROP_PROBE, e.luck, false) / DROP_PROBE),
    check: checkChance(s, data, { stat, dc: effectiveStats(s, data)[stat] }),
    otherChecks: checkChance(s, data, { stat: other, dc: e[other] }),
    brew: recipe ? brewChance(brewChanceParts(s, data, recipe, "mid")) : 0,
  };
}

/** The state with the base value of `stat` one higher (and nothing else changed). */
export function withOneMore(state: GameState, stat: CoreStat): GameState {
  return { ...state, stats: { ...state.stats, [stat]: state.stats[stat] + 1 } };
}

/**
 * What one more point of `stat` gives now, every number that changes, as the
 * difference of the engine's own values before and after. The `check` kind
 * is measured from the value now (an even check) and leaves out what the cap
 * of checks would cut.
 */
export function statGainOf(state: GameState, data: GameData, stat: CoreStat): StatEffect[] {
  const before = measure(state, data, stat);
  const after = measure(withOneMore(state, stat), data, stat);
  const out: StatEffect[] = [];
  for (const kind of Object.keys(before) as StatEffectKind[]) {
    // `check` is measured against the value itself, which moves with it: compare at the old dc.
    const delta = kind === "check" ? checkChance(withOneMore(state, stat), data, { stat, dc: effectiveStats(state, data)[stat] }) - before.check : after[kind] - before[kind];
    const rounded = Math.round(delta * 100) / 100;
    if (rounded !== 0) out.push({ kind, delta: rounded });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The training page

export interface TrainingStatView {
  stat: CoreStat;
  /** Without equipment: what training raises and what the cap is measured on. */
  base: number;
  /** With equipment: what conditions read. */
  effective: number;
  /** Training points held toward the next +1. */
  points: number;
  /** Points the next +1 needs; null at the cap. */
  need: number | null;
  /** The highest base value training reaches at this realm. */
  cap: number;
  atCap: boolean;
  /** Points a session gives here; null where this stat cannot be trained now. */
  perSession: number | null;
  /** Sessions here to the next +1; null at the cap or where it cannot be trained. */
  sessions: number | null;
  /** canDo() of training it here, now. */
  verdict: Verdict;
  /** What the next +1 gives. */
  gains: StatEffect[];
}

export interface TrainingView {
  /** Where the player is. */
  place: string;
  /** Stats can be trained at this place by this player (some may still be at the cap). */
  here: boolean;
  /** Why not here, when `here` is false: not_training_place or not_disciple. */
  why: Verdict;
  /** The places that have training, in data order. */
  places: string[];
  /** Slots a session takes. */
  slots: number;
  realm: number;
  /** The cap of this realm, for every stat. */
  cap: number;
  /** The cap of the next realm, null at the last one. */
  nextCap: number | null;
  stats: TrainingStatView[];
}

export function trainingView(state: GameState, data: GameData): TrainingView {
  const why = canDo(state, data, { type: "train_stat", stat: "body" });
  const placeOk = trainingAt(data, state.location) !== undefined && (why.ok || (why.reason.code !== "not_training_place" && why.reason.code !== "not_disciple"));
  const cap = trainCap(state.realm);
  const eff = effectiveStats(state, data);
  return {
    place: state.location,
    here: placeOk,
    why: placeOk ? { ok: true } : why,
    places: trainingPlaces(data).map((l) => l.id),
    slots: TRAINING.slots,
    realm: state.realm,
    cap,
    nextCap: nextRealmOf(state, data) ? trainCap(state.realm + 1) : null,
    stats: CORE_STATS.map((stat): TrainingStatView => {
      const base = state.stats[stat];
      const atCap = base >= cap;
      const per = placeOk ? trainPointsFor(state, data, state.location, stat) : null;
      return {
        stat,
        base,
        effective: eff[stat],
        points: state.training[stat],
        need: atCap ? null : trainThreshold(base),
        cap,
        atCap,
        perSession: per,
        sessions: per === null || atCap ? null : sessionsTo(state, stat, base + 1, per).sessions,
        verdict: canDo(state, data, { type: "train_stat", stat }),
        gains: statGainOf(state, data, stat),
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// The ways to meet a requirement that is not met yet

/**
 * One way the player can meet a missing requirement by choice. The screen
 * turns each into a sentence and, when `verdict` (or the walk) allows, a tap
 * that leads there.
 *   train     `times` sessions of `stat` at the default rate (TRAINING.pointsPerSlot),
 *             counting the points held; `capped`: the cap of this realm stops it
 *             first (a higher realm is needed for the rest). `verdict`: training it here, now.
 *   buy       `qty` of `item` at `place` for `price` each; `open`: on sale now
 *             (a shop's condition can hide it until later). For a stat pill,
 *             `qty` is what is still allowed and useful.
 *   brew      the recipe `recipe` makes `item`; `known`: already learned
 *   craft     the market's craftsman makes `item`
 *   exchange  the sect gives `item` for points, from `rank`
 *   drop      `monster` drops `item`
 *   story     an event at `place` gives `item` (null: an event anywhere)
 */
export type RequirementWay =
  | { kind: "train"; stat: CoreStat; times: number; capped: boolean; places: string[]; verdict: Verdict }
  | { kind: "buy"; item: string; place: string; price: number; qty: number; open: boolean }
  | { kind: "brew"; item: string; recipe: string; known: boolean }
  | { kind: "craft"; item: string }
  | { kind: "exchange"; item: string; place: string; rank: SectRank }
  | { kind: "drop"; item: string; monster: string }
  | { kind: "story"; item: string; place: string | null };

function buyWays(state: GameState, data: GameData, item: Item, qty: number): RequirementWay[] {
  const out: RequirementWay[] = [];
  for (const l of data.locations) {
    const sale = saleOf(l.shop, item.id);
    if (sale && item.price !== undefined) {
      out.push({ kind: "buy", item: item.id, place: l.id, price: buyPrice(state, data, item.price), qty, open: saleOpen(state, data, sale) });
    }
  }
  return out;
}

/** Every way the data offers to come by `id`, in a fixed order: shops, recipes, the craftsman, the sect, drops, stories. */
export function itemWays(state: GameState, data: GameData, id: string): RequirementWay[] {
  const item = findItem(data, id);
  if (!item) return [];
  const out = buyWays(state, data, item, 1);
  for (const r of data.recipes) {
    const makes = [r.product, ...Object.keys(r.choiceProducts ?? {}).map((c) => productOf(r, c))];
    if (makes.includes(id)) out.push({ kind: "brew", item: id, recipe: r.id, known: knowsRecipe(state, r.id) });
  }
  if ("craft" in item && item.craft !== undefined) out.push({ kind: "craft", item: id });
  const sect = sectOf(data);
  for (const o of tableOf(state, data)?.exchange ?? []) {
    if (o.item === id) out.push({ kind: "exchange", item: id, place: sect?.place.id ?? "", rank: o.rank });
  }
  for (const m of data.monsters) if (m.drops.some((d) => d.item === id)) out.push({ kind: "drop", item: id, monster: m.id });
  const told = new Set<string>();
  for (const ev of data.events) {
    const gives = ev.choices.some((c) => {
      const outcomes = "check" in c ? [c.onSuccess, c.onFail] : [c.result];
      return outcomes.some((o) => o.effects.some((e) => "give" in e && e.give === id));
    });
    const place = ev.when.location ?? null;
    if (gives && !told.has(place ?? "")) {
      told.add(place ?? "");
      out.push({ kind: "story", item: id, place });
    }
  }
  return out;
}

/** The ways to raise the effective value of `stat` to `need`: training, and the pills of that stat on sale. */
export function statWays(state: GameState, data: GameData, stat: CoreStat, need: number): RequirementWay[] {
  const eff = effectiveStats(state, data)[stat];
  if (eff >= need) return [];
  const gear = eff - state.stats[stat];
  const { sessions, capped } = sessionsTo(state, stat, need - gear, TRAINING.pointsPerSlot);
  const out: RequirementWay[] = [
    {
      kind: "train",
      stat,
      times: sessions,
      capped,
      places: trainingPlaces(data).map((l) => l.id),
      verdict: canDo(state, data, { type: "train_stat", stat }),
    },
  ];
  for (const item of data.items) {
    if (item.kind !== "pill" || item.effect.type !== "statUp" || item.effect.stat !== stat) continue;
    const left = item.effect.maxUses === undefined ? Infinity : item.effect.maxUses - pillUses(state, item.id);
    const useful = Math.ceil((need - eff) / item.effect.value);
    const qty = Math.min(left, useful);
    if (qty > 0) out.push(...buyWays(state, data, item, qty));
  }
  return out;
}

/** The ways to meet one part of a requirement; [] when it is met or no way is known for its kind. */
export function waysFor(part: ConditionPart, state: GameState, data: GameData): RequirementWay[] {
  if (part.met) return [];
  switch (part.kind) {
    case "statMin":
      return statWays(state, data, part.stat, part.need);
    case "hasItem":
      return itemWays(state, data, part.item);
    default:
      return [];
  }
}
