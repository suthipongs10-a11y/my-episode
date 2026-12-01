// P1-02 acceptance 9: every reason code, event type and action the engine can
// produce has a Thai sentence, and a missing one is a type error here.
//
// The two sample tables below are typed with a mapped type over the engine's
// own unions. When a later phase adds a reason code or an event type, these
// objects stop compiling until a sample is added, and the loops then check
// that the new sentence exists and is Thai.
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import {
  type ActionType,
  type Reason,
  type ReasonCode,
  type StepEvent,
  type StepEventType,
} from "../src/engine";
import {
  ACTION_LEAD,
  CORE_STAT_NAME,
  describeCondition,
  EQUIP_SLOT_NAME,
  EVENT_TEXT,
  ITEM_KIND_NAME,
  narrate,
  PROTAGONIST_NAME,
  REASON_TEXT,
  reasonSentence,
  reasonShort,
  RESOURCE_NAME,
  SAVE_PROBLEM_TEXT,
  TIME_SLOT_NAME,
} from "../src/ui/text/thai";

const ctx = { data: gameData };
const THAI = /[฀-๿]/;
const LATIN = /[A-Za-z]/;
const BAD = /undefined|NaN|null|\[object|_/;

const REASONS: { [K in ReasonCode]: Extract<Reason, { code: K }> } = {
  invalid_action: { code: "invalid_action", detail: "type: Invalid input" },
  unknown_location: { code: "unknown_location", location: "nowhere" },
  already_here: { code: "already_here", location: "home" },
  location_locked: { code: "location_locked", location: "tomb", unmet: { realmMin: 4, hasItem: "it_tomb_token" } },
  wrong_location: { code: "wrong_location", need: "village_square" },
  day_over: { code: "day_over" },
  already_done_today: { code: "already_done_today", limit: 1 },
  unknown_item: { code: "unknown_item", item: "it_nothing" },
  not_for_sale: { code: "not_for_sale", item: "it_tomb_token" },
  cannot_sell: { code: "cannot_sell", item: "it_tomb_token" },
  not_enough_coins: { code: "not_enough_coins", need: 400, have: 20 },
  bag_full: { code: "bag_full", capacity: 20 },
  not_enough_items: { code: "not_enough_items", item: "pill_heal", need: 3, have: 1 },
  item_equipped: { code: "item_equipped", item: "a_cloth_robe", slot: "armor" },
  home_max_level: { code: "home_max_level", level: 3 },
  not_equipment: { code: "not_equipment", item: "pill_heal" },
  already_equipped: { code: "already_equipped", item: "a_cloth_robe", slot: "armor" },
  slot_empty: { code: "slot_empty", slot: "weapon" },
  not_open_yet: { code: "not_open_yet", phase: 2 },
};

const EVENTS: { [K in StepEventType]: Extract<StepEvent, { type: K }> } = {
  traveled: { type: "traveled", from: "home", to: "village_square" },
  time_passed: { type: "time_passed", day: 1, slot: "morning" },
  new_day: { type: "new_day", day: 2 },
  restored: { type: "restored", hp: 100, castingQi: 50 },
  coins: { type: "coins", delta: 20, total: 40 },
  cultivated_qi: { type: "cultivated_qi", delta: 15, total: 15 },
  item: { type: "item", item: "pill_heal", delta: 2, total: 5 },
  home_upgraded: { type: "home_upgraded", level: 2 },
  equipped: { type: "equipped", slot: "weapon", item: "w_wood_sword", replaced: null },
  unequipped: { type: "unequipped", slot: "weapon", item: "w_wood_sword" },
};

/** Every line a player could be shown must be Thai and must not leak a code. */
function expectPlayerText(text: string) {
  expect(text).toMatch(THAI);
  expect(text).not.toMatch(LATIN);
  expect(text).not.toMatch(BAD);
}

describe("reason codes", () => {
  it("the sample table covers exactly the codes the translation table has", () => {
    expect(Object.keys(REASONS).sort()).toEqual(Object.keys(REASON_TEXT).sort());
  });

  it.each(Object.values(REASONS))("$code has a Thai sentence and a Thai short form", (reason) => {
    expectPlayerText(reasonSentence(reason, ctx));
    expectPlayerText(reasonShort(reason, ctx));
  });

  it("a button's short form is short enough for the inside of a button", () => {
    for (const reason of Object.values(REASONS)) expect(reasonShort(reason, ctx).length).toBeLessThanOrEqual(24);
  });

  it("talks to the player as เจ้า, never as a stranger or in the first person", () => {
    const all = Object.values(REASONS).map((r) => reasonSentence(r, ctx));
    expect(all.filter((s) => /ท่าน|คุณ|ผม|ฉัน/.test(s))).toEqual([]);
  });
});

describe("events and actions", () => {
  it("every event type has a Thai sentence", () => {
    expect(Object.keys(EVENTS).sort()).toEqual(Object.keys(EVENT_TEXT).sort());
    for (const e of Object.values(EVENTS)) {
      expectPlayerText((EVENT_TEXT[e.type] as (e: StepEvent, c: typeof ctx) => string)(e, ctx));
    }
  });

  it("an event with a negative delta, an empty slot and a replaced item still reads as Thai", () => {
    for (const e of [
      { type: "coins", delta: -400, total: 20 },
      { type: "cultivated_qi", delta: -5, total: 10 },
      { type: "item", item: "pill_heal", delta: -1, total: 4 },
      { type: "time_passed", day: 1, slot: null },
      { type: "equipped", slot: "armor", item: "a_leather_armor", replaced: "a_cloth_robe" },
    ] satisfies StepEvent[]) {
      expectPlayerText((EVENT_TEXT[e.type] as (e: StepEvent, c: typeof ctx) => string)(e, ctx));
    }
  });

  it("every action type has an opening line that is Thai or deliberately none", () => {
    const types = Object.keys(ACTION_LEAD) as ActionType[];
    expect(types.sort()).toEqual(
      ["buy", "equip", "meditate", "sell", "sleep", "travel", "unequip", "upgrade_home", "work"].sort(),
    );
    for (const t of types) if (ACTION_LEAD[t] !== null) expectPlayerText(ACTION_LEAD[t]);
  });

  it("a job, practice and sleep each read in three lines or fewer", () => {
    const work = narrate({ type: "work" }, [EVENTS.coins, EVENTS.time_passed], ctx);
    const meditate = narrate({ type: "meditate" }, [EVENTS.cultivated_qi, EVENTS.time_passed], ctx);
    const sleep = narrate({ type: "sleep" }, [EVENTS.new_day, EVENTS.restored], ctx);
    for (const lines of [work, meditate, sleep]) {
      expect(lines.length).toBeLessThanOrEqual(3);
      for (const line of lines) expectPlayerText(line);
    }
  });
});

describe("names and unlock conditions", () => {
  it("names for time, stats, resources, slots, kinds and save problems are Thai", () => {
    const all = [
      ...Object.values(TIME_SLOT_NAME),
      ...Object.values(CORE_STAT_NAME),
      ...Object.values(RESOURCE_NAME),
      ...Object.values(EQUIP_SLOT_NAME),
      ...Object.values(ITEM_KIND_NAME),
      ...Object.values(PROTAGONIST_NAME),
      ...Object.values(SAVE_PROBLEM_TEXT),
    ];
    for (const name of all) expectPlayerText(name);
  });

  it("every place's unlock condition reads as Thai with names, never ids or numbers for realms and items", () => {
    for (const place of gameData.locations) {
      if (Object.keys(place.unlock).length === 0) continue;
      const text = describeCondition(place.unlock, ctx);
      expectPlayerText(text);
      if (place.unlock.realmMin !== undefined) {
        const realm = gameData.realms.find((r) => r.order === place.unlock.realmMin);
        expect(text).toContain(realm?.name ?? "?");
      }
      if (place.unlock.hasItem !== undefined) {
        const item = gameData.items.find((i) => i.id === place.unlock.hasItem);
        expect(text).toContain(item?.name ?? "?");
      }
    }
  });

  it("covers day, realm and item conditions in the wording the owner expects", () => {
    expect(describeCondition({ dayMin: 2 }, ctx)).toContain("วันที่ 2");
    expect(describeCondition({ realmMin: 3 }, ctx)).toContain("ฝึกกาย ชั้น 3");
    expect(describeCondition({ hasItem: "it_tomb_token" }, ctx)).toContain("ป้ายเข้าสุสาน");
  });

  it("every other condition key still produces Thai", () => {
    const rest = [
      { realmMax: 2 },
      { statMin: { mind: 8 } },
      { flags: ["met_elder"] },
      { flagsNot: ["met_elder"] },
      { defeat: { location: "forest", count: 1 } },
    ];
    for (const cond of rest) expectPlayerText(describeCondition(cond, ctx));
  });
});
