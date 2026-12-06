// ON-07b part 1: the secret quest engine. Pure functions only: the server
// (server/quest.ts) reads and writes the rows, draws the random numbers and
// hands them in. Nothing here knows a quest, a place or a counter by id: every
// rule comes from the quest data (src/schema/quest.ts).
//
// Not exported from src/engine/index.ts on purpose: the client never needs it,
// and the client bundle must not hold the shape of a line's triggers or steps.
//
//   facts      what a step did that a counter can count (questFacts)
//   triggers   the account's seed picks one of a line's three (chosenTrigger);
//              its progress advances on each matching fact (advance)
//   band       a line can be started only within its band; past it, never
//   choose     a step's checks (place, city, time slot, band, cost) and its
//              change (cost paid, gain given), all decided here
//   quota      whether a good ending may give its relic (quotaAllows)
import type { Action } from "./action";
import type { GameData } from "../schema";
import type { ItemQty, Quest, QuestChoice, QuestCost, QuestCounter, QuestFactKind, QuestGain, QuestRules, QuestStep, QuestTrigger } from "../schema/quest";
import type { RelicTier } from "../schema/relic";
import { bagCapacity, bagUsed, combatStats, countItem, findItem } from "./derived";
import { spareItems } from "./events/choices";
import { discipleOf, findRelic } from "./relic";
import type { StepEvent } from "./results";
import { DAY_SLOTS, VIRTUE_MAX, VIRTUE_MIN } from "./rules";
import type { GameState } from "./state";

// ---------------------------------------------------------------------------
// Facts

export type DaySlotName = (typeof DAY_SLOTS)[number];

/** One thing a step did, where and when. */
export interface QuestFact {
  kind: QuestFactKind;
  /** act: the action's type. */
  action?: string;
  /** buy / sell / craft: the item and its kind. */
  item?: string;
  category?: string;
  /** kill / lose: the monster. */
  monster?: string;
  place: string;
  city: string;
  time: DaySlotName;
  /** The game day it happened on. */
  day: number;
}

/** The slot name of a state's slot; a day that is over counts as night. */
export const slotName = (slot: number): DaySlotName => DAY_SLOTS[Math.min(slot, DAY_SLOTS.length - 1)] ?? "night";

/**
 * What a step that succeeded did, from the state before and after it, the
 * action and the step's events. An arrival is judged where and when the
 * player arrived; everything else where and when it was begun.
 */
export function questFacts(data: GameData, before: GameState, after: GameState, action: Action, events: readonly StepEvent[]): QuestFact[] {
  const at = { place: before.location, city: before.city, time: slotName(before.slot), day: before.day };
  const out: QuestFact[] = [{ kind: "act", action: action.type, ...at }];
  if (action.type === "travel" && after.location !== before.location) {
    out.push({ kind: "arrive", place: after.location, city: after.city, time: slotName(after.slot), day: after.day });
  }
  if (action.type === "buy" || action.type === "sell") {
    out.push({ kind: action.type, item: action.item, category: findItem(data, action.item)?.kind ?? "", ...at });
  }
  if (action.type === "craft") out.push({ kind: "craft", item: action.item, category: findItem(data, action.item)?.kind ?? "", ...at });
  for (const e of events) {
    if (e.type === "foe_defeated" && !e.escaped) out.push({ kind: "kill", monster: e.foe, ...at });
    if (e.type === "fight_ended" && e.outcome === "lost") out.push({ kind: "lose", monster: e.foe, ...at });
  }
  return out;
}

/** Whether a fact is one the counter counts. */
export function counterCounts(counter: QuestCounter, fact: QuestFact): boolean {
  if (counter.fact !== fact.kind) return false;
  if (counter.actions && !counter.actions.includes(fact.action ?? "")) return false;
  if (counter.categories && !counter.categories.includes(fact.category ?? "")) return false;
  if (counter.items && !counter.items.includes(fact.item ?? "")) return false;
  if (counter.monsters && !counter.monsters.includes(fact.monster ?? "")) return false;
  return true;
}

