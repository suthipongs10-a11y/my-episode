// Read-only answers for screens, so a screen draws buttons, maps and panels
// without any game rule of its own. Every "can I?" comes from canDo(), the
// same check step() runs, so a button and its action can never disagree.
import type { GameData, HomeLevel, Item, Location, LocationActionId, Npc, Realm, SectRank, Status } from "../schema";
import { findStatus } from "./events/statuses";
import { relationInfo } from "./relations";
import type { Action, EquipSlot } from "./action";
import {
  bagCapacity,
  bagUsed,
  combatStats,
  type CombatStats,
  effectiveStats,
  findHomeLevel,
  findItem,
  findLocation,
  findRealm,
  sellPrice,
  wornSlot,
} from "./derived";
import { HANDLERS } from "./handlers";
import { type PanelId, PLACE_ACTIONS, type PlaceScreenId } from "./places";
import type { TimeSlot, Verdict } from "./results";
import { trainPlaceReason } from "./training";
import { DAY_SLOTS } from "./rules";
import type { CoreStats, GameState, Protagonist } from "./state";
import { buyable, saleOpen, shopOf } from "./shop";
import { buyPrice } from "./sectLaw";
import { canDo } from "./step";
import { innPrice, routeBetween, travelOf } from "./journey";
import { carriedFoundationPills, nextRealmOf, requirementsWith } from "./breakthrough";
import { evaluateCondition } from "./conditions";
import { mapLook, type MapLook, placeLook, type PlaceLook } from "./world";

// ---------------------------------------------------------------------------
// Time

export interface TimeView {
  day: number;
  /** The current slot; null once the night slot is used. */
  slot: TimeSlot | null;
  /** 0 for dawn ... 5 for night, 6 when the day is over. */
  slotIndex: number;
  /** Only free actions, travel and sleep remain. */
  dayOver: boolean;
}

export function timeOf(state: GameState): TimeView {
  const slot = DAY_SLOTS[state.slot] ?? null;
  return { day: state.day, slot, slotIndex: state.slot, dayOver: slot === null };
}

// ---------------------------------------------------------------------------
// Places

export interface TravelOption {
  location: Location;
  /** The player is here now (status is then already_here). */
  here: boolean;
  /** ok, or why not: already_here, or location_locked with the unmet part of the unlock condition. */
  status: Verdict;
  /**
   * ON-02C: the place as the player's city shows it: its name, its picture
   * and the home city's picture to fall back on. `location` stays the data's.
   */
  look: PlaceLook;
}

/** Every place of the data, in data order, with whether the player can walk there now. */
export function travelOptions(state: GameState, data: GameData): TravelOption[] {
  return data.locations.map((location) => ({
    location,
    here: location.id === state.location,
    status: canDo(state, data, { type: "travel", to: location.id }),
    look: placeLook(data, state.cityNow, location.id, state.homeLevel) ?? {
      location: location.id,
      city: state.cityNow,
      name: location.name,
      art: location.art,
      fallbackArt: location.art,
      nightArt: null,
      intro: null,
    },
  }));
}

export interface PlaceAction {
  id: LocationActionId;
  /** Button text from locations.json. */
  label: string;
  kind: "act" | "panel" | "screen" | "closed";
  /** kind "act": pass this to step(). Otherwise null. */
  action: Action | null;
  /** kind "panel": the screen to open. Otherwise null. */
  panel: PanelId | null;
  /** kind "screen" (P3-08): the full screen to open. Otherwise null. */
  screen: PlaceScreenId | null;
  /**
   * P3-08: time slots the action takes, as a number. act: what step() spends
   * for it (0 for sleep, the house upgrade). screen: what the screen's own
   * action spends (the breakthrough: 1). panel and closed: 0, since opening
   * one spends nothing (the actions inside a panel say their own time).
   */
  slots: number;
  /**
   * act: canDo() of the action. panel: always ok. closed: not_open_yet with
   * the phase. screen: ok while the screen has something to do (the
   * breakthrough: realm_max at the last realm); the screen itself says whether
   * its action can be done now.
   */
  status: Verdict;
}

/** Whether a `screen` place action has anything to open (P3-08). */
function screenStatus(state: GameState, data: GameData, screen: PlaceScreenId): Verdict {
  switch (screen) {
    case "breakthrough":
      return findRealm(data, state.realm + 1) ? { ok: true } : { ok: false, reason: { code: "realm_max", realm: state.realm } };
    case "training":
      // P4-08: the page opens wherever training is allowed now; each stat's own verdict says the rest (the cap).
    {
      const reason = trainPlaceReason(state, data);
      return reason === null ? { ok: true } : { ok: false, reason };
    }
  }
}

