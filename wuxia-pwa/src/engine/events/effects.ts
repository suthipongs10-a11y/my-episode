// The 18 effects of an event outcome, run in data order on the draft. Each
// reports itself as a step event. None throws, none drives a value outside
// what the state allows:
//   relation  stays within RELATION.min..max (P3-02)
//   take      takes what there is (never a worn piece), never below 0
//   coins/qi  never below 0; virtue stays within VIRTUE_MIN..MAX; fame may go negative
//   give      a full bag leaves the item behind (loot_lost), as fight drops do
//   knowledge raises, never lowers
//   hp        stays within 1..max hp (P3-08): no one dies outside a fight
//   time      moves the slot on, stopping at the end of the day; never a new
//             day, never a wayside event (P3-08)
//   unlock    of something already unlocked does nothing; a pet joins the
//             stable, or waits for a place when it is full (ON-08)
//   petBond   bond points of the follower, within its range; nothing
//             without one (P4-03, ON-08)
//   fight     every `fight` of the outcome is one fight, started by the caller
//             after everything else (the schema puts fight and goto last)
//   goto      the next event, also started by the caller
import { slotLearnedSkill } from "../learn";
import type { EventEffect, GameData } from "../../schema";
import { findPlayerSkill } from "../combat/numbers";
import { findMonster } from "../combat/knowledge";
import { bagCapacity, bagUsed, combatStats, countItem, findItem, findLocation } from "../derived";
import type { StepContext } from "../handler";
import { setKnowledge } from "../handlers/combat";
import { changeHp, changeItem, passEventTime } from "../mutate";
import { addLegacyRecipe } from "../legacy";
import { eventBond, gainPet } from "../pet";
import { relationValue, setRelation } from "../relations";
import { TESTER_FLAG, VIRTUE_MAX, VIRTUE_MIN } from "../rules";
import type { GameState } from "../state";
import { addDayStatus } from "./statuses";
import { spareItems } from "./choices";
import { findEvent } from "./happen";

/** What the outcome hands on once its other effects are done. */
export interface Continuation {
  /** Opponents of one fight, in order; empty for none. */
  fight: string[];
  /** The event to go straight on to, or null. */
  goto: string | null;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function setFlag(draft: GameState, flag: string, on: boolean, ctx: StepContext): void {
  // The tester's mark is for good: no event takes it off.
  if (flag === TESTER_FLAG && !on) return;
  const rest = draft.flags.filter((f) => f !== flag);
  draft.flags = on ? [...rest, flag].sort() : rest;
  ctx.emit({ type: "flag", flag, set: on });
}

/** Keeps hp and casting qi within their maximums after a core stat went down. */
function fitBars(draft: GameState, data: GameData): void {
  const max = combatStats(draft, data);
  draft.hp = Math.min(draft.hp, max.maxHp);
  draft.castingQi = Math.min(draft.castingQi, max.maxCastingQi);
}

function addUnique(list: string[], id: string): boolean {
  if (list.includes(id)) return false;
  list.push(id);
  return true;
}

function applyEffect(draft: GameState, data: GameData, effect: EventEffect, next: Continuation, ctx: StepContext): void {
  if ("give" in effect) {
    if (!findItem(data, effect.give)) return;
    if (countItem(draft, effect.give) === 0 && bagUsed(draft) >= bagCapacity(draft, data)) {
      ctx.emit({ type: "loot_lost", item: effect.give, qty: effect.qty });
    } else changeItem(draft, effect.give, effect.qty, ctx);
  } else if ("take" in effect) {
    const n = Math.min(effect.qty, spareItems(draft, effect.take));
    if (n > 0) changeItem(draft, effect.take, -n, ctx);
  } else if ("virtue" in effect) {
    const total = clamp(draft.virtue + effect.virtue, VIRTUE_MIN, VIRTUE_MAX);
    const delta = total - draft.virtue;
    draft.virtue = total;
    ctx.emit({ type: "virtue", delta, total });
  } else if ("coins" in effect) {
    const delta = Math.max(-draft.coins, effect.coins);
    if (delta === 0) return;
    draft.coins += delta;
    ctx.emit({ type: "coins", delta, total: draft.coins });
  } else if ("qi" in effect) {
    const delta = Math.max(-draft.cultivatedQi, effect.qi);
    if (delta === 0) return;
    draft.cultivatedQi += delta;
    ctx.emit({ type: "cultivated_qi", delta, total: draft.cultivatedQi });
  } else if ("stat" in effect) {
    const before = draft.stats[effect.stat];
    const total = Math.max(0, before + effect.delta);
    draft.stats[effect.stat] = total;
    fitBars(draft, data);
    ctx.emit({ type: "stat", stat: effect.stat, delta: total - before, total });
  } else if ("fame" in effect) {
    draft.fame += effect.fame;
    ctx.emit({ type: "fame", delta: effect.fame, total: draft.fame });
  } else if ("relation" in effect) {
    setRelation(draft, effect.relation, relationValue(draft, effect.relation) + effect.delta, ctx);
  } else if ("setFlag" in effect) {
    setFlag(draft, effect.setFlag, true, ctx);
  } else if ("clearFlag" in effect) {
    setFlag(draft, effect.clearFlag, false, ctx);
  } else if ("unlock" in effect) {
    const id = effect.id;
    switch (effect.unlock) {
      case "skill":
        if (findPlayerSkill(data, id) && !draft.skills.includes(id)) {
          draft.skills = [...draft.skills, id];
          ctx.emit({ type: "skill_learned", skill: id });
          const slotted = slotLearnedSkill(draft, id);
          if (slotted !== null) ctx.emit({ type: "loadout_set", slot: slotted, skill: id });
        }
        return;
      case "recipe":
        if (data.recipes.some((r) => r.id === id) && addLegacyRecipe(draft.legacy, id)) {
          ctx.emit({ type: "unlocked", kind: "recipe", id });
        }
        return;
      case "location":
        if (findLocation(data, id) && addUnique(draft.unlocked.locations, id)) {
          ctx.emit({ type: "unlocked", kind: "location", id });
        }
        return;
      case "pet":
        // ON-08: into the stable, or waiting for a place.
        gainPet(draft, data, id, ctx);
        return;
    }
  } else if ("knowledge" in effect) {
    if (findMonster(data, effect.knowledge)) setKnowledge(draft, data, effect.knowledge, effect.level, ctx);
  } else if ("status" in effect) {
    addDayStatus(draft, data, effect.status, effect.days, ctx);
  } else if ("hp" in effect) {
    changeHp(draft, data, effect.hp, ctx);
  } else if ("time" in effect) {
    passEventTime(draft, effect.time, ctx);
  } else if ("petBond" in effect) {
    eventBond(draft, data, effect.petBond, ctx);
  } else if ("fight" in effect) {
    if (findMonster(data, effect.fight)) for (let i = 0; i < effect.count; i++) next.fight.push(effect.fight);
  } else if ("goto" in effect) {
    if (findEvent(data, effect.goto)) next.goto = effect.goto;
  }
}

/** Runs `effects` in order; returns the fight or the event that comes next. */
export function applyEffects(draft: GameState, data: GameData, effects: readonly EventEffect[], ctx: StepContext): Continuation {
  const next: Continuation = { fight: [], goto: null };
  for (const effect of effects) applyEffect(draft, data, effect, next, ctx);
  return next;
}
