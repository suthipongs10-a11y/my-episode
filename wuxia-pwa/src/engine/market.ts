// ON-07c: trading between players: the central market (fixed prices, seen by
// the whole server) and the auction house (two rounds a day by the server's
// calendar). Online only: the server (server/market.ts) keeps the listings,
// the lots, the escrow and the mailbox, and calls these pure rules for every
// number it decides. The screens call the same functions to show a quote
// before the player confirms. Every number is world/empire.json `market`.
//
//   what trades   an item of a kind `tradable.kinds` names (a new kind, e.g.
//                 relics, is data only), that is not a story item, not a sect
//                 piece bought with standing (`contribution`, or a sect's
//                 signature weapon, robe or token), not marked `untradable`
//                 and not listed in `tradable.untradable`, and that has a
//                 reference price; or a kept beast (not the follower), which
//                 goes back to bond level 1 with its new keeper.
//   reference     an item's shop price; else `refPrices`; else, for a piece
//   price         made to order, its materials' prices and the labour. A
//                 beast's: its level-1 sale price x `beastRefMult`.
//   bounds        a unit price on the market within [priceMin, priceMax] x
//                 the reference; an auction opens at openMin x the stack's
//                 reference or more, and no bid goes above bidMax x it. Both
//                 stop a stack from changing hands for nothing, or a purse
//                 from being handed over as the price of a pebble.
//   fees          paid by the seller only: up front (listing / deposit, at
//                 least a minimum, never returned) and from the price when it
//                 sells. A stigma adds percent points to both. Fees leave the
//                 world: they are its coin sink.
//   rounds        the auction closes at `closesAt` each server day; a lot
//                 deposited joins the first round not yet within `cutoffMinutes`
//                 of its close. A bid inside the last snipe window extends that
//                 lot alone.
//
// Times are milliseconds since the epoch, handed in by the caller: the engine
// has no clock.
import type { GameData, Item, MarketRules } from "../schema";
import { arenaOf, serverDay } from "./arena";
import { bagCapacity, bagUsed, countItem, findItem, wornSlot } from "./derived";
import { findPet, keptPet, newPetState, petPrice, stableCapacity, stableRoom } from "./pet";
import { relicBound } from "./relic";
import type { GameState } from "./state";

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

export const marketOf = (data: GameData): MarketRules => data.world.empire.market;

// ---------------------------------------------------------------------------
// Goods

/** What is traded, by kind: an item id, or a beast by its pets.json id. */
export type GoodsRef = { kind: "item"; item: string } | { kind: "beast"; pet: string };
/** Goods with their quantity (a beast is always one). */
export type Goods = GoodsRef & { qty: number };
/** What the seller offers from their run: an item and how many, or a kept beast by its stable key. */
export type Offer = { kind: "item"; item: string; qty: number } | { kind: "beast"; key: number };
/** What a mailbox entry holds. */
export type MailGoods = { kind: "coins"; coins: number } | Goods;

/** The id the goods are known by (an item id, or a pets.json id). */
export const goodsId = (g: GoodsRef): string => (g.kind === "item" ? g.item : g.pet);

/** A listing's category, for the filters: the item's kind, or "beast". */
export function goodsCategory(data: GameData, g: GoodsRef): string {
  return g.kind === "beast" ? "beast" : (findItem(data, g.item)?.kind ?? "unknown");
}

/** The goods' name as the player reads it. */
export function goodsName(data: GameData, g: GoodsRef): string {
  return g.kind === "beast" ? (findPet(data, g.pet)?.name ?? g.pet) : (findItem(data, g.item)?.name ?? g.item);
}

// ---------------------------------------------------------------------------
// Refusals

