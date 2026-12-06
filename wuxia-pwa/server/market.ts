// ON-07c on the server: the central market, the auction house and the
// mailbox. The rules and every number are the engine's (src/engine/market.ts);
// this file reads the rows, plans each change, and writes it as one D1 batch
// guarded on every row it read (server/marketDb.ts).
//
//   GET  /api/market?category=&item=&sort=price|time&order=asc|desc&page=&mine=1
//   POST /api/market/list    { rev?, offer, unitPrice }
//   POST /api/market/buy     { rev?, id, qty }
//   POST /api/market/cancel  { id }
//   GET  /api/auction?view=open|mine|bidding|past&category=&item=&page=
//   POST /api/auction/deposit { rev?, offer, opening }
//   POST /api/auction/bid     { rev?, id, amount }
//   POST /api/auction/withdraw { id }   (the seller's own lot, while it has no bid)
//   GET  /api/mailbox
//   POST /api/mailbox/claim   { rev?, ids } | { rev?, all: true }
//
// offer: { kind: "item", item, qty } | { kind: "beast", key }
//
// Money and goods: a run's coins, bag and stable are in its server-held
// state. Every change of a run here is a conditional write on its rev, in the
// same batch as the market rows it goes with, and moves legacy.rev with it
// (schema.ts). A conflict (the player acted, or another buyer came first) is
// planned again from what is stored now, up to TRIES times, then answered 409
// `busy`. Prices, owners and balances are never read from the client: it
// names a listing or a lot, a quantity and (for a bid) its offer; the rest is
// read here. Coins and goods only ever move between runs, escrow (open
// listings and lots, held bids) and mailboxes; the fees leave the world.
//
// Lots close, and listings expire, lazily: the first market, auction or
// mailbox read after the time settles up to `settlePerRequest` of each, each
// in its own batch guarded on the lot's ver, so a second settle writes nothing.
//
// A client that sends its rev is held to it on every try: a second copy of one
// request (a double tap, a retry while the first was in flight, a lost answer
// sent again) is answered stale_rev, never run twice. A request without a rev
// is planned against the run as it stands, so sending it twice does it twice.
//
// Write budget (rows): list 3, buy 6, cancel 2, deposit 3, bid at most 5,
// withdraw 2, claim (mails + 2), a sold lot's close 6, an unsold one 3.
import { announce } from "./feed";
import { z } from "zod";
import {
  aliasFor,
  auctionBounds,
  bidRefusal,
  claimMail,
  closingFee,
  depositQuote,
  endAfterBid,
  fillLine,
  type GameState,
  type Goods,
  goodsCategory,
  goodsId,
  goodsName,
  lastClose,
  listingQuote,
  type MailGoods,
  marketOf,
  type MarketRefusal,
  minBid,
  type Offer,
  offerGoods,
  payCoins,
  roundFor,
  RUN_SAVE_VERSION,
  sealedLips,
  serializeRun,
  takeOffer,
  tradeRefusal,
  withoutHistory,
} from "../src/engine";
import { authed, clientState, type ClientState, type Deps, fail, json, type Loaded, loadAccount, memberOf, optionalAuth, readJson } from "./api";
import { serverPools } from "./data";
import { guard, type MarketDb, type Sql, sql } from "./marketDb";

/** How many times a change is planned again after another write came first. */
export const TRIES = 4;
/** Mailbox entries in one answer, and in one claim. */
export const MAIL_PAGE = 50;
const MAX_PAGE = 1000;

// ---------------------------------------------------------------------------
// Types the screens read (re-exported for the client by src/platform/marketApi.ts)

export type GoodsKind = "item" | "beast";

export interface TraderView {
  /** The character's name, or the hidden sect's alias. */
  name: string;
  /** The card to open; null for the hidden sect's disciples and those with no card yet. */
  publicId: string | null;
}

export interface ListingView {
  id: number;
  kind: GoodsKind;
  /** items.json id, or pets.json id for a beast. */
  item: string;
  /** The item's kind, or "beast". */
  category: string;
  /** Left of the stack. */
  qty: number;
  qtyListed: number;
  unitPrice: number;
  seller: TraderView;
  createdAt: number;
  expiresAt: number;
  status: "open" | "sold" | "cancelled" | "expired";
  /** The viewer's own listing. */
  mine: boolean;
}

export interface LotView {
  id: number;
  kind: GoodsKind;
  item: string;
  category: string;
  qty: number;
  opening: number;
  /** 0 before the first bid. */
  topBid: number;
  /** The lowest bid it takes now. */
  minBid: number;
  /** No bid above this. */
  bidMax: number;
  bids: number;
  /** The leading bidder's name (alias in the hidden sect); null before the first bid. */
  topName: string | null;
  /** The round's scheduled close, and this lot's (later after a late bid). */
  roundAt: number;
  endsAt: number;
  /** withdrawn: taken back by its seller before any bid. */
  status: "open" | "sold" | "unsold" | "withdrawn";
  seller: TraderView;
  mine: boolean;
  /** The viewer holds the top bid. */
  leading: boolean;
}

export interface RoundView {
  /** The round a lot deposited now joins: its close, and when it stops taking lots. */
  closesAt: number;
  cutoffAt: number;
  /** The last round that closed. */
  lastClosedAt: number;
}

export interface MailView {
  id: number;
  at: number;
  kind: "coins" | GoodsKind;
  /** items.json or pets.json id; null for coins. */
  item: string | null;
  qty: number;
  coins: number;
  text: string;
}

export interface MarketPage<T> {
  page: number;
  pageSize: number;
  /** Another page follows. */
  more: boolean;
  entries: T[];
}

/** A refusal: its code (world/empire.json market.refusals has the sentence) and the engine's numbers when there are any. */
export interface MarketRefusalBody {
  ok: false;
  code: string;
  reason?: MarketRefusal | { code: string; left?: number };
}

