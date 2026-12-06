// ON-07c part B: the market screens. Request shapes (with a fetch mock), the
// store flows (adopting rev and state after a change and after stale_rev), and
// static renders of the rows, sheets and the mailbox. The rules are the server's
// (tests/on07c_market.test.ts); here only what the screens say and send.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { newGame, type GameState } from "../src/engine";
import { createMarketApi, type LotView, type ListingView, type MailView } from "../src/platform/marketApi";
import { createMemoryStore } from "../src/platform/saveStore";
import { MarketEntrances } from "../src/ui/market/Entrances";
import { BuyBody, ListingRow } from "../src/ui/market/Listing";
import { BidBody, LotRow } from "../src/ui/market/Lot";
import { MailList } from "../src/ui/market/Mailbox";
import { pickables, TradeFormBody } from "../src/ui/market/TradeForm";
import { createGameStore } from "../src/ui/store/gameStore";
import { gameStore } from "../src/ui/store/instance";
import { createMarketStore } from "../src/ui/store/market";
import type { OnlineApi } from "../src/ui/store/online";
import { AUCTION_UI, leftText, MARKET_UI, refusalText } from "../src/ui/text/market";

const data = { ...gameData, events: [] };
const THAI = /[฀-๿]/;
const text = (html: string): string => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

gameStore.getInitialState = () => gameStore.getState();

const run = (extra: Partial<GameState> = {}): GameState => ({ ...newGame(data, { seed: 5, protagonist: "p_male" }), day: 4, location: "market", coins: 500, ...extra });

// ---------------------------------------------------------------------------
// The wire

interface Call {
  url: string;
  method: string;
  body: unknown;
  auth: string | null;
}

function mockFetch(answers: { status?: number; body: unknown }[]): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  let i = 0;
  const f = (async (url: string, init: RequestInit) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ url: String(url), method: String(init.method), body: init.body ? JSON.parse(String(init.body)) : undefined, auth: headers.authorization ?? null });
    const a = answers[Math.min(i++, answers.length - 1)] ?? { body: {} };
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetch: f, calls };
}

