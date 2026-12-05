// The one way a game changes: step(state, data, action) -> new state and what
// happened, or the unchanged state and why not. Never throws, never mutates
// its arguments, and gives the same answer for the same input on any machine.
//
// Every successful action is appended to state.log. replay() runs a log again
// from a new game with the same origin; it must arrive at an identical state.
// That is what lets the phase 6 server check a player's result.
import type { GameData } from "../schema";
import { type Action, actionSchema } from "./action";
import { depthWhereMet } from "./combat/hunting";
import { findMonster } from "./combat/knowledge";
import { eventsAfterStep, findEvent, pendingEventOf } from "./events/happen";
import type { ActionHandler, StepContext } from "./handler";
import { HANDLERS } from "./handlers";
import { spendSlots } from "./mutate";
import type { FightKind } from "./combat/fightState";
import type { FightOutcome, Reason, StepEvent, StepResult, Verdict } from "./results";
import { createRng } from "./rng";
import { sectBusy, sectHold, settleSectFight } from "./sect";
import { DAY_SLOTS } from "./rules";
import { type GameState, newGame, type NewGameSetup } from "./state";

type Checked = { ok: true; action: Action; handler: ActionHandler<Action> } | { ok: false; reason: Reason };

function checkAction(state: GameState, data: GameData, raw: unknown): Checked {
  const parsed = actionSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue && issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
    return { ok: false, reason: { code: "invalid_action", detail: `${where}${issue?.message ?? "invalid"}` } };
  }
  const action = parsed.data;
  // A fight holds the whole game until it ends: nothing else, not even the tester's actions.
  if (state.fight !== null && action.type !== "fight") return { ok: false, reason: { code: "in_fight" } };
  // So does an event waiting for a choice (P3-01).
  const waiting = pendingEventOf(state, data);
  if (waiting && action.type !== "choose") return { ok: false, reason: { code: "in_event", event: waiting.id } };
  // P4-02: and the wait between two rounds of the tournament, to its own few actions.
  const held = sectHold(state, action);
  if (held) return { ok: false, reason: held };
  const handler = HANDLERS[action.type] as ActionHandler<Action>;
  if (handler.at !== null && state.location !== handler.at) {
    return { ok: false, reason: { code: "wrong_location", need: handler.at } };
  }
  if (handler.slots > 0 && state.slot + handler.slots > DAY_SLOTS.length) {
    return { ok: false, reason: { code: "day_over" } };
  }
  const reason = handler.check(state, data, action);
  return reason ? { ok: false, reason } : { ok: true, action, handler };
}

/** The actions that look for an event themselves, so no wayside one follows them. */
const SEEKING: readonly string[] = ["talk", "rumors", "explore"];

/** Fights begun by an action that used time (hunt, challenge); events and the tester begin "scripted" ones. */
const TIMED_FIGHTS: readonly FightKind[] = ["hunt", "challenge"];
/** How a fight must end for a wayside event to follow it: never after a defeat. */
const WAYSIDE_OUTCOMES: readonly FightOutcome[] = ["won", "fled", "foe_fled"];

/**
 * A wayside event may follow an action that uses time (sleep uses none) or
 * arriving at a place (P3-01), and since P3-02 the end of a fight that a
 * time-using action began, unless it was lost. A streak is one action, so it
 * gets one draw after its last fight, none when it ended in a defeat. `ended`
 * is how a fight ended in this step, null when none did.
 */
function bringsWayside(before: GameState, action: Action, handler: ActionHandler<Action>, ended: FightOutcome | null): boolean {
  if (action.type === "fight") {
    return before.fight !== null && TIMED_FIGHTS.includes(before.fight.kind) && ended !== null && WAYSIDE_OUTCOMES.includes(ended);
  }
  if (ended === "lost") return false;
  return action.type === "travel" || (handler.slots > 0 && !SEEKING.includes(action.type));
}

/** The forest depth an action happened at, from the state before it; null for none. */
function depthOf(before: GameState, data: GameData, action: Action): number | null {
  switch (action.type) {
    case "hunt":
    case "explore":
      return action.depth;
    case "fight":
      return before.fight?.depth ?? null;
    case "challenge":
    case "hunt_streak": {
      const m = findMonster(data, action.monster);
      return m ? depthWhereMet(before, data, m) : null;
    }
    default:
      return null;
  }
}

/** Whether `action` can be done now, without doing it. Screens grey out buttons with this. */
export function canDo(state: GameState, data: GameData, action: Action): Verdict {
  const c = checkAction(state, data, action);
  return c.ok ? { ok: true } : { ok: false, reason: c.reason };
}

/** Does `action`. See the top of this file. */
export function step(state: GameState, data: GameData, action: Action): StepResult {
  const c = checkAction(state, data, action);
  if (!c.ok) return { ok: false, state, reason: c.reason };

  // The log is only ever appended to, so it is shared rather than copied.
  const { log, ...rest } = state;
  const draft: GameState = { ...structuredClone(rest), log: [...log, c.action] };
  const events: StepEvent[] = [];
  const rng = createRng(draft.rng);
  // The last fight that ended in this step, for the wayside rule.
  let ended: FightOutcome | null = null;
  const ctx: StepContext = {
    rng,
    emit: (e) => {
      if (e.type === "fight_ended") ended = e.outcome;
      events.push(e);
    },
  };

  // A waiting event the data no longer has (a save from a build with other
  // events) would hold the game for good; it is dropped instead.
  if (draft.pendingEvent !== null && !findEvent(data, draft.pendingEvent.id)) draft.pendingEvent = null;

  c.handler.apply(draft, data, c.action, ctx);
  spendSlots(draft, c.handler.slots, ctx);
  // P4-02: a fight that ended may be the sect's exam or a tournament round.
  if (ended !== null) settleSectFight(draft, data, ended, ctx);
  const wayside = bringsWayside(state, c.action, c.handler, ended);
  // No event comes during the tournament (P4-02).
  if (!sectBusy(draft)) eventsAfterStep(draft, data, { wayside, depth: depthOf(state, data, c.action) }, ctx);
  draft.rng = rng.state;
  return { ok: true, state: draft, events };
}

export type ReplayResult =
  | { ok: true; state: GameState }
  /** Entry `index` of the log could not be done; `state` is the game just before it. */
  | { ok: false; state: GameState; index: number; reason: Reason };

/**
 * Plays `log` from a new game started with `origin`. A log that came from
 * this engine with the same data always replays to an identical state.
 * A0: the origin holds the legacy the life began with (none: a first life's).
 */
export function replay(data: GameData, origin: NewGameSetup, log: readonly unknown[]): ReplayResult {
  let state = newGame(data, origin);
  for (let index = 0; index < log.length; index++) {
    const r = step(state, data, log[index] as Action);
    if (!r.ok) return { ok: false, state, index, reason: r.reason };
    state = r.state;
  }
  return { ok: true, state };
}
