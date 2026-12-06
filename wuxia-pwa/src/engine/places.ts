// What every place action id of locations.json does in this build. Four kinds:
//   act     one press does an engine action; the screen calls step() with `action`
//   panel   opens a screen of its own (the bag, the shop) whose buttons are
//           other actions; opening it takes no time and changes nothing
//   screen  (P3-08) opens a full screen built around one engine action (the
//           breakthrough); opening it changes nothing, its own button does the
//           action, and the place action reports that action's time
//   closed  exists in the data, opens in a later phase
//
// Keyed by LocationActionId from src/schema/location.ts, so a new id there
// fails the type check until it has an entry here. Opening an action in a later
// phase: change its entry from closed to act (or panel).
import type { LocationActionId } from "../schema";
import type { Action, ActionType } from "./action";

export type PlaceActionSpec =
  | { kind: "act"; action: Action }
  | { kind: "panel"; panel: PanelId }
  | { kind: "screen"; screen: PlaceScreenId; action: ActionType }
  | { kind: "closed"; phase: number };

/** Screens a panel action opens. */
export type PanelId =
  | "storage"
  | "trade"
  | "hunt"
  | "news"
  | "explore"
  | "recipes"
  | "brew"
  | "craft"
  // P4-02: the sect yard's four screens (interim until P4-04)
  | "sect_exam"
  | "sect_train"
  | "sect_exchange"
  | "tournament"
  // ON-09: the list of cities from the village square
  | "journey";

/** Full screens a `screen` place action opens (P3-08); each is a screen id of the UI as well. */
export type PlaceScreenId = "breakthrough" | "training";

export const PLACE_ACTIONS: { readonly [K in LocationActionId]: PlaceActionSpec } = {
  // village_square
  work: { kind: "act", action: { type: "work" } },
  talk: { kind: "act", action: { type: "talk" } },
  board: { kind: "closed", phase: 3 },
  // home
  meditate: { kind: "act", action: { type: "meditate" } },
  sleep: { kind: "act", action: { type: "sleep" } },
  storage: { kind: "panel", panel: "storage" },
  upgrade_home: { kind: "act", action: { type: "upgrade_home" } },
  // P3-08: the breakthrough screen shows the chances and the pills, then does the action.
  breakthrough: { kind: "screen", screen: "breakthrough", action: "breakthrough" },
  // inn
  buy_news: { kind: "panel", panel: "news" },
  quests: { kind: "closed", phase: 3 },
  rumors: { kind: "act", action: { type: "rumors" } },
  // market
  trade: { kind: "panel", panel: "trade" },
  // P4-01: the craftsman's list, the recipe list, the furnace, and the
  // apothecary's shop (the same shop screen as the market's, with its stock).
  craft: { kind: "panel", panel: "craft" },
  // apothecary
  learn_recipe: { kind: "panel", panel: "recipes" },
  brew: { kind: "panel", panel: "brew" },
  sell_pills: { kind: "panel", panel: "trade" },
  // home: the house's own furnace (from the level that has one; the brew screen says when there is none)
  home_brew: { kind: "panel", panel: "brew" },
  // P4-08: the training page shows the five stats, each with its own button
  // (train_stat); at home and, for a disciple, at the sect yard.
  train_stat: { kind: "screen", screen: "training", action: "train_stat" },
  sect_train_stat: { kind: "screen", screen: "training", action: "train_stat" },
  // sect_yard
  // P4-02: the exam and the sect's hall (rank, duty, offerings); the training
  // room; the exchange; the tournament. Each screen's buttons are the actions.
  sect_exam: { kind: "panel", panel: "sect_exam" },
  sect_train: { kind: "panel", panel: "sect_train" },
  sect_exchange: { kind: "panel", panel: "sect_exchange" },
  tournament: { kind: "panel", panel: "tournament" },
  // forest
  hunt: { kind: "panel", panel: "hunt" },
  gather: { kind: "closed", phase: 3 },
  // Explore asks for a depth first, like hunting: the screen opens the depth list.
  explore: { kind: "panel", panel: "explore" },
  // tomb
  delve: { kind: "closed", phase: 5 },
  // ON-09: the village square's road list; the inn's bed for a player away from home
  journey: { kind: "panel", panel: "journey" },
  inn_rest: { kind: "act", action: { type: "inn_rest" } },
};