/** What a change of the run answers with: the new rev and state, like /api/act. */
export interface RunChange {
  rev: number;
  state: ClientState;
}

// ---------------------------------------------------------------------------
// Rows

interface ListingRow {
  id: number;
  seller: string;
  seller_name: string;
  seller_pub: string | null;
  goods_kind: string;
  item: string;
  category: string;
  qty: number;
  qty_listed: number;
  unit_price: number;
  list_fee: number;
  sale_pct: number;
  status: string;
  ver: number;
  created_at: number;
  expires_at: number;
}

interface LotRow {
  id: number;
  seller: string;
  seller_name: string;
  seller_pub: string | null;
  goods_kind: string;
  item: string;
  category: string;
  qty: number;
  opening: number;
  bid_max: number;
  deposit_fee: number;
  close_pct: number;
  round_at: number;
  ends_at: number;
  top_bid: number;
  top_bidder: string | null;
  top_name: string | null;
  bids: number;
  status: string;
  ver: number;
}

interface MailRow {
  id: number;
  account_id: string;
  at: number;
  kind: string;
  item: string | null;
  qty: number;
  coins: number;
  text: string;
}

const kindOf = (k: string): GoodsKind => (k === "beast" ? "beast" : "item");
const goodsOfRow = (r: { goods_kind: string; item: string; qty: number }): Goods =>
  kindOf(r.goods_kind) === "beast" ? { kind: "beast", pet: r.item, qty: 1 } : { kind: "item", item: r.item, qty: Number(r.qty) };

function listingView(r: ListingRow, viewer: string | null): ListingView {
  return {
    id: Number(r.id),
    kind: kindOf(r.goods_kind),
    item: r.item,
    category: r.category,
    qty: Number(r.qty),
    qtyListed: Number(r.qty_listed),
    unitPrice: Number(r.unit_price),
    seller: { name: r.seller_name, publicId: r.seller_pub },
    createdAt: Number(r.created_at),
    expiresAt: Number(r.expires_at),
    status: (["open", "sold", "cancelled", "expired"].includes(r.status) ? r.status : "open") as ListingView["status"],
    mine: viewer !== null && r.seller === viewer,
  };
}

function lotView(deps: Deps, r: LotRow, viewer: string | null): LotView {
  return {
    id: Number(r.id),
    kind: kindOf(r.goods_kind),
    item: r.item,
    category: r.category,
    qty: Number(r.qty),
    opening: Number(r.opening),
    topBid: Number(r.top_bid),
    minBid: minBid(deps.data, Number(r.opening), Number(r.top_bid)),
    bidMax: Number(r.bid_max),
    bids: Number(r.bids),
    topName: r.top_name,
    roundAt: Number(r.round_at),
    endsAt: Number(r.ends_at),
    status: (["open", "sold", "unsold", "withdrawn"].includes(r.status) ? r.status : "open") as LotView["status"],
    seller: { name: r.seller_name, publicId: r.seller_pub },
    mine: viewer !== null && r.seller === viewer,
    leading: viewer !== null && r.top_bidder === viewer,
  };
}

function mailView(r: MailRow): MailView {
  const kind = r.kind === "coins" ? "coins" : kindOf(r.kind);
  return { id: Number(r.id), at: Number(r.at), kind, item: r.item, qty: Number(r.qty), coins: Number(r.coins), text: r.text };
}

function mailGoodsOf(r: MailRow): MailGoods {
  if (r.kind === "coins") return { kind: "coins", coins: Number(r.coins) };
  if (r.kind === "beast") return { kind: "beast", pet: r.item ?? "", qty: 1 };
  return { kind: "item", item: r.item ?? "", qty: Number(r.qty) };
}

// ---------------------------------------------------------------------------
// Statements

const LISTING_COLUMNS =
  "id, seller, seller_name, seller_pub, goods_kind, item, category, qty, qty_listed, unit_price, list_fee, sale_pct, status, ver, created_at, expires_at";
const LOT_COLUMNS =
  "id, seller, seller_name, seller_pub, goods_kind, item, category, qty, opening, bid_max, deposit_fee, close_pct, round_at, ends_at, top_bid, top_bidder, top_name, bids, status, ver";
const MAIL_COLUMNS = "id, account_id, at, kind, item, qty, coins, text";

/** The guard that the run (and the legacy that moves with it) is still at `rev`. */
export const runAt = (accountId: string, rev: number): Sql =>
  guard(
    "EXISTS (SELECT 1 FROM runs WHERE account_id = ? AND rev = ?) AND EXISTS (SELECT 1 FROM legacy WHERE account_id = ? AND rev = ?)",
    accountId,
    rev,
    accountId,
    rev,
  );

/** The run's new state at rev + 1, and its legacy's rev with it (the legacy's state does not change here). */
export function runWrites(accountId: string, rev: number, next: GameState, now: number): Sql[] {
  return [
    sql(
      "UPDATE runs SET version = ?, state_json = ?, rev = ?, updated_at = ? WHERE account_id = ? AND rev = ?",
      RUN_SAVE_VERSION,
      serializeRun(withoutHistory(next)),
      rev + 1,
      now,
      accountId,
      rev,
    ),
    sql("UPDATE legacy SET rev = ? WHERE account_id = ? AND rev = ?", rev + 1, accountId, rev),
  ];
}

function mailInsert(accountId: string, at: number, mail: MailGoods, text: string): Sql {
  if (mail.kind === "coins") {
    return sql("INSERT INTO mailbox (account_id, at, kind, item, qty, coins, text) VALUES (?, ?, 'coins', NULL, 0, ?, ?)", accountId, at, mail.coins, text);
  }
  return sql(
    "INSERT INTO mailbox (account_id, at, kind, item, qty, coins, text) VALUES (?, ?, ?, ?, ?, 0, ?)",
    accountId,
    at,
    mail.kind,
    goodsId(mail),
    mail.qty,
    text,
  );
}

