// ON-07b part 1 on the server: the secret quest engine.
//
//   GET  /api/quest                                 the lines this account has begun: the current step only
//   POST /api/quest/choose { quest, step, choice, rev }   one choice of the current step
//   POST /api/quest/forge  { relic, rev }           the smith makes a relic from fragments, coins and materials
//   GET  /api/quest/wanderer                        who of the wanderers is with the player now (b2)
//   POST /api/quest/trade  { wanderer, offer, rev } one wanderer's offer, once per account (b2)
//
// The rules and every number are the engine's (src/engine/quest.ts) and the
// data's (src/data/quests/). This file reads the rows, draws the random
// numbers, plans each change and writes it as one D1 batch guarded on every
// row it read (server/marketDb.ts), like the market:
//
//   counters  a step through /api/act that the account's trigger of a line
//             counts moves that line's row in the step's own batch, on the
//             condition that the run is still at the step's rev; a step that
//             is not saved counts nothing. When the count is reached the
//             server rolls (random bytes, never the game's RNG): the line
//             begins, or the count starts over.
//   seed      each account's secret seed (quest_seeds) picks one trigger of
//             each line for good. It never leaves the server.
//   choose    the client names the line, the step it saw, the choice and its
//             rev; place, city, time slot, band, sect and cost are judged
//             here. A copy of the same request (same rev) is answered
//             stale_rev, never run twice.
//   endings   a good ending reserves the world quota and gives the relic in
//             one batch: the quota's guards, the run, the line and the relic's
//             birth (with its serial) commit together or not at all. When the
//             quota is full the ending gives fragments instead. Half of each
//             quota (rounded up) is kept for accounts at most youngDays old.
//   forge     fragments, coins and materials taken, the world quota's guards
//             and the relic's birth in one batch (owner's ruling 4: a forged
//             relic counts against the same quota as one from a quest). A
//             full quota refuses with quota_full and takes nothing.
//   riddles   a riddle's step shows its verse only; its place, city and time
//             (the answer) never leave the server. The scene and the choices
//             are shown once the player stands at the answer; a choice made
//             anywhere else is answered nothing_here, the same for every
//             mismatch.
//   wanderers who is where is decided here from the data, the account's
//             counters (wanderer_marks, moved with each step like a line's)
//             and its seed. A trade pays the cost and gives the gain in one
//             batch with the row that marks the offer taken.
//
// Write budget (rows): a counted step +1 per line or wanderer condition
// counted; a choice 3 (+1 per item mailed); a good ending with its relic 4;
// a forge 3; a wanderer trade 3 (+1 per item mailed).
import { z } from "zod";
import { arenaOf, findRelic, fillLine, type GameState, type StepEvent } from "../src/engine";
import { findItem } from "../src/engine/derived";
import type { Action } from "../src/engine/action";
import {
  advance,
  announced,
  atStep,
  choiceRefusal,
  chosenTrigger,
  forgeRefusal,
  forgeRelic,
  grantItems,
  lineRefusal,
  makeChoice,
  NO_PROGRESS,
  type Progress,
  questFacts,
  quotaAllows,
  quotaOf,
  quotaPeriod,
  reached,
  readProgress,
  rollPasses,
  startChance,
  triggerHit,
  youngAccount,
} from "../src/engine/quest";
import { serverDay } from "../src/engine/arena";
import type { ItemQty, Quest, QuestBook, QuestCost, QuestGain, QuestStep, Wanderer } from "../src/schema/quest";
import type { GameData } from "../src/schema";
import { appearsNow, greetingOf, makeTrade, tradeRefusal, wandererHits } from "../src/engine/wanderer";
import type { RelicTier } from "../src/schema/relic";
import { authed, clientState, type Deps, fail, json, type Loaded, readJson, seedFrom } from "./api";
import { announce } from "./feed";
import { checkRev, retry, runAt, runOfLoaded, runWrites, TRIES } from "./market";
import { guard, type MarketDb, type Sql, sql } from "./marketDb";
import { serverQuests } from "./questData";

