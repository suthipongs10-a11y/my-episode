// Values computed from the state and the data, never stored: equipment
// bonuses, max hp, the casting qi bar, attack, defence, speed, bag capacity,
// and the lookups everything else uses. All pure; a missing entry in the data
// gives undefined or 0 rather than an exception.
import type { BONUS_STATS, EquipmentItem, FoundationQuality, GameData, HomeLevel, Item, Location, Realm, SectProfile, TokenItem } from "../schema";
import { EQUIP_SLOTS, type EquipSlot, WEAR_SLOTS } from "./action";
import { BASE_SPD, BODY_STEP, CASTING_QI_PER_QI_STAT, HOME, SELL_DIVISOR, STAT_PIVOT } from "./rules";
import type { CoreStats, GameState } from "./state";

export type BonusStat = (typeof BONUS_STATS)[number];
export type BonusTotals = Record<BonusStat, number>;

export interface CombatStats {
  maxHp: number;
  /** Size of the casting qi bar. */
  maxCastingQi: number;
  atk: number;
  def: number;
  spd: number;
}

// ---------------------------------------------------------------------------
// Lookups

export function findItem(data: GameData, id: string): Item | undefined {
  // ON-07a: relics live in relics.json but are items like any other (kind "relic").
  return data.items.find((i) => i.id === id) ?? data.relics.find((r) => r.id === id);
}

export function findLocation(data: GameData, id: string): Location | undefined {
  return data.locations.find((l) => l.id === id);
}

export function findRealm(data: GameData, order: number): Realm | undefined {
  return data.realms.find((r) => r.order === order);
}

/** A foundation quality by id, from whichever realm lists it (P3-02). */
export function findQuality(data: GameData, id: string): FoundationQuality | undefined {
  for (const r of data.realms) {
    const q = r.qualities?.find((x) => x.id === id);
    if (q) return q;
  }
  return undefined;
}

/** The foundation's stat bonus (0.1 = +10%), 0 with no foundation yet. Permanent once built. */
export function foundationBonus(state: GameState, data: GameData): number {
  return state.foundation === null ? 0 : (findQuality(data, state.foundation)?.statBonus ?? 0);
}

/** The house levels, from the home location. */
export function homeLevels(data: GameData): HomeLevel[] {
  return findLocation(data, HOME)?.levels ?? [];
}

export function findHomeLevel(data: GameData, level: number): HomeLevel | undefined {
  return homeLevels(data).find((l) => l.level === level);
}

export function isEquipment(item: Item): item is EquipmentItem {
  return (EQUIP_SLOTS as readonly string[]).includes(item.kind);
}

/** The slot an item is worn in, or null when it is not equipment. */
export function slotOf(item: Item): EquipSlot | null {
  if (item.kind === "relic") return "relic";
  return isEquipment(item) ? item.kind : null;
}

// ---------------------------------------------------------------------------
// Bag

/** Quantity of an item carried, worn ones included. */
export function countItem(state: GameState, id: string): number {
  return Object.hasOwn(state.bag, id) ? (state.bag[id] ?? 0) : 0;
}

/** Number of item kinds carried; each kind takes one slot, any quantity. */
export function bagUsed(state: GameState): number {
  return Object.keys(state.bag).length;
}

/** Item kinds the bag can hold: `storage` of the current house level. */
export function bagCapacity(state: GameState, data: GameData): number {
  return findHomeLevel(data, state.homeLevel)?.storage ?? 0;
}

/** The slot an item is worn in right now, or null. */
export function wornSlot(state: GameState, id: string): EquipSlot | null {
  return WEAR_SLOTS.find((s) => state.equipment[s] === id) ?? null;
}

/** What the market pays for one: half the price, rounded down. null when it has no price. */
export function sellPrice(item: Item): number | null {
  return item.price === undefined ? null : Math.floor(item.price / SELL_DIVISOR);
}

// ---------------------------------------------------------------------------
// Stats

