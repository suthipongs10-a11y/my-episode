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
import { d1MarketDb, type MarketDb, type Sql } from "./marketDb";
import { d1Feed, type FeedBatch, type FeedStore, feedStatements, type MemoryFeed, memoryFeed } from "./feedStore";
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

/** ON-03: a stored shadow. */
export interface ShadowRow {
  accountId: string;
  /** Kept from the first write: a later write's publicId is ignored. */
  publicId: string;
  tier: string;
  city: string;
  sect: string | null;
  payloadJson: string;
  updatedAt: number;
}

/** ON-03: a stored ladder (entries_json: src/engine/arena.ts LadderEntry[]). */
export interface LadderRow {
  sect: string;
  tier: string;
  ver: number;
  seed: number;
  nextNpc: number;
  entriesJson: string;
}

/** ON-03: an account's duel row. */
export interface DuelRow {
  accountId: string;
  seq: number;
  status: "active" | "done";
  duelJson: string;
  quotaDay: number;
  quotaUsed: number;
  wins: number;
  losses: number;
  updatedAt: number;
}

/** ON-03: one score to write: added to the stored one, or put in its place. */
export interface BoardWrite {
  board: string;
  /** The account's city, or SEALED_SCOPE. */
  scope: string;
  mode: "add" | "set";
  value: number;
}

/** The scope of a board row that no city's board shows (the hidden sect's disciples). */
export const SEALED_SCOPE = "-";

/** ON-03: a line for a player's inbox. */
export interface NewsRow {
  accountId: string;
  at: number;
  kind: string;
  payloadJson: string;
}

export interface InboxRow {
  id: number;
  at: number;
  kind: string;
  payloadJson: string;
}

/** ON-03: one row of a board page, with the shadow it shows. */
export interface BoardEntryRow {
  accountId: string;
  score: number;
  publicId: string;
  payloadJson: string;
}

/**
 * ON-03: the end of a duel, written with its last turn in one transaction.
 * `ladder` (the swap) and `news` apply only when the ladder is still at
 * `ladder.expectedVer`; `news` needs that only when `newsNeedsLadder`.
 */