export const questBook = (deps: Deps): QuestBook => deps.quests ?? serverQuests;

// ---------------------------------------------------------------------------
// What the client sees

/** A line this account has begun, as GET /api/quest shows it. Never its triggers, later steps or results. */
export interface QuestView {
  quest: string;
  kind: Quest["kind"];
  title: string;
  status: "active" | "done";
  /** The step waiting for a choice (active only). */
  step: QuestStepView | null;
  /** How it ended (done only): good | good_full (the quota was full: fragments) | consolation. */
  ending: string | null;
}

export interface QuestStepView {
  n: number;
  /** The scene; for a riddle's step not yet found, its verse. */
  text: string;
  /** A riddle's verse (null for other lines). */
  riddle: string | null;
  /** A riddle's step: whether the player stands at its answer now. Other lines: true. */
  found: boolean;
  /** Where and when it is done. A riddle's step does not tell (ON-07b b2): null. */
  place: string | null;
  city: string | null;
  time: string[] | null;
  /** A riddle's step not yet found has none. */
  choices: { label: string; cost: QuestCost[] }[];
}

interface QuestRow {
  quest: string;
  status: string;
  step: number;
  progress_json: string;
  ending: string | null;
  ver: number;
}

const QUEST_COLUMNS = "quest, status, step, progress_json, ending, ver";

/** A step as the player may see it. A riddle's step tells its verse; the rest only where `state` stands at the answer. */
function stepView(data: GameData, q: Quest, s: QuestStep, state: GameState | null): QuestStepView {
  const hidden = q.kind === "riddle";
  const found = !hidden || (state !== null && atStep(state, s, data));
  return {
    n: s.n,
    text: found ? s.text : (s.riddle ?? ""),
    riddle: hidden ? (s.riddle ?? null) : null,
    found,
    place: hidden ? null : s.place,
    city: hidden ? null : s.city,
    time: hidden ? null : [...s.time],
    choices: found ? s.choices.map((c) => ({ label: c.label, cost: c.cost })) : [],
  };
}

function questView(data: GameData, q: Quest, r: QuestRow, state: GameState | null): QuestView {
  const active = r.status === "active";
  const s = active ? q.steps[Number(r.step) - 1] : undefined;
  return {
    quest: q.id,
    kind: q.kind,
    title: q.title,
    status: active ? "active" : "done",
    step: s ? stepView(data, q, s, state) : null,
    ending: active ? null : r.ending,
  };
}

// ---------------------------------------------------------------------------
// Helpers

function dbOf(deps: Deps): MarketDb {
  const db = deps.store.market?.();
  if (!db) throw fail(503, "quest_unavailable");
  return db;
}

const idParam = z.string().regex(/^[a-z][a-z0-9_]*$/).max(64);

/** A random number in [0, 1) from the server's random bytes. */
function unit(deps: Deps): number {
  return seedFrom(deps) / 4_294_967_296;
}

/** The account's secret seed, drawn and kept the first time it is needed (one row, once per account). */
export async function seedOf(deps: Deps, db: MarketDb, accountId: string): Promise<number> {
  const read = () => db.first<{ seed: number }>(sql("SELECT seed FROM quest_seeds WHERE account_id = ?", accountId));
  const row = await read();
  if (row) return Number(row.seed);
  await db.commit([sql("INSERT OR IGNORE INTO quest_seeds (account_id, seed) VALUES (?, ?)", accountId, seedFrom(deps))]);
  const now = await read();
  if (!now) throw new Error(`no quest seed for ${accountId}`);
  return Number(now.seed);
}

/** ON-09: the world's secret seed, drawn and kept the first time it is needed (one row, once for the world). */
export async function worldSeedOf(deps: Deps, db: MarketDb): Promise<number> {
  const read = () => db.first<{ seed: number }>(sql("SELECT seed FROM world_seed WHERE id = 1"));
  const row = await read();
  if (row) return Number(row.seed);
  await db.commit([sql("INSERT OR IGNORE INTO world_seed (id, seed) VALUES (1, ?)", seedFrom(deps))]);
  const now = await read();
  if (!now) throw new Error("no world seed");
  return Number(now.seed);
}

