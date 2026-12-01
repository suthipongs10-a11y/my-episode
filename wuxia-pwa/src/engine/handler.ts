// The contract every action handler fills. step() does the common part (parse,
// place, time, logging, the random generator); a handler only says where its
// action is done, how much time it takes, whether it can be done, and what it
// changes.
import type { GameData } from "../schema";
import type { ActionOf, AnyActionType } from "./action";
import type { Rng } from "./rng";
import type { Reason, StepEvent } from "./results";
import type { GameState } from "./state";

/** Given to apply(): the step's random generator and the event list. */
export interface StepContext {
  /** Seeded from GameState.rng; step() stores its state back when apply returns. */
  readonly rng: Rng;
  emit(event: StepEvent): void;
}

export interface ActionHandler<A> {
  /** Place id the action must be done at, or null for anywhere. */
  readonly at: string | null;
  /** Time slots used. 0 means free: still possible once the day is over. */
  readonly slots: number;
  /**
   * Why it cannot be done here and now, or null. Pure; runs after step()'s own
   * place and time checks. Must not throw for any state or data.
   */
  check(state: GameState, data: GameData, action: A): Reason | null;
  /**
   * The change. Runs only after check() returned null, on a private deep copy
   * of the state (`draft`), which it mutates. It must not change anything
   * check() did not allow, and must not throw.
   */
  apply(draft: GameState, data: GameData, action: A, ctx: StepContext): void;
}

/** One handler per action type; a missing one is a type error. */
export type HandlerTable = { readonly [T in AnyActionType]: ActionHandler<ActionOf<T>> };
