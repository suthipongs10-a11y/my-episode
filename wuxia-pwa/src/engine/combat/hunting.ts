// Who can be met where and when, and every "can I?" of hunting, challenging,
// streaks, fight commands and news. Pure; the handlers' check() and the
// screens' views both call these, so a button and its action never disagree.
import type { GameData, Habitat, Monster } from "../../schema";
import type { FightCommand } from "../action";
import { evaluateCondition, unmetParts } from "../conditions";
import { findItem, findLocation } from "../derived";
import type { Reason } from "../results";
import { COMBAT, DAY_SLOTS, FOREST, KNOWLEDGE, STREAK } from "../rules";
import { isSealed } from "../sectLaw";
import type { GameState } from "../state";
import { findMonster, knowledgeLevel, winsAgainst } from "./knowledge";
import { skillNow } from "../relic";
import { carried, findPlayerSkill, hasStatus, isBeltItem } from "./numbers";

/** ON-08: whether a habitat is in the player's city (a habitat naming no city is in every one). ON-09: the city the player is in now. */
export function inCity(h: Habitat, state: GameState): boolean {
  return h.city === undefined || h.city === state.cityNow;
}

/** Whether a habitat covers this place, depth and the current slot, in the player's city. */
export function habitatFits(h: Habitat, location: string, depth: number, state: GameState): boolean {
  const slot = DAY_SLOTS[state.slot];
  return (
    h.location === location &&
    inCity(h, state) &&
    (h.depth === undefined || h.depth === depth) &&
    slot !== undefined &&
    (h.slots.includes("any") || h.slots.includes(slot))
  );
}

/** Why a forest depth cannot be entered: unknown_depth or depth_locked. null when it can. */
export function depthReason(state: GameState, data: GameData, depth: number): Reason | null {
  const d = findLocation(data, FOREST)?.depths?.find((x) => x.depth === depth);
  if (!d) return { code: "unknown_depth", location: FOREST, depth };
  const unmet = unmetParts(d.unlock ?? {}, state, data);
  return Object.keys(unmet).length > 0 ? { code: "depth_locked", location: FOREST, depth, unmet } : null;
}

/** The forest depths the player can enter now. */
export function openDepths(state: GameState, data: GameData): number[] {
  return (findLocation(data, FOREST)?.depths ?? []).map((d) => d.depth).filter((d) => depthReason(state, data, d) === null);
}

/** Normal monsters that roam this depth at this time; a hunt picks one of them, each as likely. */
export function huntPool(state: GameState, data: GameData, depth: number): Monster[] {
  return data.monsters.filter(
    (m) => m.tier === "normal" && m.spawn === "wild" && m.habitats.some((h) => habitatFits(h, FOREST, depth, state)),
  );
}

/** The first open forest depth where `m` roams now, or null. */
export function depthWhereMet(state: GameState, data: GameData, m: Monster): number | null {
  for (const depth of openDepths(state, data)) {
    if (m.habitats.some((h) => habitatFits(h, FOREST, depth, state))) return depth;
  }
  return null;
}

export function huntReason(state: GameState, data: GameData, depth: number): Reason | null {
  const r = depthReason(state, data, depth);
  if (r) return r;
  return huntPool(state, data, depth).length === 0 ? { code: "nothing_to_hunt", depth } : null;
}

/** Days until a beaten elite can be challenged again; 0 when it can be now. */
export function respawnDays(state: GameState, id: string): number {
  if (!Object.hasOwn(state.defeatedOn, id)) return 0;
  const day = state.defeatedOn[id] ?? 0;
  return Math.max(0, day + COMBAT.respawnDays - state.day);
}

/** Challenging: an elite or stronger that roams an open depth now and is not waiting to respawn. */
export function challengeReason(state: GameState, data: GameData, id: string): Reason | null {
  const m = findMonster(data, id);
  if (!m) return { code: "unknown_monster", monster: id };
  if (m.tier === "normal" || m.spawn !== "wild" || depthWhereMet(state, data, m) === null) {
    return { code: "cannot_challenge", monster: id };
  }
  const days = respawnDays(state, id);
  return days > 0 ? { code: "respawning", monster: id, days } : null;
}

/** A streak: a wild normal monster that roams an open depth now and has been beaten STREAK.minWins times. */
export function streakReason(state: GameState, data: GameData, id: string): Reason | null {
  const m = findMonster(data, id);
  if (!m) return { code: "unknown_monster", monster: id };
  if (m.tier !== "normal" || m.spawn !== "wild" || depthWhereMet(state, data, m) === null) {
    return { code: "cannot_streak", monster: id };
  }
  const wins = winsAgainst(state, id);
  return wins < STREAK.minWins ? { code: "streak_locked", monster: id, wins, need: STREAK.minWins } : null;
}

