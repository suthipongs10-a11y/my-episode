// ON-07c part A: the central market, the auction house and the mailbox. The
// pure rules first, then the server on a real SQLite behind the D1 shape:
// conservation of coins and goods, races, closing twice, the snipe window,
// bounds, self-trade, forbidden goods, the stigma, the hidden sect's alias,
// claiming twice, a full stable, and the write budget.
import { describe, expect, it } from "vitest";
import {
  auctionBounds,
  bidRefusal,
  claimMail,
  combatStats,
  depositQuote,
  endAfterBid,
  fixedBounds,
  type GameState,
  listingQuote,
  marketOf,
  minBid,
  newGame,
  referencePrice,
  roundFor,
  RUN_SAVE_VERSION,
  runFight,
  serializeRun,
  serverDay,
  arenaOf,
  step,
  takeOffer,
  tradeRefusal,
} from "../src/engine";
import type { GameData } from "../src/schema";
import { type Deps, handle } from "../server/api";
import { serverGameData, serverPools } from "../server/data";
import { settleDue } from "../server/market";
import { type D1Database, type D1PreparedStatement, d1Store, memoryStore, type Store } from "../server/store";

const data = serverGameData;
const rules = marketOf(data);
const world = data.world;
const yard = data.locations.find((l) => l.sect !== undefined)!;
const HIDDEN = world.sects.find((s) => s.standing === "hidden")!;
const HOME_TOP = Math.max(...(data.locations.find((l) => l.id === "home")!.levels ?? []).map((l) => l.level));
const MAT = "mat_beast_core_low"; // price 30
const PILL = "pill_heal"; // price 50
const PET = data.pets[0]!.id;
const MIN = 60_000;
const HOUR = 3_600_000;

// ---------------------------------------------------------------------------
// The pure rules