describe("the market api sends what the routes expect", () => {
  const state = run();
  it("reads a page of listings with the query", async () => {
    const m = mockFetch([{ body: { ok: true, entries: [], page: 2, pageSize: 20, more: false, now: 5 } }]);
    const api = createMarketApi({ fetch: m.fetch, token: () => "tok" });
    const r = await api.listings({ category: "pill", sort: "price", order: "desc", page: 2 });
    expect(r.kind).toBe("ok");
    expect(m.calls[0]?.url).toBe("/api/market?category=pill&sort=price&order=desc&page=2");
    expect(m.calls[0]?.auth).toBe("Bearer tok");
    await api.listings({ mine: true });
    expect(m.calls[1]?.url).toBe("/api/market?mine=1");
  });

  it("lists, buys, cancels, deposits, bids, withdraws and claims with the right bodies", async () => {
    const lot = { id: 3 };
    const m = mockFetch([
      { body: { ok: true, rev: 2, state, listing: null, fee: 4, salePercent: 5 } },
      { body: { ok: true, rev: 3, state, bought: { id: 1, kind: "item", item: "x", qty: 2, total: 10 } } },
      { body: { ok: true, id: 1 } },
      { body: { ok: true, rev: 4, state, lot: null, fee: 5, closePercent: 5 } },
      { body: { ok: true, rev: 5, state, lot, extended: true } },
      { body: { ok: true, id: 3 } },
      { body: { ok: true, rev: 6, state, claimed: [1], left: [] } },
      { body: { ok: true, rev: 7, state, claimed: [], left: [] } },
    ]);
    const api = createMarketApi({ fetch: m.fetch, token: () => null });
    await api.list(1, { kind: "item", item: "it_herb", qty: 3 }, 12);
    await api.buy(2, 7, 2);
    await api.cancel(7);
    await api.deposit(3, { kind: "beast", key: 2 }, 90);
    const bid = await api.bid(4, 3, 120);
    await api.withdrawLot(3);
    await api.claim(5, [1]);
    await api.claim(6, "all");
    expect(m.calls.map((c) => [c.method, c.url, c.body])).toEqual([
      ["POST", "/api/market/list", { rev: 1, offer: { kind: "item", item: "it_herb", qty: 3 }, unitPrice: 12 }],
      ["POST", "/api/market/buy", { rev: 2, id: 7, qty: 2 }],
      ["POST", "/api/market/cancel", { id: 7 }],
      ["POST", "/api/auction/deposit", { rev: 3, offer: { kind: "beast", key: 2 }, opening: 90 }],
      ["POST", "/api/auction/bid", { rev: 4, id: 3, amount: 120 }],
      ["POST", "/api/auction/withdraw", { id: 3 }],
      ["POST", "/api/mailbox/claim", { rev: 5, ids: [1] }],
      ["POST", "/api/mailbox/claim", { rev: 6, all: true }],
    ]);
    expect(m.calls[0]?.auth).toBeNull();
    expect(bid.kind === "ok" && bid.extended).toBe(true);
  });

  it("a stale_rev carries rev and state; a refusal carries its code", async () => {
    const m = mockFetch([
      { status: 409, body: { ok: false, code: "stale_rev", rev: 9, state } },
      { status: 409, body: { ok: false, code: "price_out_of_range", reason: { code: "price_out_of_range", min: 3, max: 30 } } },
      { status: 409, body: { ok: false, code: "lot_has_bids" } },
    ]);
    const api = createMarketApi({ fetch: m.fetch, token: () => null });
    const a = await api.buy(1, 1, 1);
    expect(a.kind === "stale" && a.rev).toBe(9);
    const b = await api.list(1, { kind: "item", item: "x", qty: 1 }, 1);
    expect(b.kind === "refused" && b.code).toBe("price_out_of_range");
    const c = await api.withdrawLot(3);
    expect(c.kind === "refused" && c.code).toBe("lot_has_bids");
  });
});

// ---------------------------------------------------------------------------
// The store

function fakeApi(over: Record<string, unknown>) {
  return over as unknown as Parameters<typeof createMarketStore>[0]["api"];
}

function link(rev: number | null) {
  const taken: { rev: number; state: GameState }[] = [];
  return { taken, game: { rev: () => rev, adopt: (r: number, s: GameState) => taken.push({ rev: r, state: s }) } };
}

