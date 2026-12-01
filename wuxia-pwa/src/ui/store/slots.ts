// How many time slots an action will take, asked of the engine (P3-09).
//
// The views of hunting, exploring and the breakthrough carry no slot count
// (only PlaceAction.slots does, and for these actions the place action is a
// panel). So the screen asks the engine itself: it runs step() on the state it
// holds, which changes nothing (step is pure), and reads how far the clock
// moved. The number is the engine's; nothing here knows what an action costs.
import { type Action, type GameState, step } from "../../engine";
import type { gameData } from "../../data";
import { SLOT_USE_TEXT } from "../text/thai";

/** Slots `action` would use now; null when the engine would refuse it. */
export function slotsOfAction(game: GameState, data: typeof gameData, action: Action): number | null {
  const r = step(game, data, action);
  return r.ok ? r.state.slot - game.slot : null;
}

/** The "uses N slots" line for an action that uses time, null for one that is free or cannot be done now. */
export function slotNote(game: GameState, data: typeof gameData, action: Action): string | null {
  const n = slotsOfAction(game, data, action);
  return n !== null && n > 0 ? SLOT_USE_TEXT(n) : null;
}
