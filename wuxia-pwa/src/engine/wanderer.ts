// ON-07b part 2: the wanderers. Pure functions only, like src/engine/quest.ts:
// the server (server/quest.ts) reads the rows, hands in the account's secret
// seed and the progress of its counters, and writes the result as one batch.
//
// Not exported from src/engine/index.ts: the client never needs it, and the
// client bundle must not hold where or when a wanderer is found.
//
//   appear   a wanderer is at a place of a city (or of any city) at some
//            slots, when its counter condition holds for the account, and on
//            the game days a roll from the account's seed lets it. The same
//            account sees the same answer all day; asking again draws nothing.
//            ON-09: a wanderer with a daily chance is in a city only on the
//            days the world's seed lets it, the same for everyone there.
//   trade    each offer once per account (the server's row says whether it
//            was taken); the cost paid and the gain given together. A gain
//            over the caps of rules.json `wanderer` is refused, whatever the
//            data says: a wanderer never mints more than that.
import type { GameData } from "../schema";
import type { ItemQty, QuestGain, QuestRules, QuestTrigger, Wanderer, WandererAppear, WandererTrade } from "../schema/quest";
import { findItem } from "./derived";
import { costRefusal, currentCity, giveGain, holdsOn, mix, NO_PROGRESS, payCost, type Progress, type QuestFact, type QuestRefusal, slotName, triggerHit } from "./quest";
import { DAY_SLOTS } from "./rules";
import type { GameState } from "./state";

/** The key a condition's progress is kept under on the server: the wanderer and the index of its appearance. */
export const markKey = (wanderer: string, appear: number): string => `${wanderer}#${appear}`;

/** A condition as the trigger functions of quest.ts read it. */
export const whenTrigger = (a: WandererAppear): QuestTrigger | null => (a.when ? { id: "when", ...a.when } : null);

/** The conditions of all wanderers that the facts of a step hit: [wanderer, appearance index, the trigger, the hits]. */
export function wandererHits(rules: QuestRules, wanderers: readonly Wanderer[], facts: readonly QuestFact[]): { key: string; trigger: QuestTrigger; hits: QuestFact[] }[] {
  const out: { key: string; trigger: QuestTrigger; hits: QuestFact[] }[] = [];
  for (const w of wanderers) {
    w.appears.forEach((a, i) => {
      const t = whenTrigger(a);
      if (!t) return;
      const hits = facts.filter((f) => triggerHit(rules, t, f));
      if (hits.length > 0) out.push({ key: markKey(w.id, i), trigger: t, hits });
    });
  }
  return out;
}

/** Whether the account's roll lets the appearance happen on this game day. */
export function appearRoll(seed: number, wanderer: string, appear: number, day: number, chance: number | undefined): boolean {
  if (chance === undefined) return true;
  return mix(seed, `${wanderer}#${appear}#${day}`) / 4_294_967_296 < chance;
}

/**
 * ON-09: whether a wanderer with a daily chance is in `city` on game day
 * `day`, drawn from the world's seed: the same for everyone there that day,
 * and the same however often it is asked.
 */
export function inCityToday(worldSeed: number, wanderer: string, city: string, day: number, chance: number | undefined): boolean {
  if (chance === undefined) return true;
  return mix(worldSeed, `${wanderer}@${city}#${day}`) / 4_294_967_296 < chance;
}

/**
 * The index of the appearance by which the wanderer is with the player now,
 * or -1. `marks` is the account's progress of each condition, by markKey.
 * `placeOnly` judges the place, city and slot alone (a first, cheap pass).
 * ON-09: `worldSeed` is the server's world seed for a wanderer with a daily
 * chance (Wanderer.dailyChance); without one, such a wanderer is never there.
 */
export function appearsNow(w: Wanderer, state: GameState, seed: number, marks: ReadonlyMap<string, Progress>, placeOnly = false, worldSeed?: number): number {
  if (state.slot >= DAY_SLOTS.length) return -1;
  if (!placeOnly && w.dailyChance !== undefined && (worldSeed === undefined || !inCityToday(worldSeed, w.id, currentCity(state), state.day, w.dailyChance))) return -1;
  const time = slotName(state.slot);
  for (let i = 0; i < w.appears.length; i++) {
    const a = w.appears[i]!;
    if (a.place !== state.location) continue;
    if (a.city !== "any" && a.city !== currentCity(state)) continue;
    if (!a.time.includes(time)) continue;
    if (placeOnly) return i;
    const t = whenTrigger(a);
    if (t && !holdsOn(marks.get(markKey(w.id, i)) ?? NO_PROGRESS, t, state.day)) continue;
    if (!appearRoll(seed, w.id, i, state.day, a.chance)) continue;
    return i;
  }
  return -1;
}

/** The greeting of the day: fixed for the account and the day. */
export const greetingOf = (w: Wanderer, seed: number, day: number): string => w.greetings[mix(seed, `${w.id}@${day}`) % w.greetings.length] ?? w.greetings[0]!;

/** What a gain is worth against the caps: coins, cultivated qi, and its items at their shop price. */
export function gainWorth(data: GameData, gain: readonly QuestGain[]): { coins: number; qi: number; itemValue: number } {
  let coins = 0;
  let qi = 0;
  let itemValue = 0;
  for (const g of gain) {
    if ("coins" in g) coins += g.coins;
    else if ("qi" in g) qi += g.qi;
    else if ("give" in g) itemValue += (findItem(data, g.give)?.price ?? 0) * g.qty;
  }
  return { coins, qi, itemValue };
}

/** Whether a trade's gain is within the caps (and gives no relic). */
export function withinCaps(data: GameData, rules: QuestRules, trade: WandererTrade): boolean {
  if (trade.gain.some((g) => "give" in g && data.relics.some((r) => r.id === g.give))) return false;
  const w = gainWorth(data, trade.gain);
  const caps = rules.wanderer;
  return w.coins <= caps.coinCap && w.qi <= caps.qiCap && w.itemValue <= caps.itemValueCap;
}

export type TradeRefusal = QuestRefusal | { code: "already_traded"; offer: string } | { code: "over_cap"; offer: string };

/** Why the trade cannot be made now, or null. The wanderer's presence is the caller's (appearsNow). */
export function tradeRefusal(state: GameState, data: GameData, rules: QuestRules, trade: WandererTrade, taken: boolean): TradeRefusal | null {
  if (state.fight !== null || state.pendingEvent !== null) return { code: "busy_in_story" };
  if (taken) return { code: "already_traded", offer: trade.id };
  if (!withinCaps(data, rules, trade)) return { code: "over_cap", offer: trade.id };
  return costRefusal(state, trade.cost);
}

/** Makes the trade: the cost paid, then the gain given; what does not fit is mailed. tradeRefusal() returned null. */
export function makeTrade(state: GameState, data: GameData, trade: WandererTrade): { state: GameState; mail: ItemQty[] } {
  return giveGain(payCost(state, trade.cost), data, trade.gain);
}
