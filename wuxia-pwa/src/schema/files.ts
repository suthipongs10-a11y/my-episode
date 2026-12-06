// The registry of data files under src/data/: which files must exist and
// which schema checks one entry of each.
import type { z } from "zod";
import { artManifestSchema, type ArtManifest } from "./artManifest";
import { eventSchema, type GameEvent } from "./event";
import { itemSchema, type Item } from "./item";
import { locationSchema, type Location } from "./location";
import { monsterSchema, type Monster } from "./monster";
import { npcSchema, type Npc } from "./npc";
import { petSchema, type Pet } from "./pet";
import { realmSchema, type Realm } from "./realm";
import { recipeSchema, type Recipe } from "./recipe";
import { relicSchema, type Relic } from "./relic";
import { skillSchema, type Skill } from "./skill";
import { statusSchema, type Status } from "./status";
import { citySchema, empireSchema, type World, sectProfileSchema, wordFilterSchema } from "./world";

/**
 * The data files under src/data/ and the schema of one entry of each. Every
 * one must exist. Each is a top-level array except the art manifest and the empire.
 */
export const LIST_FILES = {
  "realms.json": realmSchema,
  "locations.json": locationSchema,
  "monsters.json": monsterSchema,
  "skills.json": skillSchema,
  "items.json": itemSchema,
  "recipes.json": recipeSchema,
  "npcs.json": npcSchema,
  "pets.json": petSchema,
  "statuses.json": statusSchema,
  // ON-07a: the relics, items of their own kind kept in their own file.
  "relics.json": relicSchema,
  // ON-02: the world's cities and sects.
  "world/cities.json": citySchema,
  "world/sects.json": sectProfileSchema,
} as const satisfies Record<string, z.ZodType>;

export const ART_MANIFEST_FILE = "art-manifest.json";
export const ART_MANIFEST_SCHEMA = artManifestSchema;

/** ON-02: the empire, one object. */
export const EMPIRE_FILE = "world/empire.json";
export const EMPIRE_SCHEMA = empireSchema;

/** ON-04: the chat's word filter, one object. */
export const WORDFILTER_FILE = "world/wordfilter.json";
export const WORDFILTER_SCHEMA = wordFilterSchema;

/** Event files: src/data/events/<name>.json, each an array of events. */
export const EVENT_FILE_PATTERN = /^events\/[^/]+\.json$/;
export const EVENT_SCHEMA = eventSchema;

/** Every data file, parsed. */
export interface GameData {
  realms: Realm[];
  locations: Location[];
  monsters: Monster[];
  skills: Skill[];
  items: Item[];
  recipes: Recipe[];
  npcs: Npc[];
  pets: Pet[];
  /** Out-of-combat statuses (P3-01). */
  statuses: Status[];
  /** ON-07a: the relics (relics.json); findItem finds them as items of kind "relic". */
  relics: Relic[];
  events: GameEvent[];
  artManifest: ArtManifest;
  /** ON-02: the empire, its cities and their sects. */
  world: World;
}
