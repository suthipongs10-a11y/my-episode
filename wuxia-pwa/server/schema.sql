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

CREATE TABLE IF NOT EXISTS shadows (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  public_id TEXT NOT NULL UNIQUE,
  tier TEXT NOT NULL,
  city TEXT NOT NULL,
  sect TEXT,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ladders (
  sect TEXT NOT NULL,
  tier TEXT NOT NULL,
  ver INTEGER NOT NULL,
  seed INTEGER NOT NULL,
  next_npc INTEGER NOT NULL,
  entries_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (sect, tier)
);

CREATE TABLE IF NOT EXISTS duels (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  seq INTEGER NOT NULL,
  status TEXT NOT NULL,
  duel_json TEXT NOT NULL,
  quota_day INTEGER NOT NULL,
  quota_used INTEGER NOT NULL,
  wins INTEGER NOT NULL,
  losses INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS boards (
  board TEXT NOT NULL,
  scope TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  score INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (board, account_id)
);

CREATE INDEX IF NOT EXISTS boards_rank ON boards (board, scope, score);

CREATE TABLE IF NOT EXISTS inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS inbox_account ON inbox (account_id, id);
