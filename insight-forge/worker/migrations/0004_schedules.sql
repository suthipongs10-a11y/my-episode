-- Recurring jobs. Creating a schedule in the owner API is a standing approval
-- for one order, run at most once a day within cap_micro per run.
CREATE TABLE schedules (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  order_json  TEXT NOT NULL,
  hour        INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
  cap_micro   INTEGER NOT NULL CHECK (cap_micro > 0),
  enabled     INTEGER NOT NULL DEFAULT 1,
  last_job_id TEXT,
  last_run_at INTEGER,
  last_error  TEXT,
  next_run_at INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX schedules_due ON schedules (enabled, next_run_at);

ALTER TABLE jobs ADD COLUMN schedule_id TEXT;
