// Which picture and which place name the fight's stage wears. Pure.
import type { gameData } from "../../data";
import type { FightView } from "../../engine";
import { BATTLE_TEXT as T } from "../text/thai";

/** The forest depth's own scene, its night scene after dusk, the arena for a fight that is not in a forest. */
export function stageFor(
  view: Pick<FightView, "depth" | "night" | "kind">,
  data: typeof gameData,
  location: string,
): { art: string; place: string } {
  const forest = data.locations.find((l) => l.id === "forest");
  const depth = view.depth === null ? undefined : forest?.depths?.find((d) => d.depth === view.depth);
  if (forest && depth) {
    return { art: view.night && forest.nightArt ? forest.nightArt : depth.art, place: `${forest.name} ${depth.name}` };
  }
  const here = data.locations.find((l) => l.id === location);
  return { art: "bg/bg_arena.webp", place: view.kind === "scripted" || !here ? T.arena : here.name };
}
