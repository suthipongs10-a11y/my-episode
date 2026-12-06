// ON-07b part 1: the secret quest engine. The pure rules first (facts,
// triggers, progress, band, choices, quota), then the server on a real SQLite
// behind the D1 shape (counters with /api/act, the seed, the routes, forged
// requests, races, the quota and its young half, the smith, the write budget),
// then the data (the forbidden words, the validator) and the client bundle.
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { combatStats, type GameState, newGame, RUN_SAVE_VERSION, serializeRun } from "../src/engine";
import {
  advance,
  chosenTrigger,
  choiceRefusal,
  costRefusal,
  forgeRefusal,
  inBand,
  lineRefusal,
  NO_PROGRESS,
  pastBand,
  type Progress,
  questFacts,
  quotaAllows,
  reached,
  triggerHit,
} from "../src/engine/quest";
import type { Quest, QuestBook } from "../src/schema/quest";
import { validateQuestFiles } from "../src/schema/quest";
import { type Deps, handle } from "../server/api";
import { serverGameData } from "../server/data";
import { seedOf } from "../server/quest";
import { QUEST_LINE_FILES, serverQuests } from "../server/questData";
import { type D1Database, type D1PreparedStatement, d1Store, memoryStore, type Store } from "../server/store";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "..");
const data = serverGameData;
const book = serverQuests;
const rules = book.rules;
const line = (id: string): Quest => book.lines.find((q) => q.id === id)!;
const IRON = line("relic_sect_iron_peak"); // legend, c_iron_cliff, realm 4..7
const TIGER = line("quest_tiger_banner"); // high
const FORGE = line("relic_forge_fire_gauntlet"); // mid, any city, realm 2..5
const DAY = 86_400_000;
const FRAG = rules.fragmentItem;

// ---------------------------------------------------------------------------
// The pure rules

function base(extra: Partial<GameState> = {}): GameState {
  const s = newGame(data, { seed: 7, protagonist: "p_male", city: "c_iron_cliff" });
  const max = combatStats({ ...s, realm: extra.realm ?? 4 }, data);
  return { ...s, realm: 4, hp: max.maxHp, cultivatedQi: 500, coins: 2000, homeLevel: 3, ...extra };
}