export type MarketRefusal =
  | { code: "unknown_item"; item: string }
  | { code: "untradable"; item: string }
  | { code: "no_reference_price"; item: string }
  | { code: "not_enough_items"; item: string; need: number; have: number }
  | { code: "item_equipped"; item: string }
  /** ON-07a: a relic awakened once is bound to its holder: never listed nor deposited. */
  | { code: "relic_bound"; item: string }
  | { code: "unknown_beast"; key: number }
  | { code: "pet_is_follower"; key: number }
  | { code: "not_enough_coins"; need: number; have: number }
  | { code: "price_out_of_range"; min: number; max: number }
  | { code: "qty_out_of_range"; max: number }
  | { code: "bid_too_low"; min: number }
  | { code: "bid_too_high"; max: number }
  | { code: "bag_full"; capacity: number }
  | { code: "stable_full"; capacity: number }
  | { code: "not_at_market"; need: string }
  | { code: "busy_in_story" };

export type MarketRefusalCode = MarketRefusal["code"];

type Outcome = { ok: true; state: GameState } | { ok: false; reason: MarketRefusal };

// ---------------------------------------------------------------------------
// What trades, and what it is worth

/** Items no player may sell: every sect's signature weapon, robe and token. */
function sectPieces(data: GameData): Set<string> {
  const out = new Set<string>();
  for (const s of data.world.sects) {
    out.add(s.signature.weapon);
    out.add(s.signature.robe);
    out.add(s.signature.token);
  }
  return out;
}

function itemUntradable(data: GameData, item: Item): boolean {
  const rules = marketOf(data);
  if (!rules.tradable.kinds.includes(item.kind)) return true;
  if (item.story === true || item.untradable === true) return true;
  if ("contribution" in item && item.contribution !== undefined) return true;
  if (rules.tradable.untradable.includes(item.id)) return true;
  return sectPieces(data).has(item.id);
}

/** The reference price of one of these goods; null when it has none (and so cannot be traded). */
export function referencePrice(data: GameData, g: GoodsRef): number | null {
  const rules = marketOf(data);
  if (g.kind === "beast") {
    if (!findPet(data, g.pet)) return null;
    const p = Math.floor(petPrice(data, newPetState(g.pet, 1)) * rules.beastRefMult);
    return p >= 1 ? p : null;
  }
  const item = findItem(data, g.item);
  if (!item) return null;
  if (item.price !== undefined && item.price > 0) return item.price;
  const set = rules.refPrices[item.id];
  if (set !== undefined) return set;
  if ("craft" in item && item.craft !== undefined) {
    let sum = item.craft.labor;
    for (const m of item.craft.materials) {
      const mat = findItem(data, m.item);
      if (mat?.price === undefined || mat.price <= 0) return null;
      sum += mat.price * m.qty;
    }
    return sum >= 1 ? sum : null;
  }
  return null;
}

/** Why these goods may not be traded at all; null when they may. */
export function tradeRefusal(data: GameData, g: GoodsRef): MarketRefusal | null {
  if (g.kind === "beast") {
    if (!findPet(data, g.pet)) return { code: "unknown_item", item: g.pet };
    if (!marketOf(data).tradable.beasts) return { code: "untradable", item: g.pet };
  } else {
    const item = findItem(data, g.item);
    if (!item) return { code: "unknown_item", item: g.item };
    if (itemUntradable(data, item)) return { code: "untradable", item: g.item };
  }
  return referencePrice(data, g) === null ? { code: "no_reference_price", item: goodsId(g) } : null;
}

/** Whether these goods may be traded. */
export const tradable = (data: GameData, g: GoodsRef): boolean => tradeRefusal(data, g) === null;

// ---------------------------------------------------------------------------
// Fees

/** `pct` percent of `amount`, rounded up (a fee never rounds down to nothing on a sale). */
export const percentOf = (amount: number, pct: number): number => Math.ceil((amount * pct) / 100);

/** Percent points a stigma adds to every fee. */
export function stigmaSurcharge(data: GameData, stigma: number): number {
  const s = marketOf(data).stigma;
  return Math.min(s.cap, Math.max(0, stigma) * s.percentPerPoint);
}

