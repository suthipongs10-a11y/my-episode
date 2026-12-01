-- Insight Forge schema (SPEC section 10). Money is stored as integer micro-USD
-- so that ceilings are compared without floating-point drift. Times are epoch ms.

CREATE TABLE jobs (
  id             TEXT PRIMARY KEY,
  type           TEXT NOT NULL,
  title          TEXT NOT NULL,
  status         TEXT NOT NULL CHECK (status IN (
                   'proposed','approved','running','succeeded','failed',
                   'budget_stopped','cancelled','rejected','expired')),
  requested_by   TEXT NOT NULL,
  repo           TEXT NOT NULL,
  ref            TEXT NOT NULL,
  order_json     TEXT NOT NULL,
  estimate_json  TEXT NOT NULL,
  est_min_micro  INTEGER NOT NULL CHECK (est_min_micro >= 0),
  est_max_micro  INTEGER NOT NULL CHECK (est_max_micro >= est_min_micro),
  requested_cap_micro INTEGER NOT NULL CHECK (requested_cap_micro >= 0),
  cap_micro      INTEGER NOT NULL CHECK (cap_micro >= 0),
  spent_micro    INTEGER NOT NULL DEFAULT 0 CHECK (spent_micro >= 0),
  reserved_micro INTEGER NOT NULL DEFAULT 0 CHECK (reserved_micro >= 0),
  progress_json  TEXT,
  state_json     TEXT,
  result_json    TEXT,
  error          TEXT,
  proposed_at    INTEGER NOT NULL,
  approved_at    INTEGER,
  started_at     INTEGER,
  finished_at    INTEGER
);
CREATE INDEX jobs_status ON jobs (status, proposed_at);

CREATE TABLE ledger (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id             TEXT NOT NULL REFERENCES jobs (id),
  at                 INTEGER NOT NULL,
  model              TEXT NOT NULL,
  input_tokens       INTEGER NOT NULL CHECK (input_tokens >= 0),
  output_tokens      INTEGER NOT NULL CHECK (output_tokens >= 0),
  cache_write_tokens INTEGER NOT NULL CHECK (cache_write_tokens >= 0),
  cache_read_tokens  INTEGER NOT NULL CHECK (cache_read_tokens >= 0),
  is_batch           INTEGER NOT NULL DEFAULT 0,
  cost_micro         INTEGER NOT NULL CHECK (cost_micro >= 0)
);
CREATE INDEX ledger_job ON ledger (job_id);
CREATE INDEX ledger_at ON ledger (at);

CREATE TABLE batches (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id     TEXT NOT NULL REFERENCES jobs (id),
  batch_id   TEXT NOT NULL,
  stage      TEXT NOT NULL,
  status     TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX batches_job ON batches (job_id);

-- Per-job proxy tokens. Only the SHA-256 of the token is stored.
CREATE TABLE job_tokens (
  token_hash TEXT PRIMARY KEY,
  job_id     TEXT NOT NULL REFERENCES jobs (id),
  scope_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX job_tokens_job ON job_tokens (job_id);

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- SPEC section 11: every approval, rejection and settings change is recorded.
CREATE TABLE audit_log (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  at     INTEGER NOT NULL,
  actor  TEXT NOT NULL,
  action TEXT NOT NULL,
  job_id TEXT,
  detail TEXT
);

-- Fixed-window counters for the MCP endpoint.
CREATE TABLE rate_limits (
  bucket       TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL,
  PRIMARY KEY (bucket, window_start)
);