function inboxInsert(accountId: string, at: number, kind: string, text: string): Sql {
  return sql("INSERT INTO inbox (account_id, at, kind, payload_json) VALUES (?, ?, ?, ?)", accountId, at, kind, JSON.stringify({ text }));
}

function tradeLog(at: number, venue: "market" | "auction", ref: number, seller: string, buyer: string, goods: Goods, price: number, fee: number): Sql {
  return sql(
    "INSERT INTO trade_log (at, venue, ref, seller, buyer, goods_kind, item, qty, price, fee) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    at,
    venue,
    ref,
    seller,
    buyer,
    goods.kind,
    goodsId(goods),
    goods.qty,
    price,
    fee,
  );
}

// ---------------------------------------------------------------------------
// Helpers

const refuse = (reason: MarketRefusal): never => {
  throw fail(409, reason.code, { reason });
};

function dbOf(deps: Deps): MarketDb {
  const db = deps.store.market?.();
  if (!db) throw fail(503, "market_unavailable");
  return db;
}

export function runOfLoaded(loaded: Loaded): { state: GameState; rev: number } {
  if (!loaded.run) throw fail(404, "no_run");
  return loaded.run;
}

/** The client's rev, when it sent one, must be the run's: like /api/act, a stale view is answered with the stored one. */
export function checkRev(loaded: Loaded, rev: number | undefined): void {
  const run = runOfLoaded(loaded);
  if (rev !== undefined && rev !== run.rev) throw fail(409, "stale_rev", { rev: run.rev, state: clientState(run.state) });
}

/**
 * The account as stored now, for another try after a write came first. The
 * client's rev, when it sent one, still holds the request to the run it saw:
 * if the run moved on (the same request's other copy, a double tap, a retry
 * while the first was in flight, or an /api/act), this request is answered
 * stale_rev instead of being planned again from a run the player never saw.
 * Without this, two copies of one buy both succeeded.
 */
export async function retry(deps: Deps, loaded: Loaded, rev: number | undefined): Promise<Loaded> {
  const now = await loadAccount(loaded.accountId, loaded.name, deps);
  checkRev(now, rev);
  return now;
}

/** The name a trader is shown by: the hidden sect's disciples by their alias, with no card to open. */
async function traderOf(deps: Deps, loaded: Loaded, state: GameState): Promise<TraderView> {
  const shadow = await deps.store.loadShadow(loaded.accountId);
  if (sealedLips(deps.data, memberOf(state, deps.data).sect)) {
    return { name: aliasFor(shadow?.publicId ?? loaded.accountId, (deps.pools ?? serverPools).alias), publicId: null };
  }
  return { name: loaded.name ?? "", publicId: shadow?.publicId ?? null };
}

function words(deps: Deps, key: keyof ReturnType<typeof marketOf>["words"], fill: Record<string, string | number>): string {
  return fillLine(marketOf(deps.data).words[key], fill);
}

function pageOf(url: URL): number {
  const raw = Number(url.searchParams.get("page") ?? "1");
  return Number.isSafeInteger(raw) && raw >= 1 && raw <= MAX_PAGE ? raw : 1;
}

const idParam = z.string().regex(/^[a-z][a-z0-9_]*$/).max(64);

function changed(next: { state: GameState; rev: number }): RunChange {
  return { rev: next.rev, state: clientState(next.state) };
}

// ---------------------------------------------------------------------------
// Settling what is due: lots past their end, listings past their time

/** High-value auction results go to the server's feed. ON-04 (feed) is not on this base yet. */
export interface HighValueSale {
  item: string;
  kind: GoodsKind;
  qty: number;
  price: number;
  seller: string;
  buyer: string;
  at: number;
}

/**
 * ON-04 HOOK: announce a high-value auction result. Called after a sold lot's
 * close was saved, when its price is at least `market.auction.announceFrom`.
 * Wire it to the feed helper (server/feed.ts) once it exists; the names are
 * already the public ones (aliases in the hidden sect).
 */
export async function announceHighValueSale(deps: Deps, sale: HighValueSale): Promise<void> {
  // The feed is news, not money: a failure here must never undo or block a settlement.
  try {
    const name = goodsName(deps.data, { kind: sale.kind, item: sale.item, qty: sale.qty } as Parameters<typeof goodsName>[1]);
    await announce(deps, { kind: "auction_sale", scope: "empire", text: words(deps, "announce", { item: name, price: sale.price, name: sale.buyer }) });
  } catch (err) {
    console.error("market: announce failed", err);
  }
}

function closeLotPlan(deps: Deps, r: LotRow, now: number): Sql[] {
  const goods = goodsOfRow(r);
  const name = goodsName(deps.data, goods);
  const at = [guard("EXISTS (SELECT 1 FROM lots WHERE id = ? AND ver = ? AND status = 'open' AND ends_at <= ?)", r.id, r.ver, now)];
  if (r.top_bidder === null || Number(r.top_bid) <= 0) {
    const text = words(deps, "unsold", { item: name, qty: goods.qty });
    return [
      ...at,
      sql("UPDATE lots SET status = 'unsold', closed_at = ?, ver = ver + 1 WHERE id = ?", now, r.id),
      mailInsert(r.seller, now, goods, text),
      inboxInsert(r.seller, now, "auction_unsold", text),
    ];
  }
  const price = Number(r.top_bid);
  const fee = closingFee(price, Number(r.close_pct));
  const net = price - fee;
  const won = words(deps, "won", { item: name, qty: goods.qty, price });
  const sold = words(deps, "auctionSold", { item: name, qty: goods.qty, price, fee, net });
  return [
    ...at,
    sql("UPDATE lots SET status = 'sold', closed_at = ?, ver = ver + 1 WHERE id = ?", now, r.id),
    mailInsert(r.top_bidder, now, goods, won),
    ...(net > 0 ? [mailInsert(r.seller, now, { kind: "coins", coins: net }, sold)] : []),
    tradeLog(now, "auction", Number(r.id), r.seller, r.top_bidder, goods, price, fee),
    inboxInsert(r.seller, now, "auction_sold", sold),
    inboxInsert(r.top_bidder, now, "auction_won", won),
  ];
}

