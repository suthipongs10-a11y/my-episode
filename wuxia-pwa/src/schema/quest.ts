// ON-07b part 1: secret quest lines (src/data/quests/). Server-only data.
//
// Nothing on the client imports this file or the quest files, and it is not
// exported from src/schema/index.ts: a line's triggers, its later steps and its
// answers must never reach the client bundle (tests/on07b_quests.test.ts
// searches the output of `npm run build`). The server reads the files through
// server/data.ts; scripts/validate_data.ts checks them with validateQuestFiles().
//
// A line:
//   band       realm orders (realms.json `order`) a player must be within to
//              start it. One past maxRealm can never start it (owner's ruling).
//   requires   the sect a player must be a disciple of, when there is one
//   triggers   exactly three; the server picks one per account from the
//              account's secret seed. Each is a count of one behaviour counter
//              (rules.json `counters`) the server can see, filtered by place,
//              city and time slot, optionally on consecutive days or within a
//              window of days
//   steps      the episodes, 1..n in order; each is done at its place, city and
//              time slots, and each choice names its cost, its gain and where it
//              leads: a later step, or one of the two endings
//   reward     the good ending's relic (under the world quota) and items
//   consolation what the other ending gives: items, never empty
//
// Costs and gains are effect lists like the event engine's, with no free text:
//   cost  { coins } { hp } { qi } { take, qty }   must be affordable
//         { virtue } { fame }                      taken, never refused
//   gain  { give, qty } { coins } { qi } { hp } { fame } { virtue }
// A gain never gives a relic: relics only come from `reward` (quota) and the smith.
import { z } from "zod";
import { idSchema, keyedUnion, nonZeroInt, positiveInt, slotSchema, chanceSchema, thaiText } from "./common";
import { RELIC_TIERS } from "./relic";

export const QUEST_KINDS = ["relic", "riddle", "shadow"] as const;

const itemQty = z.strictObject({ item: idSchema, qty: positiveInt });
export type ItemQty = z.infer<typeof itemQty>;
export type QuestKind = (typeof QUEST_KINDS)[number];

/**
 * What the engine can tell a step did (src/engine/quest.ts questFacts). A
 * counter (rules.json) is one of these, narrowed by action, category, item or
 * monster; a new counter over these facts needs no code.
 *   arrive  a travel action ended at a place
 *   act     any action done (narrowed by `actions`)
 *   buy     a shop purchase; sell: a sale to a shop
 *   kill    a monster beaten in a fight (not one that fled)
 *   lose    a fight lost
 *   craft   a piece made by the craftsman
 */
export const QUEST_FACTS = ["arrive", "act", "buy", "sell", "kill", "lose", "craft"] as const;
export type QuestFactKind = (typeof QUEST_FACTS)[number];

/** Time slots a step or a trigger may name (no "any": leave the field out instead). */
const timeList = z
  .array(slotSchema.exclude(["any"]))
  .min(1)
  .refine((s) => new Set(s).size === s.length, { message: "slots must not repeat" });

export const questCounterSchema = z.strictObject({
  id: idSchema,
  fact: z.enum(QUEST_FACTS),
  /** act: the action types that count. */
  actions: z.array(idSchema).min(1).optional(),
  /** buy / sell: the item kinds that count. */
  categories: z.array(idSchema).min(1).optional(),
  /** buy / sell / craft: the item ids that count. */
  items: z.array(idSchema).min(1).optional(),
  /** kill / lose: the monster ids that count. */
  monsters: z.array(idSchema).min(1).optional(),
});
export type QuestCounter = z.infer<typeof questCounterSchema>;

export const questTriggerSchema = z
  .strictObject({
    id: idSchema,
    counter: idSchema,
    place: idSchema.optional(),
    city: idSchema.optional(),
    time: timeList.optional(),
    count: positiveInt,
    /** Only the hits of the last `withinDays` game days count. */
    withinDays: positiveInt.optional(),
    /** `count` game days in a row, each with at least one hit. */
    consecutive: z.literal(true).optional(),
  })
  .refine((t) => !(t.withinDays !== undefined && t.consecutive), { message: "a trigger is consecutive or within days, not both" });
export type QuestTrigger = z.infer<typeof questTriggerSchema>;