/** ON-03: the sect token worn (equipment.sectToken), or undefined. */
export function wornToken(state: GameState, data: GameData): TokenItem | undefined {
  const id = state.equipment.sectToken;
  const item = id === null ? undefined : findItem(data, id);
  return item?.kind === "token" ? item : undefined;
}

/**
 * ON-03: the sect whose whole set is worn (its weapon, its robe and its token,
 * world/sects.json `signature`), or null. The token names the sect; only a
 * disciple wears one, so only a disciple has a set.
 */
export function wornSet(state: GameState, data: GameData): SectProfile | null {
  const token = wornToken(state, data);
  const profile = token && data.world.sects.find((s) => s.id === token.sect);
  if (!profile) return null;
  const sig = profile.signature;
  const whole = sig.token === token.id && state.equipment.weapon === sig.weapon && state.equipment.armor === sig.robe;
  return whole ? profile : null;
}

/** Sum of the bonuses of everything worn, every bonus stat present (0 when none); ON-03: the token's and the set's too. */
export function equipmentBonus(state: GameState, data: GameData): BonusTotals {
  const total: BonusTotals = { hp: 0, atk: 0, def: 0, spd: 0, qiMax: 0, body: 0, qi: 0, mind: 0, wit: 0, luck: 0 };
  const add = (bonus: Partial<Record<BonusStat, number>>): void => {
    for (const [stat, value] of Object.entries(bonus) as [BonusStat, number | undefined][]) total[stat] += value ?? 0;
  };
  for (const slot of EQUIP_SLOTS) {
    const id = state.equipment[slot];
    const item = id === null ? undefined : findItem(data, id);
    if (item && isEquipment(item)) add(item.bonus);
  }
  const token = wornToken(state, data);
  if (token) add(token.bonus);
  const set = wornSet(state, data);
  if (set) add(set.signature.setBonus);
  return total;
}

/** Core stats with equipment. Conditions (statMin) and the qi bar use these. */
export function effectiveStats(state: GameState, data: GameData): CoreStats {
  const b = equipmentBonus(state, data);
  const s = state.stats;
  return { body: s.body + b.body, qi: s.qi + b.qi, mind: s.mind + b.mind, wit: s.wit + b.wit, luck: s.luck + b.luck };
}

/**
 * Max hp, attack and defence: the current realm's value x (1 + BODY_STEP x
 * (body - STAT_PIVOT)) x (1 + the foundation's statBonus), rounded, plus equipment. At body 5 that is exactly
 * the realm table. The casting qi bar: core stat qi (with equipment) x
 * CASTING_QI_PER_QI_STAT, plus the equipment bonus qiMax. Speed: BASE_SPD +
 * wit, plus equipment.
 */
export function combatStats(state: GameState, data: GameData): CombatStats {
  const realm = findRealm(data, state.realm);
  const b = equipmentBonus(state, data);
  const stats = effectiveStats(state, data);
  // P3-02: the foundation quality multiplies the realm's numbers (x 1 with none, which changes nothing).
  const foundation = 1 + foundationBonus(state, data);
  const body = (value: number) => Math.round(value * foundation * (1 + BODY_STEP * (stats.body - STAT_PIVOT)));
  return {
    maxHp: body(realm?.hp ?? 0) + b.hp,
    maxCastingQi: stats.qi * CASTING_QI_PER_QI_STAT + b.qiMax,
    atk: body(realm?.atk ?? 0) + b.atk,
    def: body(realm?.def ?? 0) + b.def,
    spd: BASE_SPD + stats.wit + b.spd,
  };
}

/** Every worn piece of equipment, in slot order. */
export function wornItems(state: GameState, data: GameData): EquipmentItem[] {
  const out: EquipmentItem[] = [];
  for (const slot of EQUIP_SLOTS) {
    const id = state.equipment[slot];
    const item = id === null ? undefined : findItem(data, id);
    if (item && isEquipment(item)) out.push(item);
  }
  return out;
}
