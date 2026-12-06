// ON-07b: the secret quests for the server (src/data/quests/). Only the
// server imports this module; the client bundle never holds a line's
// triggers, steps or answers (tests/on07b_quests.test.ts searches the build).
//
// tests/on07b_quests.test.ts checks that QUEST_LINE_FILES lists every file in
// src/data/quests/lines/, so a new line fails the test until it is added here.
import type { Quest, QuestBook, QuestRules } from "../src/schema/quest";
import rules from "../src/data/quests/rules.json";
import forgeFireGauntlet from "../src/data/quests/lines/relic_forge_fire_gauntlet.json";
import sectIronPeak from "../src/data/quests/lines/relic_sect_iron_peak.json";
import tigerBanner from "../src/data/quests/lines/quest_tiger_banner.json";

/** src/data/quests/lines/*.json by file name. */
export const QUEST_LINE_FILES: Readonly<Record<string, unknown>> = {
  "quest_tiger_banner.json": tigerBanner,
  "relic_forge_fire_gauntlet.json": forgeFireGauntlet,
  "relic_sect_iron_peak.json": sectIronPeak,
};

export const serverQuests: QuestBook = {
  rules: rules as unknown as QuestRules,
  lines: Object.keys(QUEST_LINE_FILES)
    .sort()
    .map((f) => QUEST_LINE_FILES[f] as Quest),
};