export const questCostSchema = keyedUnion("cost", {
  coins: z.strictObject({ coins: positiveInt }),
  hp: z.strictObject({ hp: positiveInt }),
  qi: z.strictObject({ qi: positiveInt }),
  take: z.strictObject({ take: idSchema, qty: positiveInt }),
  virtue: z.strictObject({ virtue: positiveInt }),
  fame: z.strictObject({ fame: positiveInt }),
});
export type QuestCost = z.infer<typeof questCostSchema>;

export const questGainSchema = keyedUnion("gain", {
  give: z.strictObject({ give: idSchema, qty: positiveInt }),
  coins: z.strictObject({ coins: positiveInt }),
  qi: z.strictObject({ qi: positiveInt }),
  hp: z.strictObject({ hp: positiveInt }),
  fame: z.strictObject({ fame: nonZeroInt }),
  virtue: z.strictObject({ virtue: nonZeroInt }),
});
export type QuestGain = z.infer<typeof questGainSchema>;

export const QUEST_ENDS = ["end_good", "end_consolation"] as const;
export type QuestEnd = (typeof QUEST_ENDS)[number];

export const questChoiceSchema = z.strictObject({
  label: thaiText,
  cost: z.array(questCostSchema),
  gain: z.array(questGainSchema),
  result: thaiText,
  /** A later step's `n`, or an ending. */
  next: z.union([positiveInt, z.enum(QUEST_ENDS)]),
});
export type QuestChoice = z.infer<typeof questChoiceSchema>;

export const questStepSchema = z.strictObject({
  n: positiveInt,
  place: idSchema,
  /**
   * The city (world/cities.json id) the step happens in. Never "any" and never
   * the player's birth city by default: the line names it, and the player must
   * be there (owner's ruling 5, 2026-12-06).
   */
  city: idSchema,
  time: timeList,
  /** A riddle's step: the scene, shown only once the player stands at the answer. Otherwise the step's text. */
  text: thaiText,
  /**
   * ON-07b b2: a riddle line's verse, the only thing shown before the player
   * finds the step. For a riddle, the step's place, city and time are the
   * answer: they never leave the server. Only riddle lines have it.
   */
  riddle: thaiText.optional(),
  choices: z.array(questChoiceSchema).min(1).max(4),
});
export type QuestStep = z.infer<typeof questStepSchema>;


export const questSchema = z
  .strictObject({
    id: idSchema,
    kind: z.enum(QUEST_KINDS),
    title: thaiText,
    band: z.strictObject({ minRealm: positiveInt, maxRealm: positiveInt }),
    requires: z.strictObject({ sect: idSchema }).optional(),
    /** The roll when the trigger's count is reached; the reward relic's tier chance when absent. */
    chance: chanceSchema.optional(),
    triggers: z.array(questTriggerSchema).length(3),
    steps: z.array(questStepSchema).min(1).max(6),
    endings: z.strictObject({ good: thaiText, consolation: thaiText }),
    reward: z.strictObject({ relic: idSchema.optional(), items: z.array(itemQty).optional() }),
    consolation: z.strictObject({ items: z.array(itemQty).min(1) }),
  })
  .superRefine((q, ctx) => {
    if (q.band.minRealm > q.band.maxRealm) ctx.addIssue({ code: "custom", path: ["band"], message: "minRealm is above maxRealm" });
    if (new Set(q.triggers.map((t) => t.id)).size !== q.triggers.length) ctx.addIssue({ code: "custom", path: ["triggers"], message: "trigger ids repeat" });
    q.steps.forEach((s, i) => {
      if (s.n !== i + 1) ctx.addIssue({ code: "custom", path: ["steps", i, "n"], message: `steps are numbered 1..n in order; expected ${i + 1}` });
      s.choices.forEach((c, k) => {
        if (typeof c.next === "number" && (c.next <= s.n || c.next > q.steps.length)) {
          ctx.addIssue({ code: "custom", path: ["steps", i, "choices", k, "next"], message: "next must be a later step of this line" });
        }
      });
    });
    q.steps.forEach((s, i) => {
      if (q.kind === "riddle" && s.riddle === undefined) ctx.addIssue({ code: "custom", path: ["steps", i, "riddle"], message: "a riddle line's step has its verse" });
      if (q.kind !== "riddle" && s.riddle !== undefined) ctx.addIssue({ code: "custom", path: ["steps", i, "riddle"], message: "only a riddle line's step has a verse" });
    });
    if (q.reward.relic === undefined && (q.reward.items ?? []).length === 0) ctx.addIssue({ code: "custom", path: ["reward"], message: "a reward gives a relic or items" });
    if (q.kind === "relic" && q.reward.relic === undefined) ctx.addIssue({ code: "custom", path: ["reward", "relic"], message: "a relic line rewards a relic" });
    if (q.reward.relic === undefined && q.chance === undefined) ctx.addIssue({ code: "custom", path: ["chance"], message: "a line with no relic names its own chance" });
    // Every step is reachable, and the good ending can be reached.
    const reach = new Set<number>([1]);
    let good = false;
    for (const s of q.steps) {
      if (!reach.has(s.n)) continue;
      for (const c of s.choices) {
        if (typeof c.next === "number") reach.add(c.next);
        else if (c.next === "end_good") good = true;
      }
    }
    for (const s of q.steps) if (!reach.has(s.n)) ctx.addIssue({ code: "custom", path: ["steps", s.n - 1], message: "no choice leads to this step" });
    if (!good) ctx.addIssue({ code: "custom", path: ["steps"], message: "no path reaches the good ending" });
  });
