// The server's tables (ON-01), as statements that can run any number of
// times. server/schema.sql holds the same text for `wrangler d1 execute`;
// tests/on01_server.test.ts checks the two agree.
//
// rev: runs.rev goes up by one with every action, and legacy.rev always moves
// with it in the same transaction. Both writes are conditional on the rev the
// request started from, so of two requests made from the same rev exactly one
// is saved, run and legacy together. rev never goes back, across lives too.
import { MARKET_SCHEMA_STATEMENTS } from "./marketSchema";
import { QUEST_SCHEMA_STATEMENTS } from "./questSchema";

export const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  name TEXT
)`,
  `CREATE TABLE IF NOT EXISTS legacy (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  version INTEGER NOT NULL,
  state_json TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 0
)`,
  `CREATE TABLE IF NOT EXISTS runs (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  version INTEGER NOT NULL,
  state_json TEXT NOT NULL,
  rev INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`,
  // ON-02: where each player lives in the world. One row per account with a
  // life: its birth city (drawn by the server when the life began) and the sect
  // it is a disciple of (null before joining one). The run holds the same
  // values; this table is what the server counts and ranks by. An account whose
  // life began before ON-02 gets its row the next time it is loaded (api.ts).
  `CREATE TABLE IF NOT EXISTS world_members (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  city TEXT NOT NULL,
  sect TEXT,
  joined_at INTEGER NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS world_members_city ON world_members (city)`,
  // ON-03: the shadow a player leaves when they sleep (src/engine/arena.ts
  // ShadowPayload: no RNG, no bag, no coins). public_id is the only name the
  // world knows the account by: drawn at random once, never derived from the id.
  `CREATE TABLE IF NOT EXISTS shadows (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  public_id TEXT NOT NULL UNIQUE,
  tier TEXT NOT NULL,
  city TEXT NOT NULL,
  sect TEXT,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`,
  // ON-03: one row per sect and tier. entries_json is the whole order (rank 1
  // first), so a rank can never be held twice; every write is conditional on
  // `ver` and moves it by one.
  `CREATE TABLE IF NOT EXISTS ladders (
  sect TEXT NOT NULL,
  tier TEXT NOT NULL,
  ver INTEGER NOT NULL,
  seed INTEGER NOT NULL,
  next_npc INTEGER NOT NULL,
  entries_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (sect, tier)
)`,
  // ON-03: each account's current or last duel, its daily challenge count (by
  // the server's calendar) and its record as a challenger. Every write is
  // conditional on `seq` and moves it by one.
  `CREATE TABLE IF NOT EXISTS duels (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  seq INTEGER NOT NULL,
  status TEXT NOT NULL,
  duel_json TEXT NOT NULL,
  quota_day INTEGER NOT NULL,
  quota_used INTEGER NOT NULL,
  wins INTEGER NOT NULL,
  losses INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`,
  // ON-03: one score per board and account; scope is the account's city, or
  // '-' for the hidden sect's disciples (on no city's board).
  `CREATE TABLE IF NOT EXISTS boards (
  board TEXT NOT NULL,
  scope TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  score INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (board, account_id)
)`,
  `CREATE INDEX IF NOT EXISTS boards_rank ON boards (board, scope, score)`,
  // ON-03: what happened to a player while they were away (a challenge lost or held).
  `CREATE TABLE IF NOT EXISTS inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS inbox_account ON inbox (account_id, id)`,
  ...MARKET_SCHEMA_STATEMENTS,
  // ON-07b: the secret quests and the relics born (after the market: they use market_guard)
  ...QUEST_SCHEMA_STATEMENTS,
  // ON-04: the announcements. Written only by the server, with the step that
  // earned them; scope is 'empire' or a city id. The oldest are deleted as new
  // ones are written (empire.json feed.keep).
  `CREATE TABLE IF NOT EXISTS feed (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  scope TEXT NOT NULL,
  payload_json TEXT NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS feed_scope ON feed (scope, id)`,
  // ON-04: announcements that may be written once (the first to beat a boss).
  `CREATE TABLE IF NOT EXISTS feed_firsts (
  subject TEXT PRIMARY KEY,
  at INTEGER NOT NULL
)`,
  // ON-04: the chat. channel is 'empire', 'city:<id>' or 'sect:<id>'.
  `CREATE TABLE IF NOT EXISTS chat (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  channel TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL,
  text TEXT NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS chat_channel ON chat (channel, id)`,
  `CREATE INDEX IF NOT EXISTS chat_account ON chat (account_id, at)`,
  // ON-04: one report per account and message; a message reported by enough
  // accounts is hidden from everyone.
  `CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  reporter TEXT NOT NULL REFERENCES accounts(id),
  chat_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  UNIQUE (reporter, chat_id)
)`,
  `CREATE INDEX IF NOT EXISTS reports_chat ON reports (chat_id)`,
];

/** The statements as one SQL file, as server/schema.sql holds them. */
export function schemaSql(): string {
  return `${SCHEMA_STATEMENTS.map((s) => `${s};`).join("\n\n")}\n`;
}