/** Whether a fact is a hit for the trigger: its counter counts it, at the trigger's place, city and time. */
export function triggerHit(rules: QuestRules, trigger: QuestTrigger, fact: QuestFact): boolean {
  const counter = rules.counters.find((c) => c.id === trigger.counter);
  if (!counter || !counterCounts(counter, fact)) return false;
  if (trigger.place !== undefined && trigger.place !== fact.place) return false;
  if (trigger.city !== undefined && trigger.city !== fact.city) return false;
  if (trigger.time !== undefined && !trigger.time.includes(fact.time)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// The account's trigger

/** A 32-bit mix of the account's seed and a line's id. */
function mix(seed: number, text: string): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= seed >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** The index of the trigger the account with `seed` has for the line: fixed for the account's life. */
export function chosenTrigger(seed: number, quest: Pick<Quest, "id" | "triggers">): number {
  return mix(seed, quest.id) % quest.triggers.length;
}

// ---------------------------------------------------------------------------
// Progress of a trigger

/** How far an account is with its trigger of a line (stored as JSON on the server). */
export interface Progress {
  /** Hits so far (plain), or days in a row (consecutive). */
  n: number;
  /** The game day of the last hit, or null for none. */
  last: number | null;
  /** withinDays: the game day of each hit still in the window. */
  days: number[];
}

export const NO_PROGRESS: Progress = { n: 0, last: null, days: [] };

/** The progress after one hit on game day `day`. */
export function advance(p: Progress, trigger: QuestTrigger, day: number): Progress {
  if (trigger.consecutive) {
    if (p.last === day) return p;
    const n = p.last === day - 1 ? p.n + 1 : 1;
    return { n, last: day, days: [] };
  }
  if (trigger.withinDays !== undefined) {
    const from = day - trigger.withinDays + 1;
    const days = [...p.days.filter((d) => d >= from), day].slice(-trigger.count);
    return { n: days.length, last: day, days };
  }
  return { n: p.n + 1, last: day, days: [] };
}

/** Whether the progress has reached the trigger's count. */
export const reached = (p: Progress, trigger: QuestTrigger): boolean => p.n >= trigger.count;

/** A stored progress, or none when the text is not one. */
export function readProgress(text: string | null | undefined): Progress {
  try {
    const p = JSON.parse(text ?? "") as Partial<Progress>;
    const n = Number(p.n);
    return {
      n: Number.isSafeInteger(n) && n >= 0 ? n : 0,
      last: typeof p.last === "number" ? p.last : null,
      days: Array.isArray(p.days) ? p.days.filter((d): d is number => typeof d === "number") : [],
    };
  } catch {
    return NO_PROGRESS;
  }
}

// ---------------------------------------------------------------------------
// Band and who may start a line

export type QuestRefusal =
  | { code: "out_of_band"; minRealm: number; maxRealm: number; realm: number }
  | { code: "wrong_sect"; sect: string }
  | { code: "busy_in_story" }
  | { code: "wrong_place"; need: string }
  | { code: "wrong_city"; need: string }
  | { code: "wrong_time"; need: DaySlotName[] }
  | { code: "no_such_choice"; choice: number }
  | { code: "not_enough_coins"; need: number; have: number }
  | { code: "not_enough_hp"; need: number; have: number }
  | { code: "not_enough_qi"; need: number; have: number }
  | { code: "not_enough_items"; item: string; need: number; have: number };

/** Whether the run's realm is within the line's band. */
export const inBand = (state: Pick<GameState, "realm">, quest: Pick<Quest, "band">): boolean =>
  state.realm >= quest.band.minRealm && state.realm <= quest.band.maxRealm;

/** Whether the run has gone past the line's band: it can never start it (owner's ruling). */
export const pastBand = (state: Pick<GameState, "realm">, quest: Pick<Quest, "band">): boolean => state.realm > quest.band.maxRealm;

/** Why the run cannot start (or go on with) the line now, or null. */
export function lineRefusal(state: GameState, data: GameData, quest: Quest): QuestRefusal | null {
  if (!inBand(state, quest)) return { code: "out_of_band", ...quest.band, realm: state.realm };
  if (quest.requires && discipleOf(state, data) !== quest.requires.sect) return { code: "wrong_sect", sect: quest.requires.sect };
  return null;
}

/** The roll a reached trigger needs: the line's chance, else its relic's tier's. */
export function startChance(data: GameData, rules: QuestRules, quest: Quest): number {
  if (quest.chance !== undefined) return quest.chance;
  const relic = quest.reward.relic === undefined ? undefined : findRelic(data, quest.reward.relic);
  return relic ? rules.tiers[relic.tier].chance : 0;
}

/** Whether a roll `u` in [0, 1) passes `chance`. */
export const rollPasses = (u: number, chance: number): boolean => u < chance;

// ---------------------------------------------------------------------------
// A step's choice

/** Why the choice cannot be made here and now, or null: band, sect, busy, place, city, time, cost. */
export function choiceRefusal(state: GameState, data: GameData, quest: Quest, step: QuestStep, choice: number): QuestRefusal | null {
  const line = lineRefusal(state, data, quest);
  if (line) return line;
  if (state.fight !== null || state.pendingEvent !== null) return { code: "busy_in_story" };
  if (state.location !== step.place) return { code: "wrong_place", need: step.place };
  if (step.city !== "any" && state.city !== step.city) return { code: "wrong_city", need: step.city };
  if (state.slot >= DAY_SLOTS.length || !step.time.includes(slotName(state.slot))) return { code: "wrong_time", need: [...step.time] as DaySlotName[] };
  const c = step.choices[choice];
  if (!c) return { code: "no_such_choice", choice };
  return costRefusal(state, c.cost);
}

/** Why the cost cannot be paid, or null. 1 hp must be left after paying. */
export function costRefusal(state: GameState, cost: readonly QuestCost[]): QuestRefusal | null {
  let coins = 0;
  let hp = 0;
  let qi = 0;
  const take = new Map<string, number>();
  for (const c of cost) {
    if ("coins" in c) coins += c.coins;
    else if ("hp" in c) hp += c.hp;
    else if ("qi" in c) qi += c.qi;
    else if ("take" in c) take.set(c.take, (take.get(c.take) ?? 0) + c.qty);
  }
  if (state.coins < coins) return { code: "not_enough_coins", need: coins, have: state.coins };
  if (hp > 0 && state.hp - hp < 1) return { code: "not_enough_hp", need: hp + 1, have: state.hp };
  if (state.cultivatedQi < qi) return { code: "not_enough_qi", need: qi, have: state.cultivatedQi };
  for (const [item, need] of take) {
    const have = spareItems(state, item);
    if (have < need) return { code: "not_enough_items", item, need, have };
  }
  return null;
}

/** A copy of the run deep enough for the fields a choice changes. */
function copyRun(state: GameState): GameState {
  return { ...state, bag: { ...state.bag } };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Puts items in the bag; what does not fit (a new kind in a full bag) is
 * handed back to be sent to the mailbox, never lost.
 */
export function grantItems(state: GameState, data: GameData, items: readonly ItemQty[]): { state: GameState; mail: ItemQty[] } {
  const next = copyRun(state);
  const mail: ItemQty[] = [];
  for (const { item, qty } of items) {
    if (countItem(next, item) > 0 || bagUsed(next) < bagCapacity(next, data)) next.bag[item] = countItem(next, item) + qty;
    else mail.push({ item, qty });
  }
  return { state: next, mail };
}

/** Pays the cost (the caller checked it with costRefusal). */
function payCost(state: GameState, cost: readonly QuestCost[]): GameState {
  const next = copyRun(state);
  for (const c of cost) {
    if ("coins" in c) next.coins -= c.coins;
    else if ("hp" in c) next.hp -= c.hp;
    else if ("qi" in c) next.cultivatedQi -= c.qi;
    else if ("virtue" in c) next.virtue = clamp(next.virtue - c.virtue, VIRTUE_MIN, VIRTUE_MAX);
    else if ("fame" in c) next.fame -= c.fame;
    else if ("take" in c) {
      const left = countItem(next, c.take) - c.qty;
      if (left > 0) next.bag[c.take] = left;
      else delete next.bag[c.take];
    }
  }
  return next;
}

/** Gives the gain; items that do not fit come back to be mailed. */
export function giveGain(state: GameState, data: GameData, gain: readonly QuestGain[]): { state: GameState; mail: ItemQty[] } {
  let next = copyRun(state);
  const items: ItemQty[] = [];
  for (const g of gain) {
    if ("give" in g) items.push({ item: g.give, qty: g.qty });
    else if ("coins" in g) next.coins += g.coins;
    else if ("qi" in g) next.cultivatedQi += g.qi;
    else if ("hp" in g) next.hp = Math.min(combatStats(next, data).maxHp, next.hp + g.hp);
    else if ("fame" in g) next.fame += g.fame;
    else if ("virtue" in g) next.virtue = clamp(next.virtue + g.virtue, VIRTUE_MIN, VIRTUE_MAX);
  }
  const granted = grantItems(next, data, items);
  next = granted.state;
  return { state: next, mail: granted.mail };
}

export interface ChoiceOutcome {
  state: GameState;
  choice: QuestChoice;
  /** Items of the gain that did not fit in the bag: they go to the mailbox. */
  mail: ItemQty[];
}

/** Makes the choice: the cost paid, then the gain given. choiceRefusal() returned null. */
export function makeChoice(state: GameState, data: GameData, step: QuestStep, choice: number): ChoiceOutcome {
  const c = step.choices[choice] as QuestChoice;
  const paid = payCost(state, c.cost);
  const given = giveGain(paid, data, c.gain);
  return { state: given.state, choice: c, mail: given.mail };
}

// ---------------------------------------------------------------------------
// Endings, the world quota and the smith

/** What the quota allows a good ending, given what was born this period. */
export interface QuotaCount {
  /** Relics of this id born from quests this period. */
  total: number;
  /** Of them, those that went to accounts that were not young. */
  old: number;
}

/** The quota of a tier and the part of it no old account may take. */
export function quotaOf(rules: QuestRules, tier: RelicTier): { quota: number; reserved: number } {
  const quota = rules.tiers[tier].quota;
  return { quota, reserved: Math.ceil(quota * rules.quota.youngShare) };
}

/** Whether one more relic of the tier may be born for an account (young or not). */
export function quotaAllows(rules: QuestRules, tier: RelicTier, count: QuotaCount, young: boolean): boolean {
  const { quota, reserved } = quotaOf(rules, tier);
  if (count.total >= quota) return false;
  return young || count.old < quota - reserved;
}

/** The quota's period for a server day. */
export const quotaPeriod = (rules: QuestRules, serverDay: number): number => Math.floor(serverDay / rules.quota.periodDays);

/** Whether an account made at `createdAt` is young at `now` (both ms). */
export const youngAccount = (rules: QuestRules, createdAt: number, now: number): boolean => now - createdAt <= rules.quota.youngDays * 86_400_000;

/** The tier rank: announced from rules.announceFrom up. */
const TIER_RANK: Readonly<Record<RelicTier, number>> = { mid: 0, high: 1, legend: 2 };
export const announced = (rules: QuestRules, tier: RelicTier): boolean => TIER_RANK[tier] >= TIER_RANK[rules.announceFrom];

export type ForgeRefusal =
  | { code: "not_at_smith"; need: string }
  | { code: "busy_in_story" }
  | { code: "not_forgeable"; relic: string }
  | { code: "not_enough_items"; item: string; need: number; have: number };

/** Why the smith cannot make the relic now, or null. */
export function forgeRefusal(state: GameState, data: GameData, rules: QuestRules, relicId: string): ForgeRefusal | null {
  if (!rules.forgePlaces.includes(state.location)) return { code: "not_at_smith", need: rules.forgePlaces[0] ?? "" };
  if (state.fight !== null || state.pendingEvent !== null) return { code: "busy_in_story" };
  const relic = findRelic(data, relicId);
  if (!relic || relic.fragmentCost === null) return { code: "not_forgeable", relic: relicId };
  const have = spareItems(state, rules.fragmentItem);
  if (have < relic.fragmentCost) return { code: "not_enough_items", item: rules.fragmentItem, need: relic.fragmentCost, have };
  return null;
}

/** The smith makes the relic: the fragments taken, the relic given (or mailed). forgeRefusal() returned null. Never fails. */
export function forgeRelic(state: GameState, data: GameData, rules: QuestRules, relicId: string): { state: GameState; mail: ItemQty[] } {
  const cost = findRelic(data, relicId)?.fragmentCost ?? 0;
  const paid = payCost(state, [{ take: rules.fragmentItem, qty: cost }]);
  return grantItems(paid, data, [{ item: relicId, qty: 1 }]);
}
