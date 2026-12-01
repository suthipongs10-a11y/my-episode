// The one way a game changes: step(state, data, action) -> new state and what
// happened, or the unchanged state and why not. Never throws, never mutates
// its arguments, and gives the same answer for the same input on any machine.
//
// Every successful action is appended to state.log. replay() runs a log again
// from a new game with the same origin; it must arrive at an identical state.
// That is what lets the phase 6 server check a player's result.
import type { GameData } from "../schema";
import { type Action, actionSchema } from "./action";
import type { ActionHandler, StepContext } from "./handler";
import { HANDLERS } from "./handlers";
import { spendSlots } from "./mutate";
import type { Reason, StepEvent, StepResult, Verdict } from "./results";
import { createRng } from "./rng";
import { DAY_SLOTS } from "./rules";
import { type GameState, newGame, type Origin } from "./state";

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
  const ctx: StepContext = { rng, emit: (e) => events.push(e) };

  c.handler.apply(draft, data, c.action, ctx);
  spendSlots(draft, c.handler.slots, ctx);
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
 */
export function replay(data: GameData, origin: Origin, log: readonly unknown[]): ReplayResult {
  let state = newGame(data, origin);
  for (let index = 0; index < log.length; index++) {
    const r = step(state, data, log[index] as Action);
    if (!r.ok) return { ok: false, state, index, reason: r.reason };
    state = r.state;
  }
  return { ok: true, state };
}
