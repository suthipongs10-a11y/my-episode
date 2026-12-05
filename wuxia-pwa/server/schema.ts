// The server's tables (ON-01), as statements that can run any number of
// times. server/schema.sql holds the same text for `wrangler d1 execute`;
// tests/on01_server.test.ts checks the two agree.
//
// rev: runs.rev goes up by one with every action, and legacy.rev always moves
// with it in the same transaction. Both writes are conditional on the rev the
// request started from, so of two requests made from the same rev exactly one
// is saved, run and legacy together. rev never goes back, across lives too.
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
];

/** The statements as one SQL file, as server/schema.sql holds them. */
export function schemaSql(): string {
  return `${SCHEMA_STATEMENTS.map((s) => `${s};`).join("\n\n")}\n`;
}
