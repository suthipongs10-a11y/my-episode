// Shared by the ON-07b tests: a real SQLite behind the D1 shape, the API
// called as a client would, and the test's god hand over a player's run.
import { expect } from "vitest";
import { combatStats, type GameState, newGame, RUN_SAVE_VERSION, serializeRun } from "../src/engine";
import type { QuestBook } from "../src/schema/quest";
import { type Deps, handle } from "../server/api";
import { serverGameData } from "../server/data";
import { serverQuests } from "../server/questData";
import { type D1Database, type D1PreparedStatement, d1Store, type Store } from "../server/store";

const data = serverGameData;
const book = serverQuests;

/** A run at realm 4 in c_iron_cliff, full of hp, with qi and coins to spare. */
export function base(extra: Partial<GameState> = {}): GameState {
  const s = newGame(data, { seed: 7, protagonist: "p_male", city: "c_iron_cliff" });
  const max = combatStats({ ...s, realm: extra.realm ?? 4 }, data);
  return { ...s, realm: 4, hp: max.maxHp, cultivatedQi: 500, coins: 2000, homeLevel: 3, ...extra };
}

export interface SqliteDb {
  exec(sql: string): void;
  prepare(sql: string): { run(...v: unknown[]): { changes: number | bigint }; get(...v: unknown[]): unknown; all(...v: unknown[]): unknown[] };
}

export async function sqlite(): Promise<SqliteDb | null> {
  try {
    const mod = (await import("node:sqlite")) as unknown as { DatabaseSync: new (p: string) => SqliteDb };
    return new mod.DatabaseSync(":memory:");
  } catch {
    return null;
  }
}

export type Stmt = D1PreparedStatement & { sql: string; values: unknown[] };

export interface Hooks {
  beforeBatch?: (statements: readonly Stmt[]) => void | Promise<void>;
}

/** D1 over SQLite: a batch runs with no await inside, as one transaction; rows are counted when committed. */
export function d1Of(db: SqliteDb, count: { rows: number }, hooks: Hooks = {}): D1Database {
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

export function counterBytes(start: number): Deps["randomBytes"] {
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

export interface World {
  deps: Deps & { store: Store };
  db: SqliteDb;
  writes: () => number;
  clock: { now: number };
  gate: { want: number; held: (() => void)[] };
}

export const START = 1_800_000_000_000;

export async function makeWorld(quests: QuestBook = book): Promise<World | null> {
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
export const answers: string[] = [];

export async function call(w: World, path: string, opts: { body?: unknown; token?: string; method?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const route = path === "/api/session" ? "session" : path === "/api/run/new" ? "run_new" : path === "/api/act" ? "act" : path.startsWith("/api/quest") ? "quest" : "market";
  const method = opts.method ?? (opts.body === undefined && route === "quest" ? "GET" : "POST");
  const res = await handle(route, new Request(`https://example.test${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), w.deps);
  const text = await res.text();
  if (route === "quest" || route === "act") answers.push(text);
  return { status: res.status, text, body: JSON.parse(text) as Record<string, any> };
}

export interface Player {
  token: string;
  accountId: string;
}

export async function player(w: World, state: GameState): Promise<Player> {
  const s = await call(w, "/api/session");
  const p = { token: s.body.token as string, accountId: s.body.accountId as string };
  const made = await call(w, "/api/run/new", { token: p.token, body: { protagonist: "p_male", name: "ผู้ตามรอย" } });
  expect(made.status).toBe(201);
  await put(w, p, state);
  return p;
}

/** Stores `state` as the player's run (the test's god hand), at the next rev. */
export async function put(w: World, p: Player, state: GameState): Promise<number> {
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

export async function runOf(w: World, p: Player): Promise<{ state: GameState; rev: number }> {
  const loaded = await w.deps.store.loadGame(p.accountId);
  return { state: JSON.parse(loaded.run!.stateJson).state as GameState, rev: loaded.run!.rev };
}

/** Puts the player at `step` of a line that has begun (the test's god hand). */
export function begin(w: World, p: Player, quest: string, step: number): void {
  w.db.prepare(
    "INSERT INTO quest_lines (account_id, quest, status, step, progress_json, ending, ver, started_at, updated_at, ended_at) VALUES (?, ?, 'active', ?, '{}', NULL, 1, 0, 0, NULL)",
  ).run(p.accountId, quest, step);
}

export const questRow = (w: World, p: Player, quest: string) =>
  w.db.prepare("SELECT status, step, ending, ver FROM quest_lines WHERE account_id = ? AND quest = ?").get(p.accountId, quest) as
    | { status: string; step: number; ending: string | null; ver: number }
    | undefined;
export const births = (w: World, relic: string) => w.db.prepare("SELECT serial, owner, young, source FROM relics WHERE relic = ?").all(relic) as { serial: number; owner: string; young: number; source: string }[];