/** The actions of the current place, in data order, each with whether it can be done now. */
export function placeActions(state: GameState, data: GameData): PlaceAction[] {
  const place = findLocation(data, state.location);
  if (!place) return [];
  return place.actions.map(({ id, label }): PlaceAction => {
    const spec = PLACE_ACTIONS[id];
    switch (spec.kind) {
      case "act":
        return {
          id,
          label,
          kind: "act",
          action: spec.action,
          panel: null,
          screen: null,
          slots: HANDLERS[spec.action.type].slots,
          status: canDo(state, data, spec.action),
        };
      case "panel":
        return { id, label, kind: "panel", action: null, panel: spec.panel, screen: null, slots: 0, status: { ok: true } };
      case "screen":
        return {
          id,
          label,
          kind: "screen",
          action: null,
          panel: null,
          screen: spec.screen,
          slots: HANDLERS[spec.action].slots,
          status: screenStatus(state, data, spec.screen),
        };
      case "closed":
        return {
          id,
          label,
          kind: "closed",
          action: null,
          panel: null,
          screen: null,
          slots: 0,
          status: { ok: false, reason: { code: "not_open_yet", phase: spec.phase } },
        };
    }
  });
}

// ---------------------------------------------------------------------------
// The player

export interface PlayerView {
  protagonist: Protagonist;
  time: TimeView;
  /** null only if the state names a place the data does not have. */
  location: Location | null;
  /**
   * ON-02C: the current place as the player's city shows it (for the house,
   * the picture of its current level); null with `location`.
   */
  place: PlaceLook | null;
  /** ON-02C: the village map of the player's city; null when the data has no city. */
  map: MapLook | null;
  realm: Realm | null;
  /** The next realm, null at the last one. Its qiRequired is the breakthrough target. */
  nextRealm: Realm | null;
  /**
   * P4-08: how ready the next breakthrough is, for the top bar. "ready": the
   * cultivated qi and every requirement of the next realm hold (the place and
   * the time of day aside); "qi_only": the qi is there but a requirement (an
   * item, a stat) is not; "gathering": the qi is not there yet; "top": no next realm.
   */
  breakthroughReady: "ready" | "qi_only" | "gathering" | "top";
  /** Core stats with equipment. */
  stats: CoreStats;
  /** Core stats without equipment. */
  baseStats: CoreStats;
  /** Max hp, max casting qi, attack, defence, speed, equipment included. */
  combat: CombatStats;
  hp: number;
  castingQi: number;
  cultivatedQi: number;
  coins: number;
  fame: number;
  contribution: number;
  /** P4-02: the rank in the branch sect ("none" for someone who is not a disciple). */
  sectRank: SectRank;
  virtue: number;
  /** What is worn in each slot. */
  equipment: Record<EquipSlot, Item | null>;
  home: HomeLevel | null;
  /** The next house level and its price, null at the top. */
  nextHome: HomeLevel | null;
  /** Out-of-combat statuses on the player (P3-01), in the order put on. */
  statuses: DayStatusEntry[];
  /**
   * Relationships with characters (P3-01), in npcs.json order. P3-08: every
   * character the player has met (GameState.met), at relationship 0 too.
   */
  relations: RelationEntry[];
}

export interface DayStatusEntry {
  id: string;
  /** null only if the state holds an id the data does not have. */
  status: Status | null;
  /** Days left, counting today: 1 ends when the next day begins. */
  daysLeft: number;
}

export interface RelationEntry {
  id: string;
  npc: Npc;
  /** RELATION.min..max. */
  value: number;
  /** The level the value gives (P3-02): -1, 0, 1, 2 or 3. */
  level: number;
  /**
   * P3-08: the lowest value of `level`; with `next.at` it gives the two ends
   * of a progress bar, negative levels included (level -1: -100 to -19).
   */
  from: number;
  /** The next level up and the value that reaches it; null at the top level (P3-02). */
  next: { level: number; at: number } | null;
}

function readiness(state: GameState, data: GameData): PlayerView["breakthroughReady"] {
  const next = nextRealmOf(state, data);
  if (!next) return "top";
  if (state.cultivatedQi < next.qiRequired) return "gathering";
  // The foundation pill the attempt would use: any grade carried satisfies the realm (breakthrough.ts).
  const carried = carriedFoundationPills(state, data);
  const requires = requirementsWith(data, next, carried[carried.length - 1] ?? null);
  return evaluateCondition(requires, state, data) ? "ready" : "qi_only";
}

