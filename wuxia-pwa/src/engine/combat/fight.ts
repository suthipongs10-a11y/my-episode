// How a fight runs: starting it, one round of it, the foe's choices, effects,
// and how it ends. Every function changes a draft GameState (the private copy
// step() hands to a handler) and reports what happened through ctx.emit, in
// the order it happened. Randomness comes only from ctx.rng.
//
// A round:
//   1. The player's command sets the stance (guard / dodge) for the whole round.
//      A run attempt resolves first.
//   2. Both act, the faster first (the player on a tie). When the foe is about
//      to release a gathered move, the player always acts first, so the answer
//      to a visible charge is never lost to speed.
//   3. End of round: poison and burn, regeneration, qi from gear, then every
//      effect counts down, and the foe draws the random part of its next action.
// If the player is stunned at the start of a round, that round plays itself
// at once, inside the same step.
//
// P4-03: the companion beast acts right after the player's action in every
// round its ability is due (rounds counted from the first of the fight, on
// through the opponents of a pack), whatever that action was: guard, dodge, a
// stun, a failed run. It never acts once the fight is over. Its strike is not
// the player's action (no crit, no interrupt, nothing a mimic copies); its
// guard takes the next blow that would land on the player.
//
// Nothing here knows any monster, skill or item by id. What makes an opponent
// different is data (monsters.json `behavior`, `ultimates`, `phase2`; skills.json
// fields), read through the mechanisms below.
import type { CombatEffect, CombatStatus, Element, GameData, Monster, MonsterSkill, Ultimate } from "../../schema";
import type { FightCommand } from "../action";
import { bagCapacity, bagUsed, findItem } from "../derived";
import { skillPowerFactor } from "../events/statuses";
import { bindRelic, skillNow } from "../relic";
import type { StepContext } from "../handler";
import { changeCoins, changeCultivatedQi, changeItem } from "../mutate";
import type { FightOutcome, ItemQty, Side, TurnKind } from "../results";
import type { Rng } from "../rng";
import { COMBAT, DAY_SLOTS, HOME, KNOWLEDGE, SECOND_PHASE, STREAK } from "../rules";
import { carriedTo } from "../journey";
import { abilityAt, canFight, fightPetOf, findPet, follower, petLevel, petWonFight } from "../pet";
import type { GameState } from "../state";
import type { FightKind, FightState, FoeState, LossRule, SideState } from "./fightState";
import {
  baseDamage,
  capDodge,
  critChance,
  dodgeCommandChance,
  dropChance,
  elementAdvantage,
  elementMult,
  hitDamage,
  hpPercent,
  monsterPoison,
  resistChance,
  runChance,
  skillMult,
} from "./formulas";
import { countLegacyFight } from "../legacy";
import { boughtKnowledge, findMonster, hasMet, knowledgeLevel } from "./knowledge";
import {
  carried,
  findMonsterSkill,
  findPlayerSkill,
  foeNumbers,
  hasStatus,
  modSum,
  playerNumbers,
} from "./numbers";

/** true with probability p, drawing only when the outcome is not already certain. */
export function roll(rng: Rng, p: number): boolean {
  if (p <= 0) return false;
  if (p >= 1) return true;
  return rng.chance(p);
}

const other = (side: Side): Side => (side === "player" ? "foe" : "player");
const sideOf = (f: FightState, side: Side): SideState => (side === "player" ? f.player : f.foe);
const bagHas = (state: GameState, id: string) => carried(state, id) > 0;

/** The fight, if it is still on and still against `foe` (an opponent can fall mid-round). */
function live(draft: GameState, foe?: FoeState): FightState | null {
  const f = draft.fight;
  if (!f) return null;
  if (foe !== undefined && f.foe !== foe) return null;
  return f;
}

// ---------------------------------------------------------------------------
// hp of either side, and what events may say about it

function foeMax(data: GameData, foe: FoeState): number {
  return findMonster(data, foe.id)?.stats.hp ?? 0;
}

/** hp and hpPercent for an event. The foe's exact hp is only given from knowledge level 1. */
function hpFields(draft: GameState, data: GameData, side: Side): { hp: number | null; hpPercent: number } {
  const f = draft.fight;
  if (side === "player" || !f) {
    return { hp: draft.hp, hpPercent: hpPercent(draft.hp, playerNumbers(draft, data).maxHp) };
  }
  const level = knowledgeLevel(draft, data, f.foe.id) ?? 0;
  return { hp: level >= KNOWLEDGE.reveal.basics ? f.foe.hp : null, hpPercent: hpPercent(f.foe.hp, foeMax(data, f.foe)) };
}

function heal(draft: GameState, data: GameData, side: Side, amount: number, ctx: StepContext): void {
  const f = draft.fight;
  if (!f || amount <= 0) return;
  if (side === "player") {
    const max = playerNumbers(draft, data).maxHp;
    const gained = Math.min(amount, max - draft.hp);
    if (gained <= 0) return;
    draft.hp += gained;
    ctx.emit({ type: "fight_heal", target: side, amount: gained, ...hpFields(draft, data, side) });
  } else {
    const gained = Math.min(amount, foeMax(data, f.foe) - f.foe.hp);
    if (gained <= 0) return;
    f.foe.hp += gained;
    ctx.emit({ type: "fight_heal", target: side, amount: gained, ...hpFields(draft, data, side) });
  }
}

function changeFightQi(draft: GameState, data: GameData, delta: number, ctx: StepContext): void {
  const max = playerNumbers(draft, data).maxCastingQi;
  const next = Math.min(max, Math.max(0, draft.castingQi + delta));
  if (next === draft.castingQi) return;
  const d = next - draft.castingQi;
  draft.castingQi = next;
  ctx.emit({ type: "fight_qi", delta: d, castingQi: next });
}

/** Lowers hp, never below 0. afterDamage() then decides what that leads to. */
function hurt(draft: GameState, side: Side, amount: number): void {
  const f = draft.fight;
  if (!f) return;
  if (side === "player") draft.hp = Math.max(0, draft.hp - amount);
  else f.foe.hp = Math.max(0, f.foe.hp - amount);
}

/** After any damage: the end of the fight, or the foe's second phase. */
function afterDamage(draft: GameState, data: GameData, ctx: StepContext): void {
  const f = draft.fight;
  if (!f) return;
  if (draft.hp <= 0) {
    loseFight(draft, data, ctx);
    return;
  }
  if (f.foe.hp <= 0) {
    foeOut(draft, data, "defeated", ctx);
    return;
  }
  const monster = findMonster(data, f.foe.id);
  const p2 = monster?.phase2;
  if (monster && p2 && f.foe.phase === 1 && f.foe.hp < p2.hpBelow * monster.stats.hp) {
    f.foe.phase = SECOND_PHASE;
    ctx.emit({ type: "fight_phase", foe: f.foe.id, phase: SECOND_PHASE });
  }
}

// ---------------------------------------------------------------------------
// Statuses and mods

/**
 * Puts a status on a side. On the player: gear immunity, then (when the foe
 * caused it) the mind roll to shrug it off. An existing status is refreshed
 * to the longer duration and the stronger poison. Stun is never fresh: it
 * costs its holder the next action not yet begun.
 */
