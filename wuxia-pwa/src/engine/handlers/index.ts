// The handler of every action type. A new action in a later phase adds its
// schema in action.ts and its handler here; the HandlerTable type makes both
// required.
import type { HandlerTable } from "../handler";
import { equip, unequip } from "./equipment";
import { meditate, sleep, upgradeHome } from "./home";
import { buy, sell } from "./market";
import { testerAddCoins, testerGiveItem, testerNextDay, testerSetRealm } from "./tester";
import { travel } from "./travel";
import { work } from "./work";

export const HANDLERS: HandlerTable = {
  travel,
  work,
  meditate,
  sleep,
  buy,
  sell,
  upgrade_home: upgradeHome,
  equip,
  unequip,
  tester_add_coins: testerAddCoins,
  tester_set_realm: testerSetRealm,
  tester_give_item: testerGiveItem,
  tester_next_day: testerNextDay,
};
