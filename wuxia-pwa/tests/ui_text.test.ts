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
  // P2-01
  in_fight: { code: "in_fight" },
  not_in_fight: { code: "not_in_fight" },
  unknown_depth: { code: "unknown_depth", location: "forest", depth: 9 },
  depth_locked: { code: "depth_locked", location: "forest", depth: 2, unmet: { defeat: { location: "forest", depth: 1, tier: "normal", distinct: 4 } } },
  nothing_to_hunt: { code: "nothing_to_hunt", depth: 1 },
  unknown_monster: { code: "unknown_monster", monster: "m99_nothing" },
  cannot_challenge: { code: "cannot_challenge", monster: "e01_alpha_silverwolf" },
  respawning: { code: "respawning", monster: "e01_alpha_silverwolf", days: 2 },
  cannot_streak: { code: "cannot_streak", monster: "m04_crow_shadow" },
  streak_locked: { code: "streak_locked", monster: "m01_rat_ironfang", wins: 1, need: 3 },
  unknown_skill: { code: "unknown_skill", skill: "s_nothing" },
  skill_not_learned: { code: "skill_not_learned", skill: "s_iron_palm" },
  skill_already_learned: { code: "skill_already_learned", skill: "s_basic_strike" },
  skill_not_set: { code: "skill_not_set", skill: "s_iron_palm" },
  not_enough_qi: { code: "not_enough_qi", need: 12, have: 4 },
  not_belt_item: { code: "not_belt_item", item: "pill_boost" },
  not_in_belt: { code: "not_in_belt", item: "pill_heal" },
  item_stolen: { code: "item_stolen", item: "pill_heal" },
  bound: { code: "bound" },
  cannot_run: { code: "cannot_run", monster: "b01_guardian_stone" },
  news_unavailable: { code: "news_unavailable", monster: "e03_elder_flametiger" },
  already_known: { code: "already_known", monster: "m01_rat_ironfang", level: 2 },
  knowledge_needed: { code: "knowledge_needed", monster: "m01_rat_ironfang", need: 1 },
  not_met: { code: "not_met", monster: "m01_rat_ironfang" },
  // P2-02
  cannot_use_item: { code: "cannot_use_item", item: "pill_boost" },
  no_effect: { code: "no_effect", item: "pill_heal" },
  // P3-01
  in_event: { code: "in_event", event: "t04_spirit_grass_cliff" },
  no_event: { code: "no_event" },
  wrong_event: { code: "wrong_event", event: "t04_spirit_grass_cliff", pending: "t13_other" },
  unknown_choice: { code: "unknown_choice", event: "t04_spirit_grass_cliff", choice: 3 },
  cannot_pay: {
    code: "cannot_pay",
    lacking: [
      { kind: "coins", need: 50, have: 20 },
      { kind: "item", item: "mat_spirit_herb", need: 2, have: 0 },
      { kind: "qi", need: 30, have: 10 },
      { kind: "qiCost", need: 20, have: 5 },
      { kind: "hp", need: 21, have: 12 },
      { kind: "time", need: 2, have: 1 },
    ],
  },
  unknown_event: { code: "unknown_event", event: "t99_nothing" },
  unknown_npc: { code: "unknown_npc", npc: "n99_nobody" },
  choice_hidden: { code: "choice_hidden", event: "t02_snake_gall", choice: 3 },
  realm_max: { code: "realm_max", realm: 7 },
  qi_short: { code: "qi_short", need: 100, have: 40 },
  realm_locked: { code: "realm_locked", realm: 4, unmet: { hasItem: "it_ancient_scroll", statMin: { mind: 8 } } },
  not_breakthrough_pill: { code: "not_breakthrough_pill", item: "pill_heal" },
  no_breakthrough_pill: { code: "no_breakthrough_pill", item: "pill_breakthrough" },
  stat_not_chosen: { code: "stat_not_chosen" },
  pill_daily_limit: { code: "pill_daily_limit", item: "pill_boost", limit: 2 },
  pill_max_uses: { code: "pill_max_uses", item: "pill_body", limit: 5 },
  // P4-01
  foundation_pill_needed: { code: "foundation_pill_needed", options: ["pill_foundation", "pill_foundation_mid"] },
  not_foundation_pill: { code: "not_foundation_pill", item: "pill_heal" },
  foundation_pill_unused: { code: "foundation_pill_unused", item: "pill_foundation" },
  unknown_recipe: { code: "unknown_recipe", recipe: "pill_nothing" },
  recipe_known: { code: "recipe_known", recipe: "pill_heal" },
  recipe_not_taught: { code: "recipe_not_taught", recipe: "pill_heal" },
  recipe_locked: { code: "recipe_locked", recipe: "pill_foundation", unmet: { relationMin: { n03_old_apothecary: 2 } } },
  no_furnace: { code: "no_furnace", places: ["apothecary"] },
  recipe_not_learned: { code: "recipe_not_learned", recipe: "pill_heal" },
  alchemy_too_low: { code: "alchemy_too_low", recipe: "pill_body", need: 3, have: 1 },
  missing_ingredients: { code: "missing_ingredients", recipe: "pill_heal", lacking: [{ item: "mat_snake_gall", need: 3, have: 1 }] },
  choice_needed: { code: "choice_needed", recipe: "pill_foundation", options: ["mat_whitemist_fruit", "mat_stone_heart"] },
  bad_choice: { code: "bad_choice", recipe: "pill_foundation", item: "mat_iron_fang", options: ["mat_whitemist_fruit", "mat_stone_heart"] },
  single_brew: { code: "single_brew", recipe: "pill_foundation" },
  not_craftable: { code: "not_craftable", item: "w_iron_sword" },
  // P4-02
  not_disciple: { code: "not_disciple" },
  already_disciple: { code: "already_disciple", rank: "outer" },
  exam_wait: { code: "exam_wait", day: 14 },
  // ON-02
  unknown_sect: { code: "unknown_sect", sect: "f_iron_peak" },
  rank_max: { code: "rank_max", rank: "inner" },
  promotion_locked: { code: "promotion_locked", earned: { need: 150, have: 42 }, realm: { need: 5, have: 4 } },
  not_enough_contribution: { code: "not_enough_contribution", need: 40, have: 12 },
  not_offering: { code: "not_offering", item: "mat_iron_fang" },
  duty_done_today: { code: "duty_done_today", limit: 1 },
  unknown_offer: { code: "unknown_offer", offer: "it_nothing" },
  rank_too_low: { code: "rank_too_low", need: "inner", have: "outer" },
  realm_too_low: { code: "realm_too_low", need: 4, have: 3 },
  tournament_done: { code: "tournament_done" },
  tournament_hours: { code: "tournament_hours", last: "noon" },
  in_tournament: { code: "in_tournament" },
  not_between_rounds: { code: "not_between_rounds" },
  // P4-03
  no_pet: { code: "no_pet" },
  pet_wont_eat: { code: "pet_wont_eat", pet: "pet_wolf", item: "mat_spirit_herb" },
  pet_feed_limit: { code: "pet_feed_limit", limit: 12 },
  // ON-08
  unknown_beast: { code: "unknown_beast", key: 7 },
  already_following: { code: "already_following", key: 1 },
  pet_is_follower: { code: "pet_is_follower", key: 1 },
  stable_full: { code: "stable_full", capacity: 2 },
  nest_taken: { code: "nest_taken", egg: "egg_forest" },
  not_an_egg: { code: "not_an_egg", item: "mat_beast_core_low" },
  no_arrival: { code: "no_arrival" },
  // P4-08
  not_training_place: { code: "not_training_place", places: ["home", "sect_yard"] },
  stat_at_cap: { code: "stat_at_cap", stat: "mind", cap: 9, realm: 3 },
  // ON-03
  former_sect: { code: "former_sect", sect: "f_jade_cloud" },
  stigma_refused: { code: "stigma_refused", sect: "f_jade_cloud", stigma: 3 },
  skill_sealed: { code: "skill_sealed", skill: "s_sect_jade_cloud_attack" },
  silenced: { code: "silenced" },
  unknown_city: { code: "unknown_city", city: "c_nowhere" },
  same_city: { code: "same_city", city: "c_iron_cliff" },
  no_coins: { code: "no_coins", need: 30, have: 5 },
  busy: { code: "busy" },
  not_your_sect: { code: "not_your_sect", city: "c_iron_cliff" },
  not_home_city: { code: "not_home_city", city: "c_jade_stream" },
};

