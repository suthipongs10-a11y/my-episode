// The engine's public surface. Screens import from "src/engine" (this file)
// and nothing deeper. Every function takes GameData as a parameter; the engine
// never imports src/data/, src/ui/ or src/platform/.

// State and a new game
export { newGame, gameStateSchema, PROTAGONISTS } from "./state";
export type { GameState, NewGameSetup, Protagonist, Origin, CoreStats, Equipment } from "./state";

// Actions
export { EQUIP_SLOTS } from "./action";
export type { Action, ActionType, AnyActionType, TesterActionType, ActionOf, EquipSlot } from "./action";
export { step, canDo, replay } from "./step";
export type { ReplayResult } from "./step";
export type {
  Reason,
  ReasonCode,
  Verdict,
  StepEvent,
  StepEventType,
  StepResult,
  TimeSlot,
} from "./results";

// What screens draw from
export { timeOf, travelOptions, placeActions, playerView, bagView, shopView } from "./queries";
export type {
  TimeView,
  TravelOption,
  PlaceAction,
  PlayerView,
  BagEntry,
  BagView,
  ShopOffer,
  SellOffer,
  ShopView,
} from "./queries";
export type { PanelId } from "./places";

// Derived values and conditions
export { combatStats, effectiveStats, equipmentBonus, bagCapacity, bagUsed, sellPrice } from "./derived";
export type { CombatStats, BonusTotals } from "./derived";
export { evaluateCondition, unmetParts } from "./conditions";

// Saves
export { serializeGame, loadGame, SAVE_VERSION } from "./save";
export type { LoadResult, LoadError, LoadErrorCode, SaveFormat, Migration } from "./save";

// Random numbers (for later phases and tests)
export { createRng } from "./rng";
export type { Rng } from "./rng";

// Rules
export { DAY_SLOTS, TESTER_FLAG } from "./rules";
export { usedTester } from "./handlers/tester";
