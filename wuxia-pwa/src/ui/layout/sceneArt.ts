// Which picture shows the player's current place. Pure, no React.
import registryJson from "../../data/art-manifest.json";
import type { PlayerView } from "../../engine";
import { type ArtRegistry, resolveArt } from "../art";

const registry: ArtRegistry = registryJson;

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

// ---------------------------------------------------------------------------
// Pictures with the hero in them (art pack 12): one per activity, drawn at one
// place each and once for each hero. They replace the empty picture of the
// place only where they show that very place.

/** Where each activity's picture was drawn. A null place means anywhere. */
const HERO_SCENES: Readonly<Record<string, { place: string | null; depth?: number }>> = {
  home: { place: "home" },
  meditate: { place: "home" },
  sleep: { place: "home" },
  stat: { place: "home" },
  work: { place: "village_square" },
  talk: { place: "village_square" },
  rumors: { place: "inn" },
  explore: { place: "forest", depth: 1 },
  travel: { place: null },
  duty: { place: "sect_yard" },
  train: { place: "sect_yard" },
};

/**
 * The picture of the hero doing `kind`, or null when there is none for where
 * the player is: another place, a deeper part of the forest, or a house that
 * has been rebuilt since the picture of the hut was drawn.
 */
export function heroSceneArt(kind: string, view: PlayerView, depth?: number, variant?: string): string | null {
  const scene = Object.hasOwn(HERO_SCENES, kind) ? HERO_SCENES[kind] : undefined;
  if (!scene) return null;
  if (scene.place !== null && view.location?.id !== scene.place) return null;
  if (scene.depth !== undefined && depth !== scene.depth) return null;
  if (scene.place === "home" && view.home && view.home.level !== 1) return null;
  const hero = view.protagonist === "p_female" ? "f" : "m";
  // The picture of the very job or stat when one was drawn, else the activity's usual one.
  const names = variant ? [`${kind}_${variant}`, kind] : [kind];
  for (const name of names) {
    const path = `cg/cg_act_${name}_${hero}.webp`;
    if (resolveArt(path, registry).kind === "image") return path;
  }
  return null;
}