function expireListingPlan(deps: Deps, r: ListingRow, now: number): Sql[] {
  const goods = goodsOfRow(r);
  return [
    guard("EXISTS (SELECT 1 FROM listings WHERE id = ? AND ver = ? AND status = 'open' AND expires_at <= ?)", r.id, r.ver, now),
    sql("UPDATE listings SET status = 'expired', closed_at = ?, ver = ver + 1 WHERE id = ?", now, r.id),
    mailInsert(r.seller, now, goods, words(deps, "expired", { item: goodsName(deps.data, goods), qty: goods.qty })),
  ];
}

/**
 * One settlement; false when it was not written. A guard that does not hold
 * (another request settled it first) is false from commit(); any other
 * failure is logged and also false, so one row that cannot be written does
 * not stop the rest, nor turn every market read into a 500 while it stays due.
 */
async function settleOne(db: MarketDb, plan: readonly Sql[], what: string): Promise<boolean> {
  try {
    return await db.commit(plan);
  } catch (err) {
    console.error("market settle failed", what, err);
    return false;
  }
}

/** Closes the lots and expires the listings whose time has come (a few per request). Safe to run any number of times. */
export async function settleDue(deps: Deps, db: MarketDb, now: number): Promise<void> {
  const n = marketOf(deps.data).settlePerRequest;
  const lots = await db.all<LotRow>(sql(`SELECT ${LOT_COLUMNS} FROM lots WHERE status = 'open' AND ends_at <= ? ORDER BY ends_at, id LIMIT ?`, now, n));
  for (const r of lots) {
    if ((await settleOne(db, closeLotPlan(deps, r, now), `lot ${r.id}`)) && r.top_bidder !== null && Number(r.top_bid) >= marketOf(deps.data).auction.announceFrom) {
      await announceHighValueSale(deps, {
        item: r.item,
        kind: kindOf(r.goods_kind),
        qty: Number(r.qty),
        price: Number(r.top_bid),
        seller: r.seller_name,
        buyer: r.top_name ?? "",
        at: now,
      });
    }
  }
  const listings = await db.all<ListingRow>(
    sql(`SELECT ${LISTING_COLUMNS} FROM listings WHERE status = 'open' AND expires_at <= ? ORDER BY expires_at, id LIMIT ?`, now, n),
  );
  for (const r of listings) await settleOne(db, expireListingPlan(deps, r, now), `listing ${r.id}`);
}

// ---------------------------------------------------------------------------
// The central market

const offerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("item"), item: idParam, qty: z.int().positive() }),
  z.object({ kind: z.literal("beast"), key: z.int().positive() }),
]);
const revField = z.int().nonnegative().optional();

const listBody = z.object({ rev: revField, offer: offerSchema, unitPrice: z.int().positive() });
const buyBody = z.object({ rev: revField, id: z.int().positive(), qty: z.int().positive() });
const cancelBody = z.object({ id: z.int().positive() });

/** GET /api/market */
async function browse(request: Request, deps: Deps, db: MarketDb): Promise<Response> {
  const now = deps.now();
  await settleDue(deps, db, now);
  const url = new URL(request.url);
  const viewer = await optionalAuth(request, deps);
  const mine = url.searchParams.get("mine") === "1";
  if (mine && !viewer) throw fail(401, "unauthorized");
  const size = marketOf(deps.data).fixed.pageSize;
  const page = pageOf(url);
  // `+expires_at`: the unary plus keeps SQLite from choosing listings_due for
  // this term, which would sort every open listing for each page; the
  // indexes on (status, [category | item,] unit_price) and (status,
  // created_at) walk in page order instead.
  const where = ["status = 'open'", "+expires_at > ?"];
  const args: unknown[] = [now];
  const category = url.searchParams.get("category");
  if (category !== null && idParam.safeParse(category).success) {
    where.push("category = ?");
    args.push(category);
  }
  const item = url.searchParams.get("item");
  if (item !== null && idParam.safeParse(item).success) {
    where.push("item = ?");
    args.push(item);
  }
  if (mine && viewer) {
    where.push("seller = ?");
    args.push(viewer.accountId);
  }
  const desc = url.searchParams.get("order") === "desc";
  const order = url.searchParams.get("sort") === "time" ? `created_at ${desc ? "DESC" : "ASC"}, id` : `unit_price ${desc ? "DESC" : "ASC"}, id`;
  const rows = await db.all<ListingRow>(
    sql(`SELECT ${LISTING_COLUMNS} FROM listings WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ? OFFSET ?`, ...args, size + 1, (page - 1) * size),
  );
  const body: MarketPage<ListingView> = {
    page,
    pageSize: size,
    more: rows.length > size,
    entries: rows.slice(0, size).map((r) => listingView(r, viewer?.accountId ?? null)),
  };
  return json(200, { ok: true, code: "ok", now, ...body });
}

async function openCount(db: MarketDb, table: "listings" | "lots", accountId: string): Promise<number> {
  const r = await db.first<{ n: number }>(sql(`SELECT COUNT(*) AS n FROM ${table} WHERE seller = ? AND status = 'open'`, accountId));
  return Number(r?.n ?? 0);
}

