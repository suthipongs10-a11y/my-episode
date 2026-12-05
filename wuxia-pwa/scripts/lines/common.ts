// What the three lines share: the day's skeleton, the errands (use, sell, buy),
// the breakthrough, and the candidates every line weighs for a slot (the elder's
// job, sitting practice, hunting, looking for an event). A line adds its own
// candidates and its own wishes; the skeleton asks each candidate for its value
// and does the best one.
import {
  type Action,
  carriedFoundationPills,
  chanceOf,
  chanceParts,
  knowledgeLevel,
  nextRealmOf,
  sellPrice,
} from "../../src/engine";
import { foundationRealm, needsFoundationPill } from "../../src/engine/breakthrough";
import { drawPool } from "../../src/engine/events/happen";
import { findHomeLevel, homeLevels } from "../../src/engine/derived";
import { newsOnSale } from "../../src/engine/combat/hunting";
import type { CoreStat, GameData, Item } from "../../src/schema";
import type { Agent } from "./agent";
import { eventExpectation } from "./events";
import { equipBest, gearScore, setBelt, setLoadout, wornScore } from "./gear";
import { huntPlans, prepare } from "./hunt";
import { isEquipment } from "../../src/engine/derived";

export interface Candidate {
  label: string;
  value: number;
  run: () => boolean;
}

export type ErrandPhase = "dawn" | "dusk";

export interface LineKit {
  /** The day's errands (selling, buying, handing in), done at dawn and at dusk: a player does not walk to the market after every fight. */
  errands(a: Agent, phase: ErrandPhase): void;
  candidates(a: Agent): Candidate[];
}

const itemOf = (data: GameData, id: string): Item | undefined => data.items.find((i) => i.id === id);

// ---------------------------------------------------------------------------
// Reading the situation

/** Cultivated qi still to gather for the last realm of the data. */
export function qiLeft(a: Agent): number {
  const top = Math.max(...a.data.realms.map((r) => r.qiRequired));
  return Math.max(0, top - a.s.cultivatedQi);
}

export function qiPerSlot(a: Agent): number {
  return findHomeLevel(a.data, a.s.homeLevel)?.qiPerSlot ?? 0;
}

/** Coins to keep back: the foundation pill's price, for a player two realms from it who has none. */
export function reserve(a: Agent): number {
  const fr = foundationRealm(a.data);
  if (!fr || a.s.realm >= fr.order || a.s.realm < fr.order - 2) return 0;
  if (carriedFoundationPills(a.s, a.data).length > 0) return 0;
  const pill = a.data.items.find((i) => i.kind === "pill" && i.effect.type === "foundation" && i.effect.grade === undefined);
  return pill?.price ?? 500;
}