/** Why a fight command cannot be given now. */
export function commandReason(state: GameState, data: GameData, cmd: FightCommand): Reason | null {
  const f = state.fight;
  if (!f) return { code: "not_in_fight" };
  switch (cmd.kind) {
    case "attack":
    case "guard":
      return null;
    case "dodge":
      return hasStatus(f.player, "bind") ? { code: "bound" } : null;
    case "run": {
      const m = findMonster(data, f.foe.id);
      return m && COMBAT.noRunTiers.includes(m.tier) ? { code: "cannot_run", monster: m.id } : null;
    }
    case "skill": {
      const s = findPlayerSkill(data, cmd.skill);
      if (!s) return { code: "unknown_skill", skill: cmd.skill };
      if (!state.loadout.includes(cmd.skill)) return { code: "skill_not_set", skill: cmd.skill };
      // ON-03: a sect left keeps its skills; silence allows plain blows only
      if (isSealed(state, cmd.skill)) return { code: "skill_sealed", skill: cmd.skill };
      if (hasStatus(f.player, "silence")) return { code: "silenced" };
      // ON-07a: an awakened form may cost less
      const cost = skillNow(state, data, s).skill.qiCost;
      if (state.castingQi < cost) return { code: "not_enough_qi", need: cost, have: state.castingQi };
      return null;
    }
    case "item": {
      if (!findItem(data, cmd.item)) return { code: "unknown_item", item: cmd.item };
      if (!state.belt.includes(cmd.item)) return { code: "not_in_belt", item: cmd.item };
      const have = carried(state, cmd.item);
      if (have > 0) return null;
      // Every pill of that slot is in the foe's hands: say so rather than "none left".
      if (f.stolen.some((s) => s.item === cmd.item)) return { code: "item_stolen", item: cmd.item };
      return { code: "not_enough_items", item: cmd.item, need: 1, have };
    }
  }
}

// ---------------------------------------------------------------------------
// Loadout and belt

export function setSkillReason(state: GameState, data: GameData, skill: string | null): Reason | null {
  if (skill === null) return null;
  if (!findPlayerSkill(data, skill)) return { code: "unknown_skill", skill };
  if (!state.skills.includes(skill)) return { code: "skill_not_learned", skill };
  return isSealed(state, skill) ? { code: "skill_sealed", skill } : null;
}

export function setBeltReason(state: GameState, data: GameData, item: string | null): Reason | null {
  if (item === null) return null;
  if (!findItem(data, item)) return { code: "unknown_item", item };
  if (!isBeltItem(data, item)) return { code: "not_belt_item", item };
  const have = carried(state, item);
  return have === 0 ? { code: "not_enough_items", item, need: 1, have } : null;
}

// ---------------------------------------------------------------------------
// News at the inn

/** Whether `m` lives in a forest depth the player can enter (any time of day). */
export function inOpenForest(state: GameState, data: GameData, m: Monster): boolean {
  const open = openDepths(state, data);
  return m.habitats.some((h) => h.location === FOREST && inCity(h, state) && (h.depth === undefined ? open.length > 0 : open.includes(h.depth)));
}

/**
 * P4-02: `m` fights in a round of the sect's tournament, and the place that
 * holds it is open: the inn sells news of it before the tournament.
 */
export function inOpenTournament(state: GameState, data: GameData, m: Monster): boolean {
  return data.locations.some(
    (l) => l.sect !== undefined && l.sect.tournament.rounds.includes(m.id) && evaluateCondition(l.unlock, state, data),
  );
}

/** The inn has news of `m`: it lives in an open forest depth, or fights in the tournament (P4-02). */
export function newsOnSale(state: GameState, data: GameData, m: Monster): boolean {
  return inOpenForest(state, data, m) || inOpenTournament(state, data, m);
}

/** The price of news of `level` about `m`. */
export function newsPrice(m: Monster, level: number): number {
  const table = m.tier === "normal" ? KNOWLEDGE.newsPrice.normal : KNOWLEDGE.newsPrice.strong;
  return table[level - 1] ?? 0;
}

export function newsReason(state: GameState, data: GameData, id: string, level: number): Reason | null {
  const m = findMonster(data, id);
  if (!m) return { code: "unknown_monster", monster: id };
  if (!newsOnSale(state, data, m)) return { code: "news_unavailable", monster: id };
  const have = knowledgeLevel(state, data, id) ?? 0;
  if (have >= level) return { code: "already_known", monster: id, level: have };
  if (have < level - 1) return { code: "knowledge_needed", monster: id, need: level - 1 };
  const price = newsPrice(m, level);
  return state.coins < price ? { code: "not_enough_coins", need: price, have: state.coins } : null;
}
