// The handler of every action type. A new action in a later phase adds its
// schema in action.ts and its handler here; the HandlerTable type makes both
// required.
import type { HandlerTable } from "../handler";
import { breakthrough } from "./breakthrough";
import { buyNews, challenge, fight, hunt, huntStreak, setBelt, setSkill, useHunterNotes } from "./combat";
import { equip, unequip } from "./equipment";
import { meditate, sleep, upgradeHome } from "./home";
import { buy, craft, sell } from "./market";
import { brew, learnRecipe } from "./alchemy";
import { useItem } from "./items";
import { choose, explore, rumors, talk } from "./events";
import {
  testerAddCoins,
  testerClearFlag,
  testerSetBreakthroughFails,
  testerSetFoundation,
  testerGiveItem,
  testerLearnSkill,
  testerNextDay,
  testerSetFlag,
  testerSetRealm,
  testerSetRelation,
  testerStartFight,
  testerTriggerEvent,
} from "./tester";
import {
  sectBetray,
  sectBreakthroughHandler,
  sectDuty,
  sectExam,
  sectExchange,
  sectLeave,
  sectOffer,
  sectPromote,
  sectTrain,
  tournamentEnter,
  tournamentNext,
} from "./sect";
import { eggIncubate, feedPet, petArrival, petFollow, petRelease, petSell } from "./pet";
import { trainStat } from "./training";
import { innRest, journey } from "./journey";
import { travel } from "./travel";
import { work } from "./work";

export const HANDLERS: HandlerTable = {
  travel,
  journey,
  inn_rest: innRest,
  work,
  meditate,
  sleep,
  buy,
  sell,
  upgrade_home: upgradeHome,
  equip,
  unequip,
  hunt,
  challenge,
  hunt_streak: huntStreak,
  fight,
  set_skill: setSkill,
  set_belt: setBelt,
  buy_news: buyNews,
  use_hunter_notes: useHunterNotes,
  use_item: useItem,
  choose,
  talk,
  rumors,
  explore,
  breakthrough,
  learn_recipe: learnRecipe,
  brew,
  craft,
  sect_exam: sectExam,
  sect_promote: sectPromote,
  sect_offer: sectOffer,
  sect_duty: sectDuty,
  sect_exchange: sectExchange,
  sect_train: sectTrain,
  sect_breakthrough: sectBreakthroughHandler,
  sect_leave: sectLeave,
  sect_betray: sectBetray,
  tournament_enter: tournamentEnter,
  tournament_next: tournamentNext,
  feed_pet: feedPet,
  pet_follow: petFollow,
  pet_sell: petSell,
  pet_release: petRelease,
  pet_arrival: petArrival,
  egg_incubate: eggIncubate,
  train_stat: trainStat,
  tester_add_coins: testerAddCoins,
  tester_set_realm: testerSetRealm,
  tester_give_item: testerGiveItem,
  tester_next_day: testerNextDay,
  tester_learn_skill: testerLearnSkill,
  tester_start_fight: testerStartFight,
  tester_trigger_event: testerTriggerEvent,
  tester_set_flag: testerSetFlag,
  tester_clear_flag: testerClearFlag,
  tester_set_relation: testerSetRelation,
  tester_set_breakthrough_fails: testerSetBreakthroughFails,
  tester_set_foundation: testerSetFoundation,
};
