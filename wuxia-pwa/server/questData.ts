// ON-07b: the secret quests for the server (src/data/quests/). Only the
// server imports this module; the client bundle never holds a line's
// triggers, steps or answers, nor a wanderer (tests/on07b_quests.test.ts
// searches the build).
//
// tests/on07b_quests.test.ts checks that QUEST_LINE_FILES lists every file in
// src/data/quests/lines/ and WANDERER_FILES every file in
// src/data/quests/wanderers/, so a new file fails the test until it is added here.
import type { Quest, QuestBook, QuestRules, Wanderer } from "../src/schema/quest";
import rules from "../src/data/quests/rules.json";
import forgeFireGauntlet from "../src/data/quests/lines/relic_forge_fire_gauntlet.json";
import sectIronPeak from "../src/data/quests/lines/relic_sect_iron_peak.json";
import tigerBanner from "../src/data/quests/lines/quest_tiger_banner.json";
import riddleCountingSteps from "../src/data/quests/lines/riddle_counting_steps.json";
import riddleMarshLights from "../src/data/quests/lines/riddle_marsh_lights.json";
import beastChild from "../src/data/quests/wanderers/wanderer_beast_child.json";
import debtCollector from "../src/data/quests/wanderers/wanderer_debt_collector.json";
import fortuneTeller from "../src/data/quests/wanderers/wanderer_fortune_teller.json";
import graveScribe from "../src/data/quests/wanderers/wanderer_grave_scribe.json";
import lanternCrone from "../src/data/quests/wanderers/wanderer_lantern_crone.json";
import lostGoods from "../src/data/quests/wanderers/wanderer_lost_goods.json";

/** src/data/quests/lines/*.json by file name. */
export const QUEST_LINE_FILES: Readonly<Record<string, unknown>> = {
  "quest_tiger_banner.json": tigerBanner,
  "relic_forge_fire_gauntlet.json": forgeFireGauntlet,
  "relic_sect_iron_peak.json": sectIronPeak,
  "riddle_counting_steps.json": riddleCountingSteps,
  "riddle_marsh_lights.json": riddleMarshLights,
};

/** src/data/quests/wanderers/*.json by file name. */
export const WANDERER_FILES: Readonly<Record<string, unknown>> = {
  "wanderer_beast_child.json": beastChild,
  "wanderer_debt_collector.json": debtCollector,
  "wanderer_fortune_teller.json": fortuneTeller,
  "wanderer_grave_scribe.json": graveScribe,
  "wanderer_lantern_crone.json": lanternCrone,
  "wanderer_lost_goods.json": lostGoods,
};

export const serverQuests: QuestBook = {
  rules: rules as unknown as QuestRules,
  lines: Object.keys(QUEST_LINE_FILES)
    .sort()
    .map((f) => QUEST_LINE_FILES[f] as Quest),
  wanderers: Object.keys(WANDERER_FILES)
    .sort()
    .map((f) => WANDERER_FILES[f] as Wanderer),
};