describe("market rules (engine)", () => {
  it("reference prices: shop price, set price, crafted, beasts; none means untradable", () => {
    expect(referencePrice(data, { kind: "item", item: MAT })).toBe(30);
    const crafted = data.items.find((i) => "craft" in i && i.craft !== undefined && i.price === undefined);
    if (crafted && "craft" in crafted && crafted.craft) {
      const sum = crafted.craft.labor + crafted.craft.materials.reduce((s, m) => s + (data.items.find((x) => x.id === m.item)!.price ?? 0) * m.qty, 0);
      expect(referencePrice(data, { kind: "item", item: crafted.id })).toBe(sum);
    }
    expect(referencePrice(data, { kind: "beast", pet: PET })).toBeGreaterThan(0);
  });

  it("forbids tokens, story items, sect pieces, standing-bought pieces and anything the data marks", () => {
    const token = data.items.find((i) => i.kind === "token")!.id;
    for (const item of [token, "pill_foundation", HIDDEN.signature.weapon, "a_sect_robe", "nope_item"]) {
      expect(tradeRefusal(data, { kind: "item", item }), item).not.toBeNull();
    }
    expect(tradeRefusal(data, { kind: "item", item: MAT })).toBeNull();
    expect(tradeRefusal(data, { kind: "beast", pet: PET })).toBeNull();
    // data alone decides: mark an item untradable, or open a new kind
    const marked: GameData = { ...data, world: { ...world, empire: { ...world.empire, market: { ...rules, tradable: { ...rules.tradable, untradable: [MAT] } } } } };
    expect(tradeRefusal(marked, { kind: "item", item: MAT })?.code).toBe("untradable");
    const noBeasts: GameData = { ...data, world: { ...world, empire: { ...world.empire, market: { ...rules, tradable: { ...rules.tradable, beasts: false } } } } };
    expect(tradeRefusal(noBeasts, { kind: "beast", pet: PET })?.code).toBe("untradable");
  });

  it("fees: a percentage with a minimum up front, a percentage of the sale, more with a stigma", () => {
    const g = { kind: "item" as const, item: MAT };
    const q = listingQuote(data, g, 10, 30, 0)!;
    expect(q.total).toBe(300);
    expect(q.listFee).toBe(Math.max(rules.fixed.listFeeMin, Math.ceil((300 * rules.fixed.listFeePercent) / 100)));
    expect(q.saleFee).toBe(Math.ceil((300 * rules.fixed.saleFeePercent) / 100));
    expect(q.net).toBe(300 - q.saleFee);
    const s = listingQuote(data, g, 10, 30, 2)!;
    expect(s.salePercent).toBe(rules.fixed.saleFeePercent + 2 * rules.stigma.percentPerPoint);
    expect(s.listFee).toBeGreaterThan(q.listFee);
    expect(listingQuote(data, g, 10, 30, 99)!.salePercent).toBe(rules.fixed.saleFeePercent + rules.stigma.cap);
    expect(listingQuote(data, g, 1, 15, 0)!.listFee).toBe(rules.fixed.listFeeMin);
    const d = depositQuote(data, g, 10, 300, 0)!;
    expect(d.depositFee).toBe(Math.max(rules.auction.depositFeeMin, Math.ceil((300 * rules.auction.depositFeePercent) / 100)));
  });

  it("bounds come from the reference price", () => {
    expect(fixedBounds(data, { kind: "item", item: MAT })).toEqual({ min: Math.ceil(30 * rules.fixed.priceMin), max: Math.floor(30 * rules.fixed.priceMax) });
    expect(auctionBounds(data, { kind: "item", item: MAT }, 4)).toEqual({ min: Math.ceil(120 * rules.auction.openMin), max: Math.floor(120 * rules.auction.bidMax) });
  });

  it("rounds close at the data's times on the server calendar; a lot joins the next one not yet cut off", () => {
    const arena = arenaOf(data);
    const dayStart = serverDay(1_700_000_000_000, arena) * 86_400_000 - arena.calendar.offsetMinutes * MIN;
    const [first, second] = rules.auction.closesAt as [number, number];
    expect(roundFor(data, dayStart + 1).closesAt).toBe(dayStart + first * MIN);
    const justAfterCutoff = dayStart + (first - rules.auction.cutoffMinutes) * MIN + 1;
    expect(roundFor(data, justAfterCutoff).closesAt).toBe(dayStart + second * MIN);
    expect(roundFor(data, dayStart + second * MIN).closesAt).toBe(dayStart + 86_400_000 + first * MIN);
  });

  it("bids step up by the increment; a late bid extends the lot", () => {
    expect(minBid(data, 100, 0)).toBe(100);
    expect(minBid(data, 100, 200)).toBe(200 + Math.max(rules.auction.increment.min, Math.ceil(200 * rules.auction.increment.percent / 100)));
    expect(bidRefusal(data, { opening: 100, topBid: 0, bidMax: 500 }, 99)?.code).toBe("bid_too_low");
    expect(bidRefusal(data, { opening: 100, topBid: 0, bidMax: 500 }, 501)?.code).toBe("bid_too_high");
    const end = 10_000_000;
    expect(endAfterBid(data, end, end - rules.auction.snipe.windowMinutes * MIN - 1)).toBe(end);
    expect(endAfterBid(data, end, end - 1000)).toBe(end + rules.auction.snipe.extendMinutes * MIN);
  });

  it("a run gives up goods and the fee; a beast comes back at bond level 1 and needs a free place", () => {
    const s = { ...newGame(data, { seed: 1, protagonist: "p_male" }), location: "market", coins: 100, bag: { [MAT]: 5 } };
    const t = takeOffer(s, data, { kind: "item", item: MAT, qty: 5 }, 10);
    expect(t.ok && t.state.coins === 90 && t.state.bag[MAT] === undefined).toBe(true);
    expect(takeOffer({ ...s, location: "home" }, data, { kind: "item", item: MAT, qty: 1 }, 0).ok).toBe(false);
    const full = { ...s, homeLevel: 1, pets: [1, 2].map((key) => ({ key, id: PET, bond: 0, fedDay: 1, grown: false, hungry: false, sulking: false })), activePet: 1, unlocked: { ...s.unlocked, pets: [PET] } };
    const c = claimMail(full, data, [{ kind: "beast", pet: PET, qty: 1 }, { kind: "coins", coins: 7 }]);
    expect(c.taken).toEqual([false, true]);
    expect(c.reasons[0]?.code).toBe("stable_full");
    expect(c.state.coins).toBe(107);
  });
});

// ---------------------------------------------------------------------------
// The server on SQLite

interface SqliteDb {
  exec(sql: string): void;
  prepare(sql: string): { run(...v: unknown[]): { changes: number | bigint }; get(...v: unknown[]): unknown; all(...v: unknown[]): unknown[] };
}

async function sqlite(): Promise<SqliteDb | null> {
  try {
    const mod = (await import("node:sqlite")) as unknown as { DatabaseSync: new (p: string) => SqliteDb };
    return new mod.DatabaseSync(":memory:");
  } catch {
    return null;
  }
}

type Stmt = D1PreparedStatement & { sql: string; values: unknown[] };

