CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  name TEXT
);

CREATE TABLE IF NOT EXISTS legacy (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  version INTEGER NOT NULL,
  state_json TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS runs (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  version INTEGER NOT NULL,
  state_json TEXT NOT NULL,
  rev INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS world_members (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  city TEXT NOT NULL,
  sect TEXT,
  joined_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS world_members_city ON world_members (city);