describe("the market store takes the new rev and state", () => {
  const mine = run({ coins: 321 });
  const stale = run({ coins: 77 });

  it("after a buy, a listing and a claim it adopts the answer and tells the sentence", async () => {
    const l = link(4);
    const store = createMarketStore({
      data,
      game: l.game,
      api: fakeApi({
        buy: async () => ({ kind: "ok", rev: 5, state: mine, bought: { id: 1, kind: "item", item: "x", qty: 2, total: 10 } }),
        list: async () => ({ kind: "ok", rev: 6, state: mine, listing: null, fee: 4, salePercent: 5 }),
        claim: async () => ({ kind: "ok", rev: 7, state: mine, claimed: [1], left: [{ id: 2, reason: { code: "bag_full", capacity: 6 } }] }),
        mailbox: async () => ({ kind: "ok", mail: [], more: false }),
      }),
    });
    const a = await store.getState().buy(1, 2, "ยาลมปราณ");
    expect(a.ok).toBe(true);
    expect(a.text).toContain("10");
    const b = await store.getState().list({ kind: "item", item: "x", qty: 2 }, 5, "ยาลมปราณ");
    expect(b.ok).toBe(true);
    const c = await store.getState().claim("all");
    expect(c.ok).toBe(true);
    expect(l.taken.map((t) => t.rev)).toEqual([5, 6, 7]);
    expect(l.taken[0]?.state.coins).toBe(321);
    // The item that did not fit says why, in the data's words.
    expect(store.getState().left[2]).toContain(data.world.empire.market.refusals.bag_full);
  });

  it("after stale_rev it adopts the rev and state it carries and says so", async () => {
    const l = link(1);
    const store = createMarketStore({ data, game: l.game, api: fakeApi({ buy: async () => ({ kind: "stale", rev: 12, state: stale }) }) });
    const r = await store.getState().buy(1, 1, "x");
    expect(r).toEqual({ ok: false, text: MARKET_UI.stale });
    expect(l.taken).toEqual([{ rev: 12, state: stale }]);
  });

  it("a refusal changes nothing and uses the data's sentence with its numbers", async () => {
    const l = link(1);
    const store = createMarketStore({
      data,
      game: l.game,
      api: fakeApi({ bid: async () => ({ kind: "refused", code: "bid_too_low", reason: { code: "bid_too_low", min: 55 } }) }),
    });
    const r = await store.getState().bid(1, 10, "x");
    expect(r.ok).toBe(false);
    expect(r.text).toContain(data.world.empire.market.refusals.bid_too_low);
    expect(r.text).toContain("55");
    expect(l.taken).toEqual([]);
  });

  it("withdraw: ok tells the mailbox; lot_has_bids has a Thai sentence", async () => {
    const l = link(1);
    let n = 0;
    const store = createMarketStore({
      data,
      game: l.game,
      api: fakeApi({
        withdrawLot: async () => (n++ === 0 ? { kind: "ok", id: 3 } : { kind: "refused", code: "lot_has_bids", reason: null }),
        mailbox: async () => ({ kind: "ok", mail: [], more: false }),
      }),
    });
    const ok = await store.getState().withdrawLot(3, "ยาลมปราณ");
    expect(ok.ok).toBe(true);
    expect(ok.text).toContain("กล่องรับของ");
    const no = await store.getState().withdrawLot(3, "ยาลมปราณ");
    expect(no.ok).toBe(false);
    expect(no.text).toMatch(THAI);
    expect(no.text).toBe(refusalText(data, "lot_has_bids", null));
  });

  it("offline there is nothing to send", async () => {
    const store = createMarketStore({ data, game: link(null).game, api: fakeApi({}) });
    expect((await store.getState().buy(1, 1, "x")).text).toBe(MARKET_UI.offline);
  });

  it("the game store adopts the rev and state (and then sends the new rev)", async () => {
    const first = run();
    const api: OnlineApi = {
      stored: () => ({ accountId: "a", name: "n" }),
      recoveryCode: () => "tok",
      session: async () => ({ ok: true, accountId: "a", name: "n", game: { rev: 3, protagonist: "p_male", state: first } }),
      newRun: async () => ({ ok: false, problem: "server" }),
      act: async () => ({ kind: "fail", problem: "server" }),
      forget: () => undefined,
      preferred: () => false,
      setPreferred: () => undefined,
    };
    const store = createGameStore({ data, saves: createMemoryStore(), newSeed: () => 1, online: api });
    expect(store.getState().onlineRev()).toBeNull();
    await store.getState().enterOnline();
    expect(store.getState().onlineRev()).toBe(3);
    store.getState().adoptOnline(9, run({ coins: 11 }));
    expect(store.getState().onlineRev()).toBe(9);
    expect(store.getState().game?.coins).toBe(11);
  });
});

// ---------------------------------------------------------------------------
// Static renders

const seller = { name: "ผู้ขาย", publicId: "pub1" };
const listing: ListingView = { id: 1, kind: "item", item: "pill_heal", category: "misc", qty: 4, qtyListed: 5, unitPrice: 12, seller, createdAt: 0, expiresAt: 3 * 3600_000, status: "open", mine: false };
const lot: LotView = {
  id: 9,
  kind: "item",
  item: "pill_heal",
  category: "misc",
  qty: 2,
  opening: 20,
  topBid: 0,
  minBid: 20,
  bidMax: 400,
  bids: 0,
  topName: null,
  roundAt: 100_000,
  endsAt: 100_000,
  status: "open",
  seller,
  mine: false,
  leading: false,
};

