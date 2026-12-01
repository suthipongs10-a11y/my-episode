// The tester's actions: set up a state to check a phase by hand (more coins, a
// higher realm, an item, the next day). They go through step() like every
// other action, so they are logged and a replay reproduces them, and each one
// writes TESTER_FLAG into the state so the game is marked for good.
//
// Anywhere, free, even after the night slot. Nothing here is reachable from the
// game's own screens; the UI offers them only behind ?dev=1.
import type { GameData } from "../../schema";
import type { ActionOf } from "../action";
import { foundationRealm } from "../breakthrough";
import { startFight } from "../combat/fight";
import { findMonster } from "../combat/knowledge";
import { findPlayerSkill } from "../combat/numbers";
import { bagCapacity, bagUsed, combatStats, countItem, findItem, findQuality, findRealm } from "../derived";
import type { ActionHandler, StepContext } from "../handler";
import { changeCoins, changeItem } from "../mutate";
import { beginEvent, findEvent } from "../events/happen";
import { setRelation } from "../relations";
import { CHAPTER, TESTER_FLAG } from "../rules";
import type { GameState } from "../state";
import { sleep } from "./home";

/** Whether this game ever used a tester action. */
export function usedTester(state: GameState): boolean {
  return state.flags.includes(TESTER_FLAG);
}

/**
 * Keeps the foundation in line with the realm after the tester moved it
 * (P3-02): at or above the first realm with qualities a game has a foundation
 * (its first quality when it had none) and the chapter-end flag; below it, it
 * has neither.
 */
function fitFoundation(draft: GameState, data: GameData, ctx: StepContext): void {
  const found = foundationRealm(data);
  const first = found?.qualities?.[0];
  if (!found || !first) return;
  if (draft.realm >= found.order) {
    if (draft.foundation === null) {
      draft.foundation = first.id;
      ctx.emit({ type: "foundation_set", quality: first.id, statBonus: first.statBonus });
    }
    if (!draft.flags.includes(CHAPTER.endFlag)) {
      draft.flags = [...draft.flags, CHAPTER.endFlag].sort();
      ctx.emit({ type: "flag", flag: CHAPTER.endFlag, set: true });
    }
  } else {
    draft.foundation = null;
    if (draft.flags.includes(CHAPTER.endFlag)) {
      draft.flags = draft.flags.filter((f) => f !== CHAPTER.endFlag);
      ctx.emit({ type: "flag", flag: CHAPTER.endFlag, set: false });
    }
  }
}

/** Flags stay sorted and unique (the state schema requires it). */
function markTester(draft: GameState): void {
  if (draft.flags.includes(TESTER_FLAG)) return;
  draft.flags = [...draft.flags, TESTER_FLAG].sort();
}

export const testerAddCoins: ActionHandler<ActionOf<"tester_add_coins">> = {
  at: null,
  slots: 0,
  check: () => null,
  apply(draft, _data, { amount }, ctx) {
    markTester(draft);
    changeCoins(draft, amount, ctx);
  },
};

export const testerSetRealm: ActionHandler<ActionOf<"tester_set_realm">> = {
  at: null,
  slots: 0,
  check(_state, data, { realm }) {
    if (!findRealm(data, realm)) return { code: "invalid_action", detail: `realm: no realm ${realm}` };
    return null;
  },
  apply(draft, data, { realm }, ctx) {
    markTester(draft);
    draft.realm = realm;
    fitFoundation(draft, data, ctx);
    // A count of failures belongs to the breakthrough out of the old realm.
    draft.breakthroughFails = 0;
    const max = combatStats(draft, data);
    draft.hp = max.maxHp;
    draft.castingQi = max.maxCastingQi;
    ctx.emit({ type: "restored", hp: draft.hp, castingQi: draft.castingQi });
  },
};

export const testerGiveItem: ActionHandler<ActionOf<"tester_give_item">> = {
  at: null,
  slots: 0,
  check(state, data, { item: id }) {
    if (!findItem(data, id)) return { code: "unknown_item", item: id };
    const capacity = bagCapacity(state, data);
    if (countItem(state, id) === 0 && bagUsed(state) >= capacity) return { code: "bag_full", capacity };
    return null;
  },
  apply(draft, _data, { item: id, qty }, ctx) {
    markTester(draft);
    changeItem(draft, id, qty, ctx);
  },
};

/** The same day change as sleeping (the sleep handler's own apply), without needing to be at home. */
export const testerNextDay: ActionHandler<ActionOf<"tester_next_day">> = {
  at: null,
  slots: 0,
  check: () => null,
  apply(draft, data, _action, ctx) {
    markTester(draft);
    sleep.apply(draft, data, { type: "sleep" }, ctx);
  },
};