/** POST /api/market/list */
async function list(request: Request, deps: Deps, db: MarketDb): Promise<Response> {
  let loaded = await authed(request, deps);
  const body = listBody.safeParse(await readJson(request));
  if (!body.success) throw fail(400, "bad_request");
  checkRev(loaded, body.data.rev);
  const rules = marketOf(deps.data);
  const offer = body.data.offer as Offer;
  if (offer.kind === "item" && offer.qty > rules.fixed.maxQty) refuse({ code: "qty_out_of_range", max: rules.fixed.maxQty });
  for (let i = 0; i < TRIES; i++) {
    if (i > 0) loaded = await retry(deps, loaded, body.data.rev);
    const run = runOfLoaded(loaded);
    const now = deps.now();
    const found = offerGoods(run.state, offer);
    if (!found.ok) return refuse(found.reason);
    const goods = found.goods;
    const no = tradeRefusal(deps.data, goods);
    if (no) return refuse(no);
    const quote = listingQuote(deps.data, goods, goods.qty, body.data.unitPrice, run.state.stigma);
    if (!quote) return refuse({ code: "no_reference_price", item: goodsId(goods) });
    if (body.data.unitPrice < quote.bounds.min || body.data.unitPrice > quote.bounds.max) refuse({ code: "price_out_of_range", ...quote.bounds });
    const took = takeOffer(run.state, deps.data, offer, quote.listFee);
    if (!took.ok) return refuse(took.reason);
    if ((await openCount(db, "listings", loaded.accountId)) >= rules.fixed.maxOpen) throw fail(409, "too_many_listings", { max: rules.fixed.maxOpen });
    const seller = await traderOf(deps, loaded, run.state);
    const statements = [
      runAt(loaded.accountId, run.rev),
      guard("(SELECT COUNT(*) FROM listings WHERE seller = ? AND status = 'open') < ?", loaded.accountId, rules.fixed.maxOpen),
      ...runWrites(loaded.accountId, run.rev, took.state, now),
      sql(
        `INSERT INTO listings (seller, seller_name, seller_pub, goods_kind, item, category, qty, qty_listed, unit_price, list_fee, sale_pct,
           status, ver, created_at, expires_at, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 1, ?, ?, NULL)`,
        loaded.accountId,
        seller.name,
        seller.publicId,
        goods.kind,
        goodsId(goods),
        goodsCategory(deps.data, goods),
        goods.qty,
        goods.qty,
        body.data.unitPrice,
        quote.listFee,
        quote.salePercent,
        now,
        now + rules.fixed.hours * 3_600_000,
      ),
    ];
    if (await db.commit(statements)) {
      const row = await db.first<ListingRow>(sql(`SELECT ${LISTING_COLUMNS} FROM listings WHERE seller = ? ORDER BY id DESC LIMIT 1`, loaded.accountId));
      return json(201, {
        ok: true,
        code: "listed",
        listing: row ? listingView(row, loaded.accountId) : null,
        fee: quote.listFee,
        salePercent: quote.salePercent,
        ...changed({ state: took.state, rev: run.rev + 1 }),
      });
    }
  }
  throw fail(409, "busy");
}

/** POST /api/market/buy */
async function buy(request: Request, deps: Deps, db: MarketDb): Promise<Response> {
  let loaded = await authed(request, deps);
  const body = buyBody.safeParse(await readJson(request));
  if (!body.success) throw fail(400, "bad_request");
  checkRev(loaded, body.data.rev);
  const { id, qty } = body.data;
  for (let i = 0; i < TRIES; i++) {
    if (i > 0) loaded = await retry(deps, loaded, body.data.rev);
    const run = runOfLoaded(loaded);
    const now = deps.now();
    const r = await db.first<ListingRow>(sql(`SELECT ${LISTING_COLUMNS} FROM listings WHERE id = ?`, id));
    if (!r) throw fail(404, "no_such_listing");
    if (r.status !== "open" || Number(r.expires_at) <= now) throw fail(409, "listing_closed");
    if (r.seller === loaded.accountId) throw fail(409, "own_listing");
    const left = Number(r.qty);
    if (qty > left) throw fail(409, "not_enough_left", { reason: { code: "not_enough_left", left } });
    const unit = Number(r.unit_price);
    const total = unit * qty;
    const fee = closingFee(total, Number(r.sale_pct));
    const paid = payCoins(run.state, deps.data, total);
    if (!paid.ok) return refuse(paid.reason);
    const stack = goodsOfRow(r);
    const goods: Goods = stack.kind === "beast" ? stack : { ...stack, qty };
    const name = goodsName(deps.data, goods);
    const statements = [
      runAt(loaded.accountId, run.rev),
      guard("EXISTS (SELECT 1 FROM listings WHERE id = ? AND ver = ? AND status = 'open' AND qty >= ? AND expires_at > ?)", id, r.ver, qty, now),
      sql(
        `UPDATE listings SET qty = qty - ?, ver = ver + 1, status = CASE WHEN qty = ? THEN 'sold' ELSE 'open' END,
           closed_at = CASE WHEN qty = ? THEN ? ELSE closed_at END WHERE id = ?`,
        qty,
        qty,
        qty,
        now,
        id,
      ),
      ...runWrites(loaded.accountId, run.rev, paid.state, now),
      mailInsert(loaded.accountId, now, goods, words(deps, "bought", { item: name, qty: goods.qty, price: total })),
      ...(total - fee > 0
        ? [mailInsert(r.seller, now, { kind: "coins", coins: total - fee }, words(deps, "sold", { item: name, qty: goods.qty, price: total, fee, net: total - fee }))]
        : []),
      tradeLog(now, "market", id, r.seller, loaded.accountId, goods, total, fee),
    ];
    if (await db.commit(statements)) {
      return json(200, {
        ok: true,
        code: "bought",
        bought: { id, kind: goods.kind, item: goodsId(goods), qty: goods.qty, total },
        ...changed({ state: paid.state, rev: run.rev + 1 }),
      });
    }
  }
  throw fail(409, "busy");
}

