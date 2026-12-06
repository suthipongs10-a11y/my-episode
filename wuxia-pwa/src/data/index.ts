// The game's content as one typed GameData. The only module that imports the
// JSON files; everything else receives GameData as a parameter.
//
// No Zod runs here. `npm run build` and `npm run check` validate these files
// before any build exists, and tests/game_data.test.ts proves that parsing
// them with their schemas changes nothing, which is what makes the casts below
// sound. (An event that leaves out a field its schema defaults, such as
// `repeatable`, would fail that test: write the field in the file.)
import type {
  ArtManifest,
  GameData,
  GameEvent,
  Item,
  Location,
  Monster,
  Npc,
  Pet,
  Realm,
  Recipe,
  Relic,
  Skill,
  Status,
  City,
  Empire,
  SectProfile,
} from "../schema";
import artManifest from "./art-manifest.json";
import items from "./items.json";
import locations from "./locations.json";
import monsters from "./monsters.json";
import npcs from "./npcs.json";
import pets from "./pets.json";
import realms from "./realms.json";
import recipes from "./recipes.json";
import relics from "./relics.json";
import skills from "./skills.json";
import statuses from "./statuses.json";
import cities from "./world/cities.json";
import empire from "./world/empire.json";
import sects from "./world/sects.json";

/** src/data/events/*.json, each an array of events. Empty until phase 3. */
const eventFiles = import.meta.glob<unknown[]>("./events/*.json", { eager: true, import: "default" });

export const gameData: GameData = {
  realms: realms as unknown as Realm[],
  locations: locations as unknown as Location[],
  monsters: monsters as unknown as Monster[],
  skills: skills as unknown as Skill[],
  items: items as unknown as Item[],
  recipes: recipes as unknown as Recipe[],
  npcs: npcs as unknown as Npc[],
  pets: pets as unknown as Pet[],
  statuses: statuses as unknown as Status[],
  relics: relics as unknown as Relic[],
  events: Object.keys(eventFiles)
    .sort()
    .flatMap((file) => eventFiles[file] as GameEvent[]),
  artManifest: artManifest as unknown as ArtManifest,
  world: {
    empire: empire as unknown as Empire,
    cities: cities as unknown as City[],
    sects: sects as unknown as SectProfile[],
  },
};