/** The fee taken from a sale of `amount` at `pct` percent: never more than the sale itself. */
export const closingFee = (amount: number, pct: number): number => Math.min(amount, percentOf(amount, pct));

export interface PriceBounds {
  min: number;
  max: number;
}

/** The unit prices a market listing of these goods may ask; null when they have no reference price. */
export function fixedBounds(data: GameData, g: GoodsRef): PriceBounds | null {
  const ref = referencePrice(data, g);
  if (ref === null) return null;
  const f = marketOf(data).fixed;
  const min = Math.max(1, Math.ceil(ref * f.priceMin));
  return { min, max: Math.max(min, Math.floor(ref * f.priceMax)) };
}

/** An auction lot of `qty` of these goods: the lowest opening price, and the highest bid (whole lot). */
export function auctionBounds(data: GameData, g: GoodsRef, qty: number): PriceBounds | null {
  const ref = referencePrice(data, g);
  if (ref === null) return null;
  const a = marketOf(data).auction;
  const min = Math.max(1, Math.ceil(ref * qty * a.openMin));
  return { min, max: Math.max(min, Math.floor(ref * qty * a.bidMax)) };
}

export interface ListingQuote {
  bounds: PriceBounds;
  total: number;
  /** Paid now, never returned. */
  listFee: number;
  /** Percent of each sale's price taken when it sells (the stigma included). */
  salePercent: number;
  /** Taken if the whole stack sells. */
  saleFee: number;
  /** What the seller gets if the whole stack sells. */
  net: number;
}

/** What listing `qty` of these goods at `unitPrice` costs and brings; null when they have no reference price. */
export function listingQuote(data: GameData, g: GoodsRef, qty: number, unitPrice: number, stigma: number): ListingQuote | null {
  const bounds = fixedBounds(data, g);
  if (!bounds) return null;
  const f = marketOf(data).fixed;
  const extra = stigmaSurcharge(data, stigma);
  const total = unitPrice * qty;
  const listFee = Math.max(f.listFeeMin, percentOf(total, f.listFeePercent + extra));
  const salePercent = f.saleFeePercent + extra;
  const saleFee = closingFee(total, salePercent);
  return { bounds, total, listFee, salePercent, saleFee, net: total - saleFee };
}

export interface DepositQuote {
  bounds: PriceBounds;
  /** Paid now, never returned. */
  depositFee: number;
  /** Percent of the closing price taken (the stigma included). */
  closePercent: number;
  /** Taken if it sells at the opening price, and what is left then. */
  feeAtOpening: number;
  netAtOpening: number;
}

/** What depositing `qty` of these goods opening at `opening` costs; null when they have no reference price. */
export function depositQuote(data: GameData, g: GoodsRef, qty: number, opening: number, stigma: number): DepositQuote | null {
  const bounds = auctionBounds(data, g, qty);
  if (!bounds) return null;
  const a = marketOf(data).auction;
  const extra = stigmaSurcharge(data, stigma);
  const depositFee = Math.max(a.depositFeeMin, percentOf(opening, a.depositFeePercent + extra));
  const closePercent = a.closeFeePercent + extra;
  const feeAtOpening = closingFee(opening, closePercent);
  return { bounds, depositFee, closePercent, feeAtOpening, netAtOpening: opening - feeAtOpening };
}

// ---------------------------------------------------------------------------
// The auction's rounds and bids

/** The closing times of the server day that holds `nowMs`, and of the next day. */
function closesAround(data: GameData, nowMs: number): number[] {
  const offset = arenaOf(data).calendar.offsetMinutes * MINUTE_MS;
  const start = serverDay(nowMs, arenaOf(data)) * DAY_MS - offset;
  const closes = marketOf(data).auction.closesAt;
  return [0, 1].flatMap((d) => closes.map((m) => start + d * DAY_MS + m * MINUTE_MS));
}

export interface AuctionRound {
  /** When the round closes (ms); it is also the round's name. */
  closesAt: number;
  /** When it stops taking new lots. */
  cutoffAt: number;
}

