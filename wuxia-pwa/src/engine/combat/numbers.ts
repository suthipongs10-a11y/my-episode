// What each side of a fight is worth right now: stats after realm, core
// stats, equipment, time of day, phase and every running effect. Pure reads of
// the state and the data; nothing here changes anything.
import type {
  CombatStatus,
  Element,
  GameData,
  GearSpecial,
  ModStat,
  Monster,
  MonsterSkill,
  PlayerSkill,
} from "../../schema";
import { combatStats, effectiveStats, findItem, wornItems } from "../derived";
import { BELT_EFFECTS, COMBAT, SECOND_PHASE } from "../rules";
import type { CoreStats, GameState } from "../state";
import type { FightState, FoeState, SideState } from "./fightState";
import { findMonster } from "./knowledge";

export function findPlayerSkill(data: GameData, id: string): PlayerSkill | undefined {
  const s = data.skills.find((x) => x.id === id);
  return s && s.owner === "player" ? s : undefined;
}

export function findMonsterSkill(data: GameData, id: string): MonsterSkill | undefined {
  const s = data.skills.find((x) => x.id === id);
  return s && s.owner === "monster" ? s : undefined;
}

export const hasStatus = (side: SideState, status: CombatStatus): boolean =>
  side.statuses.some((s) => s.status === status);

/** Sum of the running mods of one stat. */
export const modSum = (side: SideState, stat: ModStat): number =>
  side.mods.reduce((t, m) => (m.stat === stat ? t + m.value : t), 0);

/** 1 + the mods of a fractional stat, never below 0. */
const modFactor = (side: SideState, stat: ModStat): number => Math.max(0, 1 + modSum(side, stat));

// ---------------------------------------------------------------------------
// Gear

/** Every worn item's `special`, merged: immunities joined, dodge and qi summed, the lowest interrupt threshold. */
export interface GearEffects {
  immune: CombatStatus[];
  dodge: number;
  seeIntent: boolean;
  interruptThreshold: number;
  qiPerTurn: number;
  /** The worn weapon's element, "none" without one. */
  weaponElement: Element;
}

export function gearEffects(state: GameState, data: GameData): GearEffects {
  const out: GearEffects = {
    immune: [],
    dodge: 0,
    seeIntent: false,
    interruptThreshold: COMBAT.interruptThreshold,
    qiPerTurn: 0,
    weaponElement: "none",
  };
  for (const item of wornItems(state, data)) {
    if (item.kind === "weapon" && item.element) out.weaponElement = item.element;
    const sp: GearSpecial | undefined = item.special;
    if (!sp) continue;
    for (const s of sp.immune ?? []) if (!out.immune.includes(s)) out.immune.push(s);
    out.dodge += sp.dodge ?? 0;
    out.seeIntent ||= sp.seeIntent === true;
    if (sp.interruptThreshold !== undefined) out.interruptThreshold = Math.min(out.interruptThreshold, sp.interruptThreshold);
    out.qiPerTurn += sp.qiPerTurn ?? 0;
  }
  return out;
}

// ---------------------------------------------------------------------------
// The player

export interface PlayerNumbers {
  maxHp: number;
  maxCastingQi: number;
  atk: number;
  def: number;
  spd: number;
  stats: CoreStats;
  gear: GearEffects;
}

const NO_SIDE: SideState = { statuses: [], mods: [] };

/** The player's numbers in the current fight (or outside one, with no effects). */
export function playerNumbers(state: GameState, data: GameData): PlayerNumbers {
  const base = combatStats(state, data);
  const side = state.fight?.player ?? NO_SIDE;
  const slow = hasStatus(side, "slow") ? COMBAT.slowFactor : 1;
  return {
    maxHp: base.maxHp,
    maxCastingQi: base.maxCastingQi,
    atk: base.atk * modFactor(side, "atk"),
    def: base.def * modFactor(side, "def"),
    spd: base.spd * slow * modFactor(side, "spd"),
    stats: effectiveStats(state, data),
    gear: gearEffects(state, data),
  };
}

// ---------------------------------------------------------------------------
// The foe

export interface FoeNumbers {
  monster: Monster;
  maxHp: number;
  atk: number;
  def: number;
  spd: number;
  element: Element;
}

/** The foe's numbers; undefined only if the state names a monster the data does not have. */
export function foeNumbers(fight: FightState, data: GameData, foe: FoeState = fight.foe): FoeNumbers | undefined {
  const monster = findMonster(data, foe.id);
  if (!monster) return undefined;
  const p2 = foe.phase === SECOND_PHASE ? monster.phase2 : undefined;
  const slow = hasStatus(foe, "slow") ? COMBAT.slowFactor : 1;
  return {
    monster,
    maxHp: monster.stats.hp,
    atk: monster.stats.atk * (p2?.atkMult ?? 1) * (fight.night ? COMBAT.nightAtk : 1) * modFactor(foe, "atk"),
    def: monster.stats.def * (p2?.defMult ?? 1) * modFactor(foe, "def"),
    spd: monster.stats.spd * slow * modFactor(foe, "spd"),
    element: monster.element,
  };
}

/** Pills in the bag of one id. */
export function carried(state: GameState, id: string): number {
  return Object.hasOwn(state.bag, id) ? (state.bag[id] ?? 0) : 0;
}

/** A pill that may go on the belt: kind pill with a healHp, restoreQi or cure effect. */
export function isBeltItem(data: GameData, id: string): boolean {
  const item = findItem(data, id);
  return item?.kind === "pill" && (BELT_EFFECTS as readonly string[]).includes(item.effect.type);
}
