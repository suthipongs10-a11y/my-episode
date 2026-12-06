// Where the server keeps the feed (announcements), the chat and its reports
// (ON-04). Two stores with the same promises: d1Feed() on Cloudflare D1 and
// memoryFeed() for tests that do not need SQL. Both are reached through the
// Store (store.ts keeps one as `store.feed`), and both can also join a step's
// transaction: a step that is not saved writes no announcement
// (feedStatements for D1, memoryFeed().apply for memory).
//
// Rows hold no account id that leaves the server: the feed keeps only a
// payload (text and the name told), the chat keeps the account id to count a
// player's rate and to know whose line it is, and neither route returns it.
import type { D1Database, D1PreparedStatement } from "./store";

/** One announcement to write. */
export interface FeedWrite {
  at: number;
  kind: string;
  /** "empire", or a city id. */
  scope: string;
  payloadJson: string;
  /** Written only if no announcement with this key was ever written (the first to beat a boss). */
  once?: string;
}

export interface FeedBatch {
  rows: FeedWrite[];
  /** Rows kept: the older ones are deleted while writing. */
  keep: number;
}

export interface FeedRowOut {
  id: number;
  at: number;
  kind: string;
  scope: string;
  payloadJson: string;
}

export interface FeedQuery {
  scopes: readonly string[];
  /** Rows with an id above this. */
  after: number;
  /** Rows with an id below this (older ones), null for no limit. */
  before: number | null;
  limit: number;
}

export interface ChatWrite {
  at: number;
  channel: string;
  accountId: string;
  name: string;
  text: string;
}

export interface ChatRowOut {
  id: number;
  at: number;
  name: string;
  text: string;
  accountId: string;
  /** The author's public id when they have a shadow. */
  publicId: string | null;
}

export interface FeedStore {
  /** Writes announcements on their own (not inside a step). */
  add(batch: FeedBatch): Promise<void>;
  /** Newest first. */
  page(q: FeedQuery): Promise<FeedRowOut[]>;
  /** A chat line; `keep` newest of the channel stay. */
  addChat(w: ChatWrite, keep: number): Promise<void>;
  /** The newest `limit` lines of a channel above `after`, oldest first, the hidden ones left out (those reported by `hideAt` accounts). */
  chatPage(channel: string, after: number, limit: number, hideAt: number): Promise<ChatRowOut[]>;
  /** How many lines the account wrote at or after `since` (ms). */
  chatSince(accountId: string, since: number): Promise<number>;
  chatOf(id: number): Promise<{ id: number; channel: string; accountId: string } | null>;
  /** A report; the same account reporting the same line again is not counted twice. */
  report(w: { reporter: string; chatId: number; reason: string; at: number }): Promise<{ counted: boolean; total: number }>;
}

// ---------------------------------------------------------------------------
// D1

/**
 * The statements that write `batch`, each applying only while `cond` (bound
 * with `condArgs`) holds, for a step's batch to carry.
 */
export function feedStatements(db: D1Database, batch: FeedBatch, cond: string, condArgs: unknown[]): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  for (const r of batch.rows) {
    if (r.once !== undefined) {
      out.push(
        db
          .prepare(
            `INSERT INTO feed (at, kind, scope, payload_json) SELECT ?, ?, ?, ? WHERE ${cond}
             AND NOT EXISTS (SELECT 1 FROM feed_firsts WHERE subject = ?)`,
          )
          .bind(r.at, r.kind, r.scope, r.payloadJson, ...condArgs, r.once),
        db.prepare(`INSERT OR IGNORE INTO feed_firsts (subject, at) SELECT ?, ? WHERE ${cond}`).bind(r.once, r.at, ...condArgs),
      );
    } else {
      out.push(db.prepare(`INSERT INTO feed (at, kind, scope, payload_json) SELECT ?, ?, ?, ? WHERE ${cond}`).bind(r.at, r.kind, r.scope, r.payloadJson, ...condArgs));
    }
  }
  if (batch.rows.length > 0) {
    out.push(db.prepare(`DELETE FROM feed WHERE id <= (SELECT COALESCE(MAX(id), 0) FROM feed) - ? AND ${cond}`).bind(batch.keep, ...condArgs));
  }
  return out;
}

const TRUE = "1 = 1";