export type Quest = z.infer<typeof questSchema>;

const tierRules = z.strictObject({
  /** Relics of this tier born from quests per period, world-wide, per relic. */
  quota: positiveInt,
  /** The roll when a trigger's count is reached. */
  chance: chanceSchema,
  /** Fragments the good ending gives instead when the quota is full. */
  fullFragments: positiveInt,
  /**
   * What the smith asks besides the relic's fragments (owner's ruling 4,
   * 2026-12-06): coins and materials. A forged relic counts against the same
   * world quota as one born from a quest. A tier without it is never forged.
   */
  forge: z.strictObject({ coins: positiveInt, items: z.array(itemQty).min(1) }).optional(),
});

export const questRulesSchema = z.strictObject({
  counters: z
    .array(questCounterSchema)
    .min(1)
    .refine((c) => new Set(c.map((x) => x.id)).size === c.length, { message: "counter ids repeat" }),
  tiers: z.strictObject({ mid: tierRules, high: tierRules, legend: tierRules }),
  quota: z.strictObject({
    /** The quota's period, in server days. */
    periodDays: positiveInt,
    /** An account at most this many days old is young. */
    youngDays: positiveInt,
    /** The share of each quota kept for young accounts (rounded up). */
    youngShare: chanceSchema,
  }),
  /** Relics of this tier and above are announced (the city only, never the name). */
  announceFrom: z.enum(RELIC_TIERS),
  /** The items.json id of a relic fragment. */
  fragmentItem: idSchema,
  /** Where the smith takes fragments (locations.json ids). */
  forgePlaces: z.array(idSchema).min(1),
  /** The mailbox's line for what a full bag could not take (%item% its name, %qty% how many). */
  words: z.strictObject({ mailed: thaiText }),
  /**
   * ON-07b b2: what one wanderer's trade may give at most. coins: the coins of
   * its gain; itemValue: the shop price (items.json price) of its items; qi:
   * cultivated qi. Checked by the validator and again by the server.
   */
  wanderer: z.strictObject({ coinCap: positiveInt, itemValueCap: positiveInt, qiCap: positiveInt }),
});
export type QuestRules = z.infer<typeof questRulesSchema>;

// ---------------------------------------------------------------------------
// ON-07b b2: wanderers (src/data/quests/wanderers/). Server-only like the lines.
//
// A wanderer is somebody who is at a place of a city at some time slots, when
// the account's behaviour (a counter, like a line's trigger) says so, and on
// the days a roll from the account's secret seed says so. The server decides
// all of it. Each trade is taken once per account: the cost paid and the gain
// given in one batch. A trade's gain is bounded by rules.json `wanderer`.