/** POST /api/market/cancel */
async function cancel(request: Request, deps: Deps, db: MarketDb): Promise<Response> {
  const loaded = await authed(request, deps);
  const body = cancelBody.safeParse(await readJson(request));
  if (!body.success) throw fail(400, "bad_request");
  for (let i = 0; i < TRIES; i++) {
    const now = deps.now();
    const r = await db.first<ListingRow>(sql(`SELECT ${LISTING_COLUMNS} FROM listings WHERE id = ?`, body.data.id));
    if (!r) throw fail(404, "no_such_listing");
    if (r.seller !== loaded.accountId) throw fail(409, "not_yours");
    if (r.status !== "open") throw fail(409, "listing_closed");
    const goods = goodsOfRow(r);
    const statements = [
      guard("EXISTS (SELECT 1 FROM listings WHERE id = ? AND ver = ? AND status = 'open')", r.id, r.ver),
      sql("UPDATE listings SET status = 'cancelled', closed_at = ?, ver = ver + 1 WHERE id = ?", now, r.id),
      mailInsert(loaded.accountId, now, goods, words(deps, "returned", { item: goodsName(deps.data, goods), qty: goods.qty })),
    ];
    if (await db.commit(statements)) return json(200, { ok: true, code: "cancelled", id: Number(r.id) });
  }
  throw fail(409, "busy");
}

// ---------------------------------------------------------------------------
// The auction house

const depositBody = z.object({ rev: revField, offer: offerSchema, opening: z.int().positive() });
const bidBody = z.object({ rev: revField, id: z.int().positive(), amount: z.int().positive() });

/** GET /api/auction */
async function auctions(request: Request, deps: Deps, db: MarketDb): Promise<Response> {
  const now = deps.now();
  await settleDue(deps, db, now);
  const url = new URL(request.url);
  const viewer = await optionalAuth(request, deps);
  const view = url.searchParams.get("view") ?? "open";
  if ((view === "mine" || view === "bidding") && !viewer) throw fail(401, "unauthorized");
  const size = marketOf(deps.data).auction.pageSize;
  const page = pageOf(url);
  const last = lastClose(deps.data, now);
  const where: string[] = [];
  const args: unknown[] = [];
  let order = "ends_at ASC, id";
  if (view === "mine" && viewer) {
    where.push("seller = ?");
    args.push(viewer.accountId);
    order = "id DESC";
  } else if (view === "bidding" && viewer) {
    where.push("top_bidder = ?", "status = 'open'");
    args.push(viewer.accountId);
  } else if (view === "past") {
    where.push("status <> 'open'", "round_at = ?");
    args.push(last);
    order = "top_bid DESC, id";
  } else {
    where.push("status = 'open'", "ends_at > ?");
    args.push(now);
  }
  const category = url.searchParams.get("category");
  if (category !== null && idParam.safeParse(category).success) {
    where.push("category = ?");
    args.push(category);
  }
  const item = url.searchParams.get("item");
  if (item !== null && idParam.safeParse(item).success) {
    where.push("item = ?");
    args.push(item);
  }
  const rows = await db.all<LotRow>(
    sql(`SELECT ${LOT_COLUMNS} FROM lots WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ? OFFSET ?`, ...args, size + 1, (page - 1) * size),
  );
  const round = roundFor(deps.data, now);
  const body: MarketPage<LotView> = {
    page,
    pageSize: size,
    more: rows.length > size,
    entries: rows.slice(0, size).map((r) => lotView(deps, r, viewer?.accountId ?? null)),
  };
  const roundView: RoundView = { closesAt: round.closesAt, cutoffAt: round.cutoffAt, lastClosedAt: last };
  return json(200, { ok: true, code: "ok", now, round: roundView, ...body });
}

/** POST /api/auction/deposit */
async function deposit(request: Request, deps: Deps, db: MarketDb): Promise<Response> {
  let loaded = await authed(request, deps);
  const body = depositBody.safeParse(await readJson(request));
  if (!body.success) throw fail(400, "bad_request");
  checkRev(loaded, body.data.rev);
  const rules = marketOf(deps.data);
  const offer = body.data.offer as Offer;
  if (offer.kind === "item" && offer.qty > rules.auction.maxQty) refuse({ code: "qty_out_of_range", max: rules.auction.maxQty });
  for (let i = 0; i < TRIES; i++) {
    if (i > 0) loaded = await retry(deps, loaded, body.data.rev);
    const run = runOfLoaded(loaded);
    const now = deps.now();
    const found = offerGoods(run.state, offer);
    if (!found.ok) return refuse(found.reason);
    const goods = found.goods;
    const no = tradeRefusal(deps.data, goods);
    if (no) return refuse(no);
    const quote = depositQuote(deps.data, goods, goods.qty, body.data.opening, run.state.stigma);
    const bounds = auctionBounds(deps.data, goods, goods.qty);
    if (!quote || !bounds) return refuse({ code: "no_reference_price", item: goodsId(goods) });
    if (body.data.opening < bounds.min || body.data.opening > bounds.max) refuse({ code: "price_out_of_range", ...bounds });
    const took = takeOffer(run.state, deps.data, offer, quote.depositFee);
    if (!took.ok) return refuse(took.reason);
    if ((await openCount(db, "lots", loaded.accountId)) >= rules.auction.maxOpen) throw fail(409, "too_many_lots", { max: rules.auction.maxOpen });
    const seller = await traderOf(deps, loaded, run.state);
    const round = roundFor(deps.data, now);
    const statements = [
      runAt(loaded.accountId, run.rev),
      guard("(SELECT COUNT(*) FROM lots WHERE seller = ? AND status = 'open') < ?", loaded.accountId, rules.auction.maxOpen),
      ...runWrites(loaded.accountId, run.rev, took.state, now),
      sql(
        `INSERT INTO lots (seller, seller_name, seller_pub, goods_kind, item, category, qty, opening, bid_max, deposit_fee, close_pct,
           round_at, ends_at, top_bid, top_bidder, top_name, bids, status, ver, created_at, closed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, 0, 'open', 1, ?, NULL)`,
        loaded.accountId,
        seller.name,
        seller.publicId,
        goods.kind,
        goodsId(goods),
        goodsCategory(deps.data, goods),
        goods.qty,
        body.data.opening,
        bounds.max,
        quote.depositFee,
        quote.closePercent,
        round.closesAt,
        round.closesAt,
        now,
      ),
    ];
    if (await db.commit(statements)) {
      const row = await db.first<LotRow>(sql(`SELECT ${LOT_COLUMNS} FROM lots WHERE seller = ? ORDER BY id DESC LIMIT 1`, loaded.accountId));
      return json(201, {
        ok: true,
        code: "deposited",
        lot: row ? lotView(deps, row, loaded.accountId) : null,
        fee: quote.depositFee,
        closePercent: quote.closePercent,
        ...changed({ state: took.state, rev: run.rev + 1 }),
      });
    }
  }
  throw fail(409, "busy");
}