export function d1Feed(db: D1Database): FeedStore {
  return {
    async add(batch) {
      const statements = feedStatements(db, batch, TRUE, []);
      if (statements.length > 0) await db.batch(statements);
    },

    async page(q) {
      const marks = q.scopes.map(() => "?").join(", ");
      const { results } = await db
        .prepare(
          `SELECT id, at, kind, scope, payload_json FROM feed
           WHERE scope IN (${marks}) AND id > ? AND (? IS NULL OR id < ?) ORDER BY id DESC LIMIT ?`,
        )
        .bind(...q.scopes, q.after, q.before, q.before, q.limit)
        .all<{ id: number; at: number; kind: string; scope: string; payload_json: string }>();
      return results.map((r) => ({ id: Number(r.id), at: Number(r.at), kind: r.kind, scope: r.scope, payloadJson: r.payload_json }));
    },

    async addChat(w, keep) {
      await db.batch([
        db.prepare("INSERT INTO chat (at, channel, account_id, name, text) VALUES (?, ?, ?, ?, ?)").bind(w.at, w.channel, w.accountId, w.name, w.text),
        db
          .prepare("DELETE FROM chat WHERE channel = ? AND id NOT IN (SELECT id FROM chat WHERE channel = ? ORDER BY id DESC LIMIT ?)")
          .bind(w.channel, w.channel, keep),
        db.prepare("DELETE FROM reports WHERE chat_id NOT IN (SELECT id FROM chat)"),
      ]);
    },

    async chatPage(channel, after, limit, hideAt) {
      const { results } = await db
        .prepare(
          `SELECT c.id, c.at, c.name, c.text, c.account_id, s.public_id FROM chat c
           LEFT JOIN shadows s ON s.account_id = c.account_id
           WHERE c.channel = ? AND c.id > ? AND (SELECT COUNT(*) FROM reports r WHERE r.chat_id = c.id) < ?
           ORDER BY c.id DESC LIMIT ?`,
        )
        .bind(channel, after, hideAt, limit)
        .all<{ id: number; at: number; name: string; text: string; account_id: string; public_id: string | null }>();
      return results
        .map((r) => ({ id: Number(r.id), at: Number(r.at), name: r.name, text: r.text, accountId: r.account_id, publicId: r.public_id }))
        .reverse();
    },

    async chatSince(accountId, since) {
      const r = await db.prepare("SELECT COUNT(*) AS n FROM chat WHERE account_id = ? AND at >= ?").bind(accountId, since).first<{ n: number }>();
      return Number(r?.n ?? 0);
    },

    async chatOf(id) {
      const r = await db.prepare("SELECT id, channel, account_id FROM chat WHERE id = ?").bind(id).first<{ id: number; channel: string; account_id: string }>();
      return r ? { id: Number(r.id), channel: r.channel, accountId: r.account_id } : null;
    },

    async report(w) {
      const r = await db
        .prepare("INSERT OR IGNORE INTO reports (at, reporter, chat_id, reason) VALUES (?, ?, ?, ?)")
        .bind(w.at, w.reporter, w.chatId, w.reason)
        .run();
      const n = await db.prepare("SELECT COUNT(*) AS n FROM reports WHERE chat_id = ?").bind(w.chatId).first<{ n: number }>();
      return { counted: (r.meta.changes ?? 0) === 1, total: Number(n?.n ?? 0) };
    },
  };
}

// ---------------------------------------------------------------------------
// In memory, for tests. Every method does its checks and writes with no await
// in between.

export interface MemoryFeed {
  store: FeedStore;
  /** Writes a step's announcements (the memory Store calls it from saveStep). */
  apply(batch: FeedBatch): void;
  /** For a duel's end, alongside its other writes. */
  dump(): { feed: FeedRowOut[]; chat: (ChatWrite & { id: number })[]; reports: { chatId: number; reporter: string; reason: string }[]; firsts: string[] };
}

/** `shadowOf` gives the public id of an account (the memory Store's shadows). */
export function memoryFeed(shadowOf: (accountId: string) => string | null): MemoryFeed {
  let feed: FeedRowOut[] = [];
  const firsts = new Set<string>();
  let feedId = 0;
  let chat: (ChatWrite & { id: number })[] = [];
  let chatId = 0;
  let reports: { id: number; at: number; reporter: string; chatId: number; reason: string }[] = [];

  const apply = (batch: FeedBatch): void => {
    for (const r of batch.rows) {
      if (r.once !== undefined) {
        if (firsts.has(r.once)) continue;
        firsts.add(r.once);
      }
      feed.push({ id: ++feedId, at: r.at, kind: r.kind, scope: r.scope, payloadJson: r.payloadJson });
    }
    if (batch.rows.length > 0) feed = feed.filter((r) => r.id > feedId - batch.keep);
  };

  const store: FeedStore = {
    async add(batch) {
      apply(batch);
    },
    async page(q) {
      return feed
        .filter((r) => q.scopes.includes(r.scope) && r.id > q.after && (q.before === null || r.id < q.before))
        .sort((a, b) => b.id - a.id)
        .slice(0, q.limit)
        .map((r) => ({ ...r }));
    },
    async addChat(w, keep) {
      chat.push({ ...w, id: ++chatId });
      const mine = chat.filter((c) => c.channel === w.channel).sort((a, b) => b.id - a.id);
      const drop = new Set(mine.slice(keep).map((c) => c.id));
      chat = chat.filter((c) => !drop.has(c.id));
      reports = reports.filter((r) => chat.some((c) => c.id === r.chatId));
    },
    async chatPage(channel, after, limit, hideAt) {
      return chat
        .filter((c) => c.channel === channel && c.id > after && reports.filter((r) => r.chatId === c.id).length < hideAt)
        .sort((a, b) => b.id - a.id)
        .slice(0, limit)
        .reverse()
        .map((c) => ({ id: c.id, at: c.at, name: c.name, text: c.text, accountId: c.accountId, publicId: shadowOf(c.accountId) }));
    },
    async chatSince(accountId, since) {
      return chat.filter((c) => c.accountId === accountId && c.at >= since).length;
    },
    async chatOf(id) {
      const c = chat.find((x) => x.id === id);
      return c ? { id: c.id, channel: c.channel, accountId: c.accountId } : null;
    },
    async report(w) {
      const dup = reports.some((r) => r.reporter === w.reporter && r.chatId === w.chatId);
      if (!dup) reports.push({ id: reports.length + 1, at: w.at, reporter: w.reporter, chatId: w.chatId, reason: w.reason });
      return { counted: !dup, total: reports.filter((r) => r.chatId === w.chatId).length };
    },
  };

  return {
    store,
    apply,
    dump: () => ({
      feed: feed.map((r) => ({ ...r })),
      chat: chat.map((c) => ({ ...c })),
      reports: reports.map((r) => ({ chatId: r.chatId, reporter: r.reporter, reason: r.reason })),
      firsts: [...firsts],
    }),
  };
}
