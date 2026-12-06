// The client's side of the market routes (ON-07c): the central market, the
// auction house and the mailbox. It holds no rule. Every number is the
// server's; this file sends the request and sorts the reply into a small closed
// set the screens can write Thai for (world/empire.json market.refusals has a
// sentence for each refusal code). The views are the server's own types,
// imported as types only so nothing of the server ships.
//
// The local single-player game has no market: the screens show why instead
// of calling this (refusal "market_unavailable").
import type { ClientState } from "../../server/api";
import type { ListingView, LotView, MailView, MarketPage, RoundView } from "../../server/market";
import type { MarketRefusal, Offer } from "../engine";

export type { GoodsKind, ListingView, LotView, MailView, MarketPage, RoundView, TraderView } from "../../server/market";

/** Why the market could not be reached or used at all. */
export type MarketProblem = "unreachable" | "not_open" | "server" | "bad_token" | "no_run" | "bad_request";

/** A refusal: the server's code, and its numbers when it gave any. */
export interface Refused {
  kind: "refused";
  code: string;
  reason: MarketRefusal | { code: string; left?: number; [k: string]: unknown } | null;
}

/** The run moved on elsewhere: `rev` and `state` are where it now stands. */
export interface Stale {
  kind: "stale";
  rev: number | null;
  state: ClientState | null;
}

export type Failed = { kind: "fail"; problem: MarketProblem };

/** A change to the run, answered with its new rev and state (like /api/act). */
export type Change<T> = ({ kind: "ok"; rev: number; state: ClientState } & T) | Refused | Stale | Failed;
export type Read<T> = ({ kind: "ok" } & T) | Refused | Failed;

export interface MarketQuery {
  /** An item kind, or "beast". */
  category?: string;
  item?: string;
  sort?: "price" | "time";
  order?: "asc" | "desc";
  page?: number;
  /** Only the viewer's own open listings. */
  mine?: boolean;
}

export interface AuctionQuery {
  view?: "open" | "mine" | "bidding" | "past";
  category?: string;
  item?: string;
  page?: number;
}

export interface MarketApi {
  listings(q?: MarketQuery): Promise<Read<MarketPage<ListingView> & { now: number }>>;
  list(rev: number, offer: Offer, unitPrice: number): Promise<Change<{ listing: ListingView | null; fee: number; salePercent: number }>>;
  buy(rev: number, id: number, qty: number): Promise<Change<{ bought: { id: number; kind: string; item: string; qty: number; total: number } }>>;
  cancel(id: number): Promise<Read<{ id: number }>>;
  lots(q?: AuctionQuery): Promise<Read<MarketPage<LotView> & { now: number; round: RoundView }>>;
  deposit(rev: number, offer: Offer, opening: number): Promise<Change<{ lot: LotView | null; fee: number; closePercent: number }>>;
  /** The seller takes back their own lot while it has no bids; the goods go to the mailbox, the deposit fee is not returned. */
  withdrawLot(id: number): Promise<Read<{ id: number }>>;
  bid(rev: number, id: number, amount: number): Promise<Change<{ lot: LotView; extended: boolean }>>;
  mailbox(): Promise<Read<{ mail: MailView[]; more: boolean }>>;
  /** Claims these entries, or every one (up to a page) when `ids` is "all". Entries that do not fit come back in `left`. */
  claim(rev: number, ids: number[] | "all"): Promise<Change<{ claimed: number[]; left: { id: number; reason: MarketRefusal }[] }>>;
}

export interface MarketApiOptions {
  fetch?: typeof fetch;
  /** The account's token, read at each request; null sends none. */
  token: () => string | null;
  /** A prefix for the API; empty means the page's own origin. */
  base?: string;
}

const TIMEOUT_MS = 20_000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

interface Raw {
  status: number;
  body: Record<string, unknown>;
}

