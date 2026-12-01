// The engine's public surface. Screens import from "src/engine" (this file)
// and nothing deeper. Every function takes GameData as a parameter; the engine
// never imports src/data/, src/ui/ or src/platform/.

// State and a new game
export { newGame, gameStateSchema, PROTAGONISTS } from "./state";
export type { GameState, NewGameSetup, Protagonist, Origin, CoreStats, Equipment } from "./state";

// Actions
export { EQUIP_SLOTS } from "./action";
export type {
  Action,
  ActionType,
  AnyActionType,
  TesterActionType,
  ActionOf,
  EquipSlot,
  FightCommand,
  FightCommandKind,
} from "./action";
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
  Side,
  TurnKind,
  Advantage,
  StatusChange,
  FightOutcome,
  FightKindName,
  ItemQty,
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
export { conditionProgress } from "./conditions";
export type { ConditionProgress } from "./conditions";

// Saves
export { serializeGame, loadGame, SAVE_VERSION } from "./save";
export type { LoadResult, LoadError, LoadErrorCode, SaveFormat, Migration } from "./save";

// Random numbers (for later phases and tests)
export { createRng } from "./rng";
export type { Rng } from "./rng";

// Combat (P2-01): screens
export { fightView, huntView, bestiaryView, newsView, loadoutView } from "./combat/views";
export type {
  FightView,
  HuntView,
  DepthEntry,
  ChallengeEntry,
  StreakEntry,
  BestiaryEntry,
  NewsOffer,
  LoadoutView,
  SkillCard,
  BeltCard,
  ChargeView,
  CopiedMove,
  IntentView,
  StatusView,
  ModView,
} from "./combat/views";
export { knowledgeLevel, monsterCard } from "./combat/knowledge";
export type { MonsterCard, NextLevel, MonsterSkillInfo, UltimateInfo, DropInfo } from "./combat/knowledge";
export type { FightState, FightKind } from "./combat/fightState";
// Data types the fight and hunting screens name directly (P2-06).
export type { PlayerSkill, Tier, Element } from "../schema";

// Combat: scripts (the simulator, events of later phases, tests)
export { beginFight, runFight, autoCommand } from "./combat/auto";
export type { BeginResult, RunResult, CommandChooser } from "./combat/auto";
export type { FightSetup } from "./combat/fight";
export {
  baseDamage,
  hitDamage,
  elementMult,
  elementAdvantage,
  critChance,
  skillMult,
  dodgeCommandChance,
  capDodge,
  runChance,
  resistChance,
  dropChance,
  monsterPoison,
} from "./combat/formulas";

// Rules
export { DAY_SLOTS, TESTER_FLAG, COMBAT, STREAK, KNOWLEDGE, LOADOUT_SIZE, BELT_SIZE } from "./rules";
export { usedTester } from "./handlers/tester";
