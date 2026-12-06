// When an event happens (P3-01). Three ways, decided in the work order:
//   story    an event with `priority` happens as soon as its `when` holds at
//            the place and slot, before any random draw; one at a time, in
//            data order
//   wayside  after an action that uses time (not sleep, not the three that
//            look for events) and on arriving at a place: EVENTS.waysideChance
//            to draw one, by weight, at most EVENTS.waysidePerDay a day
//   seek     talk, rumors, explore: one slot, and an event of the place for
//            certain if any can happen (handlers/events.ts)
// None happens during a fight or while another event waits for a choice. Every
// draw uses the step's random generator, and none is drawn when nothing could
// happen, so a game with no events draws exactly what it drew before P3-01.
import type { EventWorldCondition, GameData, GameEvent } from "../../schema";
import { evaluateCondition } from "../conditions";
import type { StepContext } from "../handler";
import { markEventSeen } from "../legacy";
import { countToday, doneToday } from "../mutate";
import { meet } from "../relations";
import { DAY_SLOTS, EVENTS } from "../rules";
import type { EventVia, GameState } from "../state";
import { memberSectId } from "../world";

export function findEvent(data: GameData, id: string): GameEvent | undefined {
  return data.events.find((e) => e.id === id);
}

/** The event waiting for a choice, when the data has it. A waiting id the data does not know counts as none. */
export function pendingEventOf(state: GameState, data: GameData): GameEvent | undefined {
  return state.pendingEvent === null ? undefined : findEvent(data, state.pendingEvent.id);
}

/**
 * Days until `ev` may happen again; 0 when it may now. A repeatable event
 * rests EVENTS.repeatableDays, any other EVENTS.repeatDays, unless the event
 * names its own `restDays`. A repeatable story
 * event (priority) never rests: it happens whenever its conditions hold, and
 * its flags are what end it.
 */
export function repeatWait(state: GameState, ev: GameEvent): number {
  if (!Object.hasOwn(state.eventDays, ev.id) || (ev.repeatable && ev.priority === true)) return 0;
  const last = state.eventDays[ev.id] ?? 0;
  const rest = ev.restDays ?? (ev.repeatable ? EVENTS.repeatableDays : EVENTS.repeatDays);
  return Math.max(0, last + rest - state.day);
}

/**
 * F02: the sect the player is a disciple of now (rank above "none"); null for
 * someone who is not one, including someone only taking an exam.
 */
export function discipleSectId(state: GameState, data: GameData): string | null {
  return state.sect.rank === "none" ? null : memberSectId(state, data);
}

/**
 * F02: whether the world keys of an event's `when` hold: the city (ON-09: the one the player is in now), the
 * sect the player is a disciple of, being a disciple at all, and the stigma.
 * Absent keys hold, so every event written before F02 behaves as it did.
 */
export function worldConditionHolds(w: EventWorldCondition, state: GameState, data: GameData): boolean {
  if (w.city !== undefined && state.cityNow !== w.city) return false;
  if (w.sect !== undefined || w.sectMember !== undefined) {
    const sect = discipleSectId(state, data);
    if (w.sect !== undefined && sect !== w.sect) return false;
    if (w.sectMember !== undefined && (sect !== null) !== w.sectMember) return false;
  }
  if (w.stigmaMin !== undefined && state.stigma < w.stigmaMin) return false;
  return true;
}

/**
 * Whether `ev` may happen now: the player is at its place (and at its depth,
 * when it names one; `depth` is the forest depth of what the player just did,
 * null for anything else), in one of its slots, every condition holds (the
 * F02 world keys included), and it
 * did not happen in the last EVENTS.repeatDays days. Nothing happens once the
 * day is over.
 */
export function canHappen(state: GameState, data: GameData, ev: GameEvent, depth: number | null): boolean {
  const w = ev.when;
  const slot = DAY_SLOTS[state.slot];
  if (slot === undefined) return false;
  if (w.location !== state.location) return false;
  if (w.depth !== undefined && w.depth !== depth) return false;
  if (!w.slots.includes("any") && !w.slots.includes(slot)) return false;
  if (repeatWait(state, ev) > 0) return false;
  if (!worldConditionHolds(w, state, data)) return false;
  return evaluateCondition(w, state, data);
}

/** The first story event (priority) that may happen now, in data order. */
export function storyEvent(state: GameState, data: GameData, depth: number | null): GameEvent | undefined {
  return data.events.find((ev) => ev.priority === true && canHappen(state, data, ev, depth));
}

/** The events a random draw picks from now: every non-story event that may happen. */
export function drawPool(state: GameState, data: GameData, depth: number | null): GameEvent[] {
  return data.events.filter((ev) => ev.priority !== true && canHappen(state, data, ev, depth));
}

/**
 * Makes `ev` the waiting event and records the day it happened, that it was
 * ever seen (A0, in the legacy), and (P3-08) that its character was met.
 */
export function beginEvent(draft: GameState, ev: GameEvent, via: EventVia, depth: number | null, ctx: StepContext): void {
  draft.pendingEvent = { id: ev.id, via, depth };
  draft.eventDays[ev.id] = draft.day;
  markEventSeen(draft.legacy, ev.id);
  if (ev.npc !== undefined) meet(draft, ev.npc);
  ctx.emit({ type: "event_started", event: ev.id, via });
}

/** A random draw among `pool` by weight; undefined, without drawing, when it is empty. */
export function drawEvent(pool: readonly GameEvent[], ctx: StepContext): GameEvent | undefined {
  return pool.length === 0 ? undefined : ctx.rng.pick(pool, (ev) => ev.when.weight);
}

export interface AfterStep {
  /** The action may bring a wayside event. */
  wayside: boolean;
  /** Forest depth of the action, null when it had none. */
  depth: number | null;
}

/** Run by step() after every successful action: a story event, else maybe a wayside one. */
export function eventsAfterStep(draft: GameState, data: GameData, after: AfterStep, ctx: StepContext): void {
  if (draft.fight !== null || draft.pendingEvent !== null || data.events.length === 0) return;
  const story = storyEvent(draft, data, after.depth);
  if (story) {
    beginEvent(draft, story, "story", after.depth, ctx);
    return;
  }
  if (!after.wayside || doneToday(draft, EVENTS.waysideKey) >= EVENTS.waysidePerDay) return;
  const pool = drawPool(draft, data, after.depth);
  if (pool.length === 0 || !ctx.rng.chance(EVENTS.waysideChance)) return;
  const ev = drawEvent(pool, ctx);
  if (!ev) return;
  beginEvent(draft, ev, "wayside", after.depth, ctx);
  countToday(draft, EVENTS.waysideKey);
}
