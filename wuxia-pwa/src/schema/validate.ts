// The data validator as a pure function: file contents in, problems out. No
// disk access, so tests can break a copy of the real data in memory.
// scripts/validate_data.ts does the reading and printing.
//
// Two layers:
//   1. every entry against its schema (shape, ranges, Thai text, image paths)
//   2. references between files (ids that must exist, depths a place has ...)
// Every problem is collected; nothing stops at the first one.
import type { z } from "zod";
import type { Condition } from "./conditions";
import type { EventEffect, GameEvent, Outcome } from "./event";
import { ART_MANIFEST_FILE, ART_MANIFEST_SCHEMA, EMPIRE_FILE, EMPIRE_SCHEMA, EVENT_FILE_PATTERN, EVENT_SCHEMA, LIST_FILES, WORDFILTER_FILE, WORDFILTER_SCHEMA } from "./files";
import { type City, type SectProfile, travelIssues } from "./world";
import type { Item } from "./item";
import type { Location } from "./location";
import { POOL_FILES, type PoolFile, REQUIRED_POOL_FILES } from "./pool";
import type { Monster } from "./monster";
import type { Npc } from "./npc";
import type { Pet } from "./pet";
import type { Realm } from "./realm";
import type { Recipe } from "./recipe";
import type { Relic, RelicCap } from "./relic";

export interface Problem {
  /** Relative to src/data/, e.g. "monsters.json" or "events/forest.json". */
  file: string;
  /** Location inside the file, e.g. "[3].drops[0].item"; "" for the whole file. */
  path: string;
  /** Id of the entry the problem is in, when it has one. */
  entry?: string;
  message: string;
}

export interface FileSummary {
  file: string;
  /** Entries in the file (images, for the art manifest). */
  entries: number;
  problems: number;
}

export interface ValidationReport {
  ok: boolean;
  /** Every file that was given and could be read, in name order. */
  files: FileSummary[];
  problems: Problem[];
}

export const REQUIRED_FILES: readonly string[] = [...Object.keys(LIST_FILES), ART_MANIFEST_FILE, EMPIRE_FILE, WORDFILTER_FILE, ...REQUIRED_POOL_FILES];

/** ON-07b: data files under src/data/ that only the server reads, checked elsewhere (see validateData). */
export const SERVER_ONLY_FILES = /^quests\//;

type Segment = PropertyKey;

/** ["drops", 0, "item"] prefixed by entry 3 -> "[3].drops[0].item". */
export function formatPath(path: readonly Segment[]): string {
  let out = "";
  for (const seg of path) {
    if (typeof seg === "number") out += `[${seg}]`;
    else out += out === "" ? String(seg) : `.${String(seg)}`;
  }
  return out;
}

export function formatProblem(p: Problem): string {
  const where = p.path === "" ? p.file : `${p.file} ${p.path}`;
  return `${where}${p.entry ? ` (${p.entry})` : ""}: ${p.message}`;
}