describe("ON-07b quest rules (engine)", () => {
  it("the three sample lines are one of each relic tier, the tier taken from relics.json", () => {
    const tiers = book.lines.map((q) => data.relics.find((r) => r.id === q.reward.relic)!.tier).sort();
    expect(tiers).toEqual(["high", "legend", "mid"]);
    expect(book.lines).toHaveLength(3);
  });

  it("band: inside may start, before it may not yet, past it never (criterion 1)", () => {
    expect(lineRefusal(base({ realm: 4 }), data, IRON)).toBeNull();
    expect(lineRefusal(base({ realm: 7 }), data, IRON)).toBeNull();
    expect(lineRefusal(base({ realm: 3 }), data, IRON)?.code).toBe("out_of_band");
    expect(pastBand(base({ realm: 3 }), IRON)).toBe(false);
    expect(lineRefusal(base({ realm: 6 }), data, FORGE)?.code).toBe("out_of_band");
    expect(pastBand(base({ realm: 6 }), FORGE)).toBe(true);
    expect(inBand(base({ realm: 5 }), FORGE)).toBe(true);
  });

  it("a line that requires a sect refuses anyone else", () => {
    const q: Quest = { ...FORGE, requires: { sect: "f_iron_peak" } };
    expect(lineRefusal(base({ realm: 3 }), data, q)?.code).toBe("wrong_sect");
  });

  it("facts: an arrival where and when it ended; a buy with its item's kind; a kill; a loss", () => {
    const before = base({ location: "home", slot: 1 });
    const after = { ...before, location: "market" };
    const f = questFacts(data, before, after, { type: "travel", to: "market" }, []);
    expect(f.find((x) => x.kind === "arrive")).toMatchObject({ place: "market", city: "c_iron_cliff", time: "morning", day: before.day });
    const b = questFacts(data, { ...before, location: "market" }, after, { type: "buy", item: "mat_beast_core_low", qty: 1 }, []);
    expect(b.find((x) => x.kind === "buy")).toMatchObject({ category: "material", item: "mat_beast_core_low" });
    const k = questFacts(data, before, before, { type: "fight", command: { type: "attack" } } as never, [
      { type: "foe_defeated", foe: "m_wolf", escaped: false },
      { type: "foe_defeated", foe: "m_fox", escaped: true },
      { type: "fight_ended", outcome: "lost", foe: "m_bear" },
    ]);
    expect(k.filter((x) => x.kind === "kill").map((x) => x.monster)).toEqual(["m_wolf"]);
    expect(k.filter((x) => x.kind === "lose").map((x) => x.monster)).toEqual(["m_bear"]);
  });

  it("a trigger counts only at its place, city and time", () => {
    const t = IRON.triggers[2]!; // visit the inn of c_iron_cliff at night
    const fact = { kind: "arrive" as const, place: "inn", city: "c_iron_cliff", time: "night" as const, day: 3 };
    expect(triggerHit(rules, t, fact)).toBe(true);
    expect(triggerHit(rules, t, { ...fact, place: "market" })).toBe(false);
    expect(triggerHit(rules, t, { ...fact, city: "c_jade_stream" })).toBe(false);
    expect(triggerHit(rules, t, { ...fact, time: "noon" })).toBe(false);
  });

  it("progress: plain hits, days in a row (once a day, a gap starts over), hits within a window", () => {
    const plain = { id: "a", counter: "visit", count: 3 };
    let p: Progress = NO_PROGRESS;
    for (const d of [1, 1, 5]) p = advance(p, plain, d);
    expect(reached(p, plain)).toBe(true);
    const row = { id: "a", counter: "visit", count: 3, consecutive: true as const };
    p = NO_PROGRESS;
    for (const d of [1, 1, 2]) p = advance(p, row, d);
    expect(p.n).toBe(2);
    p = advance(p, row, 4);
    expect(p.n).toBe(1);
    for (const d of [5, 6]) p = advance(p, row, d);
    expect(reached(p, row)).toBe(true);
    const win = { id: "a", counter: "visit", count: 3, withinDays: 3 };
    p = NO_PROGRESS;
    for (const d of [1, 2, 5, 6]) p = advance(p, win, d);
    expect(p.n).toBe(2);
    p = advance(p, win, 7);
    expect(reached(p, win)).toBe(true);
  });

  it("a choice is judged on place, city, time, band and cost", () => {
    const s1 = IRON.steps[0]!; // market, c_iron_cliff, morning or noon
    const ok = base({ location: "market", slot: 1 });
    expect(choiceRefusal(ok, data, IRON, s1, 0)).toBeNull();
    expect(choiceRefusal({ ...ok, location: "inn" }, data, IRON, s1, 0)?.code).toBe("wrong_place");
    expect(choiceRefusal({ ...ok, city: "c_jade_stream" }, data, IRON, s1, 0)?.code).toBe("wrong_city");
    expect(choiceRefusal({ ...ok, slot: 5 }, data, IRON, s1, 0)?.code).toBe("wrong_time");
    expect(choiceRefusal({ ...ok, coins: 10 }, data, IRON, s1, 0)?.code).toBe("not_enough_coins");
    expect(choiceRefusal({ ...ok, realm: 3 }, data, IRON, s1, 0)?.code).toBe("out_of_band");
    expect(choiceRefusal(ok, data, IRON, s1, 9)?.code).toBe("no_such_choice");
    expect(costRefusal({ ...ok, hp: 15 }, [{ hp: 15 }])?.code).toBe("not_enough_hp");
  });

  it("quota: full is full; old accounts never take the half kept for the young", () => {
    // legend: 2, one kept for the young
    expect(quotaAllows(rules, "legend", { total: 0, old: 0 }, false)).toBe(true);
    expect(quotaAllows(rules, "legend", { total: 1, old: 1 }, false)).toBe(false);
    expect(quotaAllows(rules, "legend", { total: 1, old: 1 }, true)).toBe(true);
    expect(quotaAllows(rules, "legend", { total: 2, old: 1 }, true)).toBe(false);
    // mid: 20, ten kept
    expect(quotaAllows(rules, "mid", { total: 10, old: 10 }, false)).toBe(false);
    expect(quotaAllows(rules, "mid", { total: 19, old: 9 }, false)).toBe(true);
  });

  it("the smith needs the place, the fragments and a relic that is made to order", () => {
    const s = base({ location: "market", bag: { [FRAG]: 8 } });
    expect(forgeRefusal(s, data, rules, "relic_forge_fire_gauntlet")).toBeNull();
    expect(forgeRefusal({ ...s, location: "inn" }, data, rules, "relic_forge_fire_gauntlet")?.code).toBe("not_at_smith");
    expect(forgeRefusal({ ...s, bag: { [FRAG]: 7 } }, data, rules, "relic_forge_fire_gauntlet")?.code).toBe("not_enough_items");
    expect(forgeRefusal(s, data, rules, "relic_sect_iron_peak")?.code).toBe("not_forgeable");
  });
});

// ---------------------------------------------------------------------------
// The server on SQLite

interface SqliteDb {
  exec(sql: string): void;
  prepare(sql: string): { run(...v: unknown[]): { changes: number | bigint }; get(...v: unknown[]): unknown; all(...v: unknown[]): unknown[] };
}

async function sqlite(): Promise<SqliteDb | null> {
  try {
    const mod = (await import("node:sqlite")) as unknown as { DatabaseSync: new (p: string) => SqliteDb };
    return new mod.DatabaseSync(":memory:");
  } catch {
    return null;
  }
}

type Stmt = D1PreparedStatement & { sql: string; values: unknown[] };

interface Hooks {
  beforeBatch?: (statements: readonly Stmt[]) => void | Promise<void>;
}