/** D1 over SQLite. A batch runs with no await inside, as one transaction, like D1; rows are counted when committed. */
function d1Of(db: SqliteDb, count: { rows: number }): D1Database {
  const statement = (sql: string, values: unknown[] = []): Stmt => ({
    sql,
    values,
    bind: (...v: unknown[]) => statement(sql, v),
    first: async <T,>() => (db.prepare(sql).get(...values) ?? null) as T | null,
    run: async () => {
      const changes = Number(db.prepare(sql).run(...values).changes);
      if (!/^\s*CREATE/i.test(sql)) count.rows += changes;
      return { meta: { changes } };
    },
    all: async <T,>() => ({ results: db.prepare(sql).all(...values) as T[] }),
  });
  return {
    prepare: (sql) => statement(sql),
    batch: async (statements) => {
      db.exec("BEGIN");
      let rows = 0;
      try {
        const out = (statements as Stmt[]).map((s) => {
          const changes = Number(db.prepare(s.sql).run(...s.values).changes);
          if (!/^\s*CREATE/i.test(s.sql)) rows += changes;
          return { meta: { changes } };
        });
        db.exec("COMMIT");
        count.rows += rows;
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

function counterBytes(start: number): Deps["randomBytes"] {
  let c = start >>> 0;
  return (n) => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      c = (Math.imul(c, 1103515245) + 12345) >>> 0;
      out[i] = c >>> 24;
    }
    return out;
  };
}

interface World {
  deps: Deps & { store: Store };
  db: SqliteDb;
  writes: () => number;
  clock: { now: number };
}

async function makeWorld(): Promise<World | null> {
  const db = await sqlite();
  if (!db) return null;
  const count = { rows: 0 };
  const store = d1Store(d1Of(db, count));
  await store.ensureSchema(true);
  await store.ensureSchema(true); // add-only, re-runnable
  // the first round's cut-off is hours away
  const arena = arenaOf(data);
  const dayStart = serverDay(1_700_000_000_000, arena) * 86_400_000 - arena.calendar.offsetMinutes * MIN;
  const clock = { now: dayStart + 60 * MIN };
  return { deps: { store, data, now: () => clock.now, randomBytes: counterBytes(9) }, db, writes: () => count.rows, clock };
}

async function call(w: World, path: string, opts: { body?: unknown; token?: string; method?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const route = path === "/api/session" ? "session" : path === "/api/run/new" ? "run_new" : path === "/api/act" ? "act" : path.startsWith("/api/inbox") ? "inbox" : "market";
  const method = opts.method ?? (opts.body === undefined && (route === "market" || route === "inbox") ? "GET" : "POST");
  const res = await handle(route, new Request(`https://example.test${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), w.deps);
  const text = await res.text();
  if (route === "market" || route === "inbox") texts.push(text);
  return { status: res.status, text, body: JSON.parse(text) as Record<string, any> };
}

/** Every answer the server gave in this file: checked for secrets at the end. */
const texts: string[] = [];
const secrets: string[] = [];

interface Player {
  token: string;
  accountId: string;
  rev: number;
  name: string;
}

function trader(extra: Partial<GameState> = {}): GameState {
  const s = newGame(data, { seed: 21, protagonist: "p_male" });
  const { bag, ...rest } = extra;
  // the starting robe is worn, so it stays in the bag
  return { ...s, location: "market", homeLevel: HOME_TOP, coins: 2000, ...rest, bag: { ...s.bag, ...(bag ?? { [MAT]: 20, [PILL]: 10 }) } };
}

/** A disciple of the hidden sect (it passed the exam), standing at the market. */
function hiddenDisciple(): GameState {
  for (let seed = 11; seed < 80; seed++) {
    const s = newGame(data, { seed, protagonist: "p_male", city: HIDDEN.city });
    Object.assign(s, {
      day: 3,
      location: yard.id,
      realm: 7,
      cultivatedQi: yard.sect!.exam.qi.cultivatedQi,
      coins: 500,
      stats: { body: 9, qi: 9, mind: 9, wit: 9, luck: 9 },
      skills: ["s_basic_strike", "s_iron_palm", "s_flame_fist", "s_qi_needle"],
      loadout: ["s_iron_palm", "s_flame_fist", "s_qi_needle", null],
      flags: ["met_hidden_sect"],
    });
    const max = combatStats(s, data);
    const started = step({ ...s, hp: max.maxHp, castingQi: max.maxCastingQi }, data, { type: "sect_exam", sect: HIDDEN.id });
    if (!started.ok) continue;
    const done = runFight(started.state, data, undefined, 400).state;
    if (done.sect.rank === "none") continue;
    return { ...done, location: "market", pendingEvent: null, homeLevel: HOME_TOP, bag: { ...done.bag, [MAT]: 5 } };
  }
  throw new Error("no seed passes the hidden sect");
}

async function player(w: World, state: GameState, name: string): Promise<Player> {
  const s = await call(w, "/api/session");
  const token = s.body.token as string;
  const accountId = s.body.accountId as string;
  secrets.push(token, accountId);
  const made = await call(w, "/api/run/new", { token, body: { protagonist: "p_male", name } });
  expect(made.status).toBe(201);
  const p = { token, accountId, rev: 0, name };
  await put(w, p, state);
  return p;
}

/** Stores `state` as the player's run (the test's god hand), at the next rev. */
async function put(w: World, p: Player, state: GameState): Promise<void> {
  const loaded = await w.deps.store.loadGame(p.accountId);
  const rev = loaded.run!.rev + 1;
  const ok = await w.deps.store.saveStep(p.accountId, {
    run: { version: RUN_SAVE_VERSION, stateJson: serializeRun(state) },
    legacy: loaded.legacy!,
    expectedRev: loaded.run!.rev,
    rev,
    now: 0,
    member: { city: state.city, sect: state.sect.rank === "none" ? null : state.sect.id },
  });
  expect(ok).toBe(true);
  p.rev = rev;
}

async function runOf(w: World, p: Player): Promise<{ state: GameState; rev: number }> {
  const loaded = await w.deps.store.loadGame(p.accountId);
  return { state: JSON.parse(loaded.run!.stateJson).state as GameState, rev: loaded.run!.rev };
}

/** Coins and goods across every run, unclaimed mail, open listing and open lot (and held bids), plus the fees sunk. */
function census(w: World) {
  const coins = { runs: 0, mail: 0, held: 0, fees: 0 };
  const goods: Record<string, number> = {};
  const add = (k: string, n: number) => {
    goods[k] = (goods[k] ?? 0) + n;
  };
  for (const r of w.db.prepare("SELECT state_json FROM runs").all() as { state_json: string }[]) {
    const s = JSON.parse(r.state_json).state as GameState;
    coins.runs += s.coins;
    for (const [id, n] of Object.entries(s.bag)) add(`item:${id}`, n);
    for (const p of s.pets) add(`beast:${p.id}`, 1);
  }
  for (const m of w.db.prepare("SELECT kind, item, qty, coins FROM mailbox WHERE claimed_at IS NULL").all() as { kind: string; item: string; qty: number; coins: number }[]) {
    if (m.kind === "coins") coins.mail += m.coins;
    else add(`${m.kind}:${m.item}`, m.qty);
  }
  for (const l of w.db.prepare("SELECT goods_kind, item, qty FROM listings WHERE status = 'open'").all() as { goods_kind: string; item: string; qty: number }[]) add(`${l.goods_kind}:${l.item}`, l.qty);
  for (const l of w.db.prepare("SELECT goods_kind, item, qty, top_bid FROM lots WHERE status = 'open'").all() as { goods_kind: string; item: string; qty: number; top_bid: number }[]) {
    add(`${l.goods_kind}:${l.item}`, l.qty);
    coins.held += l.top_bid;
  }
  const one = (q: string) => Number((w.db.prepare(q).get() as { n: number | null }).n ?? 0);
  coins.fees = one("SELECT SUM(list_fee) AS n FROM listings") + one("SELECT SUM(deposit_fee) AS n FROM lots") + one("SELECT SUM(fee) AS n FROM trade_log");
  return { coins, total: coins.runs + coins.mail + coins.held, goods };
}

const sorted = (g: Record<string, number>) => Object.fromEntries(Object.entries(g).filter(([, n]) => n > 0).sort());

describe("ON-07c market on SQLite (D1)", () => {
  it("the memory store has no market: the routes say so", async () => {
    const deps: Deps = { store: memoryStore(), data, now: () => 0, randomBytes: counterBytes(1) };
    const res = await handle("market", new Request("https://example.test/api/market"), deps);
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("market_unavailable");
  });

  it("conserves every coin and item through listings, buys, cancels, expiries, bids, outbids and closes; only fees leave", async () => {
    const w = await makeWorld();
    if (!w) return;
    const pet = { key: 2, id: PET, bond: 30, fedDay: 1, grown: false, hungry: false, sulking: false };
    const a = await player(w, trader({ pets: [{ ...pet, key: 1 }, pet], activePet: 1, unlocked: { ...trader().unlocked, pets: [PET] } }), "ผู้ขาย");
    const b = await player(w, trader(), "ผู้ซื้อหนึ่ง");
    const c = await player(w, trader(), "ผู้ซื้อสอง");
    const before = census(w);

    // the central market
    const l1 = await call(w, "/api/market/list", { token: a.token, body: { rev: a.rev, offer: { kind: "item", item: MAT, qty: 10 }, unitPrice: 40 } });
    expect(l1.status, l1.text).toBe(201);
    a.rev = l1.body.rev;
    expect(l1.body.state.bag[MAT]).toBe(10);
    const id1 = l1.body.listing.id;
    expect((await call(w, "/api/market/buy", { token: b.token, body: { id: id1, qty: 4 } })).status).toBe(200);
    expect((await call(w, "/api/market/buy", { token: c.token, body: { id: id1, qty: 6 } })).status).toBe(200);
    const page = await call(w, "/api/market");
    expect(page.body.entries.find((e: { id: number }) => e.id === id1)).toBeUndefined();
    const l2 = await call(w, "/api/market/list", { token: a.token, body: { offer: { kind: "item", item: PILL, qty: 5 }, unitPrice: 60 } });
    expect((await call(w, "/api/market/cancel", { token: a.token, body: { id: l2.body.listing.id } })).status).toBe(200);
    expect((await call(w, "/api/market/cancel", { token: a.token, body: { id: l2.body.listing.id } })).body.code).toBe("listing_closed");
    const l3 = await call(w, "/api/market/list", { token: a.token, body: { offer: { kind: "item", item: PILL, qty: 3 }, unitPrice: 60 } });
    expect(l3.status).toBe(201);
    // a beast (not the follower) sells too
    const lb = await call(w, "/api/market/list", { token: a.token, body: { offer: { kind: "beast", key: 2 }, unitPrice: fixedBounds(data, { kind: "beast", pet: PET })!.min } });
    expect(lb.status, lb.text).toBe(201);
    expect(lb.body.state.pets).toHaveLength(1);
    expect((await call(w, "/api/market/buy", { token: b.token, body: { id: lb.body.listing.id, qty: 1 } })).status).toBe(200);

    // the auction house
    const d1 = await call(w, "/api/auction/deposit", { token: a.token, body: { offer: { kind: "item", item: MAT, qty: 5 }, opening: 100 } });
    expect(d1.status, d1.text).toBe(201);
    const lot = d1.body.lot;
    expect(lot.endsAt).toBe(roundFor(data, w.clock.now).closesAt);
    expect((await call(w, "/api/auction/bid", { token: b.token, body: { id: lot.id, amount: 100 } })).status).toBe(200);
    const cBid = await call(w, "/api/auction/bid", { token: c.token, body: { id: lot.id, amount: 150 } });
    expect(cBid.status).toBe(200);
    expect((await call(w, "/api/auction/bid", { token: b.token, body: { id: lot.id, amount: 151 } })).body.code).toBe("bid_too_low");
    expect((await call(w, "/api/auction/bid", { token: b.token, body: { id: lot.id, amount: 200 } })).status).toBe(200);
    // the leader raises their own bid: only the difference is taken
    const raise = await call(w, "/api/auction/bid", { token: b.token, body: { id: lot.id, amount: 260 } });
    expect(raise.status).toBe(200);
    const d2 = await call(w, "/api/auction/deposit", { token: a.token, body: { offer: { kind: "item", item: PILL, qty: 2 }, opening: 80 } });
    expect(d2.status).toBe(201);
    const mid = census(w);
    expect(mid.total + mid.coins.fees).toBe(before.total + before.coins.fees);
    expect(sorted(mid.goods)).toEqual(sorted(before.goods));

    // time passes: the listing expires, the round closes (twice over), all claim
    w.clock.now = lot.endsAt + MIN;
    const [g1, g2] = await Promise.all([call(w, "/api/auction"), call(w, "/api/auction?view=past")]);
    expect(g1.status).toBe(200);
    expect(g2.status).toBe(200);
    await settleDue(w.deps, w.deps.store.market!(), w.clock.now);
    const logs = w.db.prepare("SELECT COUNT(*) AS n FROM trade_log WHERE venue = 'auction'").get() as { n: number };
    expect(Number(logs.n)).toBe(1);
    const past = await call(w, "/api/auction?view=past");
    expect(past.body.entries.map((e: { status: string }) => e.status).sort()).toEqual(["sold", "unsold"]);
    w.clock.now += rules.fixed.hours * HOUR;
    expect((await call(w, "/api/market")).body.entries).toHaveLength(0);
    expect(w.db.prepare("SELECT status FROM listings WHERE id = ?").get(l3.body.listing.id)).toEqual({ status: "expired" });
    for (const p of [a, b, c]) {
      const r = await call(w, "/api/mailbox/claim", { token: p.token, body: { all: true } });
      expect(r.status, r.text).toBe(200);
    }
    const after = census(w);
    expect(after.coins.mail).toBe(0);
    expect(after.coins.held).toBe(0);
    expect(after.total + after.coins.fees).toBe(before.total + before.coins.fees);
    expect(after.coins.fees).toBeGreaterThan(0);
    expect(sorted(after.goods)).toEqual(sorted(before.goods));
    // the winner holds the lot; the outbid got every coin back
    const bRun = (await runOf(w, b)).state;
    expect(bRun.bag[MAT]).toBe(20 + 4 + 5);
    expect(bRun.pets.map((p) => p.id)).toEqual([PET]);
    expect(bRun.pets[0]!.bond).toBe(0);
    const cRun = (await runOf(w, c)).state;
    expect(cRun.coins).toBe(2000 - 6 * 40);
    // the inbox heard the auction
    const aNews = await call(w, "/api/inbox", { token: a.token });
    expect(aNews.body.entries.map((e: { kind: string }) => e.kind).sort()).toEqual(["auction_sold", "auction_unsold"]);
    const cNews = await call(w, "/api/inbox", { token: c.token });
    expect(cNews.body.entries.map((e: { kind: string }) => e.kind)).toEqual(["auction_outbid"]);
    expect(cNews.body.entries[0].text).toContain("ผู้ซื้อหนึ่ง");
    for (const t of [...aNews.body.entries, ...cNews.body.entries].map((e: { text: string }) => e.text)) expect(t).not.toMatch(/%/);
  });

  it("two buyers of one stack at once never get more than the stack", async () => {
    const w = await makeWorld();
    if (!w) return;
    const a = await player(w, trader(), "แผงเดียว");
    const b = await player(w, trader(), "คนแรก");
    const c = await player(w, trader(), "คนสอง");
    const before = census(w);
    const l = await call(w, "/api/market/list", { token: a.token, body: { offer: { kind: "item", item: MAT, qty: 10 }, unitPrice: 30 } });
    const [rb, rc] = await Promise.all([
      call(w, "/api/market/buy", { token: b.token, body: { id: l.body.listing.id, qty: 7 } }),
      call(w, "/api/market/buy", { token: c.token, body: { id: l.body.listing.id, qty: 7 } }),
    ]);
    expect([rb.status, rc.status].sort()).toEqual([200, 409]);
    const loser = rb.status === 409 ? rb : rc;
    expect(loser.body.code).toBe("not_enough_left");
    expect(loser.body.reason.left).toBe(3);
    const row = w.db.prepare("SELECT qty, status FROM listings WHERE id = ?").get(l.body.listing.id) as { qty: number; status: string };
    expect(row).toMatchObject({ qty: 3, status: "open" });
    const after = census(w);
    expect(after.total + after.coins.fees).toBe(before.total + before.coins.fees);
    expect(sorted(after.goods)).toEqual(sorted(before.goods));
  });

  it("two bidders at once: one bid stands, no coin is lost or doubled", async () => {
    const w = await makeWorld();
    if (!w) return;
    const a = await player(w, trader(), "ผู้ฝาก");
    const b = await player(w, trader(), "ผู้ประมูลหนึ่ง");
    const c = await player(w, trader(), "ผู้ประมูลสอง");
    const d = await call(w, "/api/auction/deposit", { token: a.token, body: { offer: { kind: "item", item: MAT, qty: 2 }, opening: 60 } });
    const before = census(w);
    const [rb, rc] = await Promise.all([
      call(w, "/api/auction/bid", { token: b.token, body: { id: d.body.lot.id, amount: 60 } }),
      call(w, "/api/auction/bid", { token: c.token, body: { id: d.body.lot.id, amount: 60 } }),
    ]);
    expect([rb.status, rc.status].sort()).toEqual([200, 409]);
    expect((rb.status === 409 ? rb : rc).body.code).toBe("bid_too_low");
    const after = census(w);
    expect(after.coins.held).toBe(60);
    expect(after.total).toBe(before.total);
    const coins = [(await runOf(w, b)).state.coins, (await runOf(w, c)).state.coins].sort();
    expect(coins).toEqual([2000 - 60, 2000]);
  });

  it("a bid in the last two minutes extends the lot; a lot past its end takes no bid; closing twice pays once", async () => {
    const w = await makeWorld();
    if (!w) return;
    const a = await player(w, trader(), "ผู้ฝากของ");
    const b = await player(w, trader(), "ผู้มาท้าย");
    const d = await call(w, "/api/auction/deposit", { token: a.token, body: { offer: { kind: "item", item: MAT, qty: 2 }, opening: 60 } });
    const end = d.body.lot.endsAt as number;
    w.clock.now = end - 10 * MIN;
    const early = await call(w, "/api/auction/bid", { token: b.token, body: { id: d.body.lot.id, amount: 60 } });
    expect(early.body.extended).toBe(false);
    w.clock.now = end - MIN;
    const late = await call(w, "/api/auction/bid", { token: b.token, body: { id: d.body.lot.id, amount: 70 } });
    expect(late.body.extended).toBe(true);
    expect(late.body.lot.endsAt).toBe(end + rules.auction.snipe.extendMinutes * MIN);
    w.clock.now = end + 30_000; // past the round, inside the extension
    expect((await call(w, "/api/auction")).body.entries).toHaveLength(1);
    w.clock.now = late.body.lot.endsAt;
    expect((await call(w, "/api/auction/bid", { token: b.token, body: { id: d.body.lot.id, amount: 90 } })).body.code).toBe("lot_closed");
    const db = w.deps.store.market!();
    await Promise.all([settleDue(w.deps, db, w.clock.now), settleDue(w.deps, db, w.clock.now), call(w, "/api/mailbox", { token: a.token })]);
    await settleDue(w.deps, db, w.clock.now + HOUR);
    const mail = w.db.prepare("SELECT account_id, kind, coins, qty FROM mailbox").all() as { account_id: string; kind: string; coins: number; qty: number }[];
    expect(mail.filter((m) => m.account_id === b.accountId)).toHaveLength(1);
    expect(mail.filter((m) => m.account_id === a.accountId)).toEqual([{ account_id: a.accountId, kind: "coins", coins: 70 - Math.ceil((70 * rules.auction.closeFeePercent) / 100), qty: 0 }]);
    expect(Number((w.db.prepare("SELECT COUNT(*) AS n FROM inbox").get() as { n: number }).n)).toBe(2);
  });

  it("refuses prices out of range, self-trade, forbidden goods and goods the run does not hold", async () => {
    const w = await makeWorld();
    if (!w) return;
    const token = data.items.find((i) => i.kind === "token")!.id;
    const a = await player(w, trader({ bag: { [MAT]: 5, [token]: 1, pill_foundation: 1, a_sect_robe: 1 }, pets: [{ key: 1, id: PET, bond: 0, fedDay: 1, grown: false, hungry: false, sulking: false }], activePet: 1, unlocked: { ...trader().unlocked, pets: [PET] } }), "ผู้ลอง");
    const b = await player(w, trader(), "ผู้อื่น");
    const bounds = fixedBounds(data, { kind: "item", item: MAT })!;
    const list = (offer: unknown, unitPrice: number) => call(w, "/api/market/list", { token: a.token, body: { offer, unitPrice } });
    expect((await list({ kind: "item", item: MAT, qty: 1 }, bounds.min - 1)).body.code).toBe("price_out_of_range");
    expect((await list({ kind: "item", item: MAT, qty: 1 }, bounds.max + 1)).body.code).toBe("price_out_of_range");
    for (const item of [token, "pill_foundation", "a_sect_robe"]) expect((await list({ kind: "item", item, qty: 1 }, 50)).body.code, item).toBe("untradable");
    expect((await list({ kind: "item", item: MAT, qty: 6 }, 30)).body.code).toBe("not_enough_items");
    expect((await list({ kind: "beast", key: 1 }, 100)).body.code).toBe("pet_is_follower");
    expect((await list({ kind: "item", item: MAT, qty: 1, price: 0 }, 30)).status).toBe(201); // an extra key is dropped
    const mine = await call(w, "/api/market?mine=1", { token: a.token });
    expect(mine.body.entries).toHaveLength(1);
    expect(mine.body.entries[0].mine).toBe(true);
    expect((await call(w, "/api/market/buy", { token: a.token, body: { id: mine.body.entries[0].id, qty: 1 } })).body.code).toBe("own_listing");
    expect((await call(w, "/api/market/cancel", { token: b.token, body: { id: mine.body.entries[0].id } })).body.code).toBe("not_yours");
    const ab = auctionBounds(data, { kind: "item", item: MAT }, 2)!;
    expect((await call(w, "/api/auction/deposit", { token: a.token, body: { offer: { kind: "item", item: MAT, qty: 2 }, opening: ab.min - 1 } })).body.code).toBe("price_out_of_range");
    const d = await call(w, "/api/auction/deposit", { token: a.token, body: { offer: { kind: "item", item: MAT, qty: 2 }, opening: ab.min } });
    expect((await call(w, "/api/auction/bid", { token: a.token, body: { id: d.body.lot.id, amount: ab.min } })).body.code).toBe("own_lot");
    expect((await call(w, "/api/auction/bid", { token: b.token, body: { id: d.body.lot.id, amount: ab.max + 1 } })).body.code).toBe("bid_too_high");
    // away from the market, nothing trades
    await put(w, b, { ...(await runOf(w, b)).state, location: "home" });
    expect((await call(w, "/api/auction/bid", { token: b.token, body: { id: d.body.lot.id, amount: ab.min } })).body.code).toBe("not_at_market");
    // a stale rev is answered with the stored state, like /api/act
    const stale = await call(w, "/api/market/list", { token: a.token, body: { rev: 1, offer: { kind: "item", item: MAT, qty: 1 }, unitPrice: 30 } });
    expect(stale.body.code).toBe("stale_rev");
    expect(typeof stale.body.state.coins).toBe("number");
  });

  it("a stigma costs more on both venues", async () => {
    const w = await makeWorld();
    if (!w) return;
    const honest = await player(w, trader(), "ผู้สุจริต");
    const marked = await player(w, trader({ stigma: 3 }), "ผู้มีตราบาป");
    const offer = { kind: "item", item: MAT, qty: 10 };
    const h = await call(w, "/api/market/list", { token: honest.token, body: { offer, unitPrice: 100 } });
    const m = await call(w, "/api/market/list", { token: marked.token, body: { offer, unitPrice: 100 } });
    expect(m.body.fee).toBeGreaterThan(h.body.fee);
    expect(m.body.salePercent).toBe(h.body.salePercent + 3 * rules.stigma.percentPerPoint);
    const hd = await call(w, "/api/auction/deposit", { token: honest.token, body: { offer: { kind: "item", item: PILL, qty: 5 }, opening: 1000 } });
    const md = await call(w, "/api/auction/deposit", { token: marked.token, body: { offer: { kind: "item", item: PILL, qty: 5 }, opening: 1000 } });
    expect(md.body.fee).toBeGreaterThan(hd.body.fee);
    expect(md.body.closePercent).toBe(hd.body.closePercent + 3 * rules.stigma.percentPerPoint);
  });

  it("the hidden sect's disciple sells and bids under an alias, with no card to open", async () => {
    const w = await makeWorld();
    if (!w) return;
    const hidden = await player(w, hiddenDisciple(), "ชื่อจริงลับ");
    const other = await player(w, trader(), "ผู้ฝากอีกคน");
    const l = await call(w, "/api/market/list", { token: hidden.token, body: { offer: { kind: "item", item: MAT, qty: 1 }, unitPrice: 30 } });
    expect(l.status, l.text).toBe(201);
    const page = await call(w, "/api/market");
    const seller = page.body.entries[0].seller;
    expect(serverPools.alias).toContain(seller.name);
    expect(seller.publicId).toBeNull();
    expect(page.text).not.toContain("ชื่อจริงลับ");
    const d = await call(w, "/api/auction/deposit", { token: other.token, body: { offer: { kind: "item", item: MAT, qty: 1 }, opening: 30 } });
    const bid = await call(w, "/api/auction/bid", { token: hidden.token, body: { id: d.body.lot.id, amount: 30 } });
    expect(bid.status, bid.text).toBe(200);
    const lots = await call(w, "/api/auction");
    expect(serverPools.alias).toContain(lots.body.entries[0].topName);
    expect(lots.text).not.toContain("ชื่อจริงลับ");
  });

  it("a claim is taken once; a beast bought into a full stable waits in the mailbox", async () => {
    const w = await makeWorld();
    if (!w) return;
    const pets = (n: number) => Array.from({ length: n }, (_, i) => ({ key: i + 1, id: PET, bond: 0, fedDay: 1, grown: false, hungry: false, sulking: false }));
    const a = await player(w, trader({ pets: pets(2), activePet: 1, unlocked: { ...trader().unlocked, pets: [PET] } }), "ผู้ขายสัตว์");
    const full = await player(w, trader({ homeLevel: 1, pets: pets(2), activePet: 1, unlocked: { ...trader().unlocked, pets: [PET] } }), "ผู้คอกเต็ม");
    const l = await call(w, "/api/market/list", { token: a.token, body: { offer: { kind: "beast", key: 2 }, unitPrice: fixedBounds(data, { kind: "beast", pet: PET })!.min } });
    expect((await call(w, "/api/market/buy", { token: full.token, body: { id: l.body.listing.id, qty: 1 } })).status).toBe(200);
    const mail = await call(w, "/api/mailbox", { token: full.token });
    const beast = mail.body.mail.find((m: { kind: string }) => m.kind === "beast");
    expect(beast).toBeDefined();
    const no = await call(w, "/api/mailbox/claim", { token: full.token, body: { ids: [beast.id] } });
    expect(no.body.code).toBe("stable_full");
    expect((await call(w, "/api/mailbox", { token: full.token })).body.mail).toHaveLength(1);
    // the seller's coins: claimed once, at once from two requests
    const aMail = (await call(w, "/api/mailbox", { token: a.token })).body.mail;
    const coinsBefore = (await runOf(w, a)).state.coins;
    const [r1, r2] = await Promise.all([
      call(w, "/api/mailbox/claim", { token: a.token, body: { ids: [aMail[0].id] } }),
      call(w, "/api/mailbox/claim", { token: a.token, body: { ids: [aMail[0].id] } }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 404]);
    expect((await runOf(w, a)).state.coins).toBe(coinsBefore + aMail[0].coins);
    expect((await call(w, "/api/mailbox/claim", { token: a.token, body: { ids: [aMail[0].id] } })).body.code).toBe("no_such_mail");
    // with room made, the beast comes in at bond level 1
    await put(w, full, { ...(await runOf(w, full)).state, homeLevel: HOME_TOP });
    const yes = await call(w, "/api/mailbox/claim", { token: full.token, body: { all: true } });
    expect(yes.status, yes.text).toBe(200);
    expect(yes.body.state.pets).toHaveLength(3);
    expect(yes.body.state.pets[2].bond).toBe(0);
  });

  it("a buy and a bid write at most six rows; a page is one request", async () => {
    const w = await makeWorld();
    if (!w) return;
    const a = await player(w, trader(), "ผู้นับแถว");
    const b = await player(w, trader(), "ผู้ซื้อนับ");
    const c = await player(w, trader(), "ผู้ประมูลนับ");
    const l = await call(w, "/api/market/list", { token: a.token, body: { offer: { kind: "item", item: MAT, qty: 5 }, unitPrice: 30 } });
    let start = w.writes();
    expect((await call(w, "/api/market/buy", { token: b.token, body: { id: l.body.listing.id, qty: 2 } })).status).toBe(200);
    expect(w.writes() - start).toBeLessThanOrEqual(6);
    const d = await call(w, "/api/auction/deposit", { token: a.token, body: { offer: { kind: "item", item: MAT, qty: 2 }, opening: 60 } });
    await call(w, "/api/auction/bid", { token: b.token, body: { id: d.body.lot.id, amount: 60 } });
    start = w.writes();
    expect((await call(w, "/api/auction/bid", { token: c.token, body: { id: d.body.lot.id, amount: 80 } })).status).toBe(200);
    expect(w.writes() - start).toBeLessThanOrEqual(6);
    const page = await call(w, "/api/market?category=material&sort=price");
    expect(page.status).toBe(200);
    expect(page.body.entries.length).toBeGreaterThan(0);
  });

  it("no answer holds an account id, a token or a seed", () => {
    expect(texts.length).toBeGreaterThan(50);
    for (const t of texts) {
      for (const s of secrets) expect(t.includes(s), "secret in an answer").toBe(false);
      expect(t).not.toMatch(/"(accountId|account_id|seller_id|top_bidder|token_hash)"/);
    }
  });
});