/** POST /api/auction/bid */
async function bid(request: Request, deps: Deps, db: MarketDb): Promise<Response> {
  let loaded = await authed(request, deps);
  const body = bidBody.safeParse(await readJson(request));
  if (!body.success) throw fail(400, "bad_request");
  checkRev(loaded, body.data.rev);
  const { id, amount } = body.data;
  for (let i = 0; i < TRIES; i++) {
    if (i > 0) loaded = await retry(deps, loaded, body.data.rev);
    const run = runOfLoaded(loaded);
    const now = deps.now();
    const r = await db.first<LotRow>(sql(`SELECT ${LOT_COLUMNS} FROM lots WHERE id = ?`, id));
    if (!r) throw fail(404, "no_such_lot");
    if (r.status !== "open" || Number(r.ends_at) <= now) throw fail(409, "lot_closed");
    if (r.seller === loaded.accountId) throw fail(409, "own_lot");
    const top = Number(r.top_bid);
    const no = bidRefusal(deps.data, { opening: Number(r.opening), topBid: top, bidMax: Number(r.bid_max) }, amount);
    if (no) return refuse(no);
    const self = r.top_bidder === loaded.accountId;
    const paid = payCoins(run.state, deps.data, self ? amount - top : amount);
    if (!paid.ok) return refuse(paid.reason);
    const bidder = await traderOf(deps, loaded, run.state);
    const endsAt = endAfterBid(deps.data, Number(r.ends_at), now);
    const goods = goodsOfRow(r);
    const name = goodsName(deps.data, goods);
    const outbid =
      r.top_bidder !== null && !self && top > 0
        ? [
            mailInsert(r.top_bidder, now, { kind: "coins", coins: top }, words(deps, "refund", { item: name, price: top })),
            inboxInsert(r.top_bidder, now, "auction_outbid", words(deps, "outbid", { item: name, price: amount, name: bidder.name })),
          ]
        : [];
    const statements = [
      runAt(loaded.accountId, run.rev),
      guard("EXISTS (SELECT 1 FROM lots WHERE id = ? AND ver = ? AND status = 'open' AND ends_at > ?)", id, r.ver, now),
      sql(
        "UPDATE lots SET top_bid = ?, top_bidder = ?, top_name = ?, bids = bids + 1, ends_at = ?, ver = ver + 1 WHERE id = ?",
        amount,
        loaded.accountId,
        bidder.name,
        endsAt,
        id,
      ),
      ...runWrites(loaded.accountId, run.rev, paid.state, now),
      ...outbid,
    ];
    if (await db.commit(statements)) {
      const lot = lotView(deps, { ...r, top_bid: amount, top_bidder: loaded.accountId, top_name: bidder.name, bids: Number(r.bids) + 1, ends_at: endsAt, ver: Number(r.ver) + 1 }, loaded.accountId);
      return json(200, { ok: true, code: "bid", lot, extended: endsAt !== Number(r.ends_at), ...changed({ state: paid.state, rev: run.rev + 1 }) });
    }
  }
  throw fail(409, "busy");
}

const withdrawBody = z.object({ id: z.int().positive() });

/**
 * POST /api/auction/withdraw: the seller takes back a lot nobody has bid on
 * (owner's ruling, 2026-12-06). The deposit fee stays paid; the goods go to
 * the seller's mailbox. Guarded on the lot's ver with no bid and its end not
 * reached, so a bid landing at the same moment and the withdrawal cannot both
 * be written: whichever commits first moves the ver and the other's guard
 * fails (the bid is then answered lot_closed, the withdrawal lot_has_bids).
 */
