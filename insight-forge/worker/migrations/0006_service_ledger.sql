-- Spending on outside services other than Claude and Meshy (Gemini images in
-- micro-USD, Cartesia voice in credits). A row is written before each call,
-- in one statement that checks the job's ceiling and the service's monthly
-- ceiling, then settled to what the call really cost (0 if it failed).
CREATE TABLE service_ledger (
  entry_id   TEXT PRIMARY KEY,
  service    TEXT NOT NULL,
  job_id     TEXT NOT NULL,
  kind       TEXT NOT NULL,
  amount     INTEGER NOT NULL CHECK (amount >= 0),
  created_at INTEGER NOT NULL
);
CREATE INDEX service_ledger_job ON service_ledger (service, job_id);
CREATE INDEX service_ledger_time ON service_ledger (service, created_at);