const RUN_AT_REV ="EXISTS (SELECT 1 FROM runs WHERE account_id = ? AND rev = ?)";

function mailInserts(deps: Deps, accountId: string, at: number, items: readonly ItemQty[]): Sql[] {
  const words = questBook(deps).rules.words;
  return items.map(({ item, qty }) =>
    sql(
      "INSERT INTO mailbox (account_id, at, kind, item, qty, coins, text) VALUES (?, ?, 'item', ?, ?, 0, ?)",
      accountId,
      at,
      item,
      qty,
      fillLine(words.mailed, { item: findItem(deps.data, item)?.name ?? item, qty }),
    ),
  );
}

function cityName(deps: Deps, city: string): string {
  return deps.data.world.cities.find((c) => c.id === city)?.name ?? city;
}

/** Tells the realm a relic was born in a city. News, not money: it never undoes or blocks what was saved. */
async function announceBirth(deps: Deps, tier: RelicTier, city: string): Promise<void> {
  if (!announced(questBook(deps).rules, tier)) return;
  try {
    await announce(deps, { kind: "relic_born", scope: "empire", words: { city: cityName(deps, city) } });
  } catch (err) {
    console.error("quest: announce failed", err);
  }
}

async function accountCreatedAt(db: MarketDb, accountId: string): Promise<number> {
  const r = await db.first<{ created_at: number }>(sql("SELECT created_at FROM accounts WHERE id = ?", accountId));
  return Number(r?.created_at ?? 0);
}

/** The relic's birth row (its serial is the row's id), for the quota and its history. */
function birthInsert(relic: string, owner: string, source: "quest" | "forge", quest: string | null, period: number, young: boolean, now: number, city: string): Sql {
  return sql(
    "INSERT INTO relics (relic, owner, source, quest, period, young, born_at, born_city) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    relic,
    owner,
    source,
    quest,
    period,
    young ? 1 : 0,
    now,
    city,
  );
}

/**
 * The world quota of a relic as it stands: its period, whether the account is
 * young, and what was born of it this period. Every birth counts, from a
 * quest or from the smith (owner's ruling 4).
 */
async function quotaNow(deps: Deps, db: MarketDb, accountId: string, relic: string, now: number): Promise<{ period: number; young: boolean; counted: { total: number; old: number } }> {
  const rules = questBook(deps).rules;
  const period = quotaPeriod(rules, serverDay(now, arenaOf(deps.data)));
  const young = youngAccount(rules, await accountCreatedAt(db, accountId), now);
  const count = await db.first<{ total: number; old: number }>(
    sql("SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN young = 0 THEN 1 ELSE 0 END), 0) AS old FROM relics WHERE relic = ? AND period = ?", relic, period),
  );
  return { period, young, counted: { total: Number(count?.total ?? 0), old: Number(count?.old ?? 0) } };
}

/** The guards that hold one more birth of the relic within its quota when the batch runs (the read above may be stale). */
function quotaGuards(deps: Deps, relic: string, tier: RelicTier, period: number, young: boolean): Sql[] {
  const { quota, reserved } = quotaOf(questBook(deps).rules, tier);
  return [
    guard("(SELECT COUNT(*) FROM relics WHERE relic = ? AND period = ?) < ?", relic, period, quota),
    ...(young ? [] : [guard("(SELECT COUNT(*) FROM relics WHERE relic = ? AND period = ? AND young = 0) < ?", relic, period, quota - reserved)]),
  ];
}

async function lastSerial(db: MarketDb, owner: string, relic: string): Promise<number | null> {
  const r = await db.first<{ serial: number }>(sql("SELECT serial FROM relics WHERE owner = ? AND relic = ? ORDER BY serial DESC LIMIT 1", owner, relic));
  return r ? Number(r.serial) : null;
}

