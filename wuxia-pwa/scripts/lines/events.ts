// Which choice of an event a simulated player takes. Every choice is given an
// expected value in coin-equivalents (value.ts), checks at the chance the
// engine would roll, fights at the chance the combat report gives; the best
// choice the player can take wins, the first one on a tie. The same function
// serves the three lines; only the rate card differs.
import { checkChance, choiceShown, costLacking, eventView, type GameState, sellPrice, type EventView } from "../../src/engine";
import { countItem } from "../../src/engine/derived";
import type { EventChoice, EventEffect, GameData, GameEvent, Outcome } from "../../src/schema";
import type { Safety } from "./safety";
import { itemValue, type Rates } from "./value";
import type { LineId } from "./types";

export interface EventContext {
  s: GameState;
  data: GameData;
  line: LineId;
  rates: Rates;
  safety: Safety;
}

/** Items the player wants to own only once; a second is worth its sale price. */
const itemOf = (c: EventContext, id: string) => c.data.items.find((i) => i.id === id);

function value(c: EventContext, id: string, qty: number): number {
  const item = itemOf(c, id);
  if (!item) return 0;
  return itemValue(c.line, c.rates, item, countItem(c.s, id)) * qty;
}

/** The value of the fights an outcome starts: what winning pays, and what losing costs. */
function fightValue(c: EventContext, monster: string, count: number): number {
  const m = c.data.monsters.find((x) => x.id === monster);
  if (!m) return 0;
  const row = c.safety.row(monster, c.s.realm);
  const win = row?.win ?? 0.4;
  const safe = row?.safe ?? 0.4;
  const dropValue = m.drops.reduce((a, d) => {
    const it = itemOf(c, d.item);
    return a + (it ? d.chance * d.qty * (sellPrice(it) ?? 0) : 0);
  }, 0);
  // The fights are fought one after another: surviving all of them is the product.
  const surviveAll = Math.pow(safe, count);
  const gain = count * win * (m.qiReward * c.rates.qi + dropValue);
  const lossCost = (1 - surviveAll) * (c.rates.defeat + 0.1 * c.s.coins);
  return gain - lossCost;
}

function effectValue(c: EventContext, e: EventEffect): number {
  const r = c.rates;
  if ("give" in e) return value(c, e.give, e.qty);
  if ("take" in e) return -value(c, e.take, e.qty);
  if ("coins" in e) return e.coins;
  if ("qi" in e) return e.qi * r.qi;
  if ("stat" in e) return e.delta * r.stat[e.stat];
  if ("fame" in e) return e.fame * r.fame;
  if ("relation" in e) return e.delta * (r.relation[e.relation] ?? r.relationOther);
  if ("unlock" in e) {
    if (e.unlock === "skill") return c.s.skills.includes(e.id) ? 0 : r.skill;
    if (e.unlock === "recipe") return c.s.legacy.recipes.includes(e.id) ? 0 : r.recipe;
    if (e.unlock === "pet") return c.s.activePet === null ? r.pet : 0;
    return 0;
  }
  if ("knowledge" in e) return e.level * r.knowledge;
  if ("status" in e) return -e.days * r.turmoilDay;
  if ("hp" in e) return e.hp * r.hp;
  if ("time" in e) return -e.time * r.slot;
  if ("petBond" in e) return c.s.activePet === null ? 0 : e.petBond * r.bond;
  if ("fight" in e) return fightValue(c, e.fight, e.count);
  // virtue, flags and goto carry no value of their own.
  return 0;
}

function outcomeValue(c: EventContext, o: Outcome): number {
  return o.effects.reduce((a, e) => a + effectValue(c, e), 0);
}

/** The expected value of choice `index` of `ev`, with the check chance the view reports. */
export function choiceValue(c: EventContext, choice: EventChoice, chance: number | null): number {
  let v = 0;
  if ("cost" in choice) {
    const cost = choice.cost;
    v -= cost.coins ?? 0;
    for (const it of cost.items ?? []) v -= value(c, it.item, it.qty);
    v -= (cost.qi ?? 0) * c.rates.qi;
    v -= (cost.hp ?? 0) * c.rates.hp;
    v -= (cost.time ?? 0) * c.rates.slot;
    return v + outcomeValue(c, choice.result);
  }
  if ("check" in choice) {
    const p = (chance ?? 50) / 100;
    return p * outcomeValue(c, choice.onSuccess) + (1 - p) * outcomeValue(c, choice.onFail);
  }
  return outcomeValue(c, choice.result);
}

/** The index to send for the event waiting, or null when no choice can be taken. */
export function pickChoice(c: EventContext): { event: string; choice: number } | null {
  const view: EventView | null = eventView(c.s, c.data);
  if (!view) return null;
  const ev = c.data.events.find((e) => e.id === view.id);
  if (!ev) return null;
  let best: { index: number; v: number } | null = null;
  for (const cv of view.choices) {
    if (!cv.verdict.ok) continue;
    const choice = ev.choices[cv.index];
    if (!choice) continue;
    const v = choiceValue(c, choice, cv.check?.chance ?? null);
    if (best === null || v > best.v + 1e-9) best = { index: cv.index, v };
  }
  return best ? { event: ev.id, choice: best.index } : null;
}

/**
 * What a player expects of an event if it came now: the best choice they could
 * take, valued as pickChoice would. Used to weigh the places that look for one.
 */
export function eventExpectation(c: EventContext, ev: GameEvent): number {
  let best: number | null = null;
  for (const choice of ev.choices) {
    if (!choiceShown(c.s, c.data, choice)) continue;
    if ("cost" in choice && costLacking(c.s, choice.cost).length > 0) continue;
    const chance = "check" in choice ? checkChance(c.s, c.data, choice.check) : null;
    const v = choiceValue(c, choice, chance);
    if (best === null || v > best) best = v;
  }
  return best ?? 0;
}