export function createMarketApi(options: MarketApiOptions): MarketApi {
  const doFetch = options.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
  const base = options.base ?? "";

  const call = async (path: string, method: "GET" | "POST", body?: unknown): Promise<Raw> => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    const token = options.token();
    if (token) headers.authorization = `Bearer ${token}`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl.signal, cache: "no-store" });
    } catch {
      throw "unreachable" as const;
    } finally {
      clearTimeout(timer);
    }
    let parsed: unknown;
    try {
      parsed = await res.json();
    } catch {
      throw "server" as const;
    }
    if (!isObject(parsed)) throw "server" as const;
    return { status: res.status, body: parsed };
  };

  const problemOf = (raw: Raw): MarketProblem => {
    if (raw.status === 503 && raw.body.code === "not_configured") return "not_open";
    if (raw.status === 401) return "bad_token";
    if (raw.status === 404 && raw.body.code === "no_run") return "no_run";
    if (raw.status === 400 || raw.status === 413) return "bad_request";
    return "server";
  };

  /** Anything that is not a success: a refusal with a code, a stale rev, or a failure. */
  const notOk = (raw: Raw): Refused | Stale | Failed => {
    const code = raw.body.code;
    if (raw.status === 409 && code === "stale_rev") {
      return { kind: "stale", rev: typeof raw.body.rev === "number" ? raw.body.rev : null, state: isObject(raw.body.state) ? (raw.body.state as unknown as ClientState) : null };
    }
    // 404 refusals name a listing, lot or mail that is not there; 409 and 503 are the market's own.
    const refusal = (raw.status === 409 || (raw.status === 404 && code !== "no_run" && code !== "not_found") || (raw.status === 503 && code === "market_unavailable"));
    if (refusal && typeof code === "string") return { kind: "refused", code, reason: isObject(raw.body.reason) ? (raw.body.reason as Refused["reason"]) : null };
    return { kind: "fail", problem: problemOf(raw) };
  };

  const failOf = (e: unknown): Failed => ({ kind: "fail", problem: e === "unreachable" ? "unreachable" : "server" });

  const change = async <T extends object>(path: string, body: unknown, ok: (b: Record<string, unknown>) => T | null): Promise<Change<T>> => {
    try {
      const raw = await call(path, "POST", body);
      if ((raw.status === 200 || raw.status === 201) && raw.body.ok === true && typeof raw.body.rev === "number" && isObject(raw.body.state)) {
        const rest = ok(raw.body);
        if (!rest) return { kind: "fail", problem: "server" };
        return { kind: "ok", rev: raw.body.rev, state: raw.body.state as unknown as ClientState, ...rest };
      }
      return notOk(raw);
    } catch (e) {
      return failOf(e);
    }
  };

  const read = async <T extends object>(path: string, method: "GET" | "POST", body: unknown, ok: (b: Record<string, unknown>) => T | null): Promise<Read<T>> => {
    try {
      const raw = await call(path, method, body);
      if (raw.status === 200 && raw.body.ok === true) {
        const rest = ok(raw.body);
        return rest ? { kind: "ok", ...rest } : { kind: "fail", problem: "server" };
      }
      const n = notOk(raw);
      return n.kind === "stale" ? { kind: "fail", problem: "server" } : n;
    } catch (e) {
      return failOf(e);
    }
  };

  const qs = (q: Record<string, string | number | boolean | undefined>): string => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) {
      if (v === undefined || v === false) continue;
      p.set(k, v === true ? "1" : String(v));
    }
    const s = p.toString();
    return s === "" ? "" : `?${s}`;
  };

  const pageOf = <T>(b: Record<string, unknown>): (MarketPage<T> & { now: number }) | null =>
    Array.isArray(b.entries) && typeof b.page === "number" && typeof b.now === "number"
      ? { entries: b.entries as T[], page: b.page, pageSize: Number(b.pageSize), more: b.more === true, now: b.now }
      : null;

  return {
    listings: (q = {}) => read(`/api/market${qs({ ...q })}`, "GET", undefined, (b) => pageOf<ListingView>(b)),

    list: (rev, offer, unitPrice) =>
      change("/api/market/list", { rev, offer, unitPrice }, (b) => ({
        listing: isObject(b.listing) ? (b.listing as unknown as ListingView) : null,
        fee: Number(b.fee),
        salePercent: Number(b.salePercent),
      })),

    buy: (rev, id, qty) =>
      change("/api/market/buy", { rev, id, qty }, (b) => (isObject(b.bought) ? { bought: b.bought as { id: number; kind: string; item: string; qty: number; total: number } } : null)),

    cancel: (id) => read("/api/market/cancel", "POST", { id }, (b) => (typeof b.id === "number" ? { id: b.id } : null)),

    lots: (q = {}) =>
      read(`/api/auction${qs({ ...q })}`, "GET", undefined, (b) => {
        const page = pageOf<LotView>(b);
        return page && isObject(b.round) ? { ...page, round: b.round as unknown as RoundView } : null;
      }),

    deposit: (rev, offer, opening) =>
      change("/api/auction/deposit", { rev, offer, opening }, (b) => ({
        lot: isObject(b.lot) ? (b.lot as unknown as LotView) : null,
        fee: Number(b.fee),
        closePercent: Number(b.closePercent),
      })),

    withdrawLot: (id) => read("/api/auction/withdraw", "POST", { id }, (b) => (typeof b.id === "number" ? { id: b.id } : null)),

    bid: (rev, id, amount) =>
      change("/api/auction/bid", { rev, id, amount }, (b) => (isObject(b.lot) ? { lot: b.lot as unknown as LotView, extended: b.extended === true } : null)),


    mailbox: () => read("/api/mailbox", "GET", undefined, (b) => (Array.isArray(b.mail) ? { mail: b.mail as MailView[], more: b.more === true } : null)),

    claim: (rev, ids) =>
      change("/api/mailbox/claim", ids === "all" ? { rev, all: true } : { rev, ids }, (b) =>
        Array.isArray(b.claimed) ? { claimed: b.claimed as number[], left: Array.isArray(b.left) ? (b.left as { id: number; reason: MarketRefusal }[]) : [] } : null,
      ),
  };
}