/** The round a lot deposited at `nowMs` joins: the first whose cut-off is still ahead. */
export function roundFor(data: GameData, nowMs: number): AuctionRound {
  const cutoff = marketOf(data).auction.cutoffMinutes * MINUTE_MS;
  const close = closesAround(data, nowMs).find((c) => c - cutoff > nowMs);
  // closesAround spans two days and the schema keeps the cut-off below a round's length, so one is always found.
  const closesAt = close ?? nowMs + DAY_MS;
  return { closesAt, cutoffAt: closesAt - cutoff };
}

/** The round that closed last before `nowMs` (its close time), for "the last round's results". */
export function lastClose(data: GameData, nowMs: number): number {
  const before = closesAround(data, nowMs - DAY_MS).concat(closesAround(data, nowMs)).filter((c) => c <= nowMs);
  return before.length > 0 ? Math.max(...before) : nowMs - DAY_MS;
}

/** The lowest bid a lot takes now: its opening price, or the top bid raised by the increment. */
export function minBid(data: GameData, opening: number, topBid: number): number {
  if (topBid <= 0) return opening;
  const inc = marketOf(data).auction.increment;
  return topBid + Math.max(inc.min, percentOf(topBid, inc.percent));
}

/** Why a bid of `amount` is refused on a lot (bid bounds only); null when it stands. */
export function bidRefusal(data: GameData, lot: { opening: number; topBid: number; bidMax: number }, amount: number): MarketRefusal | null {
  const min = minBid(data, lot.opening, lot.topBid);
  if (amount < min) return { code: "bid_too_low", min };
  if (amount > lot.bidMax) return { code: "bid_too_high", max: lot.bidMax };
  return null;
}

/** A lot's end after a bid at `nowMs`: extended when the bid came inside the snipe window. */
export function endAfterBid(data: GameData, endsAt: number, nowMs: number): number {
  const s = marketOf(data).auction.snipe;
  return nowMs >= endsAt - s.windowMinutes * MINUTE_MS ? endsAt + s.extendMinutes * MINUTE_MS : endsAt;
}

// ---------------------------------------------------------------------------
// The run: what leaves it and what comes back

/** Why the run cannot trade now at all: in a fight or an open event. */
export function busyRefusal(state: GameState): MarketRefusal | null {
  return state.fight !== null || state.pendingEvent !== null ? { code: "busy_in_story" } : null;
}

/** Why the run cannot list, buy, deposit or bid here: not at a market, or busy. */
export function tradeHereRefusal(state: GameState, data: GameData): MarketRefusal | null {
  const places = marketOf(data).places;
  if (!places.includes(state.location)) return { code: "not_at_market", need: places[0] ?? "" };
  return busyRefusal(state);
}

function copyRun(state: GameState): GameState {
  return {
    ...state,
    bag: { ...state.bag },
    pets: state.pets.map((p) => ({ ...p })),
    unlocked: { ...state.unlocked, pets: [...state.unlocked.pets] },
  };
}

/** The goods an offer names, from the run; a refusal when the run does not have them. */
export function offerGoods(state: GameState, offer: Offer): { ok: true; goods: Goods } | { ok: false; reason: MarketRefusal } {
  if (offer.kind === "beast") {
    const p = keptPet(state, offer.key);
    if (!p) return { ok: false, reason: { code: "unknown_beast", key: offer.key } };
    if (state.activePet === offer.key) return { ok: false, reason: { code: "pet_is_follower", key: offer.key } };
    return { ok: true, goods: { kind: "beast", pet: p.id, qty: 1 } };
  }
  const have = countItem(state, offer.item);
  if (relicBound(state, offer.item)) return { ok: false, reason: { code: "relic_bound", item: offer.item } };
  if (offer.qty > have) return { ok: false, reason: { code: "not_enough_items", item: offer.item, need: offer.qty, have } };
  if (wornSlot(state, offer.item) !== null && offer.qty > have - 1) return { ok: false, reason: { code: "item_equipped", item: offer.item } };
  return { ok: true, goods: { kind: "item", item: offer.item, qty: offer.qty } };
}

