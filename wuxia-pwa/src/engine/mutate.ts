// Small changes to a draft state that also report themselves as events. Every
// handler goes through these, and so will event effects (phase 3) and combat
// rewards (phase 2), so a coin is never added without the screen hearing of it.
import type { StepContext } from "./handler";
import { DAY_SLOTS } from "./rules";
import type { GameState } from "./state";

export function changeCoins(draft: GameState, delta: number, ctx: StepContext): void {
  if (delta === 0) return;
  draft.coins = Math.max(0, draft.coins + delta);
  ctx.emit({ type: "coins", delta, total: draft.coins });
}

export function changeCultivatedQi(draft: GameState, delta: number, ctx: StepContext): void {
  if (delta === 0) return;
  draft.cultivatedQi = Math.max(0, draft.cultivatedQi + delta);
  ctx.emit({ type: "cultivated_qi", delta, total: draft.cultivatedQi });
}

/** Adds (or with a negative delta removes) items; a kind that reaches 0 leaves the bag. */
export function changeItem(draft: GameState, id: string, delta: number, ctx: StepContext): void {
  if (delta === 0) return;
  const have = Object.hasOwn(draft.bag, id) ? (draft.bag[id] ?? 0) : 0;
  const total = Math.max(0, have + delta);
  if (total === 0) delete draft.bag[id];
  else draft.bag[id] = total;
  ctx.emit({ type: "item", item: id, delta, total });
}

/** Uses `slots` time slots of the current day. Callers have checked there are enough. */
export function spendSlots(draft: GameState, slots: number, ctx: StepContext): void {
  if (slots <= 0) return;
  draft.slot = Math.min(DAY_SLOTS.length, draft.slot + slots);
  ctx.emit({ type: "time_passed", day: draft.day, slot: DAY_SLOTS[draft.slot] ?? null });
}

/** Adds one to a per-day counter. */
export function countToday(draft: GameState, key: string): void {
  draft.daily[key] = (Object.hasOwn(draft.daily, key) ? (draft.daily[key] ?? 0) : 0) + 1;
}

export function doneToday(state: GameState, key: string): number {
  return Object.hasOwn(state.daily, key) ? (state.daily[key] ?? 0) : 0;
}
