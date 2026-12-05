// Which picture and which place name the fight's stage wears. Pure.
import type { gameData } from "../../data";
import { type FightView, placeLook } from "../../engine";
import { isDrawn } from "../layout/sceneArt";
import { BATTLE_TEXT as T } from "../text/thai";

/**
 * The forest depth's own scene, its night scene after dusk, the arena for a
 * fight that is not in a forest. ON-02C: the wild is named by the player's
 * city; where that city has drawn its own wild, that picture stands for every
 * depth.
 */
export function stageFor(
  view: Pick<FightView, "depth" | "night" | "kind">,
  data: typeof gameData,
  location: string,
  city?: string,
  exists: (path: string) => boolean = isDrawn,
): { art: string; place: string } {
  const forest = data.locations.find((l) => l.id === "forest");
  const depth = view.depth === null ? undefined : forest?.depths?.find((d) => d.depth === view.depth);
  const look = city === undefined ? null : placeLook(data, city, "forest", 1);
  if (forest && depth) {
    const own = look !== null && look.art !== look.fallbackArt && exists(look.art);
    const art = own ? look.art : view.night && forest.nightArt ? forest.nightArt : depth.art;
    return { art, place: `${look?.name ?? forest.name} ${depth.name}` };
  }
  const here = data.locations.find((l) => l.id === location);
  const hereName = city === undefined ? undefined : placeLook(data, city, location, 1)?.name;
  return { art: "bg/bg_arena.webp", place: view.kind === "scripted" || !here ? T.arena : (hereName ?? here.name) };
}