export function addStatus(
  draft: GameState,
  data: GameData,
  target: Side,
  status: CombatStatus,
  turns: number,
  perTurn: number,
  ctx: StepContext,
  opts: { resistible: boolean; fresh: boolean; stackMax?: number },
): void {
  const f = draft.fight;
  if (!f) return;
  if (target === "player") {
    const p = playerNumbers(draft, data);
    if (p.gear.immune.includes(status)) {
      ctx.emit({ type: "fight_status", target, status, turns, change: "immune" });
      return;
    }
    if (opts.resistible && roll(ctx.rng, resistChance(p.stats.mind))) {
      ctx.emit({ type: "fight_status", target, status, turns, change: "resisted" });
      return;
    }
  }
  const side = sideOf(f, target);
  const fresh = status === "stun" ? false : opts.fresh;
  const existing = side.statuses.find((s) => s.status === status);
  if (existing) {
    existing.turns = Math.max(existing.turns, turns);
    // ON-03: a stacking poison adds to the poison there, up to stackMax a turn
    existing.perTurn =
      opts.stackMax !== undefined ? Math.max(existing.perTurn, Math.min(opts.stackMax, existing.perTurn + perTurn)) : Math.max(existing.perTurn, perTurn);
    existing.fresh = existing.fresh || fresh;
  } else {
    side.statuses.push({ status, turns, fresh, perTurn });
  }
  ctx.emit({ type: "fight_status", target, status, turns, change: "added" });
  if (target === "foe") reactToOwnStatus(draft, data, status, ctx);
}

/** A stunned side skipped one action: its stun's `turns` (actions still to lose) goes down by one. */
function loseStunnedAction(statuses: SideState["statuses"]): SideState["statuses"] {
  return statuses.flatMap((s) => (s.status !== "stun" ? [s] : s.turns > 1 ? [{ ...s, turns: s.turns - 1 }] : []));
}

function removeStatuses(draft: GameState, target: Side, statuses: readonly CombatStatus[], ctx: StepContext): void {
  const f = draft.fight;
  if (!f) return;
  const side = sideOf(f, target);
  for (const s of [...side.statuses]) {
    if (!statuses.includes(s.status)) continue;
    side.statuses = side.statuses.filter((x) => x !== s);
    ctx.emit({ type: "fight_status", target, status: s.status, turns: 0, change: "removed" });
  }
}

/** behavior.onSelfStatus: what the foe's own new status sets off. */
function reactToOwnStatus(draft: GameState, data: GameData, status: CombatStatus, ctx: StepContext): void {
  const f = draft.fight;
  const monster = f ? findMonster(data, f.foe.id) : undefined;
  if (!f || !monster) return;
  for (const r of monster.behavior?.onSelfStatus ?? []) {
    if (r.status !== status) continue;
    if (r.clearEnemy) removeStatuses(draft, "player", r.clearEnemy, ctx);
    if (r.clearStacks) f.foe.stacks = 0;
  }
}

function addMod(draft: GameState, target: Side, e: Extract<CombatEffect, { kind: "mod" }>, source: string, ctx: StepContext): void {
  const f = draft.fight;
  if (!f) return;
  const side = sideOf(f, target);
  side.mods = side.mods.filter((m) => !(m.source === source && m.stat === e.stat));
  side.mods.push({ stat: e.stat, value: e.value, turns: e.turns, fresh: true, source });
  ctx.emit({ type: "fight_mod", target, stat: e.stat, value: e.value, turns: e.turns });
}

/** Extra poison per turn from the foe's venom stacks: stacks x the perStack of its venomStack effect. */
function venomBonus(data: GameData, foe: FoeState): number {
  const monster = findMonster(data, foe.id);
  if (!monster || foe.stacks === 0) return 0;
  for (const id of monster.skills) {
    for (const e of findMonsterSkill(data, id)?.effects ?? []) {
      if (e.kind === "venomStack") return foe.stacks * e.perStack;
    }
  }
  return 0;
}

/** Poison per turn of a status effect used by `user`. */
function poisonOf(draft: GameState, data: GameData, user: Side, target: Side, e: Extract<CombatEffect, { kind: "status" }>): number {
  const f = draft.fight;
  if (!f) return 0;
  if (e.perTurn !== undefined) return e.perTurn;
  if (e.perTurnFraction !== undefined) {
    const max = target === "player" ? playerNumbers(draft, data).maxHp : foeMax(data, f.foe);
    return Math.max(COMBAT.minDamage, Math.round(max * e.perTurnFraction));
  }
  if (user === "player") return monsterPoison(playerNumbers(draft, data).atk);
  const monster = findMonster(data, f.foe.id);
  return monsterPoison(monster?.stats.atk ?? 0) + venomBonus(data, f.foe);
}

/** What applying effects can lead to beyond the effects themselves. */
interface EffectResult {
  escape: { countsAsWin: boolean } | null;
}

/**
 * Runs `effects` used by `user`. Effects on the enemy happen only when
 * `landed`; effects on the user always. `damage` is what the move dealt (for
 * lifesteal); `source` names the move (mods from one source replace each other).
 */
function applyEffects(
  draft: GameState,
  data: GameData,
  user: Side,
  effects: readonly CombatEffect[],
  ctx: StepContext,
  info: { landed: boolean; damage: number; source: string; fresh?: boolean },
): EffectResult {
  const result: EffectResult = { escape: null };
  const fresh = info.fresh ?? true;
  for (const e of effects) {
    const f = draft.fight;
    if (!f) break;
    switch (e.kind) {
      case "mod": {
        const target = e.target === "self" ? user : other(user);
        if (target !== user && !info.landed) break;
        addMod(draft, target, e, info.source, ctx);
        break;
      }
      case "status": {
        const target = e.target === "self" ? user : other(user);
        if (target !== user && !info.landed) break;
        if (e.chance !== undefined && !roll(ctx.rng, e.chance)) break;
        const turns = e.turns ?? COMBAT.defaultStatusTurns;
        const perTurn = e.status === "poison" ? poisonOf(draft, data, user, target, e) : 0;
        addStatus(draft, data, target, e.status, turns, perTurn, ctx, {
          resistible: target === "player" && user === "foe",
          fresh,
          ...(e.stack !== undefined ? { stackMax: e.stack * perTurn } : {}),
        });
        break;
      }
      case "pet":
        if (user === "player") petOnCommand(draft, data, e, ctx);
        break;
      case "heal": {
        const target = e.target === "self" ? user : other(user);
        if (target !== user && !info.landed) break;
        const max = target === "player" ? playerNumbers(draft, data).maxHp : foeMax(data, f.foe);
        heal(draft, data, target, Math.round(max * e.value), ctx);
        break;
      }
      case "drainQi":
        if (user === "foe" && info.landed) changeFightQi(draft, data, -e.value, ctx);
        break;
      case "lifesteal": {
        const blocked = (e.notWhile ?? []).some((s) => hasStatus(sideOf(f, user), s));
        if (!blocked && info.damage > 0) heal(draft, data, user, Math.round(info.damage * e.value), ctx);
        break;
      }
      case "steal":
        if (user === "foe" && info.landed) stealFromBelt(draft, ctx);
        break;
      case "escape":
        result.escape = { countsAsWin: e.countsAsWin };
        break;
      case "venomStack":
        if (user === "foe") f.foe.stacks = Math.min(e.max, f.foe.stacks + 1);
        break;
      case "clearStatus": {
        const target = e.target === "self" ? user : other(user);
        if (target !== user && !info.landed) break;
        removeStatuses(draft, target, e.statuses, ctx);
        break;
      }
    }
  }
  return result;
}

/**
 * The foe takes one pill from a belt slot that still has some, the slot chosen
 * at random (P2-02: one pill, not the whole slot). The rest of that slot stays
 * usable; what it took comes back when it is beaten.
 */
