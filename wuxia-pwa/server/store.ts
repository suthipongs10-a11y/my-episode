// Where the server keeps accounts, runs and legacies (ON-01). The API logic
// (api.ts) sees only the Store interface; d1Store() is the Cloudflare D1 one
// and memoryStore() the one the tests use. Both keep the same promises:
//
//   - createRun succeeds only when the account has no run yet, and writes the
//     run, the legacy and the name together or not at all;
//   - saveStep succeeds only when the run's rev is still `expectedRev`, and
//     writes the run and the legacy together or not at all.
//   - ON-02: createRun also places the account in the world (its birth city,
//     no sect yet), and saveStep changes its sect when asked, each only when
//     the rest of the write succeeded. ensureMember gives an account whose
//     life began before ON-02 its row, once.
//
// State is stored as the engine's save text (serializeRun / serializeLegacy),
// so the engine's migrations apply to what the server keeps too.
import { SCHEMA_STATEMENTS } from "./schema";

export interface AccountRow {
  id: string;
  name: string | null;
  createdAt: number;
}

/** A stored part (run or legacy): its save version, save text and rev. */
export interface PartRow {
  version: number;
  stateJson: string;
  rev: number;
}

export interface PartText {
  version: number;
  stateJson: string;
}

/** ON-02: where an account lives in the world. */
export interface MemberRow {
  city: string;
  /** The sect it is a disciple of; null before joining one. */
  sect: string | null;
}

export interface StoredGame {
  run: PartRow | null;
  legacy: PartRow | null;
  /** ON-02: null for an account with no life yet, or one whose life began before ON-02 and has not been loaded since. */
  member: MemberRow | null;
}

export interface Store {
  /** Creates the tables when they are missing. Safe to call any number of times; `force` skips any caching. */
  ensureSchema(force?: boolean): Promise<void>;
  /** A new account with its first legacy (rev 0). */
  createAccount(account: { id: string; tokenHash: string; createdAt: number; legacy: PartText }): Promise<void>;
  accountByTokenHash(tokenHash: string): Promise<AccountRow | null>;
  loadGame(accountId: string): Promise<StoredGame>;
  /**
   * A new run at `rev`, and the account's place in the world (`member.city`,
   * no sect); false when the account already has a run or the legacy moved
   * past `expectedRev`.
   */
  createRun(
    accountId: string,
    w: { name: string; run: PartText; legacy: PartText; expectedRev: number; rev: number; now: number; member: MemberRow },
  ): Promise<boolean>;
  /**
   * The run and legacy after an action; false when the run is no longer at
   * `expectedRev`. ON-02: with `member`, the account's sect becomes
   * `member.sect` in the same write.
   */
  saveStep(
    accountId: string,
    w: { run: PartText; legacy: PartText; expectedRev: number; rev: number; now: number; member?: MemberRow },
  ): Promise<boolean>;
  /** ON-02: the account's row in the world when it has none yet (a life from before ON-02); an existing row is left as it is. */
  ensureMember(accountId: string, member: MemberRow, now: number): Promise<void>;
  /** ON-02: how many accounts live in each city (cities with none are absent). */
  cityCounts(): Promise<Record<string, number>>;
}

// ---------------------------------------------------------------------------
// D1. Only the few members of the binding that this file uses are typed here,
// so the project needs no Cloudflare type package.

export interface D1Result {
  meta: { changes?: number };
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<D1Result>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}

export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}

// Tables are created once per isolate; GET /api/health always runs the statements.
let schemaReady = false;

async function createTables(db: D1Database): Promise<void> {
  await db.batch(SCHEMA_STATEMENTS.map((s) => db.prepare(s)));
  schemaReady = true;
}

