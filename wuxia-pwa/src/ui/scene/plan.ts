// What a told scene shows, worked out from the action and the two states either
// side of it (P4-07). Pure: no React, no timers. The engine has already decided
// what the action did; nothing here reads that, so a scene cannot give it away.
import { type Action, type GameState, type PlayerView, playerView, worldWords } from "../../engine";
import type { gameData } from "../../data";
import { heroSceneArt, isDrawn, sceneArtFor } from "../layout/sceneArt";
import { P } from "../world/places";
import { type DayPart, SCENE_TEXT, SCENE_WORDS, type SceneKind } from "../text/scenes";
import { DAY_OVER_NAME, TIME_SLOT_NAME } from "../text/thai";

type Data = typeof gameData;

/** The kind of scene an action gets, or null when it has none (fights, events, and everything free). */
export function sceneKindOf(action: Action): SceneKind | null {
  switch (action.type) {
    case "meditate":
      return "meditate";
    case "work":
      return "work";
    case "sleep":
      return "sleep";
    case "travel":
      return "travel";
    case "talk":
      return "talk";
    case "rumors":
      return "rumors";
    case "explore":
      return "explore";
    case "sect_duty":
      return "duty";
    case "sect_train":
      return "train";
    case "train_stat":
      return "stat";
    default:
      return null;
  }
}

/** The effect drawn over the picture, by kind. */
export type SceneEffect = "qi" | "dust" | "sky" | "steps" | "bubbles" | "glow" | "mist" | "sweep" | "slash";
export const EFFECT_OF: Readonly<Record<SceneKind, SceneEffect>> = {
  meditate: "qi",
  work: "dust",
  sleep: "sky",
  travel: "steps",
  talk: "bubbles",
  rumors: "glow",
  explore: "mist",
  duty: "sweep",
  train: "slash",
  stat: "slash",
};

export interface ScenePlan {
  kind: SceneKind;
  effect: SceneEffect;
  title: string;
  place: string;
  art: string | null;
  lines: string[];
  /** The two ends of the time bar. */
  from: string;
  to: string;
}

export function dayPartOf(view: PlayerView): DayPart {
  const slot = view.time.slot;
  if (view.time.dayOver || slot === "evening" || slot === "night") return "late";
  if (slot === "noon" || slot === "afternoon") return "day";
  return "early";
}

const slotLabel = (view: PlayerView): string =>
  SCENE_TEXT.slot(view.time.slot === null ? DAY_OVER_NAME : TIME_SLOT_NAME[view.time.slot]);

const fill = (s: string, from: string, to: string) => s.replaceAll("{from}", from).replaceAll("{to}", to);

/** The alternation: the n-th action of the game picks the n-th set, so the same button reads differently each time. */
export function setIndex(count: number, after: GameState, turn: number | null = null): number {
  // An online state carries no log, so the visit's own action count stands in for it.
  return (turn ?? after.log.length) % count;
}

export function buildScene(action: Action, before: GameState, after: GameState, data: Data, turn: number | null = null): ScenePlan | null {
  const kind = sceneKindOf(action);
  if (!kind) return null;
  const words = SCENE_WORDS[kind];
  const was = playerView(before, data);
  const now = playerView(after, data);
  const part = dayPartOf(was);

  const placeOf = (view: PlayerView) => view.place?.name ?? "";
  // The places read by the player's own city's names.
  const placeWords = worldWords(after, data);
  const fromName = placeOf(was);
  const toName = placeOf(now);

  let leadKey: string = part;
  if (kind === "travel") leadKey = action.type === "travel" ? action.to : "";
  else if (kind === "explore") leadKey = action.type === "explore" ? String(action.depth) : "1";
  // P4-08: the sect yard has its own lead; the pair is the stat being trained.
  else if (kind === "stat" && words.leads[was.location?.id ?? ""] !== undefined) leadKey = was.location?.id ?? part;
  const lead = words.leads[leadKey] ?? words.lead;
  const sets = (action.type === "train_stat" ? words.setsBy?.[action.stat] : undefined) ?? words.sets;
  const pair = sets[setIndex(sets.length, after, turn)] ?? sets[0];
  const body = pair ? [pair[0], pair[1]] : [];
  const lines = (words.leadLast ? [...body, lead] : [lead, ...body]).map((l) => P(fill(l, fromName, toName), placeWords, data));

  // The picture: where the player is, or for a walk where they are going; the forest by its depth.
  let art = sceneArtFor(kind === "travel" ? now : was);
  if (kind === "explore" && action.type === "explore") {
    const depth = was.location?.depths?.find((d) => d.depth === action.depth);
    // The city's own picture of the wild, where it is drawn, stands for every depth.
    if (depth?.art && !(was.place && was.place.art !== was.place.fallbackArt && isDrawn(was.place.art))) art = depth.art;
  }
  // With the hero in it, where such a picture was drawn for this place.
  // A pair that names its job, or the stat being trained, picks the picture of that very thing.
  const variant = action.type === "train_stat" ? action.stat : pair?.[2];
  art = heroSceneArt(kind, kind === "travel" ? now : was, action.type === "explore" ? action.depth : undefined, variant) ?? art;

  let to: string;
  if (kind === "sleep") to = SCENE_TEXT.nextDay(now.time.day);
  else if (kind === "travel") to = SCENE_TEXT.arrive(toName);
  else to = slotLabel(now);

  return {
    kind,
    effect: EFFECT_OF[kind],
    title: words.title,
    place: kind === "travel" ? toName : fromName,
    art,
    lines,
    from: slotLabel(was),
    to,
  };
}