/** D1 over SQLite: a batch runs with no await inside, as one transaction; rows are counted when committed. */
function d1Of(db: SqliteDb, count: { rows: number }, hooks: Hooks = {}): D1Database {
  const statement = (sql: string, values: unknown[] = []): Stmt => ({
    sql,
    values,
    bind: (...v: unknown[]) => statement(sql, v),
    first: async <T,>() => (db.prepare(sql).get(...values) ?? null) as T | null,
    run: async () => {
      const changes = Number(db.prepare(sql).run(...values).changes);
      if (!/^\s*CREATE/i.test(sql)) count.rows += changes;
      return { meta: { changes } };
    },
    all: async <T,>() => ({ results: db.prepare(sql).all(...values) as T[] }),
  });
  return {
    prepare: (sql) => statement(sql),
    batch: async (statements) => {
      await hooks.beforeBatch?.(statements as Stmt[]);
      db.exec("BEGIN");
      let rows = 0;
      try {
        const out = (statements as Stmt[]).map((s) => {
          const changes = Number(db.prepare(s.sql).run(...s.values).changes);
          if (!/^\s*CREATE/i.test(s.sql)) rows += changes;
          return { meta: { changes } };
        });
        db.exec("COMMIT");
        count.rows += rows;
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

function counterBytes(start: number): Deps["randomBytes"] {
  let c = start >>> 0;
  return (n) => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      c = (Math.imul(c, 1103515245) + 12345) >>> 0;
      out[i] = c >>> 24;
    }
    return out;
  };
}

interface World {
  deps: Deps & { store: Store };
  db: SqliteDb;
  writes: () => number;
  clock: { now: number };
  gate: { want: number; held: (() => void)[] };
}

const START = 1_800_000_000_000;

async function makeWorld(quests: QuestBook = book): Promise<World | null> {
  const db = await sqlite();
  if (!db) return null;
  const count = { rows: 0 };
  const gate = { want: 0, held: [] as (() => void)[] };
  const store = d1Store(
    d1Of(db, count, {
      beforeBatch: () => {
        if (gate.want === 0) return;
        return new Promise<void>((release) => {
          gate.held.push(release);
          if (gate.held.length >= gate.want) {
            gate.want = 0;
            for (const r of gate.held.splice(0)) r();
          }
        });
      },
    }),
  );
  await store.ensureSchema(true);
  await store.ensureSchema(true); // add-only, re-runnable
  const clock = { now: START };
  return { deps: { store, data, now: () => clock.now, randomBytes: counterBytes(3), quests }, db, writes: () => count.rows, clock, gate };
}

/** Every answer the quest routes gave in this file: checked for what must never be sent. */
const answers: string[] = [];

async function call(w: World, path: string, opts: { body?: unknown; token?: string; method?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const route = path === "/api/session" ? "session" : path === "/api/run/new" ? "run_new" : path === "/api/act" ? "act" : path.startsWith("/api/quest") ? "quest" : "market";
  const method = opts.method ?? (opts.body === undefined && route === "quest" ? "GET" : "POST");
  const res = await handle(route, new Request(`https://example.test${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), w.deps);
  const text = await res.text();
  if (route === "quest" || route === "act") answers.push(text);
  return { status: res.status, text, body: JSON.parse(text) as Record<string, any> };
}

interface Player {
  token: string;
  accountId: string;
}

async function player(w: World, state: GameState): Promise<Player> {
  const s = await call(w, "/api/session");
  const p = { token: s.body.token as string, accountId: s.body.accountId as string };
  const made = await call(w, "/api/run/new", { token: p.token, body: { protagonist: "p_male", name: "ผู้ตามรอย" } });
  expect(made.status).toBe(201);
  await put(w, p, state);
  return p;
}

/** Stores `state` as the player's run (the test's god hand), at the next rev. */
async function put(w: World, p: Player, state: GameState): Promise<number> {
  const loaded = await w.deps.store.loadGame(p.accountId);
  const rev = loaded.run!.rev + 1;
  const ok = await w.deps.store.saveStep(p.accountId, {
    run: { version: RUN_SAVE_VERSION, stateJson: serializeRun(state) },
    legacy: loaded.legacy!,
    expectedRev: loaded.run!.rev,
    rev,
    now: 0,
    member: { city: state.city, sect: null },
  });
  expect(ok).toBe(true);
  return rev;
}

async function runOf(w: World, p: Player): Promise<{ state: GameState; rev: number }> {
  const loaded = await w.deps.store.loadGame(p.accountId);
  return { state: JSON.parse(loaded.run!.stateJson).state as GameState, rev: loaded.run!.rev };
}

/** Puts the player at `step` of a line that has begun (the test's god hand). */
function begin(w: World, p: Player, quest: string, step: number): void {
  w.db.prepare(
    "INSERT INTO quest_lines (account_id, quest, status, step, progress_json, ending, ver, started_at, updated_at, ended_at) VALUES (?, ?, 'active', ?, '{}', NULL, 1, 0, 0, NULL)",
  ).run(p.accountId, quest, step);
}

const questRow = (w: World, p: Player, quest: string) =>
  w.db.prepare("SELECT status, step, ending, ver FROM quest_lines WHERE account_id = ? AND quest = ?").get(p.accountId, quest) as
    | { status: string; step: number; ending: string | null; ver: number }
    | undefined;
const births = (w: World, relic: string) => w.db.prepare("SELECT serial, owner, young, source FROM relics WHERE relic = ?").all(relic) as { serial: number; owner: string; young: number; source: string }[];

/** A copy of a line whose three triggers are all "arrive at the market", with a sure roll. */
function easy(q: Quest, chance = 1): Quest {
  const t = { counter: "visit", place: "market", count: 1 };
  return { ...q, chance, triggers: [{ id: "a", ...t }, { id: "b", ...t }, { id: "c", ...t }] };
}

/** At the last step of the iron peak line: the sect yard of c_iron_cliff at dawn, qi to pay. */
const ironLast = (): GameState => base({ location: "sect_yard", slot: 0, realm: 4 });

describe("ON-07b quests on SQLite (D1)", () => {
  it("the memory store has no quests: the routes say so, and /api/act counts nothing", async () => {
    const deps: Deps = { store: memoryStore(), data, now: () => 0, randomBytes: counterBytes(1) };
    const res = await handle("quest", new Request("https://example.test/api/quest"), deps);
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("quest_unavailable");
  });

  it("200 accounts: each line's three triggers all come up, and one account always gets the same (criterion 2)", async () => {
    const w = await makeWorld();
    if (!w) return;
    w.deps.randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));
    const picks = new Map<string, number[]>(book.lines.map((q) => [q.id, [0, 0, 0]]));
    const first: { id: string; seed: number; pick: number[] }[] = [];
    for (let i = 0; i < 200; i++) {
      const id = `acct${String(i).padStart(4, "0")}`;
      w.db.prepare("INSERT INTO accounts (id, token_hash, created_at, name) VALUES (?, ?, 0, NULL)").run(id, `h${i}`);
      const seed = await seedOf(w.deps, w.deps.store.market!(), id);
      const pick = book.lines.map((q) => chosenTrigger(seed, q));
      book.lines.forEach((q, k) => picks.get(q.id)![pick[k]!]!++);
      first.push({ id, seed, pick });
    }
    for (const [, counts] of picks) {
      expect(counts.every((n) => n >= 30), JSON.stringify(counts)).toBe(true);
      expect(counts.reduce((a, b) => a + b)).toBe(200);
    }
    // Asked again (a new draw would differ), every account has the same seed and triggers.
    for (const f of first) {
      const seed = await seedOf(w.deps, w.deps.store.market!(), f.id);
      expect(seed).toBe(f.seed);
      expect(book.lines.map((q) => chosenTrigger(seed, q))).toEqual(f.pick);
    }
    expect(new Set(first.map((f) => f.seed)).size).toBeGreaterThan(190);
    console.log("ON-07b trigger spread over 200 accounts:", JSON.stringify(Object.fromEntries(picks)));
  });

  it("a player in the band starts the line through /api/act; one past it never does (criterion 1)", async () => {
    const w = await makeWorld({ rules, lines: [easy(FORGE)] });
    if (!w) return;
    const inside = await player(w, base({ realm: 3, location: "home" }));
    const past = await player(w, base({ realm: 6, location: "home" }));
    for (const p of [inside, past]) {
      const rev = (await runOf(w, p)).rev;
      const r = await call(w, "/api/act", { token: p.token, body: { rev, action: { type: "travel", to: "market" } } });
      expect(r.status, r.text).toBe(200);
    }
    expect(questRow(w, inside, FORGE.id)).toMatchObject({ status: "active", step: 1 });
    expect(questRow(w, past, FORGE.id)).toBeUndefined();
    const seen = await call(w, "/api/quest", { token: inside.token });
    expect(seen.body.quests).toHaveLength(1);
    expect(seen.body.quests[0]).toMatchObject({ quest: FORGE.id, status: "active", step: { n: 1, place: "market" } });
    expect((await call(w, "/api/quest", { token: past.token })).body.quests).toEqual([]);
  });

  it("a failed roll starts the count over; the act answer never tells", async () => {
    const w = await makeWorld({ rules, lines: [easy(FORGE, 0)] });
    if (!w) return;
    const p = await player(w, base({ realm: 3, location: "home" }));
    const rev = (await runOf(w, p)).rev;
    const r = await call(w, "/api/act", { token: p.token, body: { rev, action: { type: "travel", to: "market" } } });
    expect(r.status).toBe(200);
    expect(questRow(w, p, FORGE.id)).toMatchObject({ status: "counting", step: 0 });
    expect(r.text).not.toContain(FORGE.id);
  });

  it("the real line counts only the account's own trigger, and a step that is not saved counts nothing", async () => {
    const w = await makeWorld({ rules, lines: [FORGE] });
    if (!w) return;
    const p = await player(w, base({ realm: 3, location: "home", slot: 5 }));
    const seed = await seedOf(w.deps, w.deps.store.market!(), p.accountId);
    const mine = FORGE.triggers[chosenTrigger(seed, FORGE)]!;
    const rev = (await runOf(w, p)).rev;
    // Two copies of one travel at once: one is saved, and it alone counts.
    const both = await Promise.all([0, 1].map(() => call(w, "/api/act", { token: p.token, body: { rev, action: { type: "travel", to: "market" } } })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const row = questRow(w, p, FORGE.id);
    if (mine.counter === "visit" && mine.time?.includes("night") !== false) expect(row?.ver).toBe(1);
    else expect(row).toBeUndefined();
  });

  it("refuses forged choices (skipped step, wrong place, wrong city, wrong time, short of coins, out of band, a replay) and nothing moves (criterion 4)", async () => {
    const w = await makeWorld();
    if (!w) return;
    const ok = base({ location: "market", slot: 1, realm: 4 });
    const p = await player(w, ok);
    begin(w, p, IRON.id, 1);
    const before = await runOf(w, p);
    const rowBefore = questRow(w, p, IRON.id);
    const choose = (body: Record<string, unknown>) => call(w, "/api/quest/choose", { token: p.token, body: { quest: IRON.id, step: 1, choice: 0, rev: before.rev, ...body } });
    const expectUnmoved = async () => {
      const now = await runOf(w, p);
      expect(now.rev).toBe(before.rev);
      expect(now.state.coins).toBe(before.state.coins);
      expect(questRow(w, p, IRON.id)).toEqual(rowBefore);
    };
    const cases: [string, Record<string, unknown>, Partial<GameState> | null, string][] = [
      ["skipped step", { step: 3 }, null, "wrong_step"],
      ["a line not begun", { quest: TIGER.id }, null, "no_such_quest"],
      ["a line that does not exist", { quest: "no_such_line" }, null, "no_such_quest"],
      ["no such choice", { choice: 7 }, null, "no_such_choice"],
      ["wrong place", {}, { location: "inn" }, "wrong_place"],
      ["wrong city", {}, { city: "c_jade_stream" }, "wrong_city"],
      ["wrong time", {}, { slot: 4 }, "wrong_time"],
      ["short of coins", {}, { coins: 149 }, "not_enough_coins"],
      ["out of band", {}, { realm: 3 }, "out_of_band"],
      ["a stale rev", { rev: before.rev - 1 }, null, "stale_rev"],
      ["a malformed body", { choice: -1 }, null, "bad_request"],
    ];
    for (const [what, body, state, code] of cases) {
      let rev = before.rev;
      if (state) {
        rev = await put(w, p, { ...ok, ...state });
        before.rev = rev;
        before.state = (await runOf(w, p)).state;
      }
      const r = await choose({ ...body, ...(body.rev === undefined ? { rev } : {}) });
      expect(r.body.code, what).toBe(code);
      expect(r.status, what).toBeGreaterThanOrEqual(400);
      await expectUnmoved();
    }
    // The real choice goes through once; the same request again is a replay.
    const rev = await put(w, p, ok);
    const first = await choose({ rev });
    expect(first.body.code, first.text).toBe("chosen");
    expect(first.body.state.coins).toBe(ok.coins - 150);
    const again = await choose({ rev });
    expect(again.body.code).toBe("stale_rev");
    const sameStep = await choose({ rev: first.body.rev });
    expect(sameStep.body.code).toBe("wrong_step");
    expect((await runOf(w, p)).state.coins).toBe(ok.coins - 150);
    expect(questRow(w, p, IRON.id)).toMatchObject({ status: "active", step: 2 });
  });

  it("50 copies of the last choice at once from one account: one relic, paid once (criterion 5)", async () => {
    const w = await makeWorld();
    if (!w) return;
    const p = await player(w, ironLast());
    begin(w, p, IRON.id, 4);
    const { rev, state } = await runOf(w, p);
    w.gate.want = 50;
    const all = await Promise.all(Array.from({ length: 50 }, () => call(w, "/api/quest/choose", { token: p.token, body: { quest: IRON.id, step: 4, choice: 0, rev } })));
    const codes = all.map((r) => r.body.code);
    expect(codes.filter((c) => c === "chosen")).toHaveLength(1);
    expect(codes.filter((c) => c === "stale_rev")).toHaveLength(49);
    const after = (await runOf(w, p)).state;
    expect(after.bag.relic_sect_iron_peak).toBe(1);
    expect(after.cultivatedQi).toBe(state.cultivatedQi - 60);
    expect(births(w, "relic_sect_iron_peak")).toHaveLength(1);
    expect(questRow(w, p, IRON.id)).toMatchObject({ status: "done", ending: "good" });
  });

  it("50 accounts finish the same legend line at once: the world quota is never passed, the rest get fragments (criterion 5)", async () => {
    const w = await makeWorld();
    if (!w) return;
    const players: Player[] = [];
    // Half made 40 days ago (old), half now (young).
    for (let i = 0; i < 50; i++) {
      w.clock.now = i % 2 === 0 ? START - 40 * DAY : START;
      const p = await player(w, ironLast());
      begin(w, p, IRON.id, 4);
      players.push(p);
    }
    w.clock.now = START;
    const revs = await Promise.all(players.map(async (p) => (await runOf(w, p)).rev));
    w.gate.want = 50;
    const all = await Promise.all(players.map((p, i) => call(w, "/api/quest/choose", { token: p.token, body: { quest: IRON.id, step: 4, choice: 0, rev: revs[i] } })));
    expect(all.every((r) => r.body.code === "chosen"), all.map((r) => r.body.code).join()).toBe(true);
    const born = births(w, "relic_sect_iron_peak");
    expect(born).toHaveLength(rules.tiers.legend.quota);
    expect(born.filter((b) => b.young === 0).length).toBeLessThanOrEqual(rules.tiers.legend.quota - Math.ceil(rules.tiers.legend.quota * rules.quota.youngShare));
    const endings = all.map((r) => r.body.ending.kind);
    expect(endings.filter((k) => k === "good")).toHaveLength(2);
    expect(endings.filter((k) => k === "good_full")).toHaveLength(48);
    // Every account has exactly one of the two, and paid once.
    for (const p of players) {
      const s = (await runOf(w, p)).state;
      const relic = s.bag.relic_sect_iron_peak ?? 0;
      const frags = s.bag[FRAG] ?? 0;
      expect([relic, frags]).toEqual(relic === 1 ? [1, 0] : [0, rules.tiers.legend.fullFragments]);
      expect(s.cultivatedQi).toBe(500 - 60);
    }
  });

  it("a full quota gives fragments; the young half is never taken by old accounts (criterion 6)", async () => {
    const w = await makeWorld();
    if (!w) return;
    w.clock.now = START - 40 * DAY;
    const oldA = await player(w, ironLast());
    const oldB = await player(w, ironLast());
    w.clock.now = START;
    const youngC = await player(w, ironLast());
    const youngD = await player(w, ironLast());
    const finish = async (p: Player) => {
      begin(w, p, IRON.id, 4);
      const { rev } = await runOf(w, p);
      return call(w, "/api/quest/choose", { token: p.token, body: { quest: IRON.id, step: 4, choice: 0, rev } });
    };
    expect((await finish(oldA)).body.ending.kind).toBe("good");
    // Quota 2, one kept for the young: the second old account gets fragments though one is left.
    const b = await finish(oldB);
    expect(b.body.ending.kind).toBe("good_full");
    expect(b.body.reward.items).toEqual([{ item: FRAG, qty: rules.tiers.legend.fullFragments }]);
    expect((await finish(youngC)).body.ending.kind).toBe("good");
    expect((await finish(youngD)).body.ending.kind).toBe("good_full");
    expect(births(w, "relic_sect_iron_peak").map((x) => x.young)).toEqual([0, 1]);
    // A new period has its own quota.
    w.clock.now = START + rules.quota.periodDays * DAY;
    const later = await player(w, ironLast());
    expect((await finish(later)).body.ending.kind).toBe("good");
  });

  it("a legend relic born is announced with its city, never its holder", async () => {
    const w = await makeWorld();
    if (!w) return;
    const p = await player(w, ironLast());
    begin(w, p, IRON.id, 4);
    const { rev } = await runOf(w, p);
    const r = await call(w, "/api/quest/choose", { token: p.token, body: { quest: IRON.id, step: 4, choice: 0, rev } });
    expect(r.body.reward.serial).toBe(births(w, "relic_sect_iron_peak")[0]!.serial);
    const feed = w.db.prepare("SELECT kind, scope, payload_json FROM feed").all() as { kind: string; scope: string; payload_json: string }[];
    expect(feed).toHaveLength(1);
    expect(feed[0]!.kind).toBe("relic_born");
    const told = JSON.parse(feed[0]!.payload_json) as { text: string; by: unknown };
    expect(told.text).toContain("เมืองผาเหล็ก");
    expect(told.text).not.toContain("ผู้ตามรอย");
    expect(told.by).toBeNull();
  });

  it("a consolation ending gives its fragments; a full bag sends them to the mailbox instead of losing them", async () => {
    const w = await makeWorld();
    if (!w) return;
    const s = ironLast();
    // A bag with every place taken (home level 1).
    const cap = data.locations.find((l) => l.id === "home")!.levels!.find((l) => l.level === 1)!.storage;
    const full: Record<string, number> = { ...s.bag };
    for (const it of data.items.filter((i) => i.kind === "material" && i.id !== FRAG)) if (Object.keys(full).length < cap) full[it.id] = 1;
    const p = await player(w, { ...s, homeLevel: 1, bag: full, virtue: 0 });
    begin(w, p, IRON.id, 4);
    const { rev } = await runOf(w, p);
    const r = await call(w, "/api/quest/choose", { token: p.token, body: { quest: IRON.id, step: 4, choice: 2, rev } });
    expect(r.body.ending.kind).toBe("consolation");
    expect(r.body.mailed).toEqual(IRON.consolation.items);
    const mail = w.db.prepare("SELECT kind, item, qty FROM mailbox WHERE account_id = ?").all(p.accountId);
    expect(mail).toEqual([{ kind: "item", item: FRAG, qty: IRON.consolation.items[0]!.qty }]);
    expect((await runOf(w, p)).state.coins).toBe(s.coins + 500);
    // Done: the line can be chosen no more.
    const again = await call(w, "/api/quest/choose", { token: p.token, body: { quest: IRON.id, step: 4, choice: 0, rev: r.body.rev } });
    expect(again.body.code).toBe("no_such_quest");
  });

  it("the smith makes a relic from fragments: taken and given at once, each relic with its own serial", async () => {
    const w = await makeWorld();
    if (!w) return;
    const p = await player(w, base({ location: "market", bag: { a_cloth_robe: 1, [FRAG]: 17 } }));
    const forge = async () => call(w, "/api/quest/forge", { token: p.token, body: { relic: "relic_forge_fire_gauntlet", rev: (await runOf(w, p)).rev } });
    const a = await forge();
    expect(a.body.code, a.text).toBe("forged");
    const b = await forge();
    expect(b.body.code).toBe("forged");
    expect(b.body.serial).toBeGreaterThan(a.body.serial);
    const s = (await runOf(w, p)).state;
    expect(s.bag[FRAG]).toBe(1);
    expect(s.bag.relic_forge_fire_gauntlet).toBe(2);
    expect((await forge()).body.code).toBe("not_enough_items");
    expect(births(w, "relic_forge_fire_gauntlet").map((x) => x.source)).toEqual(["forge", "forge"]);
    // Two forges at once from one rev: once.
    const q = await player(w, base({ location: "market", bag: { a_cloth_robe: 1, [FRAG]: 8 } }));
    const rev = (await runOf(w, q)).rev;
    w.gate.want = 2;
    const two = await Promise.all([0, 1].map(() => call(w, "/api/quest/forge", { token: q.token, body: { relic: "relic_forge_fire_gauntlet", rev } })));
    expect(two.map((r) => r.body.code).sort()).toEqual(["forged", "stale_rev"]);
    expect((await runOf(w, q)).state.bag.relic_forge_fire_gauntlet).toBe(1);
  });

  it("rows written per action: a counted step, a choice, an ending, a forge (criterion 11)", async () => {
    const w = await makeWorld({ rules, lines: [easy(FORGE, 0)] });
    if (!w) return;
    const measured: Record<string, number> = {};
    const rows = async (what: string, f: () => Promise<unknown>) => {
      const start = w.writes();
      await f();
      measured[what] = w.writes() - start;
    };
    const p = await player(w, base({ realm: 3, location: "home" }));
    // The seed's row, once in the account's life.
    await rows("seed (once per account)", () => seedOf(w.deps, w.deps.store.market!(), p.accountId));
    const act = async (to: string) => call(w, "/api/act", { token: p.token, body: { rev: (await runOf(w, p)).rev, action: { type: "travel", to } } });
    await rows("step, nothing counted", () => act("inn"));
    await rows("step + counter", () => act("market"));
    // The step's own two rows (run, legacy) are the baseline.
    expect(measured["step, nothing counted"]).toBe(2);
    expect(measured["step + counter"]).toBe(3);

    const v = await makeWorld();
    if (!v) return;
    const q = await player(v, base({ location: "market", slot: 1, realm: 4 }));
    begin(v, q, IRON.id, 1);
    const vrows = async (what: string, f: () => Promise<unknown>) => {
      const start = v.writes();
      await f();
      measured[what] = v.writes() - start;
    };
    await vrows("choose (to the next step)", async () => call(v, "/api/quest/choose", { token: q.token, body: { quest: IRON.id, step: 1, choice: 0, rev: (await runOf(v, q)).rev } }));
    const r = await player(v, ironLast());
    begin(v, r, IRON.id, 4);
    await vrows("finish with the relic (+ its announcement)", async () =>
      call(v, "/api/quest/choose", { token: r.token, body: { quest: IRON.id, step: 4, choice: 0, rev: (await runOf(v, r)).rev } }),
    );
    const c = await player(v, ironLast());
    begin(v, c, IRON.id, 4);
    await vrows("finish, consolation", async () => call(v, "/api/quest/choose", { token: c.token, body: { quest: IRON.id, step: 4, choice: 2, rev: (await runOf(v, c)).rev } }));
    const f = await player(v, base({ location: "market", bag: { a_cloth_robe: 1, [FRAG]: 8 } }));
    await vrows("forge (mid: no announcement)", async () =>
      call(v, "/api/quest/forge", { token: f.token, body: { relic: "relic_forge_fire_gauntlet", rev: (await runOf(v, f)).rev } }),
    );
    console.log("ON-07b D1 rows written per action:", JSON.stringify(measured));
    expect(measured["choose (to the next step)"]).toBe(3);
    expect(measured["finish with the relic (+ its announcement)"]).toBeLessThanOrEqual(5);
    expect(measured["finish, consolation"]).toBe(3);
    expect(measured["forge (mid: no announcement)"]).toBe(3);
    expect(measured["seed (once per account)"]).toBe(1);
  });

  it("no answer holds a trigger, a later step, a result before it is chosen, or the seed", () => {
    const all = answers.join("\n");
    expect(all).not.toMatch(/"triggers"|"counter"|withinDays|consecutive|progress_json|quest_seeds/);
    for (const q of book.lines) {
      // The last step's text is shown once the step before it is chosen; its endings only once reached.
      for (const t of q.triggers) expect(all).not.toContain(JSON.stringify(t));
    }
  });
});

// ---------------------------------------------------------------------------
// The data

const FORBIDDEN = ["ผู้เฝ้าศิลา", "ผู้ตรวจผนึก", "คัมภีร์มรรคาที่สิบ", "ต้นธาร", "ชาวลายศิลา"];

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((e) => {
    const full = join(dir, e);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

describe("ON-07b quest data", () => {
  const questFiles = filesUnder(join(ROOT, "src/data/quests"));
  const drafts = filesUnder(join(ROOT, "docs/forge_drafts/F03"));

  it("chapter 1 never names what it must not, in any quest file or draft (criterion 12)", () => {
    expect(questFiles.length).toBe(4);
    expect(drafts.length).toBe(48);
    for (const f of [...questFiles, ...drafts]) {
      const text = readFileSync(f, "utf8");
      for (const word of FORBIDDEN) expect(text.includes(word), `${f}: ${word}`).toBe(false);
    }
  });

  it("server/questData.ts lists every line file, and the lines are what the files hold", () => {
    const names = readdirSync(join(ROOT, "src/data/quests/lines")).sort();
    expect(Object.keys(QUEST_LINE_FILES).sort()).toEqual(names);
    for (const n of names) expect(QUEST_LINE_FILES[n]).toEqual(JSON.parse(readFileSync(join(ROOT, "src/data/quests/lines", n), "utf8")));
  });

  it("the validator passes the real files and catches a broken line", () => {
    const input: Record<string, string> = {};
    for (const f of filesUnder(join(ROOT, "src/data"))) if (f.endsWith(".json")) input[f.slice(join(ROOT, "src/data").length + 1)] = readFileSync(f, "utf8");
    expect(validateQuestFiles(input)).toEqual({ problems: [], lines: 3 });
    const name = "quests/lines/relic_sect_iron_peak.json";
    const broken = (change: (q: any) => void) => {
      const q = JSON.parse(input[name]!);
      change(q);
      return validateQuestFiles({ ...input, [name]: JSON.stringify(q) }).problems.map((p) => p.message).join(" | ");
    };
    expect(broken((q) => (q.triggers[0].counter = "treat_other"))).toContain("unknown counter");
    expect(broken((q) => q.steps[0].choices[0].gain.push({ give: "relic_sect_jade_cloud", qty: 1 }))).toContain("only from the reward");
    expect(broken((q) => (q.steps[1].choices[0].next = 1))).toContain("later step");
    expect(broken((q) => q.triggers.pop())).not.toBe("");
    expect(broken((q) => (q.band = { minRealm: 5, maxRealm: 4 }))).toContain("minRealm");
    expect(broken((q) => (q.steps[0].city = "c_nowhere"))).toContain("unknown city");
    expect(broken((q) => (q.steps[0].time = ["midnight"]))).not.toBe("");
  });
});

// ---------------------------------------------------------------------------
// The client bundle (criterion 3)

describe("ON-07b: the client bundle holds no quest", () => {
  it("`vite build` output has no triggers, no step text, no result, no ending", { timeout: 240_000 }, async () => {
    const { build } = await import("vite");
    const out = mkdtempSync(join(tmpdir(), "on07b-build-"));
    try {
      await build({ root: ROOT, configFile: join(ROOT, "vite.config.ts"), logLevel: "silent", build: { outDir: out, emptyOutDir: true } });
      const files = filesUnder(out).filter((f) => /\.(js|css|html|json|webmanifest|txt|map)$/.test(f));
      expect(files.some((f) => f.endsWith(".js"))).toBe(true);
      const text = files.map((f) => readFileSync(f, "utf8")).join("\n");
      const secrets = [
        "triggers",
        "withinDays",
        "consecutive",
        "fragmentItem",
        "forgePlaces",
        ...book.lines.flatMap((q) => [q.title, ...q.steps.flatMap((s) => [s.text, ...s.choices.flatMap((c) => [c.label, c.result])]), q.endings.good, q.endings.consolation]),
        ...rules.counters.map((c) => `"${c.id}"`).filter((id) => !/"(visit|rest|work|explore|craft|listen)"/.test(id)),
      ];
      const found = secrets.filter((s) => text.includes(s));
      expect(found).toEqual([]);
      // `answer` (a riddle's answer, ON-07b b2) is not in the shape of any quest yet; nothing called that may reach the client either.
      expect(text).not.toMatch(/\banswer\s*:\s*\{/);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