export function d1Store(db: D1Database): Store {
  return {
    async ensureSchema(force = false) {
      if (!schemaReady || force) await createTables(db);
    },

    async createAccount({ id, tokenHash, createdAt, legacy }) {
      await db.batch([
        db.prepare("INSERT INTO accounts (id, token_hash, created_at, name) VALUES (?, ?, ?, NULL)").bind(id, tokenHash, createdAt),
        db
          .prepare("INSERT INTO legacy (account_id, version, state_json, rev) VALUES (?, ?, ?, 0)")
          .bind(id, legacy.version, legacy.stateJson),
      ]);
    },

    async accountByTokenHash(tokenHash) {
      const row = await db
        .prepare("SELECT id, name, created_at FROM accounts WHERE token_hash = ?")
        .bind(tokenHash)
        .first<{ id: string; name: string | null; created_at: number }>();
      return row ? { id: row.id, name: row.name, createdAt: row.created_at } : null;
    },

    async loadGame(accountId) {
      const [run, legacy, member] = await Promise.all([
        db
          .prepare("SELECT version, state_json, rev FROM runs WHERE account_id = ?")
          .bind(accountId)
          .first<{ version: number; state_json: string; rev: number }>(),
        db
          .prepare("SELECT version, state_json, rev FROM legacy WHERE account_id = ?")
          .bind(accountId)
          .first<{ version: number; state_json: string; rev: number }>(),
        db
          .prepare("SELECT city, sect FROM world_members WHERE account_id = ?")
          .bind(accountId)
          .first<{ city: string; sect: string | null }>(),
      ]);
      const part = (r: typeof run): PartRow | null => (r ? { version: r.version, stateJson: r.state_json, rev: r.rev } : null);
      return { run: part(run), legacy: part(legacy), member: member ? { city: member.city, sect: member.sect } : null };
    },

    async createRun(accountId, w) {
      // A batch is one transaction: the INSERT fails on an existing run and
      // rolls the other two statements back with it.
      try {
        const results = await db.batch([
          db
            .prepare("INSERT INTO runs (account_id, version, state_json, rev, updated_at) VALUES (?, ?, ?, ?, ?)")
            .bind(accountId, w.run.version, w.run.stateJson, w.rev, w.now),
          // ON-02: the world row, only when the legacy is still at the rev this
          // request started from (checked before the UPDATE below moves it).
          db
            .prepare(
              `INSERT INTO world_members (account_id, city, sect, joined_at)
               SELECT ?, ?, NULL, ? WHERE EXISTS (SELECT 1 FROM legacy WHERE account_id = ? AND rev = ?)
               ON CONFLICT (account_id) DO UPDATE SET city = excluded.city, sect = NULL, joined_at = excluded.joined_at`,
            )
            .bind(accountId, w.member.city, w.now, accountId, w.expectedRev),
          db
            .prepare("UPDATE legacy SET version = ?, state_json = ?, rev = ? WHERE account_id = ? AND rev = ?")
            .bind(w.legacy.version, w.legacy.stateJson, w.rev, accountId, w.expectedRev),
          db.prepare("UPDATE accounts SET name = ? WHERE id = ?").bind(w.name, accountId),
        ]);
        return (results[2]?.meta.changes ?? 0) === 1;
      } catch (err) {
        const existing = await db.prepare("SELECT 1 AS x FROM runs WHERE account_id = ?").bind(accountId).first();
        if (existing) return false;
        throw err;
      }
    },

    async saveStep(accountId, w) {
      const statements: D1PreparedStatement[] = [];
      if (w.member) {
        // ON-02: first, and only while the run is still at the rev this
        // request started from, i.e. exactly when the UPDATE below succeeds.
        statements.push(
          db
            .prepare(
              "UPDATE world_members SET sect = ? WHERE account_id = ? AND EXISTS (SELECT 1 FROM runs WHERE account_id = ? AND rev = ?)",
            )
            .bind(w.member.sect, accountId, accountId, w.expectedRev),
        );
      }
      const runAt = statements.length;
      statements.push(
        db
          .prepare("UPDATE runs SET version = ?, state_json = ?, rev = ?, updated_at = ? WHERE account_id = ? AND rev = ?")
          .bind(w.run.version, w.run.stateJson, w.rev, w.now, accountId, w.expectedRev),
        db
          .prepare("UPDATE legacy SET version = ?, state_json = ?, rev = ? WHERE account_id = ? AND rev = ?")
          .bind(w.legacy.version, w.legacy.stateJson, w.rev, accountId, w.expectedRev),
      );
      const results = await db.batch(statements);
      // Both rows move in lockstep (schema.ts), so both changed or neither did.
      return (results[runAt]?.meta.changes ?? 0) === 1;
    },

    async ensureMember(accountId, member, now) {
      await db
        .prepare("INSERT OR IGNORE INTO world_members (account_id, city, sect, joined_at) VALUES (?, ?, ?, ?)")
        .bind(accountId, member.city, member.sect, now)
        .run();
    },

    async cityCounts() {
      const { results } = await db
        .prepare("SELECT city, COUNT(*) AS n FROM world_members GROUP BY city")
        .all<{ city: string; n: number }>();
      return Object.fromEntries(results.map((r) => [r.city, Number(r.n)]));
    },
  };
}

