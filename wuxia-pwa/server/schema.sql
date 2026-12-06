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

CREATE TABLE IF NOT EXISTS market_guard (
  ok INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seller TEXT NOT NULL REFERENCES accounts(id),
  seller_name TEXT NOT NULL,
  seller_pub TEXT,
  goods_kind TEXT NOT NULL,
  item TEXT NOT NULL,
  category TEXT NOT NULL,
  qty INTEGER NOT NULL,
  qty_listed INTEGER NOT NULL,
  unit_price INTEGER NOT NULL,
  list_fee INTEGER NOT NULL,
  sale_pct INTEGER NOT NULL,
  status TEXT NOT NULL,
  ver INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  closed_at INTEGER
);

CREATE INDEX IF NOT EXISTS listings_browse ON listings (status, category, unit_price);

CREATE INDEX IF NOT EXISTS listings_due ON listings (status, expires_at);

CREATE INDEX IF NOT EXISTS listings_seller ON listings (seller, status);

CREATE TABLE IF NOT EXISTS lots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seller TEXT NOT NULL REFERENCES accounts(id),
  seller_name TEXT NOT NULL,
  seller_pub TEXT,
  goods_kind TEXT NOT NULL,
  item TEXT NOT NULL,
  category TEXT NOT NULL,
  qty INTEGER NOT NULL,
  opening INTEGER NOT NULL,
  bid_max INTEGER NOT NULL,
  deposit_fee INTEGER NOT NULL,
  close_pct INTEGER NOT NULL,
  round_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  top_bid INTEGER NOT NULL,
  top_bidder TEXT,
  top_name TEXT,
  bids INTEGER NOT NULL,
  status TEXT NOT NULL,
  ver INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  closed_at INTEGER
);

CREATE INDEX IF NOT EXISTS lots_browse ON lots (status, category, round_at);

CREATE INDEX IF NOT EXISTS lots_due ON lots (status, ends_at);

CREATE INDEX IF NOT EXISTS lots_seller ON lots (seller, status);

CREATE INDEX IF NOT EXISTS lots_bidder ON lots (top_bidder, status);

CREATE INDEX IF NOT EXISTS lots_round ON lots (round_at, status);

CREATE INDEX IF NOT EXISTS lots_item ON lots (status, item, ends_at);

CREATE INDEX IF NOT EXISTS listings_item ON listings (status, item, unit_price);

CREATE INDEX IF NOT EXISTS listings_price ON listings (status, unit_price);

CREATE INDEX IF NOT EXISTS listings_time ON listings (status, created_at);

CREATE TABLE IF NOT EXISTS mailbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  item TEXT,
  qty INTEGER NOT NULL,
  coins INTEGER NOT NULL,
  text TEXT NOT NULL,
  claimed_at INTEGER
);

CREATE INDEX IF NOT EXISTS mailbox_account ON mailbox (account_id, claimed_at, id);

CREATE TABLE IF NOT EXISTS trade_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  venue TEXT NOT NULL,
  ref INTEGER NOT NULL,
  seller TEXT NOT NULL,
  buyer TEXT NOT NULL,
  goods_kind TEXT NOT NULL,
  item TEXT NOT NULL,
  qty INTEGER NOT NULL,
  price INTEGER NOT NULL,
  fee INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS trade_log_at ON trade_log (at);

CREATE TABLE IF NOT EXISTS quest_seeds (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  seed INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS world_seed (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  seed INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS quest_lines (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  quest TEXT NOT NULL,
  status TEXT NOT NULL,
  step INTEGER NOT NULL,
  progress_json TEXT NOT NULL,
  ending TEXT,
  ver INTEGER NOT NULL,
  started_at INTEGER,
  updated_at INTEGER NOT NULL,
  ended_at INTEGER,
  PRIMARY KEY (account_id, quest)
);

CREATE INDEX IF NOT EXISTS quest_lines_status ON quest_lines (account_id, status);

CREATE TABLE IF NOT EXISTS relics (
  serial INTEGER PRIMARY KEY AUTOINCREMENT,
  relic TEXT NOT NULL,
  owner TEXT NOT NULL REFERENCES accounts(id),
  source TEXT NOT NULL,
  quest TEXT,
  period INTEGER NOT NULL,
  young INTEGER NOT NULL,
  born_at INTEGER NOT NULL,
  born_city TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS relics_quota ON relics (relic, period, source, young);

CREATE INDEX IF NOT EXISTS relics_owner ON relics (owner);

CREATE TABLE IF NOT EXISTS wanderer_marks (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  mark TEXT NOT NULL,
  progress_json TEXT NOT NULL,
  ver INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, mark)
);

CREATE TABLE IF NOT EXISTS wanderer_trades (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  wanderer TEXT NOT NULL,
  offer TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (account_id, wanderer, offer)
);

CREATE TABLE IF NOT EXISTS feed (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  scope TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS feed_scope ON feed (scope, id);

CREATE TABLE IF NOT EXISTS feed_firsts (
  subject TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS chat (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  channel TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL,
  text TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS chat_channel ON chat (channel, id);

CREATE INDEX IF NOT EXISTS chat_account ON chat (account_id, at);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  reporter TEXT NOT NULL REFERENCES accounts(id),
  chat_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  UNIQUE (reporter, chat_id)
);

CREATE INDEX IF NOT EXISTS reports_chat ON reports (chat_id);
