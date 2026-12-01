// Which picture shows the player's current place. Pure, no React.
import type { PlayerView } from "../../engine";

/** The scene for the place the player is in, at the time of day they are in it. */
export function sceneArtFor(view: PlayerView): string | null {
  const place = view.location;
  if (!place) return null;
  // The house shows the picture of its current level.
  if (place.levels && view.home) return view.home.art;
  // Dusk and after use the night picture where the place has one.
  const slot = view.time.slot;
  const late = view.time.dayOver || slot === "evening" || slot === "night";
  if (late && place.nightArt) return place.nightArt;
  return place.art;
}
