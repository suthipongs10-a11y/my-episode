-- The worst-case cost reserved when a batch was submitted. A batch cannot be
-- stopped midway, so its reservation is held until its results are settled.
ALTER TABLE batches ADD COLUMN reserved_micro INTEGER NOT NULL DEFAULT 0;
-- custom_id -> pricing key, so results are priced as the model that was requested.
ALTER TABLE batches ADD COLUMN request_models TEXT NOT NULL DEFAULT '{}';
CREATE UNIQUE INDEX batches_batch_id ON batches (batch_id);
