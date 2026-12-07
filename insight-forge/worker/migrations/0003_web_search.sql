-- Web searches billed on each request, priced per search on top of tokens.
ALTER TABLE ledger ADD COLUMN web_searches INTEGER NOT NULL DEFAULT 0;
