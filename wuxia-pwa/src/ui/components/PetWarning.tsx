import { useMemo } from "react";
import { petView } from "../../engine";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { PET_UI as T } from "../text/phase4";
import { Art } from "./Art";

/** True while the companion beast is hungry: it will sit the next fight out. */
export function useHungryPet(): boolean {
  const game = useGame((s) => s.game);
  return useMemo(() => (game ? (petView(game, data)?.hungry ?? false) : false), [game]);
}

/**
 * A line for the pages the player is on before going into a fight: the beast
 * is hungry and will not help. It sends the player to feed it.
 */
export function PetWarning() {
  const hungry = useHungryPet();
  if (!hungry) return null;
  return (
    <button type="button" className="pet-warning" data-part="pet-warning" onClick={() => gameActions().go("pet")}>
      <Art path="icon/st_pet_hungry.webp" alt="" className="icon icon-28" />
      <span>{T.hungryWarn}</span>
      <span className="pet-warning-go" aria-hidden="true">
        ›
      </span>
    </button>
  );
}
