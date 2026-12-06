// The engine's public surface. Screens import from "src/engine" (this file)
// and nothing deeper. Every function takes GameData as a parameter; the engine
// never imports src/data/, src/ui/ or src/platform/.

// State and a new game
export { newGame, gameStateSchema, runStateSchema, joinGame, runOf, withoutHistory, withoutSecrets, MASKED_RNG, PROTAGONISTS, EVENT_VIAS } from "./state";
export type {
  GameState,
  RunState,
  NewGameSetup,
  Protagonist,
  Origin,
  CoreStats,
  Equipment,
  PendingEvent,
  EventVia,
  Unlocked,
} from "./state";

// Actions
export { EQUIP_SLOTS, WEAR_SLOTS } from "./action";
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
  CostLack,
  CheckStat,
  SeekAction,
  UnlockKind,
} from "./results";

// What screens draw from
export { timeOf, travelOptions, placeActions, playerView, bagView, shopView, journeyOptions, innRestView } from "./queries";
export type {
  JourneyOption,
  TimeView,
  TravelOption,
  PlaceAction,
  PlayerView,
  BagEntry,
  BagView,
  ShopOffer,
  SellOffer,
  ShopView,
  DayStatusEntry,
  RelationEntry,
} from "./queries";
export type { PanelId, PlaceScreenId } from "./places";

// Derived values and conditions
export { combatStats, effectiveStats, equipmentBonus, bagCapacity, bagUsed, sellPrice } from "./derived";
export type { CombatStats, BonusTotals } from "./derived";
export { evaluateCondition, unmetParts } from "./conditions";
export { conditionProgress, conditionParts } from "./conditions";
export type { ConditionProgress, ConditionPart } from "./conditions";

// What lasts across lives (A0)
export { legacyStateSchema, newLegacy, startNewRun } from "./legacy";
export type { LegacyState, NewRunOptions } from "./legacy";

// Saves
export {
  serializeGame,
  loadGame,
  serializeRun,
  loadRun,
  serializeLegacy,
  loadLegacy,
  SAVE_VERSION,
  RUN_SAVE_VERSION,
  LEGACY_SAVE_VERSION,
} from "./save";
export type {
  LoadResult,
  RunLoadResult,
  LegacyLoadResult,
  LoadError,
  LoadErrorCode,
  SaveFormat,
  SaveFormats,
  SavePart,
  Migration,
} from "./save";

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
  OutsideStatusView,
  OutsideStatusesView,
} from "./combat/views";
export { skillMultNow } from "./combat/fight";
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

// Events (P3-01)
export { eventView, exploreView } from "./events/views";
export type { EventView, EventChoiceView, EventNpc, CostPart, ExploreDepth } from "./events/views";
export { checkChance, choiceShown, costLacking } from "./events/choices";
export { canHappen, discipleSectId, findEvent, repeatWait, worldConditionHolds } from "./events/happen";
export { findStatus, skillPowerFactor } from "./events/statuses";

// Rules
export { slotsLeft } from "./mutate";
export { DAY_SLOTS, TESTER_FLAG, COMBAT, STREAK, KNOWLEDGE, LOADOUT_SIZE, BELT_SIZE, EVENTS } from "./rules";
export { usedTester } from "./handlers/tester";

// Breakthroughs (P3-02)
export { breakthroughView } from "./breakthroughView";
export type { BreakthroughView, BreakthroughPillOption, RealmCard, PowerStats } from "./breakthroughView";
export { chanceParts, chanceOf, failureQiLoss, heldQi, breakthroughPills, pillPercent, nextRealmOf, qualityFor } from "./breakthrough";
export type { ChancePart, ChanceSource, Attempt } from "./breakthrough";
export { pillDayKey, pillUses } from "./handlers/items";
export { BREAKTHROUGH, CHAPTER, RELATION } from "./rules";

// Relationships (P3-02)
export { levelOf, relationInfo, relationLevel, nextLevel, valueForLevel } from "./relations";
export type { RelationInfo } from "./relations";