export interface DuelEnd {
  ladder?: { row: LadderRow; expectedVer: number };
  news?: NewsRow;
  newsNeedsLadder?: boolean;
  scores?: (BoardWrite & { accountId: string })[];
  /** ON-04: announcements, written like `news` (and only when the ladder is still at `ladder.expectedVer`, when there is a ladder). */
  feed?: FeedBatch;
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
    w: {
      run: PartText;
      legacy: PartText;
      expectedRev: number;
      rev: number;
      now: number;
      member?: MemberRow;
      /** ON-03: the shadow written on sleeping, with the step. */
      shadow?: ShadowRow;
      /** ON-03: the scores the step earned, with the step. */
      scores?: BoardWrite[];
      /** ON-04: the announcements the step earned, with the step. */
      feed?: FeedBatch;
      /**
       * ON-07b: the secret quests' counters the step moved (server/quest.ts).
       * Each statement holds its own condition that the run is still at
       * `expectedRev`, so it is written exactly when the step is. Only D1 has
       * them: the memory store has no quests and is never given any.
       */
      quest?: readonly Sql[];
    },
  ): Promise<boolean>;
  // ON-03 ---------------------------------------------------------------
  loadShadow(accountId: string): Promise<ShadowRow | null>;
  shadowByPublicId(publicId: string): Promise<ShadowRow | null>;
  /** The shadows of these accounts (those that have one), in any order. */
  shadowsOf(accountIds: readonly string[]): Promise<ShadowRow[]>;
  loadLadder(sect: string, tier: string): Promise<LadderRow | null>;
  /**
   * The ladder at `row.ver`, only when it is still at `expectedVer` (null: only
   * when there is none yet); with `news`, that line in the same transaction.
   */
  putLadder(row: LadderRow, expectedVer: number | null, news?: NewsRow): Promise<boolean>;
  loadDuel(accountId: string): Promise<DuelRow | null>;
  /**
   * The duel row at `row.seq`, only when it is still at `expectedSeq` (0: only
   * when there is none yet). With `end`, the duel's results in the same
   * transaction; `ladder` says whether the swap was written.
   */
  saveDuel(row: DuelRow, expectedSeq: number, end?: DuelEnd): Promise<{ saved: boolean; ladder: boolean }>;
  /** A page of a board, the best first; `scope` null for every scope. Scores of 0 are not shown. */
  boardPage(board: string, scope: string | null, limit: number, offset: number): Promise<BoardEntryRow[]>;
  /** The account's score and place on a board (1 + those above it), null when it has none. */
  boardRank(board: string, scope: string | null, accountId: string): Promise<{ rank: number; score: number } | null>;
  /** The account's inbox after `afterId`, newest first. */
  inbox(accountId: string, afterId: number, limit: number): Promise<InboxRow[]>;
  /** How many lines of each kind the account's inbox ever got. */
  inboxCounts(accountId: string): Promise<Record<string, number>>;
  /** ON-02: the account's row in the world when it has none yet (a life from before ON-02); an existing row is left as it is. */
  ensureMember(accountId: string, member: MemberRow, now: number): Promise<void>;
  /** ON-02: how many accounts live in each city (cities with none are absent). */
  cityCounts(): Promise<Record<string, number>>;
  /** ON-07c: the market's transactions (server/marketDb.ts); absent on a store that has none (the memory store). */
  market?(): MarketDb;
  /** ON-04: the feed, the chat and the reports. */
  feed: FeedStore;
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
    feed: d1Feed(db),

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
      // ON-03: the shadow and the scores, on the same condition as the world row.
      const runAtRev = "EXISTS (SELECT 1 FROM runs WHERE account_id = ? AND rev = ?)";
      if (w.shadow) {
        const s = w.shadow;
        statements.push(
          db
            .prepare(
              `INSERT INTO shadows (account_id, public_id, tier, city, sect, payload_json, updated_at)
               SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${runAtRev}
               ON CONFLICT (account_id) DO UPDATE SET tier = excluded.tier, city = excluded.city, sect = excluded.sect,
                 payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
            )
            .bind(accountId, s.publicId, s.tier, s.city, s.sect, s.payloadJson, s.updatedAt, accountId, w.expectedRev),
        );
      }
      for (const b of w.scores ?? []) {
        statements.push(boardStatement(db, { ...b, accountId }, w.now, runAtRev, [accountId, w.expectedRev]));
      }
      // ON-04: the announcements, on the same condition.
      if (w.feed) statements.push(...feedStatements(db, w.feed, runAtRev, [accountId, w.expectedRev]));
      // ON-07b: the quest counters, each conditional on the run's rev itself.
      for (const q of w.quest ?? []) statements.push(db.prepare(q.sql).bind(...q.args));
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

    // ON-03 -------------------------------------------------------------

    async loadShadow(accountId) {
      const r = await db.prepare(`SELECT ${SHADOW_COLUMNS} FROM shadows WHERE account_id = ?`).bind(accountId).first<ShadowSql>();
      return r ? shadowRowOf(r) : null;
    },

    async shadowByPublicId(publicId) {
      const r = await db.prepare(`SELECT ${SHADOW_COLUMNS} FROM shadows WHERE public_id = ?`).bind(publicId).first<ShadowSql>();
      return r ? shadowRowOf(r) : null;
    },

    async shadowsOf(accountIds) {
      if (accountIds.length === 0) return [];
      const marks = accountIds.map(() => "?").join(", ");
      const { results } = await db
        .prepare(`SELECT ${SHADOW_COLUMNS} FROM shadows WHERE account_id IN (${marks})`)
        .bind(...accountIds)
        .all<ShadowSql>();
      return results.map(shadowRowOf);
    },

    async loadLadder(sect, tier) {
      const r = await db
        .prepare("SELECT sect, tier, ver, seed, next_npc, entries_json FROM ladders WHERE sect = ? AND tier = ?")
        .bind(sect, tier)
        .first<{ sect: string; tier: string; ver: number; seed: number; next_npc: number; entries_json: string }>();
      return r ? { sect: r.sect, tier: r.tier, ver: Number(r.ver), seed: Number(r.seed), nextNpc: Number(r.next_npc), entriesJson: r.entries_json } : null;
    },

    async putLadder(row, expectedVer, news) {
      const now = news?.at ?? 0;
      if (expectedVer === null) {
        const r = await db
          .prepare(
            "INSERT OR IGNORE INTO ladders (sect, tier, ver, seed, next_npc, entries_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          )
          .bind(row.sect, row.tier, row.ver, row.seed, row.nextNpc, row.entriesJson, now)
          .run();
        return (r.meta.changes ?? 0) === 1;
      }
      const statements: D1PreparedStatement[] = [];
      const atVer = "EXISTS (SELECT 1 FROM ladders WHERE sect = ? AND tier = ? AND ver = ?)";
      if (news) statements.push(newsStatement(db, news, atVer, [row.sect, row.tier, expectedVer]));
      const ladderAt = statements.length;
      statements.push(ladderUpdate(db, row, expectedVer, now));
      const results = await db.batch(statements);
      return (results[ladderAt]?.meta.changes ?? 0) === 1;
    },

    async loadDuel(accountId) {
      const r = await db
        .prepare(
          "SELECT account_id, seq, status, duel_json, quota_day, quota_used, wins, losses, updated_at FROM duels WHERE account_id = ?",
        )
        .bind(accountId)
        .first<{
          account_id: string;
          seq: number;
          status: string;
          duel_json: string;
          quota_day: number;
          quota_used: number;
          wins: number;
          losses: number;
          updated_at: number;
        }>();
      return r
        ? {
            accountId: r.account_id,
            seq: Number(r.seq),
            status: r.status === "active" ? "active" : "done",
            duelJson: r.duel_json,
            quotaDay: Number(r.quota_day),
            quotaUsed: Number(r.quota_used),
            wins: Number(r.wins),
            losses: Number(r.losses),
            updatedAt: Number(r.updated_at),
          }
        : null;
    },

    async saveDuel(row, expectedSeq, end) {
      const values = [row.seq, row.status, row.duelJson, row.quotaDay, row.quotaUsed, row.wins, row.losses, row.updatedAt];
      if (expectedSeq === 0) {
        const r = await db
          .prepare(
            `INSERT OR IGNORE INTO duels (seq, status, duel_json, quota_day, quota_used, wins, losses, updated_at, account_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(...values, row.accountId)
          .run();
        return { saved: (r.meta.changes ?? 0) === 1, ladder: false };
      }
      // Everything the end writes comes first and checks the duel row as it
      // was (seq = expectedSeq), like the row's own UPDATE at the end: of two
      // requests from the same seq, exactly one writes anything.
      const statements: D1PreparedStatement[] = [];
      const atSeq = "EXISTS (SELECT 1 FROM duels WHERE account_id = ? AND seq = ?)";
      const seqArgs = [row.accountId, expectedSeq];
      const lad = end?.ladder;
      const atVer = "EXISTS (SELECT 1 FROM ladders WHERE sect = ? AND tier = ? AND ver = ?)";
      if (end?.news) {
        const cond = end.newsNeedsLadder && lad ? `${atSeq} AND ${atVer}` : atSeq;
        const args = end.newsNeedsLadder && lad ? [...seqArgs, lad.row.sect, lad.row.tier, lad.expectedVer] : seqArgs;
        statements.push(newsStatement(db, end.news, cond, args));
      }
      for (const s of end?.scores ?? []) statements.push(boardStatement(db, s, row.updatedAt, atSeq, seqArgs));
      if (end?.feed) {
        const cond = lad ? `${atSeq} AND ${atVer}` : atSeq;
        const args = lad ? [...seqArgs, lad.row.sect, lad.row.tier, lad.expectedVer] : seqArgs;
        statements.push(...feedStatements(db, end.feed, cond, args));
      }
      let ladderAt = -1;
      if (lad) {
        ladderAt = statements.length;
        statements.push(ladderUpdate(db, lad.row, lad.expectedVer, row.updatedAt, atSeq, seqArgs));
      }
      const duelAt = statements.length;
      statements.push(
        db
          .prepare(
            `UPDATE duels SET seq = ?, status = ?, duel_json = ?, quota_day = ?, quota_used = ?, wins = ?, losses = ?, updated_at = ?
             WHERE account_id = ? AND seq = ?`,
          )
          .bind(...values, row.accountId, expectedSeq),
      );
      const results = await db.batch(statements);
      const saved = (results[duelAt]?.meta.changes ?? 0) === 1;
      return { saved, ladder: saved && ladderAt >= 0 && (results[ladderAt]?.meta.changes ?? 0) === 1 };
    },

    async boardPage(board, scope, limit, offset) {
      const { results } = await db
        .prepare(
          `SELECT b.account_id, b.score, s.public_id, s.payload_json FROM boards b JOIN shadows s ON s.account_id = b.account_id
           WHERE b.board = ? AND (? IS NULL OR b.scope = ?) AND b.score > 0
           ORDER BY b.score DESC, b.updated_at ASC, b.account_id ASC LIMIT ? OFFSET ?`,
        )
        .bind(board, scope, scope, limit, offset)
        .all<{ account_id: string; score: number; public_id: string; payload_json: string }>();
      return results.map((r) => ({ accountId: r.account_id, score: Number(r.score), publicId: r.public_id, payloadJson: r.payload_json }));
    },

    async boardRank(board, scope, accountId) {
      const mine = await db
        .prepare("SELECT score FROM boards WHERE board = ? AND account_id = ? AND (? IS NULL OR scope = ?) AND score > 0")
        .bind(board, accountId, scope, scope)
        .first<{ score: number }>();
      if (!mine) return null;
      const above = await db
        .prepare("SELECT COUNT(*) AS n FROM boards WHERE board = ? AND (? IS NULL OR scope = ?) AND score > ?")
        .bind(board, scope, scope, mine.score)
        .first<{ n: number }>();
      return { rank: Number(above?.n ?? 0) + 1, score: Number(mine.score) };
    },

    async inbox(accountId, afterId, limit) {
      const { results } = await db
        .prepare("SELECT id, at, kind, payload_json FROM inbox WHERE account_id = ? AND id > ? ORDER BY id DESC LIMIT ?")
        .bind(accountId, afterId, limit)
        .all<{ id: number; at: number; kind: string; payload_json: string }>();
      return results.map((r) => ({ id: Number(r.id), at: Number(r.at), kind: r.kind, payloadJson: r.payload_json }));
    },

    async inboxCounts(accountId) {
      const { results } = await db
        .prepare("SELECT kind, COUNT(*) AS n FROM inbox WHERE account_id = ? GROUP BY kind")
        .bind(accountId)
        .all<{ kind: string; n: number }>();
      return Object.fromEntries(results.map((r) => [r.kind, Number(r.n)]));
    },

    // ON-07c
    market: () => d1MarketDb(db),
  };
}