/** The first core stat a later realm needs that the player lacks (with gear), or null. */
export function statNeeded(a: Agent, upTo: number): CoreStat | null {
  for (const r of [...a.data.realms].sort((x, y) => x.order - y.order)) {
    if (r.order <= a.s.realm || r.order > upTo) continue;
    for (const [k, min] of Object.entries(r.requires.statMin ?? {}) as [CoreStat, number][]) {
      if (a.effective()[k] < min) return k;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Using what is carried

/** Spirit stones, qi pills of the boost kind, stat pills: used at once, for the qi or the stat they give. Free. */
export function useThings(a: Agent): void {
  for (const id of ["it_spirit_stone", "pill_boost", "pill_body", "pill_mind"]) {
    if (id === "pill_boost" || id === "it_spirit_stone") {
      if (qiLeft(a) <= 0) continue;
    }
    for (let guard = 0; guard < 30 && a.count(id) > 0 && a.tryAct({ type: "use_item", item: id }); guard++) {
      /* until none is left or the day's limit says no */
    }
  }
}

// ---------------------------------------------------------------------------
// Selling

/** How many of `id` a line keeps instead of selling. */
export function keepCount(a: Agent, id: string, extra: (id: string) => number): number {
  const stock: Record<string, number> = { pill_heal: healStock(a), pill_qi: qiStockTarget(a), pill_antidote: 1 };
  if (id in stock) return stock[id] ?? 0;
  if (id === "pill_breakthrough" || id.startsWith("pill_foundation") || id === "it_hunter_notes" || id === "it_pet_food") return 99;
  return extra(id);
}

export function healStock(a: Agent): number {
  if (a.line === "warrior") return a.s.realm >= 3 ? 3 : 1;
  return a.s.realm >= 4 ? 2 : 0;
}

export function qiStockTarget(a: Agent): number {
  if (a.line === "sect") return a.s.realm >= 4 ? 5 : 0;
  return a.s.realm >= 5 ? 3 : 0;
}

/** Sells what is not kept, at the market. Travels only when there is something to sell. */
export function sellSurplus(a: Agent, extra: (id: string) => number): void {
  equipBest(a);
  const sales: { item: string; qty: number }[] = [];
  for (const [id, have] of Object.entries(a.s.bag)) {
    const it = itemOf(a.data, id);
    if (!it || it.story === true || sellPrice(it) === null || (sellPrice(it) ?? 0) <= 0) continue;
    const worn = Object.values(a.s.equipment).filter((x) => x === id).length;
    const qty = have - worn - keepCount(a, id, extra);
    if (qty > 0 && a.canAt("market", { type: "sell", item: id, qty })) sales.push({ item: id, qty });
  }
  if (sales.length === 0) return;
  a.go("market");
  for (const s of sales) a.tryAct({ type: "sell", item: s.item, qty: s.qty });
}

// ---------------------------------------------------------------------------
// Buying

export interface Wish {
  place: string;
  item: string;
  qty: number;
  /** Bought even from the money kept back (the foundation pill is what it is kept for). */
  ignoreReserve?: boolean;
}

/** The price per point beyond which gear is not worth buying. */
const GEAR_PRICE_PER_POINT = 55;

/** Gear on sale that beats what is worn by enough for its price, best value first. */
export function gearWishes(a: Agent): Wish[] {
  const out: { w: Wish; ratio: number }[] = [];
  for (const place of ["market", "apothecary"]) {
    const shop = a.data.locations.find((l) => l.id === place)?.shop;
    for (const sale of shop?.sells ?? []) {
      const it = itemOf(a.data, sale.item);
      if (!it || !isEquipment(it) || it.price === undefined) continue;
      if (a.count(it.id) > 0) continue;
      const delta = gearScore(it) - wornScore(a, it.kind);
      if (delta < 2 || it.price / delta > GEAR_PRICE_PER_POINT) continue;
      if (!a.canAt(place, { type: "buy", item: it.id, qty: 1 }) && a.s.coins >= it.price + reserve(a)) continue;
      out.push({ w: { place, item: it.id, qty: 1 }, ratio: delta / Math.max(1, it.price) });
    }
  }
  return out.sort((x, y) => y.ratio - x.ratio).map((x) => x.w);
}

/** Whether raising the house pays: the sitting practice it saves, at what a slot is worth, against its price. */
export function homeWorth(a: Agent, frac: number): boolean {
  const levels = homeLevels(a.data);
  const now = levels.find((l) => l.level === a.s.homeLevel);
  const next = levels.find((l) => l.level === a.s.homeLevel + 1);
  if (!now || !next) return false;
  const saved = frac * qiLeft(a) * (1 / now.qiPerSlot - 1 / next.qiPerSlot);
  return saved * a.rates.slot >= next.price;
}

/** Does one pass of buying: returns after the first purchase that happened, true when something was bought. */
export function buyOne(a: Agent, wish: Wish): boolean {
  const item = itemOf(a.data, wish.item);
  if (!item || item.price === undefined) return false;
  const cost = item.price * wish.qty;
  if (a.s.coins - (wish.ignoreReserve ? 0 : reserve(a)) < cost) return false;
  if (!a.canAt(wish.place, { type: "buy", item: wish.item, qty: wish.qty })) return false;
  return a.go(wish.place) && a.act({ type: "buy", item: wish.item, qty: wish.qty });
}

/** The skill manuals the market sells from realm 4, for a line that has no other way to the skill. */
export function manualWishes(a: Agent): Wish[] {
  if (a.s.realm < 4) return [];
  const out: Wish[] = [];
  for (const [manual, skill] of [["it_skill_manual_rock_fall", "s_rock_fall"], ["it_skill_manual_lion_roar", "s_lion_roar"]] as const) {
    if (!a.s.skills.includes(skill)) out.push({ place: "market", item: manual, qty: 1 });
  }
  return out;
}

/** The foundation pill, bought when the player is a realm away and has none. */
export function foundationWish(a: Agent): Wish | null {
  const fr = foundationRealm(a.data);
  if (!fr || a.s.realm < fr.order - 1 || a.s.realm >= fr.order || carriedFoundationPills(a.s, a.data).length > 0) return null;
  const place = a.data.locations.find((l) => l.shop?.sells.some((x) => x.item === "pill_foundation"))?.id;
  return place === undefined ? null : { place, item: "pill_foundation", qty: 1, ignoreReserve: true };
}

/** Heal and qi pills up to the stock the line carries. */
export function pillWishes(a: Agent): Wish[] {
  const out: Wish[] = [];
  const want: [string, number][] = [
    ["pill_heal", healStock(a)],
    ["pill_qi", qiStockTarget(a)],
  ];
  for (const [id, target] of want) {
    const lack = target - a.count(id);
    if (lack > 0) out.push({ place: "apothecary", item: id, qty: lack });
  }
  return out;
}

/** The pet is fed every second day with the food the market sells. */
export function feedPet(a: Agent): void {
  const pet = a.s.pets.find((p) => p.key === a.s.activePet);
  if (!pet || a.s.day - pet.fedDay < 2) return;
  if (a.count("it_pet_food") === 0) buyOne(a, { place: "market", item: "it_pet_food", qty: 2, ignoreReserve: true });
  a.tryAct({ type: "feed_pet", item: "it_pet_food" });
}

/** News of the opponents the best plan may meet, up to level 2, while the coins are four times the price. */
/** At dawn: news of the opponents the day's best fights may bring. */
export function dawnNews(a: Agent): void {
  const top = huntPlans(a)[0];
  if (top) buyNews(a, top.foes);
}

export function buyNews(a: Agent, foes: readonly string[]): void {
  for (const id of foes) {
    const m = a.data.monsters.find((x) => x.id === id);
    if (!m || !newsOnSale(a.s, a.data, m)) continue;
    for (let level = (knowledgeLevel(a.s, a.data, id) ?? 0) + 1; level <= 2; level++) {
      if (!a.canAt("inn", { type: "buy_news", monster: id, level: level as 1 | 2 })) break;
      const price = m.tier === "normal" ? [10, 30][level - 1] : [30, 80][level - 1];
      if (a.s.coins - reserve(a) < 4 * (price ?? 0)) break;
      a.go("inn");
      if (!a.act({ type: "buy_news", monster: id, level: level as 1 | 2 })) break;
    }
  }
}

/**
 * The buying round of a line: the foundation pill first, then the house when
 * it pays, then the line's wishes. A player who is saving for the house (it pays
 * and the coins are not there yet) spends only on what is cheap or needed to go on.
 */
export function buyRound(a: Agent, frac: number, wishes: (a: Agent) => Wish[], afterBuy: (w: Wish) => void = () => {}): void {
  for (let guard = 0; guard < 10; guard++) {
    let bought = false;
    const f = foundationWish(a);
    if (f && buyOne(a, f)) bought = true;
    if (!bought && upgradeHome(a, frac)) bought = true;
    if (!bought) {
      const next = findHomeLevel(a.data, a.s.homeLevel + 1);
      const saving = next !== undefined && a.s.realm <= 5 && homeWorth(a, frac);
      for (const w of wishes(a)) {
        const it = itemOf(a.data, w.item);
        // Saving: only a cheap piece of gear or the healing pill a hunter cannot do without.
        if (saving && ((it?.price ?? 0) > 60 || !(w.item === "pill_heal" || (it && isEquipment(it))))) continue;
        if (buyOne(a, w)) {
          bought = true;
          afterBuy(w);
          break;
        }
      }
    }
    if (!bought) break;
    tidy(a);
  }
}

/** Raises the house when it pays and the money is there. */
export function upgradeHome(a: Agent, frac: number): boolean {
  const next = findHomeLevel(a.data, a.s.homeLevel + 1);
  if (!next || a.s.coins - reserve(a) < next.price || !homeWorth(a, frac)) return false;
  return a.go("home") && a.act({ type: "upgrade_home" });
}

// ---------------------------------------------------------------------------
// Breakthroughs and training

/** The stat a step inside a stage raises: the one a later realm needs, else the line's own. */
export function pickStat(a: Agent, fallback: CoreStat): CoreStat {
  return statNeeded(a, 99) ?? fallback;
}

export function breakthroughAction(a: Agent, fallback: CoreStat): Action | null {
  const next = nextRealmOf(a.s, a.data);
  if (!next) return null;
  const foundation = carriedFoundationPills(a.s, a.data);
  const best = foundation.length > 0 ? (foundation[foundation.length - 1] ?? null) : null;
  const without = chanceOf(chanceParts(a.s, a.data, next, null));
  const pill = a.count("pill_breakthrough") > 0 && without < 80 ? "pill_breakthrough" : null;
  const act: Action = { type: "breakthrough", pill, stat: next.major ? null : pickStat(a, fallback), foundation: needsFoundationPill(a.data, next) ? best : null };
  return act;
}

/** The candidates that outrank everything: a breakthrough that can be tried, a stat that holds one back. */
export function growthCandidates(a: Agent, fallback: CoreStat): Candidate[] {
  const out: Candidate[] = [];
  const act = breakthroughAction(a, fallback);
  if (act && a.canAt("home", act)) {
    out.push({
      label: "ทะลวงขั้น",
      value: 1000,
      run: () => a.go("home") && a.tryAct(act),
    });
  }
  const next = nextRealmOf(a.s, a.data);
  if (next && a.s.cultivatedQi >= next.qiRequired) {
    const need = statNeeded(a, next.order);
    if (need !== null) {
      const place = a.s.sect.rank !== "none" && need === "body" ? "sect_yard" : "home";
      const t: Action = { type: "train_stat", stat: need };
      if (a.canAt(place, t)) out.push({ label: `ฝึก${need}`, value: 900, run: () => a.go(place) && a.tryAct(t) });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Slot candidates every line weighs

export function workCandidate(a: Agent): Candidate[] {
  const t: Action = { type: "work" };
  return a.canAt("village_square", t) ? [{ label: "ทำงานให้ผู้เฒ่า", value: 20, run: () => a.go("village_square") && a.tryAct(t) }] : [];
}

export function meditateCandidate(a: Agent): Candidate[] {
  const t: Action = { type: "meditate" };
  return a.canAt("home", t) ? [{ label: "นั่งฝึก", value: qiPerSlot(a) * a.rates.qi, run: () => a.go("home") && a.tryAct(t) }] : [];
}

/** Hunting: each safe plan whose cost in hp and qi the player can meet. `weight` is the line's liking for it. */
export function huntCandidates(a: Agent, weight: number): Candidate[] {
  const plans = huntPlans(a);
  const out: Candidate[] = [];
  for (const plan of plans.slice(0, 3)) {
    out.push({
      label: plan.label,
      value: plan.value * weight,
      run: () => {
        // Ready first (a pill is taken where the player stands), then the walk to the forest.
        if (!prepare(a, plan)) return false;
        return a.go("forest") && a.tryAct(plan.action);
      },
    });
  }
  return out;
}

/** Looking for an event: talk, rumours, explore. Worth what the events that could come are worth, weighted as drawn. */
export function seekCandidates(a: Agent, weight: number): Candidate[] {
  const out: Candidate[] = [];
  const ctx = { s: a.s, data: a.data, line: a.line, rates: a.rates, safety: a.safety };
  const options: { place: string; action: Action; depth: number | null }[] = [
    { place: "village_square", action: { type: "talk" }, depth: null },
    { place: "inn", action: { type: "rumors" }, depth: null },
    ...[1, 2, 3].map((depth) => ({ place: "forest", action: { type: "explore", depth } as Action, depth })),
  ];
  // Events can turn into fights: nobody goes looking for them worn out, the forest least of all.
  const max = a.maxes();
  const fit = (hp: number, qi: number) => a.s.hp >= hp * max.maxHp && a.s.castingQi >= qi * max.maxCastingQi;
  for (const o of options) {
    if (!a.canAt(o.place, o.action)) continue;
    if (!(o.place === "forest" ? fit(0.8, 0.5) : fit(0.6, 0.3))) continue;
    const here = { ...a.s, location: o.place };
    const pool = drawPool(here, a.data, o.depth);
    // A story event comes first when one can happen; its value is the same kind of figure.
    let value = a.rates.qi * 5;
    if (pool.length > 0) {
      const total = pool.reduce((t, ev) => t + ev.when.weight, 0);
      value = pool.reduce((t, ev) => t + (ev.when.weight / total) * eventExpectation({ ...ctx, s: here }, ev), 0);
    }
    out.push({ label: o.action.type === "explore" ? `สำรวจป่าชั้น ${o.depth}` : o.action.type === "talk" ? "คุยกับชาวบ้าน" : "ฟังข่าวลือ", value: value * weight, run: () => a.go(o.place) && a.tryAct(o.action) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The day

/** Equipment, loadout and belt, kept in order. */
export function tidy(a: Agent): void {
  equipBest(a);
  setLoadout(a);
  setBelt(a);
}

/**
 * One day: errands, then the best candidate for each slot until the day is out,
 * errands again, and bed. A candidate that does nothing ends the day's play: the
 * simulated player would not keep trying it.
 */
export function playDay(a: Agent, kit: LineKit): void {
  const day = a.s.day;
  a.settle();
  kit.errands(a, "dawn");
  for (let guard = 0; guard < 40 && a.s.day === day && a.slotsLeft > 0 && !a.stuck; guard++) {
    useThings(a);
    tidy(a);
    const options = kit.candidates(a).filter((c) => c.value > 0).sort((x, y) => y.value - x.value);
    if (options.length === 0) break;
    let done = false;
    for (const c of options.slice(0, 4)) {
      const before = a.s.log.length;
      const ok = c.run();
      if (ok || a.s.log.length > before) {
        done = true;
        break;
      }
    }
    if (!done) break;
  }
  if (a.stuck) return;
  if (a.s.day === day) {
    kit.errands(a, "dusk");
    a.observeDay();
    a.go("home");
    a.act({ type: "sleep" });
  }
}