export function playerView(state: GameState, data: GameData): PlayerView {
  const worn = (slot: EquipSlot): Item | null => {
    const id = state.equipment[slot];
    return id === null ? null : (findItem(data, id) ?? null);
  };
  return {
    protagonist: state.origin.protagonist,
    time: timeOf(state),
    location: findLocation(data, state.location) ?? null,
    place: placeLook(data, state.cityNow, state.location, state.homeLevel),
    map: mapLook(data, state.cityNow),
    realm: findRealm(data, state.realm) ?? null,
    nextRealm: findRealm(data, state.realm + 1) ?? null,
    breakthroughReady: readiness(state, data),
    stats: effectiveStats(state, data),
    baseStats: { ...state.stats },
    combat: combatStats(state, data),
    hp: state.hp,
    castingQi: state.castingQi,
    cultivatedQi: state.cultivatedQi,
    coins: state.coins,
    fame: state.fame,
    contribution: state.contribution,
    sectRank: state.sect.rank,
    virtue: state.virtue,
    equipment: { weapon: worn("weapon"), armor: worn("armor"), accessory: worn("accessory"), relic: worn("relic") },
    home: findHomeLevel(data, state.homeLevel) ?? null,
    nextHome: findHomeLevel(data, state.homeLevel + 1) ?? null,
    statuses: Object.entries(state.dayStatuses).map(([id, daysLeft]) => ({ id, status: findStatus(data, id) ?? null, daysLeft })),
    relations: data.npcs.flatMap((npc) =>
      state.met.includes(npc.id) || Object.hasOwn(state.relations, npc.id) ? [{ id: npc.id, npc, ...relationInfo(state, npc.id) }] : [],
    ),
  };
}

// ---------------------------------------------------------------------------
// Bag and shop

export interface BagEntry {
  id: string;
  /** null only if the state holds an id the data does not have. */
  item: Item | null;
  qty: number;
  /** The slot it is worn in, or null. */
  worn: EquipSlot | null;
}

export interface BagView {
  /** Item kinds carried. */
  used: number;
  /** Item kinds the bag can hold. */
  capacity: number;
  entries: BagEntry[];
}

export function bagView(state: GameState, data: GameData): BagView {
  return {
    used: bagUsed(state),
    capacity: bagCapacity(state, data),
    entries: Object.entries(state.bag).map(([id, qty]) => ({
      id,
      item: findItem(data, id) ?? null,
      qty,
      worn: wornSlot(state, id),
    })),
  };
}

export interface ShopOffer {
  item: Item;
  /** Price of one. */
  price: number;
  /** Whether one can be bought now. */
  verdict: Verdict;
}

export interface SellOffer {
  item: Item;
  /** Quantity carried. */
  qty: number;
  /** What the market pays for one, null when it does not buy this item. */
  price: number | null;
  /** Whether one can be sold now (cannot_sell, item_equipped, wrong_location ...). */
  verdict: Verdict;
}

export interface ShopView {
  /**
   * P4-01: the place whose shop this is (the current place), null when it has
   * none; `buy` is then empty and every `sell` verdict names the place to go.
   */
  place: string | null;
  /** What the shop of the current place sells now, in its data order; a sale whose condition does not hold is left out. */
  buy: ShopOffer[];
  /** Everything carried, in bag order; `price` is null for what no shop buys. */
  sell: SellOffer[];
}

export function shopView(state: GameState, data: GameData): ShopView {
  const shop = shopOf(data, state.location);
  const buy: ShopOffer[] = (shop?.sells ?? []).flatMap((sale) => {
    const item = findItem(data, sale.item);
    if (!item || item.price === undefined || !saleOpen(state, data, sale)) return [];
    return [{ item, price: buyPrice(state, data, item.price), verdict: canDo(state, data, { type: "buy", item: item.id, qty: 1 }) }];
  });
  const sell: SellOffer[] = Object.entries(state.bag).flatMap(([id, qty]) => {
    const item = findItem(data, id);
    if (!item) return [];
    return [{ item, qty, price: buyable(item) ? sellPrice(item) : null, verdict: canDo(state, data, { type: "sell", item: id, qty: 1 }) }];
  });
  return { place: shop ? state.location : null, buy, sell };
}

/** ON-09: one city on the road list of the village square. */
export interface JourneyOption {
  city: string;
  /** The city's name from the data. */
  name: string;
  /** The city the player stands in: no road, no button. */
  here: boolean;
  /** The player's home city. */
  home: boolean;
  /** Days on the road and the coins paid on leaving; 0 for the city here. */
  days: number;
  coins: number;
  /** canDo() of the journey, the same check step() runs. */
  status: Verdict;
}

/** ON-09: every city with its road from where the player stands, in data order. */
export function journeyOptions(state: GameState, data: GameData): JourneyOption[] {
  return data.world.cities.map((c) => {
    const road = routeBetween(data, state.cityNow, c.id);
    return {
      city: c.id,
      name: c.name,
      here: c.id === state.cityNow,
      home: c.id === state.city,
      days: road?.days ?? 0,
      coins: road?.coins ?? 0,
      status: canDo(state, data, { type: "journey", to: c.id }),
    };
  });
}

/** ON-09: what a night at the inn costs the player now, and whether they can take it. */
export function innRestView(state: GameState, data: GameData): { price: number; listed: number; status: Verdict } {
  return { price: innPrice(state, data), listed: travelOf(data).inn.coins, status: canDo(state, data, { type: "inn_rest" }) };
}