const EVENTS: { [K in StepEventType]: Extract<StepEvent, { type: K }> } = {
  traveled: { type: "traveled", from: "home", to: "village_square" },
  journeyed: { type: "journeyed", from: "c_jade_stream", to: "c_iron_cliff", days: 1, coins: 30 },
  inn_rested: { type: "inn_rested", place: "inn", coins: 10 },
  time_passed: { type: "time_passed", day: 1, slot: "morning" },
  new_day: { type: "new_day", day: 2 },
  restored: { type: "restored", hp: 100, castingQi: 50 },
  coins: { type: "coins", delta: 20, total: 40 },
  cultivated_qi: { type: "cultivated_qi", delta: 15, total: 15 },
  item: { type: "item", item: "pill_heal", delta: 2, total: 5 },
  home_upgraded: { type: "home_upgraded", level: 2 },
  equipped: { type: "equipped", slot: "weapon", item: "w_wood_sword", replaced: null },
  unequipped: { type: "unequipped", slot: "weapon", item: "w_wood_sword" },
  relic_awakened: { type: "relic_awakened", relic: "relic_dragon_sleep_saber", skill: "s_iron_palm", opening: false, bound: true },
  // P2-01
  fight_started: { type: "fight_started", foe: "m01_rat_ironfang", kind: "hunt", night: false },
  foe_entered: { type: "foe_entered", foe: "m05_wolf_silverfur" },
  fight_round: { type: "fight_round", round: 3 },
  fight_turn: { type: "fight_turn", side: "foe", kind: "charge", move: "howl_pack", item: null, ultimate: true },
  fight_hit: {
    type: "fight_hit", by: "player", target: "foe", move: "s_iron_palm", damage: 21, crit: true,
    element: "metal", advantage: "strong", guarded: false, hp: null, hpPercent: 40,
  },
  fight_miss: { type: "fight_miss", by: "player", target: "foe", move: null, cause: "dodged" },
  fight_status: { type: "fight_status", target: "player", status: "poison", turns: 3, change: "added" },
  fight_mod: { type: "fight_mod", target: "foe", stat: "def", value: -0.3, turns: 2 },
  fight_tick: { type: "fight_tick", target: "player", status: "burn", damage: 3, hp: 80, hpPercent: 80 },
  fight_heal: { type: "fight_heal", target: "player", amount: 50, hp: 90, hpPercent: 90 },
  fight_qi: { type: "fight_qi", delta: -8, castingQi: 42 },
  fight_interrupt: { type: "fight_interrupt", move: "howl_pack", success: true, damage: 40, need: 34 },
  fight_phase: { type: "fight_phase", foe: "b01_guardian_stone", phase: 2 },
  fight_stolen: { type: "fight_stolen", item: "pill_heal", qty: 2 },
  fight_run: { type: "fight_run", success: false, chance: 0.5 },
  foe_defeated: { type: "foe_defeated", foe: "m01_rat_ironfang", escaped: false },
  fight_ended: { type: "fight_ended", outcome: "won", foe: "m01_rat_ironfang" },
  loot_lost: { type: "loot_lost", item: "mat_iron_fang", qty: 1 },
  knowledge: { type: "knowledge", monster: "m01_rat_ironfang", level: 1 },
  carried_home: { type: "carried_home", coinsLost: 4 },
  streak_summary: { type: "streak_summary", monster: "m01_rat_ironfang", planned: 4, fought: 4, won: 4, hpLost: 12, lost: false },
  skill_learned: { type: "skill_learned", skill: "s_iron_palm" },
  loadout_set: { type: "loadout_set", slot: 1, skill: "s_iron_palm" },
  belt_set: { type: "belt_set", slot: 0, item: "pill_heal" },
  // P2-02
  item_used: { type: "item_used", item: "pill_heal", hpGained: 60, qiGained: 0, hp: 100, castingQi: 50 },
  // P2-06
  outing_lost: { type: "outing_lost", items: [{ item: "mat_iron_fang", qty: 2 }] },
  // P3-01
  event_started: { type: "event_started", event: "t04_spirit_grass_cliff", via: "wayside" },
  event_check: { type: "event_check", event: "t04_spirit_grass_cliff", choice: 0, stat: "wit", chance: 35, success: false },
  event_outcome: { type: "event_outcome", event: "t04_spirit_grass_cliff", choice: 0, success: false, text: "หินใต้เท้าเจ้าร่วง" },
  event_ended: { type: "event_ended", event: "t04_spirit_grass_cliff" },
  event_none: { type: "event_none", action: "explore" },
  casting_qi: { type: "casting_qi", delta: -10, total: 40 },
  virtue: { type: "virtue", delta: -5, total: -5 },
  fame: { type: "fame", delta: 3, total: 3 },
  stat: { type: "stat", stat: "wit", delta: 1, total: 6 },
  relation: { type: "relation", npc: "n07_friend_disciple", delta: 5, total: 5 },
  flag: { type: "flag", flag: "rival_remembers_you", set: true },
  unlocked: { type: "unlocked", kind: "recipe", id: "pill_heal" },
  status_added: { type: "status_added", status: "qi_turmoil", days: 1 },
  status_ended: { type: "status_ended", status: "qi_turmoil" },
  hp: { type: "hp", delta: -12, total: 88, max: 100 },
  time_spent: { type: "time_spent", slots: 2, day: 3, slot: "noon" },
  breakthrough_rolled: {
    type: "breakthrough_rolled",
    from: 1,
    to: 2,
    chance: 75,
    parts: [
      { source: "base", percent: 70 },
      { source: "mind", percent: 5 },
      { source: "failures", percent: 0 },
    ],
    pill: null,
    success: true,
  },
  breakthrough_failed: { type: "breakthrough_failed", qiLost: 30, qi: 70, fails: 1 },
  realm_reached: { type: "realm_reached", from: 1, realm: 2, hp: 130, castingQi: 50 },
  foundation_set: { type: "foundation_set", quality: "common", statBonus: 0 },
  chapter_ended: { type: "chapter_ended", chapter: 1, foundation: "common" },
  // P4-01
  brew_rolled: { type: "brew_rolled", recipe: "pill_heal", product: "pill_heal", fire: "high", size: "full", chance: 55, success: true, qty: 4 },
  alchemy_xp: { type: "alchemy_xp", delta: 2, xp: 6, level: 2 },
  alchemy_level: { type: "alchemy_level", level: 2 },
  crafted: { type: "crafted", item: "w_fang_dagger", labor: 40 },
  // P4-02
  fight_time_up: { type: "fight_time_up", rounds: 8 },
  fight_spared: { type: "fight_spared", hp: 1 },
  contribution: { type: "contribution", delta: 6, total: 18, earned: 30, source: "duty" },
  sect_exam_stage: { type: "sect_exam_stage", stage: "wit", passed: true, chance: 40 },
  sect_exam_ended: { type: "sect_exam_ended", passed: false, qi: true, wit: false, body: false, retryDay: 14 },
  sect_rank: { type: "sect_rank", rank: "outer" },
  sect_neglect: { type: "sect_neglect", days: 7, lost: 10, total: 5 },
  // ON-03
  sect_token: { type: "sect_token", item: "token_sect_jade_cloud", given: true },
  sect_left: { type: "sect_left", sect: "f_jade_cloud", how: "betrayed", rank: "inner", points: 40, sealed: ["s_sect_jade_cloud_attack"], rejoinDay: null },
  stigma: { type: "stigma", delta: 3, total: 3 },
  tournament_started: { type: "tournament_started", rounds: ["h06_new_disciple", "h02_rival_disciple", "h03_senior_arrogant"] },
  tournament_round: { type: "tournament_round", round: 2, foe: "h02_rival_disciple" },
  tournament_round_won: { type: "tournament_round_won", round: 1, foe: "h06_new_disciple" },
  tournament_ended: { type: "tournament_ended", place: "runner_up", round: 3 },
  // P4-03
  pet_joined: { type: "pet_joined", pet: "pet_bird" },
  pet_fed: { type: "pet_fed", pet: "pet_wolf", item: "mat_beast_core_low", points: 6, counted: 6, gained: 6, liked: true },
  pet_bond: { type: "pet_bond", pet: "pet_bird", delta: -3, bond: 22, level: 2, source: "hunger" },
  pet_level: { type: "pet_level", pet: "pet_bird", level: 3, from: 2 },
  pet_grown: { type: "pet_grown", pet: "pet_turtle" },
  pet_hungry: { type: "pet_hungry", pet: "pet_bird", days: 3 },
  pet_sated: { type: "pet_sated", pet: "pet_bird" },
  pet_act: { type: "pet_act", pet: "pet_turtle", ability: "shield", round: 4 },
  pet_hit: { type: "pet_hit", pet: "pet_wolf", damage: 14, hp: 60, hpPercent: 70 },
  pet_miss: { type: "pet_miss", pet: "pet_wolf" },
  pet_block: { type: "pet_block", pet: "pet_turtle", move: null, absorbed: 18, reflected: 5, hp: 40, hpPercent: 50 },
  // ON-08
  pet_stabled: { type: "pet_stabled", pet: "pet_wolf", key: 2 },
  pet_waiting: { type: "pet_waiting", pet: "pet_ram", capacity: 2 },
  pet_let_go: { type: "pet_let_go", pet: "pet_ram" },
  pet_follows: { type: "pet_follows", pet: "pet_wolf", key: 2, from: 1 },
  pet_sold: { type: "pet_sold", pet: "pet_turtle", key: 3, price: 52 },
  pet_released: { type: "pet_released", pet: "pet_turtle", key: 3 },
  pet_sulking: { type: "pet_sulking", pet: "pet_cloud_crane", until: 2 },
  pet_sulk_over: { type: "pet_sulk_over", pet: "pet_cloud_crane" },
  egg_laid: { type: "egg_laid", egg: "egg_forest", hatchDay: 9 },
  egg_hatched: { type: "egg_hatched", egg: "egg_forest", pet: "pet_tiger" },
  egg_found: { type: "egg_found", egg: "egg_sand" },
  // P4-08
  train_points: { type: "train_points", stat: "mind", gained: 1, points: 1, need: 2, cap: 9 },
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
      [
        "buy", "equip", "meditate", "sell", "sleep", "travel", "unequip", "upgrade_home", "work",
        // P2-01
        "hunt", "challenge", "hunt_streak", "fight", "set_skill", "set_belt", "buy_news", "use_hunter_notes",
        // P2-02
        "use_item",
        // P3-01
        "choose", "talk", "rumors", "explore",
        // P3-02
        "breakthrough",
        // P4-01
        "learn_recipe", "brew", "craft",
        // P4-02
        "sect_exam", "sect_promote", "sect_offer", "sect_duty", "sect_exchange", "sect_train", "sect_breakthrough",
        "tournament_enter", "tournament_next",
        // P4-03
        "feed_pet",
        // ON-08
        "pet_follow", "pet_sell", "pet_release", "pet_arrival", "egg_incubate",
        // P4-08
        "train_stat",
        // ON-03
        "sect_leave", "sect_betray",
        // ON-09
        "journey", "inn_rest",
      ].sort(),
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
    expect(describeCondition({ realmMin: 3 }, ctx)).toContain("ฝึกกาย ขั้น 3");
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

describe("story layout", () => {
  it("keeps the repeat mark on the line of the word it repeats", async () => {
    const { layoutStory } = await import("../src/ui/text/thai");
    expect(layoutStory("นั่งหายใจให้ยาว ๆ คนเรา")).toBe("นั่งหายใจให้ยาว ๆ คนเรา");
    expect(layoutStory("ไม่มีไม้ยมก")).toBe("ไม่มีไม้ยมก");
  });
});