function stealFromBelt(draft: GameState, ctx: StepContext): void {
  const f = draft.fight;
  if (!f) return;
  const slots = draft.belt.filter((id): id is string => id !== null && bagHas(draft, id));
  const item = ctx.rng.pick(slots, () => 1);
  if (item === undefined) return;
  const qty = COMBAT.stealQty;
  changeItem(draft, item, -qty, ctx);
  const held = f.stolen.find((s) => s.item === item);
  if (held) held.qty += qty;
  else f.stolen.push({ item, qty });
  ctx.emit({ type: "fight_stolen", item, qty });
}

// ---------------------------------------------------------------------------
// Starting

function newFoe(monster: Monster): FoeState {
  return {
    id: monster.id,
    hp: monster.stats.hp,
    turn: 0,
    statuses: [],
    mods: [],
    charge: null,
    ready: {},
    used: [],
    ultimates: monster.ultimates.map((u) =>
      u.trigger.type === "turn" ? { next: u.trigger.first, armed: true } : { next: null, armed: true },
    ),
    phase: 1,
    stacks: 0,
    plan: null,
  };
}

/** The opponents a fight against one monster brings: itself and its pack, unless the pack is kept away. */
export function withPack(state: GameState, data: GameData, id: string): string[] {
  const pack = findMonster(data, id)?.behavior?.pack;
  if (!pack || (pack.blockedByItem !== undefined && bagHas(state, pack.blockedByItem))) return [id];
  return Array.from({ length: pack.count }, () => id);
}

export interface FightSetup {
  /**
   * Opponent ids, fought one after another. A list of exactly one also brings
   * that monster's pack (behavior.pack); a longer list is taken as it is.
   */
  opponents: readonly string[];
  kind: FightKind;
  /** The forest depth, null for a fight elsewhere. */
  depth: number | null;
  /** P4-02: end the fight as "time_up" after this many rounds; absent or null for no limit. */
  roundLimit?: number | null;
  /** P4-02: what losing does; absent means "carried_home", as every fight before P4-02. */
  onLoss?: LossRule;
}

/** The current slot counts as evening or night. */
export function isNight(state: GameState): boolean {
  const slot = DAY_SLOTS[state.slot];
  return slot !== undefined && COMBAT.nightSlots.includes(slot);
}

/** Puts a fight into the draft. Callers have checked that every id is a monster of the data. */
export function startFight(draft: GameState, data: GameData, setup: FightSetup, ctx: StepContext): void {
  const first = setup.opponents[0];
  const ids = setup.opponents.length === 1 && first !== undefined ? withPack(draft, data, first) : [...setup.opponents];
  const [id, ...queue] = ids;
  const monster = id === undefined ? undefined : findMonster(data, id);
  if (!monster) return;
  const firstMeeting = !hasMet(draft, monster.id) && boughtKnowledge(draft, monster.id) === 0;
  draft.fight = {
    kind: setup.kind,
    night: isNight(draft),
    depth: setup.depth,
    round: 1,
    foe: newFoe(monster),
    queue,
    player: { statuses: [], mods: [] },
    lastSkill: null,
    guarded: false,
    stolen: [],
    roundLimit: setup.roundLimit ?? null,
    onLoss: setup.onLoss ?? "carried_home",
    pet: fightPetOf(draft, data),
  };
  ctx.emit({ type: "fight_started", foe: monster.id, kind: setup.kind, night: draft.fight.night });
  if (firstMeeting) ctx.emit({ type: "knowledge", monster: monster.id, level: 0 });
  enterFoe(draft, data, ctx);
  planFoe(draft, data, ctx);
}

/** What happens when an opponent steps in: its opening effects. */
function enterFoe(draft: GameState, data: GameData, ctx: StepContext): void {
  const f = draft.fight;
  const monster = f ? findMonster(data, f.foe.id) : undefined;
  if (!monster?.behavior?.startEffects) return;
  // Not fresh: an effect present when the fight begins counts from the first round.
  applyEffects(draft, data, "foe", monster.behavior.startEffects, ctx, {
    landed: true,
    damage: 0,
    source: "start",
    fresh: false,
  });
}

// ---------------------------------------------------------------------------
// How it ends

function finishedWith(draft: GameState, id: string): void {
  draft.fights[id] = (Object.hasOwn(draft.fights, id) ? (draft.fights[id] ?? 0) : 0) + 1;
}

/** Counts a finished fight (and a win), in this life and in the legacy, and reports every knowledge level gained. */
function countFight(draft: GameState, data: GameData, id: string, won: boolean, ctx: StepContext): void {
  const before = knowledgeLevel(draft, data, id) ?? 0;
  finishedWith(draft, id);
  if (won) draft.defeats[id] = (Object.hasOwn(draft.defeats, id) ? (draft.defeats[id] ?? 0) : 0) + 1;
  // A0: the bestiary counts every life's fights, kept in the legacy.
  countLegacyFight(draft.legacy, id, won);
  // The fight is still in the draft, so hasMet holds either way.
  const after = knowledgeLevel(draft, data, id) ?? 0;
  for (let l = before + 1; l <= after; l++) ctx.emit({ type: "knowledge", monster: id, level: l });
}

/** Loot goes to the bag (and is counted as this outing's), unless the bag has no slot for a new kind. */
function addLoot(draft: GameState, data: GameData, item: string, qty: number, ctx: StepContext): void {
  if (!bagHas(draft, item) && bagUsed(draft) >= bagCapacity(draft, data)) {
    ctx.emit({ type: "loot_lost", item, qty });
    return;
  }
  changeItem(draft, item, qty, ctx);
  draft.outing[item] = (Object.hasOwn(draft.outing, item) ? (draft.outing[item] ?? 0) : 0) + qty;
}

function reward(draft: GameState, data: GameData, monster: Monster, night: boolean, ctx: StepContext): void {
  const luck = playerNumbers(draft, data).stats.luck;
  for (const d of monster.drops) {
    if (roll(ctx.rng, dropChance(d.chance, luck, night))) addLoot(draft, data, d.item, d.qty, ctx);
  }
  if (monster.coins) changeCoins(draft, ctx.rng.int(monster.coins.min, monster.coins.max), ctx);
  changeCultivatedQi(draft, monster.qiReward, ctx);
  if (monster.tier !== "normal") draft.defeatedOn[monster.id] = draft.day;
}

/**
 * The current foe leaves the fight: beaten, gone as a win, or gone with
 * nothing. Then the next opponent steps in, or the fight is over.
 */
function foeOut(draft: GameState, data: GameData, how: "defeated" | "escapedWin" | "escaped", ctx: StepContext): void {
  const f = draft.fight;
  const monster = f ? findMonster(data, f.foe.id) : undefined;
  if (!f || !monster) return;
  const won = how !== "escaped";
  if (won) {
    ctx.emit({ type: "foe_defeated", foe: monster.id, escaped: how === "escapedWin" });
    countFight(draft, data, monster.id, true, ctx);
    reward(draft, data, monster, f.night, ctx);
    for (const s of f.stolen) changeItem(draft, s.item, s.qty, ctx);
    f.stolen = [];
  } else {
    // Got away (P2-02): counted as a win for knowledge and streak unlocks, and
    // its qiReward is earned, but no drops or coins (those reward knowing its
    // weakness) and no respawn wait. Pills it stole leave with it.
    countFight(draft, data, monster.id, true, ctx);
    changeCultivatedQi(draft, monster.qiReward, ctx);
  }
  const nextId = f.queue[0];
  const next = nextId === undefined ? undefined : findMonster(data, nextId);
  if (next) {
    f.queue = f.queue.slice(1);
    const firstMeeting = !hasMet(draft, next.id) && boughtKnowledge(draft, next.id) === 0;
    f.foe = newFoe(next);
    ctx.emit({ type: "foe_entered", foe: next.id });
    if (firstMeeting) ctx.emit({ type: "knowledge", monster: next.id, level: 0 });
    enterFoe(draft, data, ctx);
    return;
  }
  endFight(draft, data, won ? "won" : "foe_fled", monster.id, ctx);
}

