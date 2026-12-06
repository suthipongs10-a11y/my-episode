// The game's content for the server (ON-01). src/data/index.ts collects the
// event files with import.meta.glob, which only Vite understands; the Pages
// Functions bundler (esbuild) does not. This module builds the same GameData
// from explicit imports instead.
//
// tests/on01_server.test.ts checks that it equals the client's gameData, so a
// new file in src/data/events/ fails the test until it is added here too.
// Keep EVENT_FILES in the order the client uses: sorted by file name.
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
} from "../src/schema";
import type { ArenaPools } from "../src/engine";
import artManifest from "../src/data/art-manifest.json";
import alias from "../src/data/pools/alias.json";
import challengeLines from "../src/data/pools/challenge.json";
import namesF from "../src/data/pools/names_f.json";
import namesM from "../src/data/pools/names_m.json";
import type { AnnounceLine, ChallengeLine, WordFilter } from "../src/schema";
import f01Village from "../src/data/events/f01_village.json";
import f02World from "../src/data/events/f02_world.json";
import p304Opening from "../src/data/events/p3_04_opening.json";
import p304Samples from "../src/data/events/p3_04_samples.json";
import p305Drafts from "../src/data/events/p3_05_drafts.json";
import p405Chains from "../src/data/events/p4_05_chains.json";
import items from "../src/data/items.json";
import locations from "../src/data/locations.json";
import monsters from "../src/data/monsters.json";
import npcs from "../src/data/npcs.json";
import pets from "../src/data/pets.json";
import realms from "../src/data/realms.json";
import recipes from "../src/data/recipes.json";
import relics from "../src/data/relics.json";
import skills from "../src/data/skills.json";
import statuses from "../src/data/statuses.json";
import cities from "../src/data/world/cities.json";
import empire from "../src/data/world/empire.json";
import sects from "../src/data/world/sects.json";
import wordFilter from "../src/data/world/wordfilter.json";
import announce from "../src/data/pools/announce.json";

/** src/data/events/*.json by file name, sorted. */
export const EVENT_FILES: Readonly<Record<string, unknown[]>> = {
  "f01_village.json": f01Village,
  "f02_world.json": f02World,
  "p3_04_opening.json": p304Opening,
  "p3_04_samples.json": p304Samples,
  "p3_05_drafts.json": p305Drafts,
  "p4_05_chains.json": p405Chains,
};

export const serverGameData: GameData = {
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
  events: Object.keys(EVENT_FILES)
    .sort()
    .flatMap((file) => EVENT_FILES[file] as GameEvent[]),
  artManifest: artManifest as unknown as ArtManifest,
  world: {
    empire: empire as unknown as Empire,
    cities: cities as unknown as City[],
    sects: sects as unknown as SectProfile[],
  },
};

/**
 * ON-03: the pools the server draws its made disciples' names and the
 * hidden sect's aliases from, and the lines of a challenge's news. Not part of
 * GameData: the engine is handed them, and only the server needs them.
 */
export const serverPools: ArenaPools = {
  male: namesM,
  female: namesF,
  alias,
  challenge: challengeLines as unknown as ChallengeLine[],
};

/** ON-04: the lines announcements are drawn from (pools/announce.json) and the chat word filter (world/wordfilter.json). */
export const serverAnnounce: readonly AnnounceLine[] = announce as unknown as AnnounceLine[];
export const serverWordFilter: WordFilter = wordFilter;