/** Teaches a player skill (events teach them from phase 3). It still has to be set in a slot to be used. */
export const testerLearnSkill: ActionHandler<ActionOf<"tester_learn_skill">> = {
  at: null,
  slots: 0,
  check(state, data, { skill }) {
    if (!findPlayerSkill(data, skill)) return { code: "unknown_skill", skill };
    if (state.skills.includes(skill)) return { code: "skill_already_learned", skill };
    return null;
  },
  apply(draft, _data, { skill }, ctx) {
    markTester(draft);
    draft.skills = [...draft.skills, skill];
    ctx.emit({ type: "skill_learned", skill });
  },
};

/**
 * Starts a fight against any opponent by id, its pack included, as a scripted
 * fight (P2-02): the owner tries bosses and human opponents before the phase
 * that opens them. Anywhere, free; habitats, time of day and respawn do not
 * apply. step() already refuses it while a fight is on.
 */
export const testerStartFight: ActionHandler<ActionOf<"tester_start_fight">> = {
  at: null,
  slots: 0,
  check(_state, data, { monster }) {
    return findMonster(data, monster) ? null : { code: "unknown_monster", monster };
  },
  apply(draft, data, { monster }, ctx) {
    markTester(draft);
    startFight(draft, data, { opponents: [monster], kind: "scripted", depth: null }, ctx);
  },
};

/**
 * Makes an event wait for a choice now, ignoring its place, time, conditions
 * and the 10-day rule; it is recorded as having happened today. step() refuses
 * it while a fight is on or another event waits.
 */
export const testerTriggerEvent: ActionHandler<ActionOf<"tester_trigger_event">> = {
  at: null,
  slots: 0,
  check(_state, data, { event }) {
    return findEvent(data, event) ? null : { code: "unknown_event", event };
  },
  apply(draft, data, { event }, ctx) {
    markTester(draft);
    const ev = findEvent(data, event);
    if (ev) beginEvent(draft, ev, "tester", ev.when.depth ?? null, ctx);
  },
};

export const testerSetFlag: ActionHandler<ActionOf<"tester_set_flag">> = {
  at: null,
  slots: 0,
  check: () => null,
  apply(draft, _data, { flag }, ctx) {
    markTester(draft);
    if (!draft.flags.includes(flag)) draft.flags = [...draft.flags, flag].sort();
    ctx.emit({ type: "flag", flag, set: true });
  },
};

export const testerClearFlag: ActionHandler<ActionOf<"tester_clear_flag">> = {
  at: null,
  slots: 0,
  check(_state, _data, { flag }) {
    return flag === TESTER_FLAG ? { code: "invalid_action", detail: "flag: the tester's mark cannot be cleared" } : null;
  },
  apply(draft, _data, { flag }, ctx) {
    markTester(draft);
    draft.flags = draft.flags.filter((f) => f !== flag);
    ctx.emit({ type: "flag", flag, set: false });
  },
};

export const testerSetRelation: ActionHandler<ActionOf<"tester_set_relation">> = {
  at: null,
  slots: 0,
  check(_state, data, { npc }) {
    return data.npcs.some((n) => n.id === npc) ? null : { code: "unknown_npc", npc };
  },
  apply(draft, _data, { npc, value }, ctx) {
    markTester(draft);
    setRelation(draft, npc, value, ctx);
  },
};

export const testerSetBreakthroughFails: ActionHandler<ActionOf<"tester_set_breakthrough_fails">> = {
  at: null,
  slots: 0,
  check: () => null,
  apply(draft, _data, { count }) {
    markTester(draft);
    draft.breakthroughFails = count;
  },
};

/**
 * Sets the foundation quality, hp and casting qi refilled to the new maximums.
 * A quality while below the foundation realm is allowed on purpose: it lets a
 * tester compare fights at any realm.
 */
export const testerSetFoundation: ActionHandler<ActionOf<"tester_set_foundation">> = {
  at: null,
  slots: 0,
  check(_state, data, { quality }) {
    if (quality !== null && !findQuality(data, quality)) {
      return { code: "invalid_action", detail: `quality: no foundation quality "${quality}"` };
    }
    return null;
  },
  apply(draft, data, { quality }, ctx) {
    markTester(draft);
    draft.foundation = quality;
    const q = quality === null ? undefined : findQuality(data, quality);
    if (q) ctx.emit({ type: "foundation_set", quality: q.id, statBonus: q.statBonus });
    const max = combatStats(draft, data);
    draft.hp = max.maxHp;
    draft.castingQi = max.maxCastingQi;
    ctx.emit({ type: "restored", hp: draft.hp, castingQi: draft.castingQi });
  },
};
