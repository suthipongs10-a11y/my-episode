// What a choice asks of the player: the chance of a stat check, and whether a
// cost can be paid. The view and the choose handler both call these, so the
// percentage the player sees is the one that is rolled.
import type { Check, Cost, EventChoice, GameData } from "../../schema";
import { evaluateCondition } from "../conditions";
import { countItem, effectiveStats, wornSlot } from "../derived";
import { slotsLeft } from "../mutate";
import type { CheckStat, CostLack } from "../results";
import { EVENTS } from "../rules";
import type { GameState } from "../state";

/** The value a check tests: a core stat with equipment, or fame. */
export function checkValue(state: GameState, data: GameData, stat: CheckStat): number {
  return stat === "fame" ? state.fame : effectiveStats(state, data)[stat];
}

/**
 * Success chance of a check, a whole percent from EVENTS.checkMin to checkMax:
 * base + (value - dc) x perPoint (perFamePoint for fame), plus luckPerPoint
 * for each point of luck above luckPivot unless luck itself is checked.
 */
export function checkChance(state: GameState, data: GameData, check: Check): number {
  const value = checkValue(state, data, check.stat);
  const per = check.stat === "fame" ? EVENTS.checkPerFamePoint : EVENTS.checkPerPoint;
  const luck = check.stat === "luck" ? 0 : Math.max(0, effectiveStats(state, data).luck - EVENTS.luckPivot) * EVENTS.luckPerPoint;
  const raw = EVENTS.checkBase + (value - check.dc) * per + luck;
  return Math.min(EVENTS.checkMax, Math.max(EVENTS.checkMin, Math.round(raw)));
}

/** How many of an item can be given up: the bag's count, less a worn one. */
export function spareItems(state: GameState, id: string): number {
  return Math.max(0, countItem(state, id) - (wornSlot(state, id) === null ? 0 : 1));
}

/** Every part of `cost` the player is short of; [] when it can be paid. */
export function costLacking(state: GameState, cost: Cost): CostLack[] {
  const out: CostLack[] = [];
  if (cost.coins !== undefined && state.coins < cost.coins) out.push({ kind: "coins", need: cost.coins, have: state.coins });
  for (const { item, qty } of cost.items ?? []) {
    const have = spareItems(state, item);
    if (have < qty) out.push({ kind: "item", item, need: qty, have });
  }
  if (cost.qi !== undefined && state.cultivatedQi < cost.qi) out.push({ kind: "qi", need: cost.qi, have: state.cultivatedQi });
  if (cost.qiCost !== undefined && state.castingQi < cost.qiCost) {
    out.push({ kind: "qiCost", need: cost.qiCost, have: state.castingQi });
  }
  // P3-08: 1 hp must be left after paying; the day must have the slots left.
  if (cost.hp !== undefined && state.hp - cost.hp < 1) out.push({ kind: "hp", need: cost.hp + 1, have: state.hp });
  if (cost.time !== undefined && slotsLeft(state) < cost.time) {
    out.push({ kind: "time", need: cost.time, have: slotsLeft(state) });
  }
  return out;
}

/**
 * P3-08: whether a choice is shown: it has no `requires`, or it holds now.
 * The view, the choose check and the content tests all ask this one function.
 */
export function choiceShown(state: GameState, data: GameData, choice: EventChoice): boolean {
  return choice.requires === undefined || evaluateCondition(choice.requires, state, data);
}