/** A counter condition, like a line's trigger without its id. */
export const wandererWhenSchema = z
  .strictObject({
    counter: idSchema,
    place: idSchema.optional(),
    city: idSchema.optional(),
    time: timeList.optional(),
    count: positiveInt,
    withinDays: positiveInt.optional(),
    consecutive: z.literal(true).optional(),
  })
  .refine((t) => !(t.withinDays !== undefined && t.consecutive), { message: "a condition is consecutive or within days, not both" });
export type WandererWhen = z.infer<typeof wandererWhenSchema>;

export const wandererAppearSchema = z.strictObject({
  /** A city id, or "any" (wherever the player is). */
  city: idSchema,
  place: idSchema,
  time: timeList,
  /** The account's counter that must hold for the wanderer to be there. */
  when: wandererWhenSchema.optional(),
  /** The chance, per game day and account, that the wanderer is there at all (drawn from the account's seed). */
  chance: chanceSchema.optional(),
});
export type WandererAppear = z.infer<typeof wandererAppearSchema>;

export const wandererTradeSchema = z.strictObject({
  id: idSchema,
  label: thaiText,
  /** What the wanderer asks for, as the player reads it. */
  wants: thaiText,
  /** What the wanderer says when the trade is made. */
  line: thaiText,
  cost: z.array(questCostSchema).min(1),
  gain: z.array(questGainSchema).min(1),
});
export type WandererTrade = z.infer<typeof wandererTradeSchema>;

export const wandererSchema = z
  .strictObject({
    id: idSchema,
    title: thaiText,
    look: thaiText,
    appears: z.array(wandererAppearSchema).min(1),
    /**
     * ON-09: the chance, per game day and city, that the wanderer is in the
     * city at all. Drawn from the world's seed (server only), the city and the
     * day: everyone in that city that day gets the same answer, and asking
     * again never changes it. Absent: there every day its appearances allow.
     */
    dailyChance: chanceSchema.optional(),
    greetings: z.array(thaiText).min(1),
    rumor: thaiText,
    trades: z.array(wandererTradeSchema).min(1).max(6),
  })
  .superRefine((w, ctx) => {
    if (new Set(w.trades.map((t) => t.id)).size !== w.trades.length) ctx.addIssue({ code: "custom", path: ["trades"], message: "trade ids repeat" });
  });
export type Wanderer = z.infer<typeof wandererSchema>;

/** The quest data the server holds. */
export interface QuestBook {
  rules: QuestRules;
  lines: Quest[];
  /** ON-07b b2: the wanderers ([] when absent). */
  wanderers?: Wanderer[];
}

// ---------------------------------------------------------------------------
// Validation (scripts/validate_data.ts)

export const QUEST_RULES_FILE = "quests/rules.json";
export const QUEST_LINE_PATTERN = /^quests\/lines\/[^/]+\.json$/;
export const WANDERER_PATTERN = /^quests\/wanderers\/[^/]+\.json$/;

export interface QuestProblem {
  file: string;
  path: string;
  message: string;
}

const ids = (input: Readonly<Record<string, string>>, file: string, key = "id"): Map<string, Record<string, unknown>> => {
  const out = new Map<string, Record<string, unknown>>();
  try {
    const list = JSON.parse(input[file] ?? "[]") as unknown;
    if (Array.isArray(list)) for (const x of list) if (x && typeof x === "object" && key in x) out.set(String((x as Record<string, unknown>)[key]), x as Record<string, unknown>);
  } catch {
    // validateData reports a broken file
  }
  return out;
};

/**
 * Checks src/data/quests/: the rules and every line, their shape and every id
 * they name. `input` is every data file by its path under src/data/.
 */
