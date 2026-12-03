// A newly learned skill goes straight into the first empty loadout slot, so a
// player with room never has to discover the loadout screen to use it.
import type { GameState } from "./state";

/** Slot the skill was set in, or null when the loadout is full or already holds it. */
export function slotLearnedSkill(draft: GameState, skill: string): number | null {
  if (draft.loadout.includes(skill)) return null;
  const slot = draft.loadout.indexOf(null);
  if (slot < 0) return null;
  draft.loadout = draft.loadout.map((id, i) => (i === slot ? skill : id));
  return slot;
}