// ---------------------------------------------------------------------------
// D1 helpers (ON-03)

const SHADOW_COLUMNS = "account_id, public_id, tier, city, sect, payload_json, updated_at";

interface ShadowSql {
  account_id: string;
  public_id: string;
  tier: string;
  city: string;
  sect: string | null;
  payload_json: string;
  updated_at: number;
}

function shadowRowOf(r: ShadowSql): ShadowRow {
  return {
    accountId: r.account_id,
    publicId: r.public_id,
    tier: r.tier,
    city: r.city,
    sect: r.sect,
    payloadJson: r.payload_json,
    updatedAt: Number(r.updated_at),
  };
}

/** A score upsert that applies only when `cond` (bound with `condArgs`) holds. */
function boardStatement(
  db: D1Database,
  b: BoardWrite & { accountId: string },
  now: number,
  cond: string,
  condArgs: unknown[],
): D1PreparedStatement {
  const score = b.mode === "add" ? "boards.score + excluded.score" : "excluded.score";
  return db
    .prepare(
      `INSERT INTO boards (board, scope, account_id, score, updated_at) SELECT ?, ?, ?, ?, ? WHERE ${cond}
       ON CONFLICT (board, account_id) DO UPDATE SET score = ${score}, scope = excluded.scope, updated_at = excluded.updated_at`,
    )
    .bind(b.board, b.scope, b.accountId, b.value, now, ...condArgs);
}

