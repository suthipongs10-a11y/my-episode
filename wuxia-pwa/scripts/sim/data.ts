// GameData for scripts that run outside Vite. src/data/index.ts uses
// import.meta.glob, which only Vite understands, so this reads the JSON files
// itself, runs the same validator as `npm run validate` (schemas and
// cross-file references), and builds GameData from the parsed entries.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { z } from "zod";
import {
  ART_MANIFEST_FILE,
  ART_MANIFEST_SCHEMA,
  EVENT_FILE_PATTERN,
  EMPIRE_FILE,
  EMPIRE_SCHEMA,
  EVENT_SCHEMA,
  formatProblem,
  type GameData,
  LIST_FILES,
  validateData,
} from "../../src/schema";

export const DATA_DIR = fileURLToPath(new URL("../../src/data", import.meta.url));

function listJson(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listJson(full));
    else if (entry.isFile() && entry.name.endsWith(".json")) out.push(full);
  }
  return out.sort();
}

/** Every data file's text, keyed by its path relative to the data folder. */
export function readDataFiles(dir: string = DATA_DIR): Record<string, string> {
  const input: Record<string, string> = {};
  for (const file of listJson(dir)) input[relative(dir, file).split(sep).join("/")] = readFileSync(file, "utf8");
  return input;
}

/** Validated GameData from file texts; throws with every problem listed when the data is broken. */
export function buildGameData(input: Readonly<Record<string, string>>): GameData {
  const report = validateData(input);
  if (!report.ok) throw new Error(`data is invalid:\n${report.problems.map((p) => `  ${formatProblem(p)}`).join("\n")}`);
  const list = <K extends keyof typeof LIST_FILES>(file: K) =>
    (JSON.parse(input[file] ?? "[]") as unknown[]).map((raw) =>
      (LIST_FILES[file] as unknown as z.ZodType<z.output<(typeof LIST_FILES)[K]>>).parse(raw),
    );
  const eventFiles = Object.keys(input)
    .filter((f) => EVENT_FILE_PATTERN.test(f))
    .sort();
  return {
    realms: list("realms.json"),
    locations: list("locations.json"),
    monsters: list("monsters.json"),
    skills: list("skills.json"),
    items: list("items.json"),
    recipes: list("recipes.json"),
    npcs: list("npcs.json"),
    pets: list("pets.json"),
    statuses: list("statuses.json"),
    relics: list("relics.json"),
    events: eventFiles.flatMap((f) => (JSON.parse(input[f] ?? "[]") as unknown[]).map((raw) => EVENT_SCHEMA.parse(raw))),
    artManifest: ART_MANIFEST_SCHEMA.parse(JSON.parse(input[ART_MANIFEST_FILE] ?? "{}")),
    world: {
      empire: EMPIRE_SCHEMA.parse(JSON.parse(input[EMPIRE_FILE] ?? "{}")),
      cities: list("world/cities.json"),
      sects: list("world/sects.json"),
    },
  };
}

export function loadGameData(dir: string = DATA_DIR): GameData {
  return buildGameData(readDataFiles(dir));
}
