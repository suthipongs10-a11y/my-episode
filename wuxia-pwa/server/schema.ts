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
];

/** The statements as one SQL file, as server/schema.sql holds them. */
export function schemaSql(): string {
  return `${SCHEMA_STATEMENTS.map((s) => `${s};`).join("\n\n")}\n`;
}
