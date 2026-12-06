// The data module (src/data/index.ts): one typed GameData, no Zod at run time.
// Its casts are sound only if parsing each file with its schema changes
// nothing (no defaults filled in, no transforms), which this checks.
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { ART_MANIFEST_SCHEMA, EVENT_SCHEMA, LIST_FILES } from "../src/schema";

describe("gameData", () => {
  it("holds every data file", () => {
    expect(Object.keys(gameData).sort()).toEqual(
      ["artManifest", "events", "items", "locations", "monsters", "npcs", "pets", "realms", "recipes", "relics", "skills", "statuses", "world"], // ON-02: world; ON-07a: relics
    );
    expect(gameData.items).toHaveLength(115); // P4-01: 14 pieces of gear, two foundation grades; P4-02: four skill manuals; ON-03: 45 sect pieces (weapon, robe, token of 15 sects); ON-08: 8 regional materials and 5 eggs; ON-07b: the relic fragment
    expect(gameData.locations).toHaveLength(8);
  });

  it("is exactly what the schemas parse out of the files", () => {
    const lists = {
      "realms.json": gameData.realms,
      "locations.json": gameData.locations,
      "monsters.json": gameData.monsters,
      "skills.json": gameData.skills,
      "items.json": gameData.items,
      "recipes.json": gameData.recipes,
      "npcs.json": gameData.npcs,
      "pets.json": gameData.pets,
      "statuses.json": gameData.statuses,
      "relics.json": gameData.relics,
    } as const;
    for (const [file, list] of Object.entries(lists)) {
      const schema = LIST_FILES[file as keyof typeof LIST_FILES];
      for (const entry of list) expect(schema.parse(entry), file).toEqual(entry);
    }
    for (const ev of gameData.events) expect(EVENT_SCHEMA.parse(ev)).toEqual(ev);
    expect(ART_MANIFEST_SCHEMA.parse(gameData.artManifest)).toEqual(gameData.artManifest);
  });
});
