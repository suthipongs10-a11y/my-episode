// Out-of-combat statuses (statuses.json, P3-01): they last days, end when
// enough new days have begun, and their `effects` act in fights.
import type { GameData, Status } from "../../schema";
import type { StepContext } from "../handler";
import type { GameState } from "../state";

export function findStatus(data: GameData, id: string): Status | undefined {
  return data.statuses.find((s) => s.id === id);
}

/** The product of `skillPower` of every status on the player; 1 with none. */
export function skillPowerFactor(state: GameState, data: GameData): number {
  let factor = 1;
  for (const id of Object.keys(state.dayStatuses)) factor *= findStatus(data, id)?.effects.skillPower ?? 1;
  return factor;
}

/** A new day began: each status loses a day, and those at 0 end. */
export function passDayStatuses(draft: GameState, ctx: StepContext): void {
  for (const [id, days] of Object.entries(draft.dayStatuses)) {
    if (days > 1) draft.dayStatuses[id] = days - 1;
    else {
      delete draft.dayStatuses[id];
      ctx.emit({ type: "status_ended", status: id });
    }
  }
}
