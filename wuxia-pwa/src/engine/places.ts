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
export type PanelId = "storage" | "trade" | "hunt" | "news" | "explore";

/** Full screens a `screen` place action opens (P3-08); each is a screen id of the UI as well. */
export type PlaceScreenId = "breakthrough";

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
  // apothecary
  learn_recipe: { kind: "closed", phase: 4 },
  brew: { kind: "closed", phase: 4 },
  sell_pills: { kind: "closed", phase: 4 },
  // sect_yard
  sect_exam: { kind: "closed", phase: 4 },
  sect_train: { kind: "closed", phase: 4 },
  sect_exchange: { kind: "closed", phase: 4 },
  tournament: { kind: "closed", phase: 4 },
  // forest
  hunt: { kind: "panel", panel: "hunt" },
  gather: { kind: "closed", phase: 3 },
  // Explore asks for a depth first, like hunting: the screen opens the depth list.
  explore: { kind: "panel", panel: "explore" },
  // tomb
  delve: { kind: "closed", phase: 5 },
};
