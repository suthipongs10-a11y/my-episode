// Which picture shows the player's current place. Pure, no React.
import registryJson from "../../data/art-manifest.json";
import type { PlayerView } from "../../engine";
import { type ArtExists, type ArtRegistry, pickArt, resolveArt } from "../art";

const registry: ArtRegistry = registryJson;
/** Whether a picture is in the art registry (pure; no React). */
export const isDrawn: ArtExists = (path) => resolveArt(path, registry).kind === "image";

/** The scene for the place the player is in, at the time of day they are in it. */

export function sceneArtFor(view: PlayerView, exists: ArtExists = isDrawn): string | null {
  const place = view.place;
  if (!place || !view.location) return null;
  // ON-02C: the player's city's picture of the place (the house at its current level), or the home city's while it is not drawn.
  const art = pickArt(place.art, place.fallbackArt, exists);
  // Dusk and after use the night picture where the place has one; it was drawn for the home city's picture only.
  const slot = view.time.slot;
  const late = view.time.dayOver || slot === "evening" || slot === "night";
  if (late && place.nightArt && art === place.art && exists(place.nightArt)) return place.nightArt;
  if (late && view.location.nightArt && art === place.fallbackArt) return view.location.nightArt;
  return art;
}

/** Whether the player's city has drawn its own picture of the place they stand in. */
function ownArtDrawn(view: PlayerView): boolean {
  const place = view.place;
  return !!place && place.art !== place.fallbackArt && isDrawn(place.art);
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
  // Art pack 15: alchemy and everyday life. A null place means the page that shows it decides.
  brew_prepare: { place: null },
  brew_fire: { place: null },
  brew_infuse: { place: null },
  brew_done: { place: null },
  brew_fail: { place: null },
  learn_recipe: { place: null },
  gather: { place: "forest" },
  track: { place: "forest" },
  camp: { place: "forest" },
  buy: { place: null },
  sell: { place: null },
  craft: { place: null },
  meal: { place: "inn" },
  sect_room: { place: "sect_yard" },
  sect_exchange: { place: "sect_yard" },
  sect_core: { place: "sect_yard" },
  sect_spar: { place: "sect_yard" },
  read_scroll: { place: "home" },
};

/** A pair of lines may name another picture of the same scene kind (art pack 15), e.g. a forest walk that is really gathering. */
const SCENE_VARIANT_KIND: Readonly<Record<string, string>> = { "explore:gather": "gather", "explore:track": "track" };

/** The older, plainer picture a beat falls back to when its own file is missing. */
const SCENE_FALLBACK: Readonly<Record<string, string>> = {
  brew_prepare: "brew",
  brew_fire: "brew",
  brew_infuse: "brew",
};

/**
 * The picture of the hero doing `kind`, or null when there is none for where
 * the player is: another place, a deeper part of the forest, or a house that
 * has been rebuilt since the picture of the hut was drawn.
 */
export function heroSceneArt(kind: string, view: PlayerView, depth?: number, variant?: string): string | null {
  const aliased = variant !== undefined ? SCENE_VARIANT_KIND[`${kind}:${variant}`] : undefined;
  if (aliased !== undefined) {
    const own = heroSceneArt(aliased, view, depth);
    if (own) return own;
  }
  const scene = Object.hasOwn(HERO_SCENES, kind) ? HERO_SCENES[kind] : undefined;
  if (!scene) return null;
  if (scene.place !== null && view.location?.id !== scene.place) return null;
  if (scene.depth !== undefined && depth !== scene.depth) return null;
  if (scene.place === "home" && view.home && view.home.level !== 1) return null;
  const hero = view.protagonist === "p_female" ? "f" : "m";
  // The picture of the very job or stat when one was drawn, else the activity's usual one.
  const names = variant ? [`${kind}_${variant}`, kind] : [kind];
  const older = Object.hasOwn(SCENE_FALLBACK, kind) ? SCENE_FALLBACK[kind] : undefined;
  if (older) names.push(older);
  // Art packs 29-32: the city the player is in drew its own (cg_act_<kind>_<city>_<hero>, city id without "c_").
  const city = view.place?.city.replace(/^c_/, "");
  if (city) {
    for (const name of names) {
      const path = `cg/cg_act_${name}_${city}_${hero}.webp`;
      if (resolveArt(path, registry).kind === "image") return path;
    }
  }
  // The pictures with the hero were drawn at the home city's places; where the city has drawn its own, they would show another city.
  if (ownArtDrawn(view)) return null;
  for (const name of names) {
    const path = `cg/cg_act_${name}_${hero}.webp`;
    if (resolveArt(path, registry).kind === "image") return path;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Art pack 15 for the page of a place, where no action of its own tells them.

/** Below this share of max hp the forest shows the camp (a look, not a rule). */
export const CAMP_HP_RATIO = 0.5;
/** The item that makes the hut's evening the reading of a scroll. */
export const SCROLL_ITEM = "it_ancient_scroll";

/**
 * The picture that heads the page of the place the player stands in, with the
 * hero in it, or null. The forest after a hard fight is the camp; the inn at
 * noon and in the evening is a meal; the hut at night, for someone who carries
 * the old scroll, is reading it. `hasScroll` is whether the bag holds it.
 */
export function placeHeroArt(view: PlayerView, hasScroll: boolean): string | null {
  const id = view.location?.id;
  const slot = view.time.slot;
  if (id === "forest" && view.hp < view.combat.maxHp * CAMP_HP_RATIO) return heroSceneArt("camp", view);
  if (id === "inn" && (slot === "noon" || slot === "evening")) return heroSceneArt("meal", view);
  if (id === "home" && hasScroll && (view.time.dayOver || slot === "evening" || slot === "night")) return heroSceneArt("read_scroll", view);
  return null;
}
