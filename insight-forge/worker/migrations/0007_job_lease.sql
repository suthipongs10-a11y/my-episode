-- A per-job lease: only the holder may run a job's step (start, tick). Two
-- cron rounds, or a request-started job and a cron round, can otherwise run
-- the same job at once and pay twice for the same work.
ALTER TABLE jobs ADD COLUMN lease_until INTEGER;
