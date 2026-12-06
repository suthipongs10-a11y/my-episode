// ON-07b: the secret quests' tables, appended to server/schema.ts
// SCHEMA_STATEMENTS after the market's (the guards use market_guard).
// Add-only and re-runnable like the rest.
export const QUEST_SCHEMA_STATEMENTS: readonly string[] = [
  // The account's secret seed: it picks one trigger of each line, for good.
  // Drawn by the server the first time it is needed; never sent anywhere.
  `CREATE TABLE IF NOT EXISTS quest_seeds (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  seed INTEGER NOT NULL
)`,
  // One row per account and line, once the account's trigger first counted.
  //   status    counting | active | done
  //   step      the step waiting for a choice while active; 0 otherwise
  //   progress_json  the trigger's progress (src/engine/quest.ts Progress)
  //   ending    good | good_full (the quota was full: fragments) | consolation
  //   ver       moves with every write; the guards check it
  `CREATE TABLE IF NOT EXISTS quest_lines (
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
)`,
  `CREATE INDEX IF NOT EXISTS quest_lines_status ON quest_lines (account_id, status)`,
  // Every relic born, each with its own serial: from a quest (counted against
  // the world quota of its period) or from the smith. young: the account was
  // at most quota.youngDays old (the half of the quota kept for them).
  `CREATE TABLE IF NOT EXISTS relics (
  serial INTEGER PRIMARY KEY AUTOINCREMENT,
  relic TEXT NOT NULL,
  owner TEXT NOT NULL REFERENCES accounts(id),
  source TEXT NOT NULL,
  quest TEXT,
  period INTEGER NOT NULL,
  young INTEGER NOT NULL,
  born_at INTEGER NOT NULL,
  born_city TEXT NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS relics_quota ON relics (relic, period, source, young)`,
  `CREATE INDEX IF NOT EXISTS relics_owner ON relics (owner)`,
];