async function withdraw(request: Request, deps: Deps, db: MarketDb): Promise<Response> {
  const loaded = await authed(request, deps);
  const body = withdrawBody.safeParse(await readJson(request));
  if (!body.success) throw fail(400, "bad_request");
  for (let i = 0; i < TRIES; i++) {
    const now = deps.now();
    const r = await db.first<LotRow>(sql(`SELECT ${LOT_COLUMNS} FROM lots WHERE id = ?`, body.data.id));
    if (!r) throw fail(404, "no_such_lot");
    if (r.seller !== loaded.accountId) throw fail(409, "not_yours");
    if (r.status !== "open" || Number(r.ends_at) <= now) throw fail(409, "lot_closed");
    if (Number(r.bids) > 0 || r.top_bidder !== null) throw fail(409, "lot_has_bids");
    const goods = goodsOfRow(r);
    const statements = [
      guard(
        "EXISTS (SELECT 1 FROM lots WHERE id = ? AND ver = ? AND status = 'open' AND bids = 0 AND top_bidder IS NULL AND ends_at > ?)",
        r.id,
        r.ver,
        now,
      ),
      sql("UPDATE lots SET status = 'withdrawn', closed_at = ?, ver = ver + 1 WHERE id = ?", now, r.id),
      mailInsert(loaded.accountId, now, goods, words(deps, "withdrawn", { item: goodsName(deps.data, goods), qty: goods.qty })),
    ];
    if (await db.commit(statements)) return json(200, { ok: true, code: "ok", id: Number(r.id) });
  }
  throw fail(409, "busy");
}

// ---------------------------------------------------------------------------
// The mailbox

const claimBody = z.union([
  z.object({ rev: revField, ids: z.array(z.int().positive()).min(1).max(MAIL_PAGE) }),
  z.object({ rev: revField, all: z.literal(true) }),
]);

/** GET /api/mailbox */
async function mailbox(request: Request, deps: Deps, db: MarketDb): Promise<Response> {
  const loaded = await authed(request, deps);
  await settleDue(deps, db, deps.now());
  const rows = await db.all<MailRow>(
    sql(`SELECT ${MAIL_COLUMNS} FROM mailbox WHERE account_id = ? AND claimed_at IS NULL ORDER BY id LIMIT ?`, loaded.accountId, MAIL_PAGE + 1),
  );
  return json(200, { ok: true, code: "ok", mail: rows.slice(0, MAIL_PAGE).map(mailView), more: rows.length > MAIL_PAGE });
}

/** POST /api/mailbox/claim */
async function claim(request: Request, deps: Deps, db: MarketDb): Promise<Response> {
  let loaded = await authed(request, deps);
  const body = claimBody.safeParse(await readJson(request));
  if (!body.success) throw fail(400, "bad_request");
  checkRev(loaded, body.data.rev);
  const ids = "ids" in body.data ? [...new Set(body.data.ids)] : null;
  for (let i = 0; i < TRIES; i++) {
    if (i > 0) loaded = await retry(deps, loaded, body.data.rev);
    const run = runOfLoaded(loaded);
    const now = deps.now();
    const rows = ids
      ? await db.all<MailRow>(
          sql(
            `SELECT ${MAIL_COLUMNS} FROM mailbox WHERE account_id = ? AND claimed_at IS NULL AND id IN (${ids.map(() => "?").join(", ")}) ORDER BY id`,
            loaded.accountId,
            ...ids,
          ),
        )
      : await db.all<MailRow>(sql(`SELECT ${MAIL_COLUMNS} FROM mailbox WHERE account_id = ? AND claimed_at IS NULL ORDER BY id LIMIT ?`, loaded.accountId, MAIL_PAGE));
    if (ids && rows.length !== ids.length) throw fail(404, "no_such_mail");
    if (rows.length === 0) throw fail(409, "nothing_to_claim");
    const out = claimMail(run.state, deps.data, rows.map(mailGoodsOf));
    const taken = rows.filter((_, k) => out.taken[k]);
    const left = rows.flatMap((r, k) => (out.taken[k] ? [] : [{ id: Number(r.id), reason: out.reasons[k] as MarketRefusal }]));
    if (taken.length === 0) {
      const first = left[0]?.reason ?? { code: "busy_in_story" as const };
      throw fail(409, first.code, { reason: first, left });
    }
    const marks = taken.map(() => "?").join(", ");
    const takenIds = taken.map((r) => Number(r.id));
    const statements = [
      runAt(loaded.accountId, run.rev),
      guard(`(SELECT COUNT(*) FROM mailbox WHERE account_id = ? AND claimed_at IS NULL AND id IN (${marks})) = ?`, loaded.accountId, ...takenIds, takenIds.length),
      sql(`UPDATE mailbox SET claimed_at = ? WHERE account_id = ? AND claimed_at IS NULL AND id IN (${marks})`, now, loaded.accountId, ...takenIds),
      ...runWrites(loaded.accountId, run.rev, out.state, now),
    ];
    if (await db.commit(statements)) {
      return json(200, { ok: true, code: "claimed", claimed: takenIds, left, ...changed({ state: out.state, rev: run.rev + 1 }) });
    }
  }
  throw fail(409, "busy");
}

// ---------------------------------------------------------------------------
// The route

type Handler = (request: Request, deps: Deps, db: MarketDb) => Promise<Response>;

const ROUTES: Record<string, { GET?: Handler; POST?: Handler }> = {
  "/api/market": { GET: browse },
  "/api/market/list": { POST: list },
  "/api/market/buy": { POST: buy },
  "/api/market/cancel": { POST: cancel },
  "/api/auction": { GET: auctions },
  "/api/auction/deposit": { POST: deposit },
  "/api/auction/bid": { POST: bid },
  "/api/auction/withdraw": { POST: withdraw },
  "/api/mailbox": { GET: mailbox },
  "/api/mailbox/claim": { POST: claim },
};

/** Every market, auction and mailbox request (api.ts route "market"). */
export async function market(request: Request, deps: Deps): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  const route = ROUTES[path];
  if (!route) throw fail(404, "not_found");
  const handler = request.method === "GET" ? route.GET : request.method === "POST" ? route.POST : undefined;
  if (!handler) throw fail(405, "method_not_allowed");
  return handler(request, deps, dbOf(deps));
}
