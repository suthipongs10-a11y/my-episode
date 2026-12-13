-- Meshy credits spent per task. A row is written before the task is created,
-- so the monthly and per-job credit ceilings hold even if the Worker stops
-- mid-call; a failed task is settled to 0 (Meshy refunds it).
CREATE TABLE meshy_ledger (
  task_id    TEXT PRIMARY KEY,
  job_id     TEXT NOT NULL,
  kind       TEXT NOT NULL,
  credits    INTEGER NOT NULL CHECK (credits >= 0),
  created_at INTEGER NOT NULL
);
CREATE INDEX meshy_ledger_job ON meshy_ledger (job_id);
CREATE INDEX meshy_ledger_time ON meshy_ledger (created_at);

-- Animations bought once and reused for every character: every Meshy rig
-- shares one skeleton, so a clip made on one character plays on all of them.
CREATE TABLE anim_library (
  action_id  TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  r2_key     TEXT NOT NULL,
  job_id     TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
