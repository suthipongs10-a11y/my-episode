// Shared helpers for the engine tests: the real data, a new game, and a way to
// run actions that fails the test, with the reason, when one is refused.
import { expect } from "vitest";
import { gameData } from "../src/data";
import { type Action, type GameState, newGame, step } from "../src/engine";

// The real game data without its story events: these tests are about the rules
// of work, practice and sleep, and an event waiting for a choice would refuse them.
// tests/events_content.test.ts plays the real events.
export const data = { ...gameData, events: [] };

export const SEED = 20260729;

export function start(seed = SEED): GameState {
  return newGame(data, { seed, protagonist: "p_female" });
}

/** Runs the actions in order; every one must succeed. */
export function run(state: GameState, ...actions: Action[]): GameState {
  let s = state;
  for (const a of actions) {
    const r = step(s, data, a);
    if (!r.ok) expect.fail(`${JSON.stringify(a)} refused: ${JSON.stringify(r.reason)}`);
    s = r.state;
  }
  return s;
}

/** One day of acceptance 2: work once, practise until the day is over, sleep. */
export function standardDay(state: GameState): GameState {
  let s = run(state, { type: "travel", to: "village_square" }, { type: "work" }, { type: "travel", to: "home" });
  for (;;) {
    const r = step(s, data, { type: "meditate" });
    if (!r.ok) {
      expect(r.reason.code).toBe("day_over");
      break;
    }
    s = r.state;
  }
  return run(s, { type: "sleep" });
}

/** Five standard days from a new game. */
export function fiveDays(seed = SEED): GameState {
  let s = start(seed);
  for (let d = 0; d < 5; d++) s = standardDay(s);
  return s;
}

/**
 * A0: the single state a save held before the run and the legacy were split
 * (version 9 and older): no `legacy`, an origin of seed and protagonist, the
 * bought knowledge in `knowledge` and the recipes in `unlocked.recipes`.
 * Tests of the old migrations build their old saves from this.
 */
export function singleStateOf(s: GameState): Record<string, unknown> {
  const { legacy, origin, unlocked, ...rest } = s;
  return {
    ...rest,
    origin: { seed: origin.seed, protagonist: origin.protagonist },
    knowledge: { ...legacy.knowledge },
    unlocked: { recipes: [...legacy.recipes], ...unlocked },
  };
}