/** The player leaves the fight (a run, or a streak fight cut off): nothing gained, nothing lost. */
export function abandonFight(draft: GameState, data: GameData, ctx: StepContext): void {
  const f = draft.fight;
  if (!f) return;
  countFight(draft, data, f.foe.id, false, ctx);
  endFight(draft, data, "fled", f.foe.id, ctx);
}

function endFight(draft: GameState, data: GameData, outcome: FightOutcome, foe: string, ctx: StepContext): void {
  const petActed = draft.fight?.pet?.acted === true;
  draft.fight = null;
  ctx.emit({ type: "fight_ended", outcome, foe });
  if (outcome === "won" && petActed) petWonFight(draft, data, ctx);
}

/**
 * P4-02: the round limit was reached with the foe still standing. Counted as
 * a fight not won; nothing is gained or lost.
 */
function timeUp(draft: GameState, data: GameData, ctx: StepContext): void {
  const f = draft.fight;
  if (!f || f.roundLimit === null) return;
  ctx.emit({ type: "fight_time_up", rounds: f.roundLimit });
  countFight(draft, data, f.foe.id, false, ctx);
  endFight(draft, data, "time_up", f.foe.id, ctx);
}

/**
 * The player fell: carried home with COMBAT.lossHp, the rest of the day gone,
 * a share of the coins and this outing's loot lost. Not death. P4-02: a fight
 * whose `onLoss` is "stay" ends there instead, hp at COMBAT.lossHp, nothing taken.
 */
function loseFight(draft: GameState, data: GameData, ctx: StepContext): void {
  const f = draft.fight;
  if (!f) return;
  const foe = f.foe.id;
  countFight(draft, data, foe, false, ctx);
  draft.fight = null;
  ctx.emit({ type: "fight_ended", outcome: "lost", foe });
  if (f.onLoss === "stay") {
    draft.hp = COMBAT.lossHp;
    ctx.emit({ type: "fight_spared", hp: draft.hp });
    return;
  }
  const coinsLost = Math.floor(draft.coins * COMBAT.lossCoinFraction);
  changeCoins(draft, -coinsLost, ctx);
  const taken: ItemQty[] = [];
  for (const [item, qty] of Object.entries(draft.outing)) {
    const lose = Math.min(qty, carried(draft, item));
    if (lose > 0) {
      changeItem(draft, item, -lose, ctx);
      taken.push({ item, qty: lose });
    }
  }
  draft.outing = {};
  ctx.emit({ type: "outing_lost", items: taken });
  draft.hp = COMBAT.lossHp;
  // ON-09: away from the home city there is no house: the inn takes the player in.
  draft.location = carriedTo(draft, data);
  draft.slot = DAY_SLOTS.length;
  ctx.emit(draft.location === HOME ? { type: "carried_home", coinsLost } : { type: "carried_home", coinsLost, place: draft.location });
}

// ---------------------------------------------------------------------------
// The foe's choices

/** The foe's next action, as the rules decide it. */
export type FoeDecision =
  | { kind: "stunned" }
  | { kind: "release" }
  | { kind: "gathering" }
  | { kind: "escape"; countsAsWin: boolean }
  | { kind: "taunt" }
  | { kind: "ultimate"; index: number }
  | { kind: "skill"; skill: string }
  | { kind: "attack" };

function cooldownOf(skill: MonsterSkill): number {
  return skill.cooldown ?? (skill.mult === null ? COMBAT.nonDamageCooldown : 0);
}

/** A non-attacking skill's effect is still running (so it is not used again unless refreshable). */
function effectRunning(f: FightState, skill: MonsterSkill): boolean {
  return skill.effects.some((e) => {
    if (e.kind === "mod") return sideOf(f, e.target === "self" ? "foe" : "player").mods.some((m) => m.source === skill.id);
    if (e.kind === "status") return hasStatus(sideOf(f, e.target === "self" ? "foe" : "player"), e.status);
    return false;
  });
}

/** Whether the foe may use `skill` on its turn `turn` (ignoring the opener rule). */
export function skillUsable(f: FightState, data: GameData, skill: MonsterSkill, turn: number): boolean {
  const foe = f.foe;
  const ready = Object.hasOwn(foe.ready, skill.id) ? (foe.ready[skill.id] ?? 0) : 0;
  if (turn < ready) return false;
  const use = skill.use;
  if (use?.hpBelow !== undefined && !(foe.hp < use.hpBelow * foeMax(data, foe))) return false;
  if (use?.oncePerFight && foe.used.includes(skill.id)) return false;
  if (use?.notWhile?.some((s) => hasStatus(foe, s))) return false;
  if (skill.mult === null && !skill.refreshable && effectRunning(f, skill)) return false;
  return true;
}

function ultimateDue(data: GameData, foe: FoeState, u: Ultimate, i: number, turn: number): boolean {
  const st = foe.ultimates[i];
  if (!st) return false;
  if (u.trigger.type === "turn") return st.next !== null && turn >= st.next;
  return st.armed && foe.hp < u.trigger.value * foeMax(data, foe);
}

/**
 * What the foe does on its turn `turn`, in this order: a stun, a gathered
 * move, an escape, a priority skill, a taunt, a due ultimate, its opener on
 * turn 1, and otherwise its planned random pick (the plain attack if that pick
 * cannot be used any more). Pure: the same state always gives the same answer.
 */
export function decideFoe(state: GameState, data: GameData, turn: number): FoeDecision {
  const f = state.fight;
  const monster = f ? findMonster(data, f.foe.id) : undefined;
  if (!f || !monster) return { kind: "attack" };
  const foe = f.foe;
  const max = monster.stats.hp;
  const b = monster.behavior;
  if (hasStatus(foe, "stun")) return { kind: "stunned" };
  if (foe.charge) return foe.charge.wait > 1 ? { kind: "gathering" } : { kind: "release" };
  if (b?.escape && foe.hp < b.escape.hpBelow * max) return { kind: "escape", countsAsWin: b.escape.countsAsWin };
  // ON-03: under silence only the plain attack (a move gathered before still lands)
  if (hasStatus(foe, "silence")) return { kind: "attack" };
  for (const id of monster.skills) {
    const s = findMonsterSkill(data, id);
    if (s?.priority && skillUsable(f, data, s, turn)) return { kind: "skill", skill: id };
  }
  if (b?.taunt && !foe.used.includes("taunt") && state.hp < b.taunt.playerHpBelow * playerNumbers(state, data).maxHp) {
    return { kind: "taunt" };
  }
  const due = monster.ultimates.findIndex((u, i) => ultimateDue(data, foe, u, i, turn));
  if (due >= 0) return { kind: "ultimate", index: due };
  if (turn === 1 && b?.opener && findMonsterSkill(data, b.opener)) return { kind: "skill", skill: b.opener };
  const plan = foe.plan;
  if (plan !== null && plan !== "attack") {
    const s = findMonsterSkill(data, plan);
    if (s && monster.skills.includes(plan) && skillUsable(f, data, s, turn)) return { kind: "skill", skill: plan };
  }
  return { kind: "attack" };
}

