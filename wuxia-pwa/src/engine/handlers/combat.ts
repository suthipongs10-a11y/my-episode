// Hunting, fighting, the loadout and the bestiary. The rules themselves live
// in src/engine/combat/; these handlers only wire them to step().
import type { GameData } from "../../schema";
import type { ActionOf, FightCommand } from "../action";
import { autoCommand } from "../combat/auto";
import { abandonFight, type FightSetup, playRound, startFight } from "../combat/fight";
import {
  challengeReason,
  commandReason,
  depthWhereMet,
  huntPool,
  huntReason,
  newsPrice,
  newsReason,
  setBeltReason,
  setSkillReason,
  streakReason,
} from "../combat/hunting";
import { findMonster, fightsAgainst, knowledgeLevel } from "../combat/knowledge";
import { fightView } from "../combat/views";
import { countItem } from "../derived";
import type { ActionHandler, StepContext } from "../handler";
import { changeCoins, changeItem } from "../mutate";
import type { FightOutcome } from "../results";
import { FOREST, HUNTER_NOTES, INN, KNOWLEDGE, SLOTS_PER_ACTION, STREAK } from "../rules";
import type { GameState } from "../state";

/** Hunt: a random normal monster of the depth that roams at this time, each as likely. */
export const hunt: ActionHandler<ActionOf<"hunt">> = {
  at: FOREST,
  slots: SLOTS_PER_ACTION,
  check: (state, data, { depth }) => huntReason(state, data, depth),
  apply(draft, data, { depth }, ctx) {
    const monster = ctx.rng.pick(huntPool(draft, data, depth), () => 1);
    if (monster) startFight(draft, data, { opponents: [monster.id], kind: "hunt", depth }, ctx);
  },
};

export const challenge: ActionHandler<ActionOf<"challenge">> = {
  at: FOREST,
  slots: SLOTS_PER_ACTION,
  check: (state, data, { monster }) => challengeReason(state, data, monster),
  apply(draft, data, { monster: id }, ctx) {
    const m = findMonster(data, id);
    if (m) startFight(draft, data, { opponents: [id], kind: "challenge", depth: depthWhereMet(draft, data, m) }, ctx);
  },
};

/**
 * One fight of a streak, played out with the fixed chooser exactly as a
 * player would through `fight` actions (a refused command becomes attack).
 * A fight still on after STREAK.roundLimit rounds ends as if the player ran.
 */
export function autoPlay(draft: GameState, data: GameData, setup: FightSetup, ctx: StepContext): FightOutcome {
  let outcome: FightOutcome = "fled";
  const watch: StepContext = {
    rng: ctx.rng,
    emit: (e) => {
      if (e.type === "fight_ended") outcome = e.outcome;
      ctx.emit(e);
    },
  };
  startFight(draft, data, setup, watch);
  for (let round = 0; draft.fight && round < STREAK.roundLimit; round++) {
    const view = fightView(draft, data);
    if (!view) break;
    let cmd: FightCommand = autoCommand(view, data);
    if (commandReason(draft, data, cmd) !== null) cmd = { kind: "attack" };
    playRound(draft, data, cmd, watch);
  }
  if (draft.fight) abandonFight(draft, data, watch);
  return outcome;
}

/** STREAK.fightsMin to fightsMax fights in a row against one beaten normal monster, in one slot. */
export const huntStreak: ActionHandler<ActionOf<"hunt_streak">> = {
  at: FOREST,
  slots: SLOTS_PER_ACTION,
  check: (state, data, { monster }) => streakReason(state, data, monster),
  apply(draft, data, { monster: id }, ctx) {
    const m = findMonster(data, id);
    if (!m) return;
    const depth = depthWhereMet(draft, data, m);
    const hpBefore = draft.hp;
    const planned = ctx.rng.int(STREAK.fightsMin, STREAK.fightsMax);
    let fought = 0;
    let won = 0;
    let lost = false;
    for (let i = 0; i < planned && !lost; i++) {
      const outcome = autoPlay(draft, data, { opponents: [id], kind: "streak", depth }, ctx);
      fought += 1;
      if (outcome === "won") won += 1;
      lost = outcome === "lost";
    }
    ctx.emit({
      type: "streak_summary",
      monster: id,
      planned,
      fought,
      won,
      hpLost: Math.max(0, hpBefore - draft.hp),
      lost,
    });
  },
};

export const fight: ActionHandler<ActionOf<"fight">> = {
  at: null,
  slots: 0,
  check: (state, data, { command }) => commandReason(state, data, command),
  apply(draft, data, { command }, ctx) {
    playRound(draft, data, command, ctx);
  },
};

// ---------------------------------------------------------------------------
// Loadout and belt: anywhere, free, outside a fight (step() refuses every
// other action while one is on).

/** Puts `id` in `slot` of `list`, taking it out of any other slot. */
function place(list: (string | null)[], slot: number, id: string | null): (string | null)[] {
  return list.map((x, i) => (i === slot ? id : x === id ? null : x));
}

export const setSkill: ActionHandler<ActionOf<"set_skill">> = {
  at: null,
  slots: 0,
  check: (state, data, { skill }) => setSkillReason(state, data, skill),
  apply(draft, _data, { slot, skill }, ctx) {
    draft.loadout = place(draft.loadout, slot, skill);
    ctx.emit({ type: "loadout_set", slot, skill });
  },
};

export const setBelt: ActionHandler<ActionOf<"set_belt">> = {
  at: null,
  slots: 0,
  check: (state, data, { item }) => setBeltReason(state, data, item),
  apply(draft, _data, { slot, item }, ctx) {
    draft.belt = place(draft.belt, slot, item);
    ctx.emit({ type: "belt_set", slot, item });
  },
};

// ---------------------------------------------------------------------------
// Knowledge

export function setKnowledge(draft: GameState, data: GameData, id: string, level: number, ctx: StepContext): void {
  const before = knowledgeLevel(draft, data, id) ?? 0;
  draft.knowledge[id] = Math.max(level, Object.hasOwn(draft.knowledge, id) ? (draft.knowledge[id] ?? 0) : 0);
  const after = knowledgeLevel(draft, data, id) ?? 0;
  for (let l = before + 1; l <= after; l++) ctx.emit({ type: "knowledge", monster: id, level: l });
}

export const buyNews: ActionHandler<ActionOf<"buy_news">> = {
  at: INN,
  slots: 0,
  check: (state, data, { monster, level }) => newsReason(state, data, monster, level),
  apply(draft, data, { monster: id, level }, ctx) {
    const m = findMonster(data, id);
    if (!m) return;
    changeCoins(draft, -newsPrice(m, level), ctx);
    setKnowledge(draft, data, id, level, ctx);
  },
};

export const useHunterNotes: ActionHandler<ActionOf<"use_hunter_notes">> = {
  at: null,
  slots: 0,
  check(state, data, { monster: id }) {
    if (!findMonster(data, id)) return { code: "unknown_monster", monster: id };
    if (fightsAgainst(state, id) === 0) return { code: "not_met", monster: id };
    const level = knowledgeLevel(state, data, id) ?? 0;
    if (level >= KNOWLEDGE.max) return { code: "already_known", monster: id, level };
    const have = countItem(state, HUNTER_NOTES);
    return have === 0 ? { code: "not_enough_items", item: HUNTER_NOTES, need: 1, have } : null;
  },
  apply(draft, data, { monster: id }, ctx) {
    changeItem(draft, HUNTER_NOTES, -1, ctx);
    setKnowledge(draft, data, id, KNOWLEDGE.max, ctx);
  },
};