/**
 * The run after giving up an offer and paying `fee` up front: the goods go to
 * the server's escrow. Checks the goods trade, the run has them and the coins.
 */
export function takeOffer(state: GameState, data: GameData, offer: Offer, fee: number): Outcome & { goods?: Goods } {
  const busy = tradeHereRefusal(state, data);
  if (busy) return { ok: false, reason: busy };
  const found = offerGoods(state, offer);
  if (!found.ok) return found;
  const refusal = tradeRefusal(data, found.goods);
  if (refusal) return { ok: false, reason: refusal };
  if (state.coins < fee) return { ok: false, reason: { code: "not_enough_coins", need: fee, have: state.coins } };
  const next = copyRun(state);
  next.coins -= fee;
  if (offer.kind === "beast") next.pets = next.pets.filter((p) => p.key !== offer.key);
  else {
    const left = countItem(next, offer.item) - offer.qty;
    if (left === 0) delete next.bag[offer.item];
    else next.bag[offer.item] = left;
  }
  return { ok: true, state: next, goods: found.goods };
}

/** The run after paying `amount` coins (a purchase or a bid held in escrow). */
export function payCoins(state: GameState, data: GameData, amount: number): Outcome {
  const busy = tradeHereRefusal(state, data);
  if (busy) return { ok: false, reason: busy };
  if (state.coins < amount) return { ok: false, reason: { code: "not_enough_coins", need: amount, have: state.coins } };
  return { ok: true, state: { ...state, coins: state.coins - amount } };
}

/** Why a mailbox entry cannot be taken into the run now (a full bag or stable); null when it can. */
export function claimRefusal(state: GameState, data: GameData, mail: MailGoods): MarketRefusal | null {
  const busy = busyRefusal(state);
  if (busy) return busy;
  if (mail.kind === "item" && countItem(state, mail.item) === 0 && bagUsed(state) >= bagCapacity(state, data)) {
    return { code: "bag_full", capacity: bagCapacity(state, data) };
  }
  if (mail.kind === "beast" && stableRoom(state) < 1) return { code: "stable_full", capacity: stableCapacity(state) };
  return null;
}

/**
 * The run after taking mailbox entries in, in order: each that fits is
 * taken, each that does not is left (with its reason). A beast comes in at
 * bond level 1, and follows when none does.
 */
export function claimMail(
  state: GameState,
  data: GameData,
  mails: readonly MailGoods[],
): { state: GameState; taken: boolean[]; reasons: (MarketRefusal | null)[] } {
  let next = copyRun(state);
  const taken: boolean[] = [];
  const reasons: (MarketRefusal | null)[] = [];
  for (const mail of mails) {
    const refusal = claimRefusal(next, data, mail);
    reasons.push(refusal);
    taken.push(refusal === null);
    if (refusal) continue;
    if (mail.kind === "coins") next.coins += mail.coins;
    else if (mail.kind === "item") next.bag[mail.item] = countItem(next, mail.item) + mail.qty;
    else {
      const key = next.pets.reduce((m, p) => Math.max(m, p.key), 0) + 1;
      next.pets.push(newPetState(mail.pet, next.day, key));
      if (!next.unlocked.pets.includes(mail.pet)) next.unlocked.pets.push(mail.pet);
      if (next.activePet === null) next.activePet = key;
    }
    next = { ...next };
  }
  return { state: next, taken, reasons };
}

/** Coins plus every item and beast a run holds, for the server's conservation checks. */
export function holdings(state: GameState): { coins: number; items: Record<string, number>; beasts: Record<string, number> } {
  const beasts: Record<string, number> = {};
  for (const p of state.pets) beasts[p.id] = (beasts[p.id] ?? 0) + 1;
  return { coins: state.coins, items: { ...state.bag }, beasts };
}