// Alchemy, crafting and shops (P4-01)
export { alchemyView, craftView, changeIfWorn } from "./alchemyView";
export type {
  AlchemyView,
  AlchemySkillView,
  RecipeView,
  IngredientView,
  BrewOption,
  CraftView,
  CraftOffer,
  StatChange,
} from "./alchemyView";
export {
  alchemyLevel,
  ALCHEMY_MAX_LEVEL,
  brewChance,
  chanceParts as brewChanceParts,
  findRecipe,
  ingredientsFor,
  pillsMade,
  productOf,
  xpFor,
  hasFurnace,
} from "./alchemy";
export type { Brew, BrewChancePart, BrewChanceSource } from "./alchemy";
export { craftables, craftLack } from "./craft";
export { shopOf, saleOf, saleOpen, buyable } from "./shop";
export { dropUses } from "./combat/knowledge";
export type { DropUse } from "./combat/knowledge";
export { foundationPills, carriedFoundationPills } from "./breakthrough";
export type { FoundationPillOption } from "./breakthroughView";
export type { Fire, BrewSize } from "./action";
export { ALCHEMY, CRAFT, FIRES, BREW_SIZES } from "./rules";
export type { ItemLack } from "./results";

// The branch sect, its exam and tournament (P4-02)
export { sectView } from "./sectView";
export type { SectView, ExamView, TournamentView, TournamentRoundView, ExchangeView } from "./sectView";
export {
  sectOf,
  rankIndex,
  nextRank,
  isDisciple,
  examChance,
  examRetryDay,
  daysWithoutDuty,
  findOffer,
  offeringPoints,
  sectChanceParts,
  playerSect,
  examSect,
  tableOf,
  neglectDays,
  trainingHp,
} from "./sect";
export type { SectAt } from "./sect";
export { examView, examChoices } from "./sectView";

// ON-03: the sect's own pieces, leaving a sect and the stigma
export { departureView, fillLaw, signatureView, stigmaView } from "./sectLawView";
export type {
  ArtWithFallback,
  DepartureOption,
  DepartureView,
  SignatureItemView,
  SignatureSkillView,
  SignatureView,
  StigmaView,
} from "./sectLawView";
export {
  betrayals,
  betrayedSects,
  buyPrice,
  isOutlaw,
  isSealed,
  lawOf,
  nextRedeemDay,
  stigmaFloor,
  stigmaMarkup,
  tokenFor,
} from "./sectLaw";
export { wornSet, wornToken } from "./derived";

// ON-03 parts 2 to 4: shadows, the card's portrait, ladders, duels and boards
export {
  aliasFor,
  arenaOf,
  beginDuel,
  cityKey,
  duelData,
  duelFoe,
  duelOutcome,
  duelScores,
  duelTurn,
  DUEL_FOE,
  fillLine,
  findBoard,
  hasArt,
  huntBelowTier,
  ladderChallengeRefusal,
  ladderTiers,
  LOOK_ORDER,
  newLadder,
  npcPortrait,
  npcShadow,
  placeOn,
  portraitOf,
  purseOf,
  quotaUsed,
  rankOf,
  robeOf,
  sameEntry,
  sealedLips,
  shownEquipment,
  sectKey,
  serverDay,
  serverDayEnds,
  shadowOf,
  shadowPortrait,
  SHADOW_VERSION,
  stepScores,
  strengthAt,
  STRENGTH_MAX,
  swapRanks,
  takeOff,
  tierOf,
  traitorTo,
  wealthOf,
} from "./arena";
export type {
  ArenaPools,
  ChallengeRefusal,
  DuelFoe,
  Ladder,
  LadderEntry,
  LookInput,
  LookKind,
  Purse,
  ScoreWrite,
  ShadowPayload,
} from "./arena";
export type { Arena, Board, BoardMeasure, BoardMeasureKind, BoardScope } from "../schema";
export { BOARD_SCOPES } from "../schema";
// ON-04: the chat's channels, named once in the schema.
export { CHAT_CHANNELS } from "../schema";
export type { ChatChannel } from "../schema";
export { sectRoomBonus, trainPointsFor } from "./training";