/** Draws the random part of the foe's next action: weighted among the plain attack and every usable non-priority skill. */
function planFoe(draft: GameState, data: GameData, ctx: StepContext): void {
  const f = draft.fight;
  const monster = f ? findMonster(data, f.foe.id) : undefined;
  if (!f || !monster) return;
  const turn = f.foe.turn + 1;
  const options = [
    "attack",
    ...monster.skills.filter((id) => {
      const s = findMonsterSkill(data, id);
      return s !== undefined && !s.priority && skillUsable(f, data, s, turn);
    }),
  ];
  const weights = monster.behavior?.weights ?? {};
  const weight = (id: string) => (Object.hasOwn(weights, id) ? (weights[id] ?? 0) : 1);
  f.foe.plan = ctx.rng.pick(options, weight) ?? "attack";
}

// ---------------------------------------------------------------------------
// Moves

interface MoveSpec {
  /** Skill or ultimate id, null for the plain attack. */
  move: string | null;
  mult: number | null;
  hits: number;
  element: Element;
  preEffects: readonly CombatEffect[];
  effects: readonly CombatEffect[];
  /** Points added to the player's dodge when dodging this move. */
  dodgeBonus: number;
}

/** Round-wide facts: the player's stance. */
interface RoundCtx {
  stance: "guard" | "dodge" | null;
}

/** Whether a move is aimed at the player at all (damage, or anything done to the player). */
function aimsAtPlayer(m: MoveSpec): boolean {
  if (m.mult !== null) return true;
  return [...m.preEffects, ...m.effects].some(
    (e) => e.kind === "steal" || e.kind === "drainQi" || (("target" in e) && e.target === "enemy"),
  );
}

function foeMove(draft: GameState, data: GameData, m: MoveSpec, rc: RoundCtx, ctx: StepContext): void {
  const f = live(draft);
  const monster = f ? findMonster(data, f.foe.id) : undefined;
  if (!f || !monster) return;
  const foe = f.foe;
  const source = m.move ?? "attack";
  let landed = true;
  if (aimsAtPlayer(m)) {
    const blind = hasStatus(foe, "blind") ? COMBAT.blindMiss : 0;
    if (roll(ctx.rng, blind - modSum(foe, "accuracy"))) {
      ctx.emit({ type: "fight_miss", by: "foe", target: "player", move: m.move, cause: "blind" });
      landed = false;
    } else {
      const p = playerNumbers(draft, data);
      const active = rc.stance === "dodge" ? dodgeCommandChance(p.stats.wit) + m.dodgeBonus : 0;
      const chance = capDodge(active + p.gear.dodge + modSum(f.player, "dodge"));
      if (roll(ctx.rng, chance)) {
        ctx.emit({ type: "fight_miss", by: "foe", target: "player", move: m.move, cause: "dodged" });
        landed = false;
      }
    }
  }
  if (!landed) {
    applyEffects(draft, data, "foe", m.effects, ctx, { landed: false, damage: 0, source });
    return;
  }
  applyEffects(draft, data, "foe", m.preEffects, ctx, { landed: true, damage: 0, source });
  let dealt = 0;
  // P4-03: whether any blow of the move reached the player (the beast's guard takes one whole).
  let reached = m.mult === null;
  if (m.mult !== null) {
    for (let i = 0; i < m.hits; i++) {
      if (!live(draft, foe)) return;
      const fn = foeNumbers(f, data);
      const p = playerNumbers(draft, data);
      if (!fn) return;
      const variance = ctx.rng.float(COMBAT.varianceMin, COMBAT.varianceMax);
      const crit = roll(ctx.rng, critChance(0));
      const guarded = rc.stance === "guard";
      const factors = [guarded ? 1 - COMBAT.guardReduction : 1, Math.max(0, 1 + modSum(f.player, "damageTaken"))];
      let damage = hitDamage(baseDamage(fn.atk, m.mult, p.def), elementMult(m.element, "none"), { variance, crit }, factors);
      if (f.pet?.guard) {
        // P4-03: the guarding beast takes its share of this blow (P4-06: the share is data, `absorb`);
        // what is left lands on the player, and the rest of the move's hits land as usual.
        damage -= petBlock(draft, data, m.move, damage, ctx);
        if (damage <= 0) continue;
      }
      reached = true;
      hurt(draft, "player", damage);
      dealt += damage;
      ctx.emit({
        type: "fight_hit",
        by: "foe",
        target: "player",
        move: m.move,
        damage,
        crit,
        element: m.element,
        advantage: elementAdvantage(m.element, "none"),
        guarded,
        ...hpFields(draft, data, "player"),
      });
      afterDamage(draft, data, ctx);
    }
    if (!live(draft, foe)) return;
    const onHit = monster.behavior?.onHit;
    if (onHit && reached) applyEffects(draft, data, "foe", onHit, ctx, { landed: true, damage: dealt, source: "on_hit" });
  }
  if (!live(draft, foe)) return;
  // A move the beast took whole does to the player only what a missed one would; its effects on the foe itself still happen.
  const r = applyEffects(draft, data, "foe", m.effects, ctx, { landed: reached, damage: dealt, source });
  if (r.escape && live(draft, foe)) {
    ctx.emit({ type: "fight_turn", side: "foe", kind: "escape", move: m.move, item: null, ultimate: false });
    foeOut(draft, data, r.escape.countsAsWin ? "escapedWin" : "escaped", ctx);
  }
}

function skillSpec(skill: MonsterSkill, element: Element, dodgeBonus = 0): MoveSpec {
  return {
    move: skill.id,
    mult: skill.mult,
    hits: skill.hits ?? 1,
    element,
    preEffects: [],
    effects: skill.effects,
    dodgeBonus,
  };
}

function foeAct(draft: GameState, data: GameData, rc: RoundCtx, ctx: StepContext): void {
  const f = live(draft);
  const monster = f ? findMonster(data, f.foe.id) : undefined;
  if (!f || !monster) return;
  const foe = f.foe;
  // ON-03: frost stops the foe's clock: its turn count (cooldowns, turn
  // ultimates, its opener) and a gathering move wait while it lasts.
  const frozen = hasStatus(foe, "frost");
  if (!frozen) foe.turn += 1;
  const d = decideFoe(draft, data, foe.turn);
  const turn = (kind: TurnKind, move: string | null, ultimate = false) =>
    ctx.emit(turnEvent("foe", kind, move, null, ultimate));
  switch (d.kind) {
    case "stunned":
      foe.statuses = loseStunnedAction(foe.statuses);
      turn("stunned", null);
      return;
    case "gathering":
      if (foe.charge && !frozen) foe.charge.wait -= 1;
      turn("gathering", foe.charge?.move ?? null, foe.charge?.kind === "ultimate");
      return;
    case "release":
      release(draft, data, rc, ctx);
      return;
    case "escape":
      turn("escape", null);
      foeOut(draft, data, d.countsAsWin ? "escapedWin" : "escaped", ctx);
      return;
    case "taunt":
      foe.used.push("taunt");
      turn("taunt", null);
      return;
    case "ultimate": {
      const u = monster.ultimates[d.index];
      const st = foe.ultimates[d.index];
      if (!u || !st) return;
      if (u.trigger.type === "turn") st.next = u.trigger.every !== undefined ? foe.turn + u.trigger.every : null;
      else st.armed = false;
      foe.charge = { kind: "ultimate", move: u.id, wait: 1, copied: null };
      turn("charge", u.id, true);
      return;
    }
    case "skill": {
      const s = findMonsterSkill(data, d.skill);
      if (!s) return;
      foe.ready[s.id] = foe.turn + cooldownOf(s) + 1;
      if (s.use?.oncePerFight) foe.used.push(s.id);
      if (s.windup) {
        foe.charge = { kind: "skill", move: s.id, wait: s.windup.turns, copied: s.mimic ? f.lastSkill : null };
        turn("charge", s.id);
        return;
      }
      turn("skill", s.id);
      foeMove(draft, data, skillSpec(s, monster.element), rc, ctx);
      return;
    }
    case "attack":
      turn("attack", null);
      foeMove(
        draft,
        data,
        { move: null, mult: COMBAT.attackMult, hits: 1, element: monster.element, preEffects: [], effects: [], dodgeBonus: 0 },
        rc,
        ctx,
      );
      return;
  }
}

