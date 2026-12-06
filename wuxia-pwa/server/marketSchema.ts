// ON-07c: the market's tables, appended to server/schema.ts SCHEMA_STATEMENTS.
// Add-only and re-runnable like the rest.
//
// Money and goods live in four places, and server/market.ts moves them only in
// one D1 batch per change, guarded on every row it read (runs.rev, a listing's
// or a lot's ver):
//   runs.state_json   a run's coins, bag and stable
//   listings / lots   goods in escrow (qty of open listings, every open lot),
//                     and a lot's top bid held from its bidder
//   mailbox           what waits for its owner to claim (claimed_at NULL)
//   fees              listings.list_fee, lots.deposit_fee and trade_log.fee:
//                     coins that left the world
export const MARKET_SCHEMA_STATEMENTS: readonly string[] = [
  // Never holds a row. A batch's guard inserts NULL here when a condition it
  // read no longer holds; the NOT NULL fails and D1 rolls the whole batch back.
  `CREATE TABLE IF NOT EXISTS market_guard (
  ok INTEGER NOT NULL
)`,
  // The central market. qty is what is left of the stack; seller_name is the
  // name (or the hidden sect's alias) shown, fixed when listed.
  `CREATE TABLE IF NOT EXISTS listings (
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
)`,
  `CREATE INDEX IF NOT EXISTS listings_browse ON listings (status, category, unit_price)`,
  `CREATE INDEX IF NOT EXISTS listings_due ON listings (status, expires_at)`,
  `CREATE INDEX IF NOT EXISTS listings_seller ON listings (seller, status)`,
  // The auction house. round_at is the scheduled close of the lot's round;
  // ends_at is when this lot closes (later after a late bid). top_bid is held
  // from top_bidder's run while the lot is open.
  `CREATE TABLE IF NOT EXISTS lots (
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
)`,
  `CREATE INDEX IF NOT EXISTS lots_browse ON lots (status, category, round_at)`,
  `CREATE INDEX IF NOT EXISTS lots_due ON lots (status, ends_at)`,
  `CREATE INDEX IF NOT EXISTS lots_seller ON lots (seller, status)`,
  `CREATE INDEX IF NOT EXISTS lots_bidder ON lots (top_bidder, status)`,
  // Audit 2026-12-06: the reads below scanned every lot or listing ever made
  // (the last round's results; a filter by item with no category), or sorted
  // every open listing for each page of the market's front page.
  `CREATE INDEX IF NOT EXISTS lots_round ON lots (round_at, status)`,
  `CREATE INDEX IF NOT EXISTS lots_item ON lots (status, item, ends_at)`,
  `CREATE INDEX IF NOT EXISTS listings_item ON listings (status, item, unit_price)`,
  `CREATE INDEX IF NOT EXISTS listings_price ON listings (status, unit_price)`,
  `CREATE INDEX IF NOT EXISTS listings_time ON listings (status, created_at)`,
  // What waits for a player: goods bought or returned, coins from a sale or a
  // refund. kind: coins | item | beast. claimed_at is set once, by a claim
  // saved with the run.
  `CREATE TABLE IF NOT EXISTS mailbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  item TEXT,
  qty INTEGER NOT NULL,
  coins INTEGER NOT NULL,
  text TEXT NOT NULL,
  claimed_at INTEGER
)`,
  `CREATE INDEX IF NOT EXISTS mailbox_account ON mailbox (account_id, claimed_at, id)`,
  // Every sale: who sold what to whom, for how much, and the fee that left the world.
  `CREATE TABLE IF NOT EXISTS trade_log (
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
)`,
  `CREATE INDEX IF NOT EXISTS trade_log_at ON trade_log (at)`,
];