// ON-02: the world
export {
  findCity,
  findSectProfile,
  citySects,
  cityOf,
  memberSectId,
  priceKind,
  examFee,
  sectTable,
  signatureOffers,
  worldWords,
  homeWorldWords,
  wordsOf,
  fillWorld,
  WORLD_PLACEHOLDERS,
  birthWeights,
  drawBirthCity,
  // ON-02C
  sectSeen,
  citySectsFor,
  sectFaceView,
  examOpaque,
  placeLook,
  placesFor,
  mapLook,
} from "./world";
export type { WorldWords, PriceKind, SectFaceView, PlaceLook, MapLook } from "./world";
export { WORLD, PLACE_WORDS } from "./rules";
export type { PlaceWord } from "./rules";
export type { City, Empire, PlaceFace, SectProfile, SectPrice, SectStanding, SectStat, World } from "../schema";
export { SECT } from "./rules";
export { newSectState } from "./state";
export type { SectState } from "./state";
export type { LossRule } from "./combat/fightState";
export type { ContributionSource, ExamStage } from "./results";
export type { SectRank, TournamentResult, TournamentPlace, Sect, ExchangeOffer, TournamentPrize } from "../schema";

// P4-03: companion beasts
export { petView, fightPetView } from "./petView";
export type { PetView, PetFoodView, FightPetView } from "./petView";
export { abilityAt, petLevel, bondFor, foodPoints, petFoods, feedLeft, feedOutcome, findPet, hungryOn, nextActRound, maxBond } from "./pet";
export type { PetAbilityNow } from "./pet";
export { PET } from "./rules";
export type { PetState } from "./state";
// ON-08: the stable and eggs
export { stableView, keptPetView, petSaleView, fedPointsToday } from "./petView";
export type { StableView, EggView, PetSaleEntry } from "./petView";
export {
  follower,
  keptPet,
  careOf,
  canFight,
  stableCapacity,
  stableRoom,
  stableUsed,
  petPrice,
  feedPoints,
  findEgg,
  eggFinds,
} from "./pet";
export { STABLE, PET_GRADES, PET_SALE } from "./rules";
export type { Nest } from "./state";
export type { PetGrade, PetCare, EggItem } from "../schema";
export { PET_GRADES as PET_GRADE_IDS } from "../schema";
export type { FightPet } from "./combat/fightState";
export type { PetBondSource } from "./results";
export type { Pet, PetAbility, PetAbilityKind, PetLike } from "../schema";
export { PET_LEVELS } from "../schema";

// P4-08: training a core stat, and the ways to meet a missing requirement
export { trainingView, statGainOf, waysFor, itemWays, statWays } from "./trainingView";
export type { TrainingView, TrainingStatView, StatEffect, StatEffectKind, RequirementWay } from "./trainingView";
export type { RequirementPart, NextMajorView } from "./breakthroughView";
export { placesBuying } from "./shop";
export { TRAINING } from "./rules";

// ON-07c: the central market and the auction house (online only)
export {
  marketOf,
  goodsId,
  goodsCategory,
  goodsName,
  referencePrice,
  tradeRefusal,
  tradable,
  percentOf,
  stigmaSurcharge,
  closingFee,
  fixedBounds,
  auctionBounds,
  listingQuote,
  depositQuote,
  roundFor,
  lastClose,
  minBid,
  bidRefusal,
  endAfterBid,
  busyRefusal,
  tradeHereRefusal,
  offerGoods,
  takeOffer,
  payCoins,
  claimRefusal,
  claimMail,
  holdings,
} from "./market";
export type { GoodsRef, Goods, Offer, MailGoods, MarketRefusal, MarketRefusalCode, PriceBounds, ListingQuote, DepositQuote, AuctionRound } from "./market";
export type { MarketRules } from "../schema";

// ON-07a: relics
export {
  awakenSkill,
  bindRelic,
  discipleOf,
  findRelic,
  formOf,
  openingOf,
  relicActive,
  relicAwakensFor,
  relicBound,
  relicRulesOf,
  skillNow,
  wornRelic,
} from "./relic";
export type { SkillNow } from "./relic";