export function validateQuestFiles(input: Readonly<Record<string, string>>): { problems: QuestProblem[]; lines: number; wanderers: number } {
  const problems: QuestProblem[] = [];
  const add = (file: string, path: readonly (string | number)[], message: string) => problems.push({ file, path: path.join("."), message });
  const parse = (file: string): unknown => {
    try {
      return JSON.parse(input[file] ?? "");
    } catch (err) {
      add(file, [], `not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  };
  const items = ids(input, "items.json");
  const relics = ids(input, "relics.json");
  const locations = ids(input, "locations.json");
  const cities = ids(input, "world/cities.json");
  const sects = ids(input, "world/sects.json");
  const realms = ids(input, "realms.json", "order");
  const monsters = ids(input, "monsters.json");
  const itemOrRelic = (id: string) => items.has(id) || relics.has(id);

  if (!Object.hasOwn(input, QUEST_RULES_FILE)) add(QUEST_RULES_FILE, [], "required data file is missing");
  const rulesParsed = questRulesSchema.safeParse(parse(QUEST_RULES_FILE));
  const counters = new Map<string, QuestCounter>();
  if (!rulesParsed.success) for (const i of rulesParsed.error.issues) add(QUEST_RULES_FILE, i.path as (string | number)[], i.message);
  else {
    const r = rulesParsed.data;
    for (const c of r.counters) counters.set(c.id, c);
    r.counters.forEach((c, i) => {
      for (const id of c.items ?? []) if (!items.has(id)) add(QUEST_RULES_FILE, ["counters", i, "items"], `unknown item "${id}"`);
      for (const id of c.monsters ?? []) if (!monsters.has(id)) add(QUEST_RULES_FILE, ["counters", i, "monsters"], `unknown monster "${id}"`);
      if (c.actions && c.fact !== "act") add(QUEST_RULES_FILE, ["counters", i, "actions"], "only an act counter names actions");
      if (c.categories && c.fact !== "buy" && c.fact !== "sell") add(QUEST_RULES_FILE, ["counters", i, "categories"], "only buy and sell counters name categories");
      if (c.monsters && c.fact !== "kill" && c.fact !== "lose") add(QUEST_RULES_FILE, ["counters", i, "monsters"], "only kill and lose counters name monsters");
    });
    if (!items.has(r.fragmentItem)) add(QUEST_RULES_FILE, ["fragmentItem"], `unknown item "${r.fragmentItem}"`);
    for (const tier of RELIC_TIERS) {
      (r.tiers[tier].forge?.items ?? []).forEach((x, j) => {
        if (!items.has(x.item) || relics.has(x.item)) add(QUEST_RULES_FILE, ["tiers", tier, "forge", "items", j], `unknown item "${x.item}"`);
      });
    }
    for (const p of r.forgePlaces) if (!locations.has(p)) add(QUEST_RULES_FILE, ["forgePlaces"], `unknown place "${p}"`);
  }

  const files = Object.keys(input).filter((f) => QUEST_LINE_PATTERN.test(f)).sort();
  const seen = new Set<string>();
  for (const file of files) {
    const parsed = questSchema.safeParse(parse(file));
    if (!parsed.success) {
      for (const i of parsed.error.issues) add(file, i.path as (string | number)[], i.message);
      continue;
    }
    const q = parsed.data;
    if (seen.has(q.id)) add(file, ["id"], `quest id "${q.id}" repeats`);
    seen.add(q.id);
    if (`quests/lines/${q.id}.json` !== file) add(file, ["id"], "the file is named after the quest id");
    for (const k of ["minRealm", "maxRealm"] as const) if (!realms.has(String(q.band[k]))) add(file, ["band", k], `no realm of order ${q.band[k]}`);
    if (q.requires && !sects.has(q.requires.sect)) add(file, ["requires", "sect"], `unknown sect "${q.requires.sect}"`);
    q.triggers.forEach((t, i) => {
      if (!counters.has(t.counter)) add(file, ["triggers", i, "counter"], `unknown counter "${t.counter}" (rules.json counters)`);
      if (t.place !== undefined && !locations.has(t.place)) add(file, ["triggers", i, "place"], `unknown place "${t.place}"`);
      if (t.city !== undefined && !cities.has(t.city)) add(file, ["triggers", i, "city"], `unknown city "${t.city}"`);
    });
    q.steps.forEach((s, i) => {
      if (!locations.has(s.place)) add(file, ["steps", i, "place"], `unknown place "${s.place}"`);
      if (s.city === "any") add(file, ["steps", i, "city"], 'a step names its city, never "any" (ruling 5)');
      else if (!cities.has(s.city)) add(file, ["steps", i, "city"], `unknown city "${s.city}"`);
      s.choices.forEach((c, k) => {
        c.cost.forEach((x, j) => {
          if ("take" in x && !items.has(x.take)) add(file, ["steps", i, "choices", k, "cost", j], `unknown item "${x.take}"`);
        });
        c.gain.forEach((x, j) => {
          if ("give" in x) {
            if (relics.has(x.give)) add(file, ["steps", i, "choices", k, "gain", j], "a relic comes only from the reward");
            else if (!items.has(x.give)) add(file, ["steps", i, "choices", k, "gain", j], `unknown item "${x.give}"`);
          }
        });
      });
    });
    if (q.reward.relic !== undefined && !relics.has(q.reward.relic)) add(file, ["reward", "relic"], `unknown relic "${q.reward.relic}"`);
    for (const [w, list] of [["reward", q.reward.items ?? []], ["consolation", q.consolation.items]] as const) {
      list.forEach((x, j) => {
        if (relics.has(x.item)) add(file, [w, "items", j], "a relic comes only from the reward's relic");
        else if (!itemOrRelic(x.item)) add(file, [w, "items", j], `unknown item "${x.item}"`);
      });
    }
    const relic = q.reward.relic === undefined ? undefined : relics.get(q.reward.relic);
    const sect = relic && typeof relic.sect === "string" ? relic.sect : undefined;
    if (q.requires && sect !== undefined && q.requires.sect !== sect) add(file, ["requires", "sect"], "requires a sect other than its relic's");
  }

  // ON-07b b2: the wanderers.
  const caps = rulesParsed.success ? rulesParsed.data.wanderer : undefined;
  const wfiles = Object.keys(input).filter((f) => WANDERER_PATTERN.test(f)).sort();
  const wseen = new Set<string>();
  for (const file of wfiles) {
    const parsed = wandererSchema.safeParse(parse(file));
    if (!parsed.success) {
      for (const i of parsed.error.issues) add(file, i.path as (string | number)[], i.message);
      continue;
    }
    const w = parsed.data;
    if (wseen.has(w.id)) add(file, ["id"], `wanderer id "${w.id}" repeats`);
    wseen.add(w.id);
    if (`quests/wanderers/${w.id}.json` !== file) add(file, ["id"], "the file is named after the wanderer id");
    w.appears.forEach((a, i) => {
      if (!locations.has(a.place)) add(file, ["appears", i, "place"], `unknown place "${a.place}"`);
      if (a.city !== "any" && !cities.has(a.city)) add(file, ["appears", i, "city"], `unknown city "${a.city}"`);
      if (a.when) {
        if (!counters.has(a.when.counter)) add(file, ["appears", i, "when", "counter"], `unknown counter "${a.when.counter}" (rules.json counters)`);
        if (a.when.place !== undefined && !locations.has(a.when.place)) add(file, ["appears", i, "when", "place"], `unknown place "${a.when.place}"`);
        if (a.when.city !== undefined && !cities.has(a.when.city)) add(file, ["appears", i, "when", "city"], `unknown city "${a.when.city}"`);
      }
    });
    w.trades.forEach((t, k) => {
      t.cost.forEach((x, j) => {
        if ("take" in x && (!items.has(x.take) || relics.has(x.take))) add(file, ["trades", k, "cost", j], `unknown item "${x.take}"`);
      });
      let coins = 0;
      let qi = 0;
      let value = 0;
      t.gain.forEach((x, j) => {
        if ("give" in x) {
          if (relics.has(x.give)) add(file, ["trades", k, "gain", j], "a wanderer never gives a relic");
          else if (!items.has(x.give)) add(file, ["trades", k, "gain", j], `unknown item "${x.give}"`);
          else value += Number(items.get(x.give)?.price ?? 0) * x.qty;
        } else if ("coins" in x) coins += x.coins;
        else if ("qi" in x) qi += x.qi;
      });
      if (caps) {
        if (coins > caps.coinCap) add(file, ["trades", k, "gain"], `gives ${coins} coins, over the cap of ${caps.coinCap}`);
        if (qi > caps.qiCap) add(file, ["trades", k, "gain"], `gives ${qi} qi, over the cap of ${caps.qiCap}`);
        if (value > caps.itemValueCap) add(file, ["trades", k, "gain"], `gives items worth ${value}, over the cap of ${caps.itemValueCap}`);
      }
    });
  }
  return { problems, lines: files.length, wanderers: wfiles.length };
}