function newsStatement(db: D1Database, n: NewsRow, cond: string, condArgs: unknown[]): D1PreparedStatement {
  return db
    .prepare(`INSERT INTO inbox (account_id, at, kind, payload_json) SELECT ?, ?, ?, ? WHERE ${cond}`)
    .bind(n.accountId, n.at, n.kind, n.payloadJson, ...condArgs);
}

function ladderUpdate(
  db: D1Database,
  row: LadderRow,
  expectedVer: number,
  now: number,
  cond?: string,
  condArgs: unknown[] = [],
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE ladders SET ver = ?, next_npc = ?, entries_json = ?, updated_at = ?
       WHERE sect = ? AND tier = ? AND ver = ?${cond ? ` AND ${cond}` : ""}`,
    )
    .bind(row.ver, row.nextNpc, row.entriesJson, now, row.sect, row.tier, expectedVer, ...condArgs);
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
    shadows: ShadowRow[];
    ladders: LadderRow[];
    boards: { board: string; scope: string; accountId: string; score: number; updatedAt: number }[];
    inbox: (NewsRow & { id: number })[];
    /** ON-04: the announcements, chat lines, reports and first-time keys. */
    feedRows: ReturnType<MemoryFeed["dump"]>;
  };
}

export function memoryStore(): MemoryStore {
  const accounts = new Map<string, { id: string; tokenHash: string; createdAt: number; name: string | null }>();
  const runs = new Map<string, PartRow & { updatedAt: number }>();
  const legacies = new Map<string, PartRow>();
  const members = new Map<string, MemberRow & { joinedAt: number }>();
  // ON-03
  const shadows = new Map<string, ShadowRow>();
  const ladders = new Map<string, LadderRow>();
  const duels = new Map<string, DuelRow>();
  type BoardRow = { board: string; scope: string; accountId: string; score: number; updatedAt: number };
  const boards = new Map<string, BoardRow>();
  const inboxRows: (NewsRow & { id: number })[] = [];
  let inboxId = 0;
  const memFeed = memoryFeed((accountId) => shadows.get(accountId)?.publicId ?? null);

  const putShadow = (s: ShadowRow): void => {
    const old = shadows.get(s.accountId);
    shadows.set(s.accountId, { ...s, publicId: old?.publicId ?? s.publicId });
  };
  const putScore = (b: BoardWrite & { accountId: string }, now: number): void => {
    const key = `${b.board}\u0000${b.accountId}`;
    const old = boards.get(key);
    const score = b.mode === "add" ? (old?.score ?? 0) + b.value : b.value;
    boards.set(key, { board: b.board, scope: b.scope, accountId: b.accountId, score, updatedAt: now });
  };
  const rowsOf = (board: string, scope: string | null): BoardRow[] =>
    [...boards.values()].filter((r) => r.board === board && (scope === null || r.scope === scope) && r.score > 0);

  return {
    feed: memFeed.store,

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
      if (w.shadow) putShadow(w.shadow);
      for (const b of w.scores ?? []) putScore({ ...b, accountId }, w.now);
      if (w.feed) memFeed.apply(w.feed);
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

    // ON-03 -------------------------------------------------------------

    async loadShadow(accountId) {
      const s = shadows.get(accountId);
      return s ? { ...s } : null;
    },

    async shadowByPublicId(publicId) {
      const s = [...shadows.values()].find((x) => x.publicId === publicId);
      return s ? { ...s } : null;
    },

    async shadowsOf(accountIds) {
      return accountIds.flatMap((id) => {
        const s = shadows.get(id);
        return s ? [{ ...s }] : [];
      });
    },

    async loadLadder(sect, tier) {
      const l = ladders.get(`${sect}\u0000${tier}`);
      return l ? { ...l } : null;
    },

    async putLadder(row, expectedVer, news) {
      const key = `${row.sect}\u0000${row.tier}`;
      const now = ladders.get(key);
      if (expectedVer === null ? now !== undefined : now?.ver !== expectedVer) return false;
      ladders.set(key, { ...row });
      if (news && expectedVer !== null) inboxRows.push({ ...news, id: ++inboxId });
      return true;
    },

    async loadDuel(accountId) {
      const d = duels.get(accountId);
      return d ? { ...d } : null;
    },

    async saveDuel(row, expectedSeq, end) {
      const now = duels.get(row.accountId);
      if (expectedSeq === 0 ? now !== undefined : now?.seq !== expectedSeq) return { saved: false, ladder: false };
      let ladder = false;
      const lad = end?.ladder;
      const key = lad ? `${lad.row.sect}\u0000${lad.row.tier}` : "";
      const ladderAt = lad !== undefined && ladders.get(key)?.ver === lad.expectedVer;
      if (end?.news && (!end.newsNeedsLadder || !lad || ladderAt)) inboxRows.push({ ...end.news, id: ++inboxId });
      for (const s of end?.scores ?? []) putScore(s, row.updatedAt);
      if (end?.feed && (!lad || ladderAt)) memFeed.apply(end.feed);
      if (lad && ladderAt) {
        ladders.set(key, { ...lad.row });
        ladder = true;
      }
      duels.set(row.accountId, { ...row });
      return { saved: true, ladder };
    },

    async boardPage(board, scope, limit, offset) {
      return rowsOf(board, scope)
        .sort((a, b) => b.score - a.score || a.updatedAt - b.updatedAt || (a.accountId < b.accountId ? -1 : 1))
        .flatMap((r) => {
          const s = shadows.get(r.accountId);
          return s ? [{ accountId: r.accountId, score: r.score, publicId: s.publicId, payloadJson: s.payloadJson }] : [];
        })
        .slice(offset, offset + limit);
    },

    async boardRank(board, scope, accountId) {
      const all = rowsOf(board, scope);
      const mine = all.find((r) => r.accountId === accountId);
      if (!mine) return null;
      return { rank: all.filter((r) => r.score > mine.score).length + 1, score: mine.score };
    },

    async inbox(accountId, afterId, limit) {
      return inboxRows
        .filter((r) => r.accountId === accountId && r.id > afterId)
        .sort((a, b) => b.id - a.id)
        .slice(0, limit)
        .map((r) => ({ id: r.id, at: r.at, kind: r.kind, payloadJson: r.payloadJson }));
    },

    async inboxCounts(accountId) {
      const out: Record<string, number> = {};
      for (const r of inboxRows) if (r.accountId === accountId) out[r.kind] = (out[r.kind] ?? 0) + 1;
      return out;
    },

    dump() {
      return {
        feedRows: memFeed.dump(),
        accounts: [...accounts.values()].map((a) => ({ ...a })),
        runs: [...runs.entries()].map(([accountId, r]) => ({ accountId, ...r })),
        legacies: [...legacies.entries()].map(([accountId, l]) => ({ accountId, ...l })),
        members: [...members.entries()].map(([accountId, m]) => ({ accountId, ...m })),
        shadows: [...shadows.values()].map((s) => ({ ...s })),
        ladders: [...ladders.values()].map((l) => ({ ...l })),
        boards: [...boards.values()].map((b) => ({ ...b })),
        inbox: inboxRows.map((r) => ({ ...r })),
      };
    },
  };
}