// ---------------------------------------------------------------------------
// In memory, for tests. Every method does its checks and writes with no await
// in between, so it is as atomic as a D1 batch.

export interface MemoryStore extends Store {
  /** Every stored row, for tests that look at what was saved. */
  dump(): {
    accounts: { id: string; tokenHash: string; createdAt: number; name: string | null }[];
    runs: (PartRow & { accountId: string; updatedAt: number })[];
    legacies: (PartRow & { accountId: string })[];
    members: (MemberRow & { accountId: string; joinedAt: number })[];
  };
}

export function memoryStore(): MemoryStore {
  const accounts = new Map<string, { id: string; tokenHash: string; createdAt: number; name: string | null }>();
  const runs = new Map<string, PartRow & { updatedAt: number }>();
  const legacies = new Map<string, PartRow>();
  const members = new Map<string, MemberRow & { joinedAt: number }>();

  return {
    async ensureSchema() {},

    async createAccount({ id, tokenHash, createdAt, legacy }) {
      if (accounts.has(id) || [...accounts.values()].some((a) => a.tokenHash === tokenHash)) {
        throw new Error("UNIQUE constraint failed");
      }
      accounts.set(id, { id, tokenHash, createdAt, name: null });
      legacies.set(id, { ...legacy, rev: 0 });
    },

    async accountByTokenHash(tokenHash) {
      for (const a of accounts.values()) {
        if (a.tokenHash === tokenHash) return { id: a.id, name: a.name, createdAt: a.createdAt };
      }
      return null;
    },

    async loadGame(accountId) {
      const run = runs.get(accountId);
      const legacy = legacies.get(accountId);
      const member = members.get(accountId);
      return {
        run: run ? { version: run.version, stateJson: run.stateJson, rev: run.rev } : null,
        legacy: legacy ? { ...legacy } : null,
        member: member ? { city: member.city, sect: member.sect } : null,
      };
    },

    async createRun(accountId, w) {
      const account = accounts.get(accountId);
      const legacy = legacies.get(accountId);
      if (!account || runs.has(accountId) || !legacy || legacy.rev !== w.expectedRev) return false;
      runs.set(accountId, { ...w.run, rev: w.rev, updatedAt: w.now });
      legacies.set(accountId, { ...w.legacy, rev: w.rev });
      account.name = w.name;
      members.set(accountId, { city: w.member.city, sect: null, joinedAt: w.now });
      return true;
    },

    async saveStep(accountId, w) {
      const run = runs.get(accountId);
      const legacy = legacies.get(accountId);
      if (!run || run.rev !== w.expectedRev || !legacy || legacy.rev !== w.expectedRev) return false;
      runs.set(accountId, { ...w.run, rev: w.rev, updatedAt: w.now });
      legacies.set(accountId, { ...w.legacy, rev: w.rev });
      const member = members.get(accountId);
      if (w.member && member) member.sect = w.member.sect;
      return true;
    },

    async ensureMember(accountId, member, now) {
      if (!members.has(accountId)) members.set(accountId, { ...member, joinedAt: now });
    },

    async cityCounts() {
      const out: Record<string, number> = {};
      for (const m of members.values()) out[m.city] = (out[m.city] ?? 0) + 1;
      return out;
    },

    dump() {
      return {
        accounts: [...accounts.values()].map((a) => ({ ...a })),
        runs: [...runs.entries()].map(([accountId, r]) => ({ accountId, ...r })),
        legacies: [...legacies.entries()].map(([accountId, l]) => ({ accountId, ...l })),
        members: [...members.entries()].map(([accountId, m]) => ({ accountId, ...m })),
      };
    },
  };
}