/** The gathered move lands. */
function release(draft: GameState, data: GameData, rc: RoundCtx, ctx: StepContext): void {
  const f = live(draft);
  const monster = f ? findMonster(data, f.foe.id) : undefined;
  const charge = f?.foe.charge;
  if (!f || !monster || !charge) return;
  const foe = f.foe;
  foe.charge = null;
  if (charge.kind === "ultimate") {
    const u = monster.ultimates.find((x) => x.id === charge.move);
    if (!u) return;
    ctx.emit(turnEvent("foe", "release", u.id, null, true));
    foeMove(
      draft,
      data,
      {
        move: u.id,
        mult: u.mult,
        hits: u.hits,
        element: monster.element,
        preEffects: u.preEffects ?? [],
        effects: u.effects ?? [],
        dodgeBonus: 0,
      },
      rc,
      ctx,
    );
    ultimateOver(draft, data, foe, ctx);
    return;
  }
  const s = findMonsterSkill(data, charge.move);
  if (!s) return;
  if (s.mimic) {
    const copied = charge.copied === null ? undefined : findPlayerSkill(data, charge.copied);
    if (!copied || copied.mult === null) {
      ctx.emit(turnEvent("foe", "wasted", s.id, null, false));
      return;
    }
    ctx.emit(turnEvent("foe", "release", s.id, null, false));
    foeMove(
      draft,
      data,
      { move: copied.id, mult: copied.mult, hits: 1, element: copied.element, preEffects: [], effects: [], dodgeBonus: 0 },
      rc,
      ctx,
    );
    return;
  }
  ctx.emit(turnEvent("foe", "release", s.id, null, false));
  foeMove(draft, data, skillSpec(s, monster.element, s.windup?.dodgeBonus ?? 0), rc, ctx);
}

/** behavior.afterUltimate, when an ultimate has landed or been interrupted. */
function ultimateOver(draft: GameState, data: GameData, foe: FoeState, ctx: StepContext): void {
  const f = live(draft, foe);
  const after = f ? findMonster(data, foe.id)?.behavior?.afterUltimate : undefined;
  if (after) applyEffects(draft, data, "foe", after, ctx, { landed: true, damage: 0, source: "after_ultimate" });
}

function turnEvent(side: Side, kind: TurnKind, move: string | null, item: string | null, ultimate: boolean) {
  return { type: "fight_turn" as const, side, kind, move, item, ultimate };
}

// ---------------------------------------------------------------------------
// The player's moves

interface PlayerHit {
  move: string | null;
  mult: number;
  element: Element;
  ignoreDef: boolean;
  /** The move spent casting qi (resistances to qi-less moves do not apply). */
  spentQi: boolean;
  interrupt: boolean;
  effects: readonly CombatEffect[];
}

function playerHit(draft: GameState, data: GameData, h: PlayerHit, ctx: StepContext): void {
  const f = live(draft);
  const fn = f ? foeNumbers(f, data) : undefined;
  if (!f || !fn) return;
  const foe = f.foe;
  const b = fn.monster.behavior;
  const source = h.move ?? "attack";
  const blind = hasStatus(f.player, "blind") ? COMBAT.blindMiss : 0;
  if (roll(ctx.rng, blind - modSum(f.player, "accuracy"))) {
    ctx.emit({ type: "fight_miss", by: "player", target: "foe", move: h.move, cause: "blind" });
    applyEffects(draft, data, "player", h.effects, ctx, { landed: false, damage: 0, source });
    return;
  }
  const sure = b?.sureHitAfterGuard === true && f.guarded;
  const dodge = sure ? 0 : capDodge((b?.dodge ?? 0) + modSum(foe, "dodge"));
  if (roll(ctx.rng, dodge)) {
    ctx.emit({ type: "fight_miss", by: "player", target: "foe", move: h.move, cause: "dodged" });
    applyEffects(draft, data, "player", h.effects, ctx, { landed: false, damage: 0, source });
    return;
  }
  const p = playerNumbers(draft, data);
  const variance = ctx.rng.float(COMBAT.varianceMin, COMBAT.varianceMax);
  const crit = roll(ctx.rng, critChance(p.stats.mind));
  const factors = [
    !h.spentQi && b?.noQiDamageMult !== undefined ? b.noQiDamageMult : 1,
    Math.max(0, 1 + modSum(foe, "damageTaken")),
  ];
  const damage = hitDamage(
    baseDamage(p.atk, h.mult, h.ignoreDef ? 0 : fn.def),
    elementMult(h.element, fn.element),
    { variance, crit },
    factors,
  );
  hurt(draft, "foe", damage);
  ctx.emit({
    type: "fight_hit",
    by: "player",
    target: "foe",
    move: h.move,
    damage,
    crit,
    element: h.element,
    advantage: elementAdvantage(h.element, fn.element),
    guarded: false,
    ...hpFields(draft, data, "foe"),
  });
  if (foe.hp <= 0) {
    afterDamage(draft, data, ctx);
    return;
  }
  for (const r of b?.onElementHit ?? []) {
    if (r.element !== h.element) continue;
    if (r.clearEnemy) removeStatuses(draft, "player", r.clearEnemy, ctx);
    applyEffects(draft, data, "foe", r.effects, ctx, { landed: true, damage: 0, source: `element_${r.element}` });
  }
  applyEffects(draft, data, "player", h.effects, ctx, { landed: true, damage, source });
  if (h.interrupt) tryInterrupt(draft, data, damage, ctx);
  afterDamage(draft, data, ctx);
}

/** An interrupt skill landed: a move being gathered may be cancelled. */
function tryInterrupt(draft: GameState, data: GameData, damage: number, ctx: StepContext): void {
  const f = live(draft);
  const charge = f?.foe.charge;
  const monster = f ? findMonster(data, f.foe.id) : undefined;
  if (!f || !charge || !monster) return;
  let mode: "none" | "any" | "threshold";
  if (charge.kind === "ultimate") {
    mode = monster.ultimates.find((u) => u.id === charge.move)?.interruptible ? "threshold" : "none";
  } else {
    mode = findMonsterSkill(data, charge.move)?.windup?.interrupt ?? "none";
  }
  if (mode === "none") return;
  const need = mode === "threshold" ? Math.ceil(playerNumbers(draft, data).gear.interruptThreshold * monster.stats.hp) : 0;
  const success = damage >= need;
  ctx.emit({ type: "fight_interrupt", move: charge.move, success, damage, need });
  if (!success) return;
  const foe = f.foe;
  foe.charge = null;
  if (mode === "threshold") {
    // P2-02: the action the cancelled move would have taken is lost, and then
    // COMBAT.interruptStun more, so the player wins a free round. (Before, the
    // stun fell on the cancelled action itself and changed nothing.)
    // A steady opponent loses the cancelled action only.
    const stun = 1 + (monster.behavior?.steady ? 0 : COMBAT.interruptStun);
    addStatus(draft, data, "foe", "stun", stun, 0, ctx, { resistible: false, fresh: false });
  }
  if (charge.kind === "ultimate") {
    const onInterrupted = monster.behavior?.onInterrupted;
    if (onInterrupted) applyEffects(draft, data, "foe", onInterrupted, ctx, { landed: true, damage: 0, source: "interrupted" });
    ultimateOver(draft, data, foe, ctx);
  }
}