// ---------------------------------------------------------------------------
// Counters: called by /api/act with each step

/**
 * The quest rows a step moves, each conditional on the run still being at
 * `rev` (the step's own batch carries them). [] when the step counts for no
 * line: then nothing is read either, unless some line's trigger could count it.
 */
export async function questCounterPlan(
  deps: Deps,
  accountId: string,
  rev: number,
  before: GameState,
  after: GameState,
  action: Action,
  events: readonly StepEvent[],
): Promise<Sql[]> {
  const db = deps.store.market?.();
  if (!db) return [];
  const book = questBook(deps);
  const facts = questFacts(deps.data, before, after, action, events);
  const hit = (t: Quest["triggers"][number]) => facts.filter((f) => triggerHit(book.rules, t, f));
  const marks = await wandererMarkPlan(deps, db, accountId, rev, facts);
  // Lines the run may start now whose triggers (any of the three) this step could count.
  const open = book.lines.filter((q) => lineRefusal(after, deps.data, q) === null && q.triggers.some((t) => hit(t).length > 0));
  if (open.length === 0) return marks;
  const seed = await seedOf(deps, db, accountId);
  const mine = open.flatMap((q) => {
    const t = q.triggers[chosenTrigger(seed, q)];
    const hits = t ? hit(t) : [];
    return t && hits.length > 0 ? [{ q, t, hits }] : [];
  });
  if (mine.length === 0) return marks;
  const rows = await db.all<QuestRow>(
    sql(`SELECT ${QUEST_COLUMNS} FROM quest_lines WHERE account_id = ? AND quest IN (${mine.map(() => "?").join(", ")})`, accountId, ...mine.map((m) => m.q.id)),
  );
  const now = deps.now();
  const out: Sql[] = [...marks];
  for (const { q, t, hits } of mine) {
    const row = rows.find((r) => r.quest === q.id);
    if (row && row.status !== "counting") continue;
    let p: Progress = row ? readProgress(row.progress_json) : NO_PROGRESS;
    for (const f of hits) p = advance(p, t, f.day);
    let status = "counting";
    let step = 0;
    if (reached(p, t)) {
      p = NO_PROGRESS;
      if (rollPasses(unit(deps), startChance(deps.data, book.rules, q))) {
        status = "active";
        step = 1;
      }
    }
    const started = status === "active" ? now : null;
    const progress = JSON.stringify(p);
    if (!row) {
      out.push(
        sql(
          `INSERT INTO quest_lines (account_id, quest, status, step, progress_json, ending, ver, started_at, updated_at, ended_at)
           SELECT ?, ?, ?, ?, ?, NULL, 1, ?, ?, NULL WHERE ${RUN_AT_REV}
           ON CONFLICT (account_id, quest) DO NOTHING`,
          accountId,
          q.id,
          status,
          step,
          progress,
          started,
          now,
          accountId,
          rev,
        ),
      );
    } else {
      out.push(
        sql(
          `UPDATE quest_lines SET status = ?, step = ?, progress_json = ?, ver = ver + 1, started_at = ?, updated_at = ?
           WHERE account_id = ? AND quest = ? AND ver = ? AND status = 'counting' AND ${RUN_AT_REV}`,
          status,
          step,
          progress,
          started,
          now,
          accountId,
          q.id,
          row.ver,
          accountId,
          rev,
        ),
      );
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// ON-07b b2: wanderers

interface MarkRow {
  mark: string;
  progress_json: string;
  ver: number;
}

const wanderersOf = (deps: Deps): Wanderer[] => questBook(deps).wanderers ?? [];

/**
 * The wanderer_marks rows a step moves: each wanderer condition its facts hit,
 * advanced, conditional on the run still being at `rev` (the step's batch).
 */
async function wandererMarkPlan(deps: Deps, db: MarketDb, accountId: string, rev: number, facts: ReturnType<typeof questFacts>): Promise<Sql[]> {
  const hits = wandererHits(questBook(deps).rules, wanderersOf(deps), facts);
  if (hits.length === 0) return [];
  const rows = await db.all<MarkRow>(
    sql(`SELECT mark, progress_json, ver FROM wanderer_marks WHERE account_id = ? AND mark IN (${hits.map(() => "?").join(", ")})`, accountId, ...hits.map((h) => h.key)),
  );
  const now = deps.now();
  return hits.map(({ key, trigger, hits: list }) => {
    const row = rows.find((r) => r.mark === key);
    let p: Progress = row ? readProgress(row.progress_json) : NO_PROGRESS;
    for (const f of list) p = advance(p, trigger, f.day);
    const progress = JSON.stringify(p);
    if (!row) {
      return sql(
        `INSERT INTO wanderer_marks (account_id, mark, progress_json, ver, updated_at)
         SELECT ?, ?, ?, 1, ? WHERE ${RUN_AT_REV}
         ON CONFLICT (account_id, mark) DO NOTHING`,
        accountId,
        key,
        progress,
        now,
        accountId,
        rev,
      );
    }
    return sql(
      `UPDATE wanderer_marks SET progress_json = ?, ver = ver + 1, updated_at = ? WHERE account_id = ? AND mark = ? AND ver = ? AND ${RUN_AT_REV}`,
      progress,
      now,
      accountId,
      key,
      row.ver,
      accountId,
      rev,
    );
  });
}

/** The wanderers with the player now, decided from the data, the account's marks and its seed. */
async function wanderersPresent(deps: Deps, db: MarketDb, accountId: string, state: GameState): Promise<{ wanderers: Wanderer[]; seed: number }> {
  const all = wanderersOf(deps);
  // Cheap first: the place, city and slot alone rule most of them out with no read.
  const maybe = all.filter((w) => appearsNow(w, state, 0, new Map(), true) >= 0);
  if (maybe.length === 0) return { wanderers: [], seed: 0 };
  const seed = await seedOf(deps, db, accountId);
  // ON-09: the world's seed only when a wanderer here comes on some days only.
  const world = maybe.some((w) => w.dailyChance !== undefined) ? await worldSeedOf(deps, db) : undefined;
  const rows = await db.all<MarkRow>(sql("SELECT mark, progress_json, ver FROM wanderer_marks WHERE account_id = ?", accountId));
  const marks = new Map(rows.map((r) => [r.mark, readProgress(r.progress_json)] as const));
  return { wanderers: maybe.filter((w) => appearsNow(w, state, seed, marks, false, world) >= 0), seed };
}

async function takenOffers(db: MarketDb, accountId: string): Promise<Set<string>> {
  const rows = await db.all<{ wanderer: string; offer: string }>(sql("SELECT wanderer, offer FROM wanderer_trades WHERE account_id = ?", accountId));
  return new Set(rows.map((r) => `${r.wanderer}/${r.offer}`));
}

/** A wanderer as the player sees it: never where else it walks, nor what calls it. */
export interface WandererView {
  id: string;
  title: string;
  look: string;
  greeting: string;
  rumor: string;
  trades: { id: string; label: string; wants: string; cost: QuestCost[]; gain: QuestGain[]; taken: boolean }[];
}

/** GET /api/quest/wanderer: who is with the player now ([] when nobody is). */
async function wanderersHere(request: Request, deps: Deps, db: MarketDb): Promise<Response> {
  const loaded = await authed(request, deps);
  const run = runOfLoaded(loaded);
  const { wanderers, seed } = await wanderersPresent(deps, db, loaded.accountId, run.state);
  const taken = wanderers.length > 0 ? await takenOffers(db, loaded.accountId) : new Set<string>();
  const views: WandererView[] = wanderers.map((w) => ({
    id: w.id,
    title: w.title,
    look: w.look,
    greeting: greetingOf(w, seed, run.state.day),
    rumor: w.rumor,
    trades: w.trades.map((t) => ({ id: t.id, label: t.label, wants: t.wants, cost: t.cost, gain: t.gain, taken: taken.has(`${w.id}/${t.id}`) })),
  }));
  return json(200, { ok: true, code: "ok", wanderers: views });
}

const tradeBody = z.object({ wanderer: idParam, offer: idParam, rev: z.int().nonnegative() });

/** POST /api/quest/trade: one offer of a wanderer who is here, once per account. */
async function trade(request: Request, deps: Deps, db: MarketDb): Promise<Response> {
  let loaded = await authed(request, deps);
  const body = tradeBody.safeParse(await readJson(request));
  if (!body.success) throw fail(400, "bad_request");
  const { wanderer: wandererId, offer, rev } = body.data;
  checkRev(loaded, rev);
  const rules = questBook(deps).rules;
  for (let i = 0; i < TRIES; i++) {
    if (i > 0) loaded = await retry(deps, loaded, rev);
    const run = runOfLoaded(loaded);
    const now = deps.now();
    const { wanderers } = await wanderersPresent(deps, db, loaded.accountId, run.state);
    // Nobody of that name here answers exactly like nobody of that name at all.
    const w = wanderers.find((x) => x.id === wandererId);
    if (!w) throw fail(404, "nobody_here");
    const t = w.trades.find((x) => x.id === offer);
    if (!t) throw fail(404, "no_such_offer");
    const taken = (await takenOffers(db, loaded.accountId)).has(`${w.id}/${t.id}`);
    const no = tradeRefusal(run.state, deps.data, rules, t, taken);
    if (no) throw fail(409, no.code, { reason: no });
    const made = makeTrade(run.state, deps.data, t);
    const statements: Sql[] = [
      runAt(loaded.accountId, run.rev),
      guard("NOT EXISTS (SELECT 1 FROM wanderer_trades WHERE account_id = ? AND wanderer = ? AND offer = ?)", loaded.accountId, w.id, t.id),
      sql("INSERT INTO wanderer_trades (account_id, wanderer, offer, at) VALUES (?, ?, ?, ?)", loaded.accountId, w.id, t.id, now),
      ...runWrites(loaded.accountId, run.rev, made.state, now),
      ...mailInserts(deps, loaded.accountId, now, made.mail),
    ];
    if (await db.commit(statements)) {
      return json(200, { ok: true, code: "traded", wanderer: w.id, offer: t.id, line: t.line, gain: t.gain, mailed: made.mail, rev: run.rev + 1, state: clientState(made.state) });
    }
  }
  throw fail(409, "busy");
}

// ---------------------------------------------------------------------------
// GET /api/quest

async function list(request: Request, deps: Deps, db: MarketDb): Promise<Response> {
  const loaded = await authed(request, deps);
  const book = questBook(deps);
  const rows = await db.all<QuestRow>(
    sql(`SELECT ${QUEST_COLUMNS} FROM quest_lines WHERE account_id = ? AND status IN ('active', 'done') ORDER BY quest`, loaded.accountId),
  );
  const quests = rows.flatMap((r) => {
    const q = book.lines.find((x) => x.id === r.quest);
    return q ? [questView(deps.data, q, r, loaded.run?.state ?? null)] : [];
  });
  return json(200, { ok: true, code: "ok", quests });
}

// ---------------------------------------------------------------------------
// POST /api/quest/choose

const chooseBody = z.object({ quest: idParam, step: z.int().positive(), choice: z.int().nonnegative().max(16), rev: z.int().nonnegative() });

/** What a good or consolation ending gives, planned against the run after the choice. */
interface EndingPlan {
  kind: "good" | "good_full" | "consolation";
  state: GameState;
  items: ItemQty[];
  mail: ItemQty[];
  /** The relic born, its tier, and the quota guards that must hold for it. */
  relic: { id: string; tier: RelicTier } | null;
  statements: Sql[];
}

async function endingPlan(deps: Deps, db: MarketDb, loaded: Loaded, q: Quest, end: "end_good" | "end_consolation", state: GameState, now: number): Promise<EndingPlan> {
  const book = questBook(deps);
  const rules = book.rules;
  if (end === "end_consolation") {
    const g = grantItems(state, deps.data, q.consolation.items);
    return { kind: "consolation", state: g.state, items: q.consolation.items, mail: g.mail, relic: null, statements: [] };
  }
  const extra = q.reward.items ?? [];
  const relic = q.reward.relic === undefined ? undefined : findRelic(deps.data, q.reward.relic);
  if (!relic) {
    const g = grantItems(state, deps.data, extra);
    return { kind: "good", state: g.state, items: extra, mail: g.mail, relic: null, statements: [] };
  }
  const { period, young, counted } = await quotaNow(deps, db, loaded.accountId, relic.id, now);
  if (!quotaAllows(rules, relic.tier, counted, young)) {
    const items = [{ item: rules.fragmentItem, qty: rules.tiers[relic.tier].fullFragments }, ...extra];
    const g = grantItems(state, deps.data, items);
    return { kind: "good_full", state: g.state, items, mail: g.mail, relic: null, statements: [] };
  }
  const items = [{ item: relic.id, qty: 1 }, ...extra];
  const g = grantItems(state, deps.data, items);
  const statements = [...quotaGuards(deps, relic.id, relic.tier, period, young), birthInsert(relic.id, loaded.accountId, "quest", q.id, period, young, now, state.cityNow)];
  return { kind: "good", state: g.state, items, mail: g.mail, relic: { id: relic.id, tier: relic.tier }, statements };
}

async function choose(request: Request, deps: Deps, db: MarketDb): Promise<Response> {
  let loaded = await authed(request, deps);
  const body = chooseBody.safeParse(await readJson(request));
  if (!body.success) throw fail(400, "bad_request");
  const { quest, step, choice, rev } = body.data;
  checkRev(loaded, rev);
  const book = questBook(deps);
  for (let i = 0; i < TRIES; i++) {
    if (i > 0) loaded = await retry(deps, loaded, rev);
    const run = runOfLoaded(loaded);
    const now = deps.now();
    const row = await db.first<QuestRow>(sql(`SELECT ${QUEST_COLUMNS} FROM quest_lines WHERE account_id = ? AND quest = ?`, loaded.accountId, quest));
    const q = book.lines.find((x) => x.id === quest);
    // A line not begun answers exactly like one that does not exist.
    if (!row || row.status !== "active" || !q) throw fail(404, "no_such_quest");
    if (Number(row.step) !== step) throw fail(409, "wrong_step", { step: Number(row.step) });
    const s = q.steps[step - 1];
    if (!s) throw fail(404, "no_such_quest");
    const no = choiceRefusal(run.state, deps.data, q, s, choice);
    // A riddle away from its answer: nothing happens, and nothing says which part is wrong.
    if (no?.code === "nothing_here") throw fail(409, "nothing_here");
    if (no) throw fail(409, no.code, { reason: no });
    const made = makeChoice(run.state, deps.data, s, choice);
    const next = made.choice.next;
    const statements: Sql[] = [
      runAt(loaded.accountId, run.rev),
      guard("EXISTS (SELECT 1 FROM quest_lines WHERE account_id = ? AND quest = ? AND ver = ? AND status = 'active' AND step = ?)", loaded.accountId, quest, row.ver, step),
    ];
    let state = made.state;
    let mail = made.mail;
    let ending: EndingPlan | null = null;
    if (typeof next === "number") {
      statements.push(
        sql("UPDATE quest_lines SET step = ?, ver = ver + 1, updated_at = ? WHERE account_id = ? AND quest = ?", next, now, loaded.accountId, quest),
      );
    } else {
      ending = await endingPlan(deps, db, loaded, q, next, state, now);
      state = ending.state;
      mail = [...mail, ...ending.mail];
      statements.push(
        ...ending.statements,
        sql(
          "UPDATE quest_lines SET status = 'done', step = 0, ending = ?, ver = ver + 1, updated_at = ?, ended_at = ? WHERE account_id = ? AND quest = ?",
          ending.kind,
          now,
          now,
          loaded.accountId,
          quest,
        ),
      );
    }
    statements.push(...runWrites(loaded.accountId, run.rev, state, now), ...mailInserts(deps, loaded.accountId, now, mail));
    if (await db.commit(statements)) {
      const born = ending?.relic ?? null;
      if (born) await announceBirth(deps, born.tier, state.cityNow);
      const nextStep = typeof next === "number" ? q.steps[next - 1] : undefined;
      return json(200, {
        ok: true,
        code: "chosen",
        result: made.choice.result,
        quest: nextStep ? questView(deps.data, q, { ...row, step: nextStep.n }, state) : null,
        ending: ending ? { kind: ending.kind, text: ending.kind === "consolation" ? q.endings.consolation : q.endings.good } : null,
        reward: ending
          ? { items: ending.items, relic: born?.id ?? null, serial: born ? await lastSerial(db, loaded.accountId, born.id) : null }
          : null,
        mailed: mail,
        rev: run.rev + 1,
        state: clientState(state),
      });
    }
  }
  throw fail(409, "busy");
}

// ---------------------------------------------------------------------------
// POST /api/quest/forge

const forgeBody = z.object({ relic: idParam, rev: z.int().nonnegative() });

async function forge(request: Request, deps: Deps, db: MarketDb): Promise<Response> {
  let loaded = await authed(request, deps);
  const body = forgeBody.safeParse(await readJson(request));
  if (!body.success) throw fail(400, "bad_request");
  const { relic: relicId, rev } = body.data;
  checkRev(loaded, rev);
  const rules = questBook(deps).rules;
  for (let i = 0; i < TRIES; i++) {
    if (i > 0) loaded = await retry(deps, loaded, rev);
    const run = runOfLoaded(loaded);
    const now = deps.now();
    const relic = findRelic(deps.data, relicId);
    const quota = relic ? await quotaNow(deps, db, loaded.accountId, relicId, now) : null;
    const no = forgeRefusal(run.state, deps.data, rules, relicId, quota ? { count: quota.counted, young: quota.young } : undefined);
    if (no) throw fail(409, no.code, { reason: no });
    if (!relic || !quota) throw fail(409, "not_forgeable");
    const { period, young } = quota;
    const made = forgeRelic(run.state, deps.data, rules, relicId);
    // One batch: the run at its rev, the quota still open, the cost paid, the relic born.
    const statements = [
      runAt(loaded.accountId, run.rev),
      ...quotaGuards(deps, relicId, relic.tier, period, young),
      ...runWrites(loaded.accountId, run.rev, made.state, now),
      birthInsert(relicId, loaded.accountId, "forge", null, period, young, now, run.state.cityNow),
      ...mailInserts(deps, loaded.accountId, now, made.mail),
    ];
    if (await db.commit(statements)) {
      await announceBirth(deps, relic.tier, run.state.cityNow);
      return json(200, {
        ok: true,
        code: "forged",
        relic: relicId,
        serial: await lastSerial(db, loaded.accountId, relicId),
        mailed: made.mail,
        rev: run.rev + 1,
        state: clientState(made.state),
      });
    }
  }
  throw fail(409, "busy");
}

// ---------------------------------------------------------------------------
// The route

type Handler = (request: Request, deps: Deps, db: MarketDb) => Promise<Response>;

const ROUTES: Record<string, { GET?: Handler; POST?: Handler }> = {
  "/api/quest": { GET: list },
  "/api/quest/choose": { POST: choose },
  "/api/quest/forge": { POST: forge },
  "/api/quest/wanderer": { GET: wanderersHere },
  "/api/quest/trade": { POST: trade },
};

/** Every quest request (api.ts route "quest"). */
export async function questRoute(request: Request, deps: Deps): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  const route = ROUTES[path];
  if (!route) throw fail(404, "not_found");
  const handler = request.method === "GET" ? route.GET : request.method === "POST" ? route.POST : undefined;
  if (!handler) throw fail(405, "method_not_allowed");
  return handler(request, deps, dbOf(deps));
}