describe("rows, sheets and the mailbox", () => {
  it("a listing row names the goods, price and a tappable seller", () => {
    const h = renderToStaticMarkup(createElement("ul", null, createElement(ListingRow, { listing, now: 0 })));
    expect(h).toContain('data-listing="1"');
    expect(h).toContain("ชิ้นละ 12 อีแปะ");
    expect(h).toContain("ดูบัตรตัวละครของผู้ขาย");
    const own = renderToStaticMarkup(createElement("ul", null, createElement(ListingRow, { listing: { ...listing, mine: true }, now: 0, onCancel: () => undefined })));
    expect(own).toContain("cancel-1");
    expect(text(own)).toContain("หมดเวลาในอีก 3 ชม.");
  });

  it("the buy sheet shows the total, coins on hand and where the goods go", () => {
    const h = text(renderToStaticMarkup(createElement(BuyBody, { listing, coins: 500, error: null, busy: false, onConfirm: () => undefined })));
    expect(h).toContain("12 อีแปะ");
    expect(h).toContain("อีแปะในมือเจ้า 500");
    expect(h).toContain(MARKET_UI.buyToMail);
  });

  it("the sell form shows the fee breakdown from the engine's quote", () => {
    const g = run({ bag: { pill_heal: 6 } });
    const { bag } = pickables(g, "list");
    const pick = bag.find((p) => p.tag === "pill_heal");
    expect(pick?.why ?? null).toBeNull();
    if (!pick) throw new Error("no pick");
    const h = renderToStaticMarkup(createElement(TradeFormBody, { game: g, mode: "list", pick, nowMs: 0, busy: false, error: null, onConfirm: () => undefined, onBack: () => undefined }));
    for (const part of ["total", "list-fee", "sale-fee", "net", "pay-now"]) expect(h).toContain(`data-part="${part}"`);
    expect(text(h)).toContain("ค่าธรรมเนียมการขาย 5%");
    expect(text(h)).toContain("ไม่คืน");
  });

  it("a stigma shows its surcharge in the sale fee", () => {
    const g = run({ bag: { pill_heal: 6 }, stigma: 2 });
    const pick = pickables(g, "list").bag.find((p) => p.tag === "pill_heal");
    if (!pick) throw new Error("no pick");
    const h = text(renderToStaticMarkup(createElement(TradeFormBody, { game: g, mode: "list", pick, nowMs: 0, busy: false, error: null, onConfirm: () => undefined, onBack: () => undefined })));
    expect(h).toContain("ค่าธรรมเนียมการขาย 7%");
    expect(h).toContain("ตราบาป 2%");
  });

  it("things that cannot be sold are listed with the reason", () => {
    const g = run();
    const { bag } = pickables(g, "list");
    const blocked = bag.filter((p) => p.why !== null);
    for (const b of blocked) expect(b.why).toMatch(THAI);
  });

  it("the deposit form shows its fees and which round it joins", () => {
    const g = run({ bag: { pill_heal: 6 } });
    const pick = pickables(g, "deposit").bag.find((p) => p.tag === "pill_heal");
    if (!pick) throw new Error("no pick");
    const h = text(renderToStaticMarkup(createElement(TradeFormBody, { game: g, mode: "deposit", pick, nowMs: 0, busy: false, error: null, onConfirm: () => undefined, onBack: () => undefined })));
    expect(h).toContain("ค่าฝากขาย");
    expect(h).toContain("ขึ้นเคาะในรอบที่ปิดเวลา");
  });

  it("a lot row shows the leader, the time left and the extension", () => {
    const html = renderToStaticMarkup(
      createElement("ul", null, createElement(LotRow, { lot: { ...lot, topBid: 50, bids: 3, topName: "คู่แข่ง", leading: true, endsAt: 100_000 + 120_000 }, now: 90_000, view: "bidding", onBid: () => undefined })),
    );
    const t = text(html);
    expect(html).toContain('data-leading="1"');
    expect(t).toContain(AUCTION_UI.leading);
    expect(t).toContain("ยืดเวลา");
    expect(t).toContain("ประมูลมาแล้ว 3 ครั้ง");
  });

  it("the withdraw button is on the seller's own lots without bids, only in my lots", () => {
    const mineLot = { ...lot, mine: true };
    const w = (l: LotView, view: "open" | "mine") => renderToStaticMarkup(createElement("ul", null, createElement(LotRow, { lot: l, now: 0, view, onWithdraw: () => undefined })));
    expect(w(mineLot, "mine")).toContain("withdraw-9");
    expect(w({ ...mineLot, bids: 2, topBid: 30 }, "mine")).not.toContain("withdraw-9");
    expect(w(mineLot, "open")).not.toContain("withdraw-9");
    expect(AUCTION_UI.withdrawBody).toContain("ไม่คืน");
    expect(AUCTION_UI.withdrawBody).toContain("กล่องรับของ");
  });

  it("the bid sheet prefills the minimum and says the coins are held", () => {
    const h = renderToStaticMarkup(createElement(BidBody, { lot: { ...lot, minBid: 21 }, coins: 300, now: 0, busy: false, error: null, onConfirm: () => undefined }));
    expect(h).toContain('value="21"');
    expect(text(h)).toContain("อีแปะในมือเจ้า 300");
    expect(text(h)).toContain(AUCTION_UI.bidHeld);
  });

  it("the mailbox lists coins and goods with claim buttons and the reasons left", () => {
    const mail: MailView[] = [
      { id: 1, at: 0, kind: "coins", item: null, qty: 0, coins: 90, text: "ขายของได้" },
      { id: 2, at: 0, kind: "item", item: "pill_heal", qty: 3, coins: 0, text: "ซื้อมาจากตลาด" },
    ];
    const h = renderToStaticMarkup(createElement(MailList, { mail, more: false, left: { 2: "ถุงของเจ้าเต็มแล้ว" }, busy: false, onClaim: () => undefined, onClaimAll: () => undefined }));
    expect(h).toContain("claim-1");
    expect(h).toContain("claim-all");
    expect(text(h)).toContain("ถุงของเจ้าเต็มแล้ว");
    expect(text(renderToStaticMarkup(createElement(MailList, { mail: [], more: false, left: {}, busy: false, onClaim: () => undefined, onClaimAll: () => undefined })))).toContain("กล่องรับของว่างเปล่า");
  });

  it("the entrances explain themselves in the local game, and open the doors online", () => {
    gameStore.setState({ game: run(), mode: "local", screen: "panel" });
    const local = renderToStaticMarkup(createElement(MarketEntrances));
    expect(local).toContain('data-part="local-note"');
    expect(local).not.toContain("to-central");
    gameStore.setState({ game: run(), mode: "online", screen: "panel" });
    const online = renderToStaticMarkup(createElement(MarketEntrances));
    expect(online).toContain('data-part="to-central"');
    expect(online).toContain('data-part="to-auction"');
    expect(online).toContain('data-part="mail-button"');
    gameStore.setState({ mode: "local", game: null });
  });
});

describe("the words", () => {
  it("every refusal code of the data has a sentence the screen can show", () => {
    for (const code of Object.keys(data.world.empire.market.refusals)) expect(refusalText(data, code, null)).toMatch(THAI);
    expect(refusalText(data, "price_out_of_range", { min: 3, max: 30 })).toContain("3");
  });

  it("time left reads in Thai", () => {
    expect(leftText(5_000, 0)).toBe("0 นาที 05 วินาที");
    expect(leftText(0, 5)).toBe("หมดเวลา");
    expect(leftText(2 * 3600_000 + 5 * 60_000, 0)).toBe("2 ชม. 05 นาที");
  });
});