interface Entry<T> {
  file: string;
  index: number;
  label: string | undefined;
  value: T;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Id-like label of a raw entry, for messages. */
function labelOf(raw: unknown): string | undefined {
  if (!isRecord(raw)) return undefined;
  if (typeof raw.id === "string") return raw.id;
  if (typeof raw.order === "number") return `order ${raw.order}`;
  return undefined;
}

/** F02: the lines of a pool file: a list's length, or every line of every city of the place intros. */
function poolLines(data: unknown): number {
  if (Array.isArray(data)) return data.length;
  if (!isRecord(data)) return 0;
  return Object.values(data).reduce<number>((n, c) => n + (isRecord(c) ? Object.keys(c).length : 0), 0);
}

export function validateData(input: Readonly<Record<string, string>>): ValidationReport {
  const problems: Problem[] = [];
  const counts = new Map<string, number>();
  const add = (file: string, path: readonly Segment[], message: string, entry?: string) => {
    problems.push({ file, path: formatPath(path), message, ...(entry ? { entry } : {}) });
  };

  // ---- which files ---------------------------------------------------------
  for (const name of REQUIRED_FILES) {
    if (!Object.hasOwn(input, name)) add(name, [], "required data file is missing");
  }

  const rawLists = new Map<string, unknown[]>();
  const rawEvents: { file: string; list: unknown[] }[] = [];
  let rawManifest: unknown;
  let rawEmpire: unknown;
  /** F02: each pool file given whose shape is sound, parsed. */
  const pools = new Map<PoolFile, unknown>();

  for (const name of Object.keys(input).sort()) {
    // ON-07b: the secret quests are server-only and checked on their own by
    // src/schema/quest.ts validateQuestFiles (scripts/validate_data.ts runs
    // both). This file must not import it: it is part of the client bundle.
    if (SERVER_ONLY_FILES.test(name)) continue;
    const isList = Object.hasOwn(LIST_FILES, name);
    const isEvents = EVENT_FILE_PATTERN.test(name);
    const isPool = Object.hasOwn(POOL_FILES, name);
    if (!isList && !isEvents && !isPool && name !== ART_MANIFEST_FILE && name !== EMPIRE_FILE && name !== WORDFILTER_FILE) {
      add(name, [], "no schema covers this file; every .json file under src/data/ must have one, so move or delete it");
      continue;
    }
    let data: unknown;
    try {
      data = JSON.parse(input[name] ?? "");
    } catch (err) {
      add(name, [], `not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    if (isPool) {
      // F02: a pool is one whole value; its count is its lines (for the place
      // intros: every line of every city).
      const pool = name as PoolFile;
      const result = POOL_FILES[pool].schema.safeParse(data);
      if (result.success) pools.set(pool, result.data);
      else for (const issue of result.error.issues) add(name, issue.path, issue.message);
      counts.set(name, poolLines(data));
      continue;
    }
    if (name === EMPIRE_FILE) {
      rawEmpire = data;
      counts.set(name, 1);
      continue;
    }
    if (name === WORDFILTER_FILE) {
      // ON-04: one object; its count is the words it refuses.
      const result = WORDFILTER_SCHEMA.safeParse(data);
      if (!result.success) for (const issue of result.error.issues) add(name, issue.path, issue.message);
      counts.set(name, result.success ? result.data.thai.length + result.data.latin.length : 0);
      continue;
    }
    if (name === ART_MANIFEST_FILE) {
      rawManifest = data;
      counts.set(name, isRecord(data) && isRecord(data.files) ? Object.keys(data.files).length : 0);
      continue;
    }
    if (!Array.isArray(data)) {
      add(name, [], "the top level must be an array");
      counts.set(name, 0);
      continue;
    }
    counts.set(name, data.length);
    if (isList) rawLists.set(name, data);
    else rawEvents.push({ file: name, list: data });
  }

  // ---- layer 1: each entry against its schema ------------------------------
  function parseList<T>(file: string, list: unknown[], schema: z.ZodType<T>): Entry<T>[] {
    const out: Entry<T>[] = [];
    list.forEach((raw, index) => {
      const label = labelOf(raw);
      const result = schema.safeParse(raw);
      if (result.success) out.push({ file, index, label, value: result.data });
      else for (const issue of result.error.issues) add(file, [index, ...issue.path], issue.message, label);
    });
    return out;
  }
  const list = <K extends keyof typeof LIST_FILES>(file: K) =>
    parseList(file, rawLists.get(file) ?? [], LIST_FILES[file] as unknown as z.ZodType<z.output<(typeof LIST_FILES)[K]>>);

  const realms: Entry<Realm>[] = list("realms.json");
  const locations: Entry<Location>[] = list("locations.json");
  const monsters: Entry<Monster>[] = list("monsters.json");
  const recipes: Entry<Recipe>[] = list("recipes.json");
  const npcs: Entry<Npc>[] = list("npcs.json");
  // These refer to nothing else, so only their shape is checked here; other
  // files' references to them use the raw id sets below. (P4-03: pets name the
  // items they like, checked further down.)
  list("skills.json");
  const items: Entry<Item>[] = list("items.json");
  const pets: Entry<Pet>[] = list("pets.json");
  list("statuses.json");
  const relics: Entry<Relic>[] = list("relics.json");
  const cities: Entry<City>[] = list("world/cities.json");
  const worldSects: Entry<SectProfile>[] = list("world/sects.json");
  if (rawEmpire !== undefined) {
    const result = EMPIRE_SCHEMA.safeParse(rawEmpire);
    if (!result.success) for (const issue of result.error.issues) add(EMPIRE_FILE, issue.path, issue.message);
  }
  const events: Entry<GameEvent>[] = rawEvents.flatMap(({ file, list: l }) => parseList(file, l, EVENT_SCHEMA));
  if (rawManifest !== undefined) {
    const result = ART_MANIFEST_SCHEMA.safeParse(rawManifest);
    if (!result.success) for (const issue of result.error.issues) add(ART_MANIFEST_FILE, issue.path, issue.message);
  }

  // ---- ids: taken from the raw entries, so one broken entry does not also
  // produce "missing" errors in every file that refers to it ----------------
  const rawOf = (file: string) => rawLists.get(file) ?? [];
  const idsOf = (file: string, keep: (r: Record<string, unknown>) => boolean = () => true) =>
    new Set(rawOf(file).filter(isRecord).filter(keep).flatMap((r) => (typeof r.id === "string" ? [r.id] : [])));

  const itemIds = idsOf("items.json");
  const itemKind = new Map(rawOf("items.json").filter(isRecord).map((r) => [r.id, r.kind]));
  const monsterIds = idsOf("monsters.json");
  const monsterSkillIds = idsOf("skills.json", (r) => r.owner === "monster");
  const playerSkillIds = idsOf("skills.json", (r) => r.owner === "player");
  const locationIds = idsOf("locations.json");
  const recipeIds = idsOf("recipes.json");
  const npcIds = idsOf("npcs.json");
  const petIds = idsOf("pets.json");
  const cityIdsAll = idsOf("world/cities.json");
  const statusIds = idsOf("statuses.json");
  // A realm's order is its place in the file (checked below), so references
  // are checked against the positions, not against possibly mistyped orders.
  const realmOrders = new Set(rawOf("realms.json").map((_, i) => i + 1));
  const depthsOf = new Map<string, number[] | undefined>(
    rawOf("locations.json")
      .filter(isRecord)
      .map((r) => [
        String(r.id),
        Array.isArray(r.depths) ? r.depths.flatMap((d) => (isRecord(d) && typeof d.depth === "number" ? [d.depth] : [])) : undefined,
      ]),
  );
  const eventIds = new Set(
    rawEvents.flatMap(({ list: l }) => l.filter(isRecord).flatMap((r) => (typeof r.id === "string" ? [r.id] : []))),
  );

  // ---- ids unique within a file (events: across all event files) -----------
  const checkUnique = (sources: { file: string; list: unknown[] }[], what: string) => {
    const seen = new Map<string, string>();
    for (const { file, list: l } of sources) {
      l.forEach((raw, index) => {
        if (!isRecord(raw) || typeof raw.id !== "string") return;
        const first = seen.get(raw.id);
        if (first) add(file, [index, "id"], `duplicate ${what} id "${raw.id}", first used at ${first}`, raw.id);
        else seen.set(raw.id, `${file} [${index}]`);
      });
    }
  };
  for (const file of Object.keys(LIST_FILES)) {
    if (file !== "realms.json" && rawLists.has(file)) checkUnique([{ file, list: rawOf(file) }], file.replace(".json", ""));
  }
  checkUnique(rawEvents, "event");

  // Realms have no id: their order is their place in the file.
  rawOf("realms.json").forEach((raw, index) => {
    if (isRecord(raw) && typeof raw.order === "number" && raw.order !== index + 1) {
      add("realms.json", [index, "order"], `order must be ${index + 1}: realms are numbered 1, 2, 3 ... in file order`, labelOf(raw));
    }
  });

  // ---- layer 2: references --------------------------------------------------
  type At = { file: string; label: string | undefined; path: Segment[] };
  const at = (e: Entry<unknown>, ...path: Segment[]): At => ({ file: e.file, label: e.label, path: [e.index, ...path] });
  const sub = (a: At, ...path: Segment[]): At => ({ ...a, path: [...a.path, ...path] });
  const fail = (a: At, message: string) => add(a.file, a.path, message, a.label);

  const needItem = (a: At, id: string) => {
    if (!itemIds.has(id)) fail(a, `item "${id}" is not in items.json`);
  };
  const needMonster = (a: At, id: string) => {
    if (!monsterIds.has(id)) fail(a, `monster "${id}" is not in monsters.json`);
  };
  const needNpc = (a: At, id: string) => {
    // npcs.json unreadable: its own problem is reported, not one per reference to it (P4-01).
    if (!rawLists.has("npcs.json")) return;
    if (!npcIds.has(id)) fail(a, `character "${id}" is not in npcs.json`);
  };
  const needRealm = (a: At, order: number) => {
    if (!realmOrders.has(order)) fail(a, `realm ${order} is not in realms.json`);
  };
  /** A location, and a depth of it when given. */
  const needPlace = (a: At, location: string, depth: number | undefined) => {
    if (!locationIds.has(location)) {
      fail(sub(a, "location"), `location "${location}" is not in locations.json`);
      return;
    }
    if (depth === undefined) return;
    const depths = depthsOf.get(location);
    if (!depths) fail(sub(a, "depth"), `location "${location}" has no depths, so depth ${depth} cannot be used`);
    else if (!depths.includes(depth)) {
      fail(sub(a, "depth"), `location "${location}" has no depth ${depth} (it has ${depths.join(", ")})`);
    }
  };
  const checkCondition = (a: At, c: Condition) => {
    if (c.hasItem !== undefined) needItem(sub(a, "hasItem"), c.hasItem);
    if (c.realmMin !== undefined) needRealm(sub(a, "realmMin"), c.realmMin);
    if (c.realmMax !== undefined) needRealm(sub(a, "realmMax"), c.realmMax);
    if (c.defeat) needPlace(sub(a, "defeat"), c.defeat.location, c.defeat.depth);
    for (const npc of Object.keys(c.relationMin ?? {})) needNpc(sub(a, "relationMin", npc), npc);
    // P4-03
    c.petIs?.forEach((id, i) => {
      if (!petIds.has(id)) fail(sub(a, "petIs", i), `pet "${id}" is not in pets.json`);
    });
  };
  const checkNumbering = (a: At, numbers: number[], what: string) => {
    numbers.forEach((n, i) => {
      if (n !== i + 1) fail(sub(a, i, what), `${what} must be ${i + 1}: they run 1, 2, 3 ... in order`);
    });
  };

  for (const e of realms) checkCondition(at(e, "requires"), e.value.requires);

  // A place action's id is what the engine acts on, so it names one button in
  // one place: unique across the whole file, not only within a place.
  const actionSeen = new Map<string, string>();
  for (const e of locations) {
    e.value.actions.forEach((a, i) => {
      const first = actionSeen.get(a.id);
      if (first) fail(at(e, "actions", i, "id"), `duplicate action id "${a.id}", first used by ${first}`);
      else actionSeen.set(a.id, e.value.id);
    });
  }

  // P4-08: a button that trains a core stat needs a place that says how; a
  // place for disciples only needs a sect to be a disciple of.
  const TRAIN_ACTIONS: readonly string[] = ["train_stat", "sect_train_stat"];
  for (const e of locations) {
    const loc = e.value;
    loc.actions.forEach((a, i) => {
      if (TRAIN_ACTIONS.includes(a.id) && !loc.statTraining) fail(at(e, "actions", i, "id"), `"${a.id}" needs the place's statTraining`);
    });
    if (loc.statTraining?.disciples && !loc.sect) fail(at(e, "statTraining", "disciples"), "a place for disciples only needs a sect");
  }

  for (const e of locations) {
    const loc = e.value;
    checkCondition(at(e, "unlock"), loc.unlock);
    if (loc.levels) checkNumbering(at(e, "levels"), loc.levels.map((l) => l.level), "level");
    if (loc.depths) {
      checkNumbering(at(e, "depths"), loc.depths.map((d) => d.depth), "depth");
      loc.depths.forEach((d, i) => {
        if (d.unlock) checkCondition(at(e, "depths", i, "unlock"), d.unlock);
        d.realmRange?.forEach((r, j) => needRealm(at(e, "depths", i, "realmRange", j), r));
      });
    }
  }

  const ultimateSeen = new Map<string, string>();
  for (const e of monsters) {
    const m = e.value;
    m.skills.forEach((s, i) => {
      if (monsterSkillIds.has(s)) return;
      fail(
        at(e, "skills", i),
        playerSkillIds.has(s)
          ? `skill "${s}" is a player skill; monsters use skills whose owner is "monster"`
          : `skill "${s}" is not in skills.json`,
      );
    });
    m.drops.forEach((d, i) => needItem(at(e, "drops", i, "item"), d.item));
    m.habitats.forEach((h, i) => needPlace(at(e, "habitats", i), h.location, h.depth));
    // ON-08: a habitat kept to one city names a city that exists.
    m.habitats.forEach((h, i) => {
      if (h.city !== undefined && !cityIdsAll.has(h.city)) fail(at(e, "habitats", i, "city"), `city "${h.city}" is not in world/cities.json`);
    });
    const b = m.behavior;
    if (b?.opener !== undefined && !m.skills.includes(b.opener)) {
      fail(at(e, "behavior", "opener"), `opener "${b.opener}" is not one of this monster's skills`);
    }
    for (const key of Object.keys(b?.weights ?? {})) {
      if (key !== "attack" && !m.skills.includes(key)) {
        fail(at(e, "behavior", "weights", key), `weight "${key}" is neither "attack" nor one of this monster's skills`);
      }
    }
    if (b?.pack?.blockedByItem !== undefined) needItem(at(e, "behavior", "pack", "blockedByItem"), b.pack.blockedByItem);
    m.ultimates.forEach((u, i) => {
      const first = ultimateSeen.get(u.id);
      if (first) fail(at(e, "ultimates", i, "id"), `duplicate ultimate id "${u.id}", first used by ${first}`);
      else ultimateSeen.set(u.id, m.id);
    });
  }

  for (const e of recipes) {
    const r = e.value;
    if (r.id !== r.product) fail(at(e, "product"), `a recipe's id must be the id of the pill it makes ("${r.id}")`);
    if (!itemIds.has(r.product)) fail(at(e, "product"), `item "${r.product}" is not in items.json`);
    else if (itemKind.get(r.product) !== "pill") fail(at(e, "product"), `product "${r.product}" is not a pill`);
    r.ingredients.forEach((ing, i) => {
      if ("item" in ing) needItem(at(e, "ingredients", i, "item"), ing.item);
      else ing.anyOf.forEach((id, j) => needItem(at(e, "ingredients", i, "anyOf", j), id));
    });
    // P4-01
    if (r.learn?.requires) checkCondition(at(e, "learn", "requires"), r.learn.requires);
    const anyOfs = r.ingredients.flatMap((ing) => ("anyOf" in ing ? [ing.anyOf] : []));
    if (r.choiceProducts !== undefined) {
      const options = anyOfs[0];
      if (anyOfs.length !== 1 || !options) {
        fail(at(e, "choiceProducts"), "choiceProducts needs exactly one anyOf ingredient");
      } else if (!options.every((id) => itemIds.has(id))) {
        // an unknown anyOf item is reported once, above
      } else {
        const keys = Object.keys(r.choiceProducts).sort();
        if (keys.join(",") !== [...options].sort().join(",")) {
          fail(at(e, "choiceProducts"), `choiceProducts must name exactly the anyOf items (${options.join(", ")})`);
        }
      }
      for (const [key, product] of Object.entries(r.choiceProducts)) {
        const a = at(e, "choiceProducts", key);
        if (!itemIds.has(product)) fail(a, `item "${product}" is not in items.json`);
        else if (itemKind.get(product) !== "pill") fail(a, `product "${product}" is not a pill`);
      }
    }
    if (anyOfs.length > 1) fail(at(e, "ingredients"), "a recipe may have at most one anyOf ingredient (the player picks one item of it)");
  }

  // P4-01: crafting orders name real materials; shops sell real items that have a price.
  for (const e of items) {
    const it = e.value;
    if (it.kind !== "weapon" && it.kind !== "armor" && it.kind !== "accessory") continue;
    it.craft?.materials.forEach((m, i) => {
      needItem(at(e, "craft", "materials", i, "item"), m.item);
      if (m.item === it.id) fail(at(e, "craft", "materials", i, "item"), "an item cannot be made from itself");
    });
  }
  const priced = new Set(
    rawOf("items.json")
      .filter(isRecord)
      .flatMap((r) => (typeof r.id === "string" && typeof r.price === "number" ? [r.id] : [])),
  );
  for (const e of locations) {
    const shop = e.value.shop;
    if (!shop) continue;
    const seen = new Set<string>();
    shop.sells.forEach((sale, i) => {
      const a = at(e, "shop", "sells", i);
      if (!itemIds.has(sale.item)) fail(sub(a, "item"), `item "${sale.item}" is not in items.json`);
      else if (!priced.has(sale.item)) fail(sub(a, "item"), `item "${sale.item}" has no price, so no shop can sell it`);
      if (seen.has(sale.item)) fail(sub(a, "item"), `item "${sale.item}" is sold twice by this shop`);
      seen.add(sale.item);
      if (sale.requires) checkCondition(sub(a, "requires"), sale.requires);
    });
  }

  // P4-02: the sect's table names real opponents, skills and items; an item's
  // own `contribution` price agrees with the exchange; misc items' uses name
  // real player skills; at most one place keeps a sect.
  const needPlayerSkill = (a: At, id: string) => {
    if (!playerSkillIds.has(id)) fail(a, `skill "${id}" is not a player skill in skills.json`);
  };
  const itemContribution = new Map(
    rawOf("items.json")
      .filter(isRecord)
      .flatMap((r) => (typeof r.id === "string" && typeof r.contribution === "number" ? [[r.id, r.contribution] as const] : [])),
  );
  const sects = locations.filter((e) => e.value.sect !== undefined);
  if (sects.length > 1) for (const e of sects.slice(1)) fail(at(e, "sect"), "only one place may keep a sect");
  for (const e of sects) {
    const sect = e.value.sect;
    if (!sect) continue;
    needMonster(at(e, "sect", "exam", "body", "monster"), sect.exam.body.monster);
    needPlayerSkill(at(e, "sect", "exam", "reward", "skill"), sect.exam.reward.skill);
    needRealm(at(e, "sect", "promote", "realmMin"), sect.promote.realmMin);
    sect.offerings.forEach((o, i) => needItem(at(e, "sect", "offerings", i, "item"), o.item));
    const seen = new Set<string>();
    sect.exchange.forEach((o, i) => {
      const a = at(e, "sect", "exchange", i);
      const id = o.skill ?? o.item ?? "";
      if (seen.has(id)) fail(a, `"${id}" is offered twice`);
      seen.add(id);
      if (o.skill !== undefined) needPlayerSkill(sub(a, "skill"), o.skill);
      if (o.item !== undefined) {
        needItem(sub(a, "item"), o.item);
        const own = itemContribution.get(o.item);
        if (own !== undefined && own !== o.cost) fail(sub(a, "cost"), `item "${o.item}" says it costs ${own} points, the exchange ${o.cost}`);
      }
    });
    const t = sect.tournament;
    needRealm(at(e, "sect", "tournament", "realmMin"), t.realmMin);
    t.rounds.forEach((id, i) => needMonster(at(e, "sect", "tournament", "rounds", i), id));
    for (const place of ["champion", "runner_up", "out"] as const) {
      t.prizes[place].items.forEach((it, i) => needItem(at(e, "sect", "tournament", "prizes", place, "items", i, "item"), it.item));
    }
  }
  for (const e of items) {
    const it = e.value;
    if (it.kind === "misc" && it.use?.type === "learnSkill") needPlayerSkill(at(e, "use", "skill"), it.use.skill);
    // ON-08: an egg hatches into real beasts and is found in a real city.
    if (it.kind === "egg") {
      // pets.json unreadable: its own problem is reported, not one per egg.
      if (rawLists.has("pets.json")) it.hatches.forEach((h, i) => {
        if (!petIds.has(h.pet)) fail(at(e, "hatches", i, "pet"), `pet "${h.pet}" is not in pets.json`);
      });
      if (it.find && !cityIdsAll.has(it.find.city)) fail(at(e, "find", "city"), `city "${it.find.city}" is not in world/cities.json`);
    }
  }

  // P4-03: what a pet likes is a real item; an item every pet eats (petFood)
  // gets the liked bonus and so names no points, an item only this pet eats
  // names its own.
  const petFoodOf = new Map(
    rawOf("items.json")
      .filter(isRecord)
      .flatMap((r) => (typeof r.id === "string" && typeof r.petFood === "number" ? [[r.id, r.petFood] as const] : [])),
  );
  for (const e of pets) {
    e.value.likes.forEach((like, i) => {
      const a = at(e, "likes", i);
      if (!itemIds.has(like.item)) {
        fail(sub(a, "item"), `item "${like.item}" is not in items.json`);
        return;
      }
      const food = petFoodOf.get(like.item);
      if (food === undefined && like.points === undefined) {
        fail(sub(a, "points"), `item "${like.item}" has no petFood in items.json, so the like must give its points`);
      } else if (food !== undefined && like.points !== undefined) {
        fail(sub(a, "points"), `item "${like.item}" is food for every pet (petFood ${food}); its liked bonus comes from the rules, so leave points out`);
      }
    });
  }

  for (const e of npcs) {
    if (e.value.location !== null && !locationIds.has(e.value.location)) {
      fail(at(e, "location"), `location "${e.value.location}" is not in locations.json`);
    }
  }

  const checkEffect = (a: At, effect: EventEffect, selfId: string) => {
    if ("give" in effect) needItem(sub(a, "give"), effect.give);
    else if ("take" in effect) needItem(sub(a, "take"), effect.take);
    else if ("fight" in effect) needMonster(sub(a, "fight"), effect.fight);
    else if ("knowledge" in effect) needMonster(sub(a, "knowledge"), effect.knowledge);
    else if ("status" in effect) {
      if (!statusIds.has(effect.status)) fail(sub(a, "status"), `status "${effect.status}" is not in statuses.json`);
    }
    else if ("relation" in effect) needNpc(sub(a, "relation"), effect.relation);
    else if ("goto" in effect) {
      if (effect.goto === selfId) fail(sub(a, "goto"), "goto points at its own event");
      else if (!eventIds.has(effect.goto)) fail(sub(a, "goto"), `event "${effect.goto}" is not in any events/*.json file`);
    } else if ("unlock" in effect) {
      const [set, file] = {
        skill: [playerSkillIds, "skills.json (owner player)"],
        recipe: [recipeIds, "recipes.json"],
        location: [locationIds, "locations.json"],
        pet: [petIds, "pets.json"],
      }[effect.unlock] as [Set<string>, string];
      if (!set.has(effect.id)) fail(sub(a, "id"), `${effect.unlock} "${effect.id}" is not in ${file}`);
    }
  };
  const checkOutcome = (a: At, o: Outcome, selfId: string) =>
    o.effects.forEach((eff, i) => checkEffect(sub(a, "effects", i), eff, selfId));

  /** Every goto of each event, with where it is written: the edges of the goto graph. */
  const gotos = new Map<string, { target: string; at: At }[]>();
  const outcomesOf = (ev: GameEvent, a: At): { o: Outcome; at: At }[] =>
    ev.choices.flatMap((c, i) =>
      "check" in c
        ? [
            { o: c.onSuccess, at: sub(a, "choices", i, "onSuccess") },
            { o: c.onFail, at: sub(a, "choices", i, "onFail") },
          ]
        : [{ o: c.result, at: sub(a, "choices", i, "result") }],
    );

  const worldCities = idsOf("world/cities.json");
  const sectCityOf = new Map(rawOf("world/sects.json").filter(isRecord).map((r) => [r.id, r.city]));
  for (const e of events) {
    const ev = e.value;
    const edges = gotos.get(ev.id) ?? [];
    for (const { o, at: oa } of outcomesOf(ev, at(e))) {
      o.effects.forEach((eff, i) => {
        if ("goto" in eff && eff.goto !== ev.id && eventIds.has(eff.goto)) {
          edges.push({ target: eff.goto, at: sub(oa, "effects", i, "goto") });
        }
      });
    }
    gotos.set(ev.id, edges);
    checkCondition(at(e, "when"), ev.when);
    // F02: the city and sect an event is kept to exist, and agree with each other.
    if (ev.when.city !== undefined && !worldCities.has(ev.when.city)) {
      fail(at(e, "when", "city"), `city "${ev.when.city}" is not in world/cities.json`);
    }
    if (ev.when.sect !== undefined) {
      const home = sectCityOf.get(ev.when.sect);
      if (home === undefined) fail(at(e, "when", "sect"), `sect "${ev.when.sect}" is not in world/sects.json`);
      else if (ev.when.city !== undefined && home !== ev.when.city) {
        fail(at(e, "when", "sect"), `sect "${ev.when.sect}" is a sect of "${String(home)}", not of when.city "${ev.when.city}"`);
      }
    }
    if (ev.npc !== undefined) needNpc(at(e, "npc"), ev.npc);
    needPlace(at(e, "when"), ev.when.location, ev.when.depth);
    ev.choices.forEach((c, i) => {
      const a = at(e, "choices", i);
      if (c.requires) checkCondition(sub(a, "requires"), c.requires);
      if ("check" in c) {
        checkOutcome(sub(a, "onSuccess"), c.onSuccess, ev.id);
        checkOutcome(sub(a, "onFail"), c.onFail, ev.id);
      } else {
        if ("cost" in c) c.cost.items?.forEach((it, j) => needItem(sub(a, "cost", "items", j, "item"), it.item));
        checkOutcome(sub(a, "result"), c.result, ev.id);
      }
    });
  }

  // A goto loop (a -> b -> a) keeps the player inside events for as long as
  // they choose it; every loop is reported once, at the goto that closes it.
  // (A goto to its own event is reported above.)
  const color = new Map<string, "open" | "done">();
  const seenLoops = new Set<string>();
  const stack: string[] = [];
  const visit = (id: string) => {
    color.set(id, "open");
    stack.push(id);
    for (const edge of gotos.get(id) ?? []) {
      const c = color.get(edge.target);
      if (c === "open") {
        const loop = stack.slice(stack.indexOf(edge.target));
        const key = [...loop].sort().join(">");
        if (!seenLoops.has(key)) {
          seenLoops.add(key);
          fail(edge.at, `goto loop: ${[...loop, edge.target].join(" -> ")}`);
        }
      } else if (c === undefined) visit(edge.target);
    }
    stack.pop();
    color.set(id, "done");
  };
  for (const id of gotos.keys()) if (!color.has(id)) visit(id);

  // ---- ON-02: the world ----------------------------------------------------
  // Every sect is in a city that exists; every city has a sect, and its branch
  // sect is one of its own. The nine sects ask no price and keep the branch's
  // exam; every other sect asks exactly one price and an easier exam. A
  // signature offer names a real skill or item.
  const cityIds = idsOf("world/cities.json");
  const sectCity = new Map(rawOf("world/sects.json").filter(isRecord).map((r) => [r.id, r.city]));
  const signatureOwner = new Map<string, string>();
  for (const e of worldSects) {
    const w = e.value;
    if (!cityIds.has(w.city)) fail(at(e, "city"), `city "${w.city}" is not in world/cities.json`);
    const nine = w.standing === "nine";
    const outer = w.standing === "outer";
    const sealed = w.price !== null && "sealedLips" in w.price;
    if (nine && w.price !== null) fail(at(e, "price"), "one of the nine sects asks no price");
    if (outer && w.price === null) fail(at(e, "price"), "a sect outside the nine asks one price");
    if (outer && sealed) fail(at(e, "price"), "only the hidden sect's price is sealedLips");
    if (w.standing === "hidden" && !sealed) fail(at(e, "price"), "the hidden sect's price is sealedLips");
    if (nine && w.examFactor !== 1) fail(at(e, "examFactor"), "one of the nine sects keeps the branch exam (factor 1)");
    if (outer && w.examFactor >= 1) fail(at(e, "examFactor"), "a sect outside the nine has an easier exam (factor below 1)");
    // ON-03: the signature names two player skills, a weapon, a robe and a
    // token of this sect, none shared with another sect; the training room's
    // stat is the sect's own (a core stat) for every sect but one of fame.
    const g = w.signature;
    needPlayerSkill(at(e, "signature", "attack"), g.attack);
    needPlayerSkill(at(e, "signature", "guard"), g.guard);
    const needKind = (key: "weapon" | "robe" | "token", id: string, kind: string) => {
      if (!itemIds.has(id)) fail(at(e, "signature", key), `item "${id}" is not in items.json`);
      else if (itemKind.get(id) !== kind) fail(at(e, "signature", key), `item "${id}" is not a ${kind}`);
    };
    needKind("weapon", g.weapon, "weapon");
    needKind("robe", g.robe, "armor");
    needKind("token", g.token, "token");
    const tokenSect = rawOf("items.json").filter(isRecord).find((r) => r.id === g.token)?.sect;
    if (tokenSect !== undefined && tokenSect !== w.id) fail(at(e, "signature", "token"), `token "${g.token}" belongs to sect "${String(tokenSect)}"`);
    for (const [key, id] of [["attack", g.attack], ["guard", g.guard], ["weapon", g.weapon], ["robe", g.robe], ["token", g.token]] as const) {
      const other = signatureOwner.get(id);
      if (other !== undefined && other !== w.id) fail(at(e, "signature", key), `"${id}" is already the signature of sect "${other}"`);
      else signatureOwner.set(id, w.id);
    }
    if (g.attack === g.guard) fail(at(e, "signature", "guard"), "the guard skill is not the attack skill");
    if (w.stat !== "fame" && g.room.stat !== w.stat) fail(at(e, "signature", "room", "stat"), `the training room trains the sect's own stat "${w.stat}"`);
  }
  // A token is given by exactly one sect.
  rawOf("items.json").forEach((r, index) => {
    if (!isRecord(r) || r.kind !== "token") return;
    const owner = worldSects.find((w) => w.value.signature.token === r.id);
    if (!owner) add("items.json", [index, "sect"], `token "${String(r.id)}" is the token of no sect in world/sects.json`, String(r.id));
    else if (owner.value.id !== r.sect) add("items.json", [index, "sect"], `token "${String(r.id)}" is given by sect "${owner.value.id}"`, String(r.id));
    if (r.price !== undefined) add("items.json", [index, "price"], "a token is never bought or sold", String(r.id));
  });
  const sectStanding = new Map(rawOf("world/sects.json").filter(isRecord).map((r) => [r.id, r.standing]));
  // ON-02C: every city names every place of the village (and no other), its
  // house at every level, and no place name is used twice across cities.
  const homeLevels = rawOf("locations.json")
    .filter(isRecord)
    .flatMap((r) => (Array.isArray(r.levels) ? [r.levels.length] : []));
  const placeNames = new Map<string, string>();
  for (const e of cities) {
    const c = e.value;
    if (!worldSects.some((w) => w.value.city === c.id)) fail(at(e), `city "${c.id}" has no sect in world/sects.json`);
    if (sectCity.get(c.branchSect) !== c.id) fail(at(e, "branchSect"), `sect "${c.branchSect}" is not a sect of this city in world/sects.json`);
    else if (sectStanding.get(c.branchSect) === "hidden") fail(at(e, "branchSect"), `sect "${c.branchSect}" is hidden and cannot keep the village's branch`);
    for (const id of locationIds) if (!Object.hasOwn(c.places, id)) fail(at(e, "places"), `place "${id}" of locations.json has no name in this city`);
    for (const [id, face] of Object.entries(c.places)) {
      if (!locationIds.has(id)) fail(at(e, "places", id), `place "${id}" is not in locations.json`);
      const other = placeNames.get(face.name);
      if (other !== undefined) fail(at(e, "places", id, "name"), `place name "${face.name}" is already used by ${other}`);
      else placeNames.set(face.name, `${c.id}/${id}`);
    }
    for (const n of homeLevels) if (c.homeArt.length !== n) fail(at(e, "homeArt"), `the house has ${n} levels in locations.json; give one picture for each`);
  }

  // ---- F02: text pools -----------------------------------------------------
  // A city's place intros name a city of world/cities.json and every place of
  // locations.json, and nothing else.
  const intros = pools.get("pools/place_intros.json") as Record<string, Record<string, string>> | undefined;
  if (intros !== undefined) {
    for (const [city, places] of Object.entries(intros)) {
      if (!cityIds.has(city)) add("pools/place_intros.json", [city], `city "${city}" is not in world/cities.json`);
      for (const id of locationIds) {
        if (!Object.hasOwn(places, id)) add("pools/place_intros.json", [city], `place "${id}" of locations.json has no intro in this city`);
      }
      for (const id of Object.keys(places)) {
        if (!locationIds.has(id)) add("pools/place_intros.json", [city, id], `place "${id}" is not in locations.json`);
      }
    }
  }

  // ---- ON-07a: relics ---------------------------------------------------------
  // A relic is an item of its own file: its id is no item's, and items.json
  // holds no relic. Each awakens real player skills; a sect's relic belongs to
  // a real sect and is named after it; only a legend is never made to order.
  // Every form stays within its tier's caps (world/empire.json `relic`).
  rawOf("items.json").forEach((r, index) => {
    if (isRecord(r) && r.kind === "relic") add("items.json", [index, "kind"], "relics belong in relics.json", labelOf(r));
  });
  const sectIdsAll = idsOf("world/sects.json");
  const skillById = new Map(rawOf("skills.json").filter(isRecord).map((r) => [r.id, r]));
  const empireParsed = rawEmpire === undefined ? undefined : EMPIRE_SCHEMA.safeParse(rawEmpire);
  const caps = empireParsed?.success ? empireParsed.data.relic.caps : undefined;
  // ON-09: a road between every two cities, none longer than the most days.
  if (empireParsed?.success) {
    for (const [path, message] of travelIssues(empireParsed.data.travel, [...cityIdsAll], locationIds)) add(EMPIRE_FILE, ["travel", ...path], message);
  }
  for (const e of relics) {
    const r = e.value;
    if (itemIds.has(r.id)) fail(at(e, "id"), `relic id "${r.id}" is also an item of items.json`);
    if (!r.id.startsWith("relic_")) fail(at(e, "id"), 'a relic id starts with "relic_"');
    if (r.sect !== undefined) {
      if (!sectIdsAll.has(r.sect)) fail(at(e, "sect"), `sect "${r.sect}" is not in world/sects.json`);
      else if (r.id !== `relic_sect_${r.sect.replace(/^f_/, "")}`) fail(at(e, "id"), `a sect's relic is named relic_sect_<sect>, got "${r.id}"`);
    } else if (r.id.startsWith("relic_sect_")) fail(at(e, "sect"), "a relic named after a sect names its sect");
    if ((r.fragmentCost === null) !== (r.tier === "legend")) {
      fail(at(e, "fragmentCost"), "a legend is never made to order (null); every other relic has a fragment cost");
    }
    const cap: RelicCap | undefined = caps?.[r.tier];
    r.awakens.forEach((a, i) => {
      const where = at(e, "awakens", i);
      const raw = skillById.get(a.skill);
      if (!raw || raw.owner !== "player") {
        fail(sub(where, "skill"), `skill "${a.skill}" is not a player skill of skills.json`);
        return;
      }
      const attacks = typeof raw.mult === "number";
      const effects = Array.isArray(raw.effects) ? (raw.effects as unknown[]) : [];
      let extras = 0;
      a.form.mods.forEach((m, j) => {
        const mw = sub(where, "form", "mods", j);
        switch (m.kind) {
          case "power":
          case "opening":
            if (!attacks) fail(mw, `a ${m.kind} modifier needs a skill that attacks`);
            if (cap && m.value > cap[m.kind]) fail(mw, `${m.kind} ${m.value} is above the ${r.tier} cap ${cap[m.kind]}`);
            return;
          case "cost":
            extras += 1;
            if (cap && -m.value > cap.cost) fail(mw, `a cost cut of ${-m.value} is above the ${r.tier} cap ${cap.cost}`);
            if (raw.qiCost === 0) fail(mw, "a cost modifier needs a skill that costs qi");
            return;
          case "status":
            extras += 1;
            if (cap && (m.chance ?? 1) > cap.statusChance) fail(mw, `a status chance of ${m.chance ?? 1} is above the ${r.tier} cap ${cap.statusChance}`);
            if (cap && (m.turns ?? 1) > cap.turns) fail(mw, `${m.turns ?? 1} turns is above the ${r.tier} cap ${cap.turns}`);
            return;
          case "retarget": {
            extras += 1;
            const target = effects[m.effect];
            if (!isRecord(target) || typeof target.target !== "string") fail(mw, `the skill has no effect ${m.effect} with a target`);
            else if (target.target === m.to) fail(mw, `effect ${m.effect} already aims at ${m.to}`);
            return;
          }
          case "tempo":
            extras += 1;
            if (cap && (m.turns ?? 0) > cap.turns) fail(mw, `${m.turns ?? 0} turns is above the ${r.tier} cap ${cap.turns}`);
            if (m.interrupt && raw.interrupt === true) fail(mw, "the skill already interrupts");
            return;
        }
      });
      if (cap && extras > cap.extras) fail(sub(where, "form", "mods"), `${extras} modifiers besides power and opening, the ${r.tier} cap is ${cap.extras}`);
    });
  }

  // ---- summary --------------------------------------------------------------
  const files: FileSummary[] = [...counts.keys()].sort().map((file) => ({
    file,
    entries: counts.get(file) ?? 0,
    problems: problems.filter((p) => p.file === file).length,
  }));
  return { ok: problems.length === 0, files, problems };
}