function usePill(draft: GameState, data: GameData, id: string, ctx: StepContext): void {
  const item = findItem(data, id);
  if (!item || item.kind !== "pill" || carried(draft, id) === 0) return;
  changeItem(draft, id, -1, ctx);
  const e = item.effect;
  if (e.type === "healHp") heal(draft, data, "player", e.value, ctx);
  else if (e.type === "restoreQi") changeFightQi(draft, data, e.value, ctx);
  else if (e.type === "cure") removeStatuses(draft, "player", e.statuses, ctx);
}

function playerAct(draft: GameState, data: GameData, cmd: FightCommand | null, ctx: StepContext): void {
  const f = live(draft);
  if (!f) return;
  if (hasStatus(f.player, "stun")) {
    f.player.statuses = loseStunnedAction(f.player.statuses);
    ctx.emit(turnEvent("player", "stunned", null, null, false));
    return;
  }
  if (cmd === null || cmd.kind === "run") return;
  // ON-03: silenced after the command was chosen (the foe acted first): a plain blow instead of the skill
  if (cmd.kind === "skill" && hasStatus(f.player, "silence")) cmd = { kind: "attack" };
  switch (cmd.kind) {
    case "guard":
    case "dodge":
      ctx.emit(turnEvent("player", cmd.kind, null, null, false));
      return;
    case "item":
      ctx.emit(turnEvent("player", "item", null, cmd.item, false));
      usePill(draft, data, cmd.item, ctx);
      return;
    case "attack": {
      ctx.emit(turnEvent("player", "attack", null, null, false));
      const gear = playerNumbers(draft, data).gear;
      playerHit(
        draft,
        data,
        { move: null, mult: COMBAT.attackMult, element: gear.weaponElement, ignoreDef: false, spentQi: false, interrupt: false, effects: [] },
        ctx,
      );
      return;
    }
    case "skill": {
      const plain = findPlayerSkill(data, cmd.skill);
      if (!plain) return;
      // ON-07a: the worn relic may awaken it; the first awakened use of a fight is its opening
      const now = skillNow(draft, data, plain, f.relicOpened !== true);
      const s = now.skill;
      if (now.relic) {
        if (now.opened) f.relicOpened = true;
        const first = bindRelic(draft, now.relic.id);
        ctx.emit({ type: "relic_awakened", relic: now.relic.id, skill: s.id, opening: now.opened, bound: first });
      }
      changeFightQi(draft, data, -s.qiCost, ctx);
      f.lastSkill = s.id;
      ctx.emit(turnEvent("player", "skill", s.id, null, false));
      if (s.mult === null) {
        applyEffects(draft, data, "player", s.effects, ctx, { landed: true, damage: 0, source: s.id });
        return;
      }
      playerHit(
        draft,
        data,
        {
          move: s.id,
          // Out-of-combat statuses (P3-01) weaken or strengthen skills, never the attack command.
          mult: skillMultNow(draft, data, s.mult),
          element: s.element,
          ignoreDef: s.ignoreDef,
          spentQi: s.qiCost > 0,
          interrupt: s.interrupt,
          effects: s.effects,
        },
        ctx,
      );
      return;
    }
  }
}

/**
 * The multiplier a player skill of data multiplier `mult` hits with now: the
 * core stat qi (formulas.ts skillMult), then out-of-combat statuses (P3-01),
 * which weaken or strengthen skills, never the attack command. The fight and
 * the fight view's skill cards (P3-08) both use this, so they cannot differ.
 */
export function skillMultNow(state: GameState, data: GameData, mult: number): number {
  return skillMult(mult, playerNumbers(state, data).stats.qi) * skillPowerFactor(state, data);
}

// ---------------------------------------------------------------------------
// The companion beast (P4-03)

/**
 * ON-03: a player skill's `pet` effect. The beast strikes at once with the
 * player's attack x `mult`, or stands guard over the next blow. Nothing
 * without a beast in the fight, or with a hungry one.
 */
function petOnCommand(draft: GameState, data: GameData, e: Extract<CombatEffect, { kind: "pet" }>, ctx: StepContext): void {
  const f = live(draft);
  const fp = f?.pet;
  if (!f || !fp || !findPet(data, fp.id) || !canFight(data, follower(draft))) return;
  fp.acted = true;
  if (e.act === "guard") fp.guard = true;
  else petStrike(draft, data, fp.id, e.mult ?? COMBAT.attackMult, [], ctx);
}

/** The beast acts in `round` if its ability is due then; nothing once the fight is over or without a beast. */
function petAct(draft: GameState, data: GameData, round: number, ctx: StepContext): void {
  const f = live(draft);
  const fp = f?.pet;
  const pet = fp ? findPet(data, fp.id) : undefined;
  const ps = follower(draft);
  if (!f || !fp || !pet || !ps || !canFight(data, ps)) return;
  const ability = abilityAt(pet, petLevel(ps.bond));
  if (round % ability.everyTurns !== 0) return;
  fp.acted = true;
  ctx.emit({ type: "pet_act", pet: pet.id, ability: ability.kind, round });
  switch (ability.kind) {
    case "strike":
      petStrike(draft, data, pet.id, ability.mult, ability.effects, ctx);
      return;
    case "shield":
      fp.guard = true;
      return;
    case "kindle":
      changeFightQi(draft, data, ability.qi, ctx);
      addStatus(draft, data, "foe", "burn", ability.burnTurns, 0, ctx, { resistible: false, fresh: true });
      return;
  }
}

/**
 * The beast's blow: the player's attack x `mult` against the foe's defence by
 * the usual formula, no element, never a crit. The foe's dodge and its
 * resistance to blows without qi apply as to the attack command.
 */
function petStrike(draft: GameState, data: GameData, pet: string, mult: number, effects: readonly CombatEffect[], ctx: StepContext): void {
  const f = live(draft);
  const fn = f ? foeNumbers(f, data) : undefined;
  if (!f || !fn) return;
  const foe = f.foe;
  const b = fn.monster.behavior;
  if (roll(ctx.rng, capDodge((b?.dodge ?? 0) + modSum(foe, "dodge")))) {
    ctx.emit({ type: "pet_miss", pet });
    return;
  }
  const p = playerNumbers(draft, data);
  const variance = ctx.rng.float(COMBAT.varianceMin, COMBAT.varianceMax);
  const factors = [b?.noQiDamageMult ?? 1, Math.max(0, 1 + modSum(foe, "damageTaken"))];
  const damage = hitDamage(baseDamage(p.atk, mult, fn.def), elementMult("none", fn.element), { variance, crit: false }, factors);
  hurt(draft, "foe", damage);
  ctx.emit({ type: "pet_hit", pet, damage, ...hpFields(draft, data, "foe") });
  if (foe.hp > 0 && effects.length > 0) applyEffects(draft, data, "player", effects, ctx, { landed: true, damage, source: "pet" });
  afterDamage(draft, data, ctx);
}

/**
 * The guarding beast takes its share of a blow of `damage` meant for the player,
 * and from its second ability sends part of that share back. Returns how much it took.
 */
function petBlock(draft: GameState, data: GameData, move: string | null, damage: number, ctx: StepContext): number {
  const f = live(draft);
  const fp = f?.pet;
  const pet = fp ? findPet(data, fp.id) : undefined;
  const ps = follower(draft);
  if (!f || !fp || !pet || !ps) return 0;
  fp.guard = false;
  const ability = abilityAt(pet, petLevel(ps.bond));
  // ON-03: a beast told to guard by a skill takes COMBAT.petGuardAbsorb unless it shields by nature
  const shield = ability.kind === "shield" ? ability : null;
  const share = shield ? shield.absorb : COMBAT.petGuardAbsorb;
  const absorbed = Math.min(damage, Math.max(COMBAT.minDamage, Math.round(damage * share)));
  const reflected = shield && shield.reflect > 0 ? Math.max(COMBAT.minDamage, Math.round(absorbed * shield.reflect)) : 0;
  hurt(draft, "foe", reflected);
  ctx.emit({ type: "pet_block", pet: pet.id, move, absorbed, reflected, ...hpFields(draft, data, "foe") });
  if (reflected > 0) afterDamage(draft, data, ctx);
  return absorbed;
}

// ---------------------------------------------------------------------------
// The round

/** Whether the player acts before the foe this round. */
export function playerActsFirst(state: GameState, data: GameData): boolean {
  const f = state.fight;
  if (!f) return true;
  const fn = foeNumbers(f, data);
  if (!fn) return true;
  // ON-03: a frozen side acts after the other (both frozen: as usual)
  const foeFrozen = hasStatus(f.foe, "frost");
  const playerFrozen = hasStatus(f.player, "frost");
  if (foeFrozen !== playerFrozen) return foeFrozen;
  const releasing = f.foe.charge !== null && f.foe.charge.wait <= 1 && !hasStatus(f.foe, "stun");
  return releasing || playerNumbers(state, data).spd >= fn.spd;
}

/** The chance a run attempt succeeds now. 0 when the opponent cannot be run from. */
export function runChanceNow(state: GameState, data: GameData): number {
  const f = state.fight;
  const fn = f ? foeNumbers(f, data) : undefined;
  if (!fn) return 0;
  if (COMBAT.noRunTiers.includes(fn.monster.tier)) return 0;
  return runChance(playerNumbers(state, data).spd, fn.spd);
}

/**
 * Plays one round with the player's command (null: the player is stunned and
 * has no say), then any rounds the player is stunned for.
 */
export function playRound(draft: GameState, data: GameData, cmd: FightCommand | null, ctx: StepContext): void {
  playOneRound(draft, data, cmd, ctx);
  // Each pass is a real round; the bound only guards against data that stuns every single round.
  for (let n = 0; draft.fight && hasStatus(draft.fight.player, "stun") && n < STREAK.roundLimit; n++) {
    playOneRound(draft, data, null, ctx);
  }
}

function playOneRound(draft: GameState, data: GameData, cmd: FightCommand | null, ctx: StepContext): void {
  const f = draft.fight;
  if (!f) return;
  ctx.emit({ type: "fight_round", round: f.round });
  const stunned = hasStatus(f.player, "stun");
  const rc: RoundCtx = {
    stance: !stunned && (cmd?.kind === "guard" || cmd?.kind === "dodge") ? cmd.kind : null,
  };

  if (cmd?.kind === "run" && !stunned) {
    const chance = runChanceNow(draft, data);
    const success = roll(ctx.rng, chance);
    ctx.emit(turnEvent("player", "run", null, null, false));
    ctx.emit({ type: "fight_run", success, chance });
    if (success) {
      abandonFight(draft, data, ctx);
      return;
    }
  }

  const foe = f.foe;
  const round = f.round;
  const order: Side[] = playerActsFirst(draft, data) ? ["player", "foe"] : ["foe", "player"];
  let petDone = false;
  for (const side of order) {
    if (!live(draft, foe)) break;
    if (side === "player") {
      playerAct(draft, data, cmd, ctx);
      petAct(draft, data, round, ctx);
      petDone = true;
    } else foeAct(draft, data, rc, ctx);
  }
  // The player's turn was cut off by a new opponent stepping in: the beast still acts this round.
  if (!petDone) petAct(draft, data, round, ctx);
  endRound(draft, data, rc, ctx);
}

/** Poison and burn of one side at the end of a round. */
function tick(draft: GameState, data: GameData, side: Side, ctx: StepContext): void {
  const f = draft.fight;
  if (!f) return;
  for (const s of [...sideOf(f, side).statuses]) {
    if (s.fresh || (s.status !== "poison" && s.status !== "burn")) continue;
    if (!live(draft) || (side === "foe" && draft.fight?.foe !== f.foe)) return;
    const max = side === "player" ? playerNumbers(draft, data).maxHp : foeMax(data, f.foe);
    const damage = s.status === "poison" ? s.perTurn : Math.max(COMBAT.minDamage, Math.round(max * COMBAT.burnFraction));
    hurt(draft, side, damage);
    ctx.emit({ type: "fight_tick", target: side, status: s.status, damage, ...hpFields(draft, data, side) });
    afterDamage(draft, data, ctx);
  }
}

function countDown(draft: GameState, side: Side, ctx: StepContext): void {
  const f = draft.fight;
  if (!f) return;
  const s = sideOf(f, side);
  const keep = [];
  for (const st of s.statuses) {
    if (st.status === "stun") keep.push(st);
    else if (st.fresh) keep.push({ ...st, fresh: false });
    else if (st.turns > 1) keep.push({ ...st, turns: st.turns - 1 });
    else ctx.emit({ type: "fight_status", target: side, status: st.status, turns: 0, change: "removed" });
  }
  s.statuses = keep;
  s.mods = s.mods.flatMap((m) => (m.fresh ? [{ ...m, fresh: false }] : m.turns > 1 ? [{ ...m, turns: m.turns - 1 }] : []));
}

function endRound(draft: GameState, data: GameData, rc: RoundCtx, ctx: StepContext): void {
  const start = draft.fight;
  if (!start) return;
  const foe = start.foe;
  tick(draft, data, "foe", ctx);
  let f = live(draft, foe);
  const monster = f ? findMonster(data, foe.id) : undefined;
  if (f && monster?.behavior?.regen) heal(draft, data, "foe", Math.round(monster.stats.hp * monster.behavior.regen), ctx);
  if (!live(draft)) return;
  tick(draft, data, "player", ctx);
  f = live(draft);
  if (!f) return;
  const qi = playerNumbers(draft, data).gear.qiPerTurn;
  if (qi > 0) changeFightQi(draft, data, qi, ctx);
  countDown(draft, "player", ctx);
  countDown(draft, "foe", ctx);
  // Re-arm hp triggers the foe has climbed back above.
  const m = findMonster(data, f.foe.id);
  m?.ultimates.forEach((u, i) => {
    const st = f.foe.ultimates[i];
    if (st && u.trigger.type === "hpBelow" && !u.trigger.once && !st.armed && f.foe.hp >= u.trigger.value * m.stats.hp) {
      st.armed = true;
    }
  });
  f.guarded = rc.stance === "guard";
  f.round += 1;
  if (f.roundLimit !== null && f.round > f.roundLimit) {
    timeUp(draft, data, ctx);
    return;
  }
  planFoe(draft, data, ctx);
}
