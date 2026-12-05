// Events (P3-01): choosing, and the three place actions that look for one.
// When events happen on their own (story, wayside) is events/happen.ts, run by
// step() after every action.
import type { GameData, GameEvent } from "../../schema";
import type { ActionOf } from "../action";
import { startFight } from "../combat/fight";
import { depthReason } from "../combat/hunting";
import { checkChance, choiceShown, costLacking } from "../events/choices";
import { applyEffects } from "../events/effects";
import { beginEvent, drawEvent, drawPool, findEvent, pendingEventOf, storyEvent } from "../events/happen";
import type { ActionHandler, StepContext } from "../handler";
import { findEggs } from "../pet";
import { changeCultivatedQi, changeHp, changeItem, passEventTime } from "../mutate";
import type { Reason, SeekAction } from "../results";
import { EVENTS, FOREST, INN, SLOTS_PER_ACTION, VILLAGE_SQUARE } from "../rules";
import type { GameState } from "../state";
import { fillWorld, worldWords } from "../world";

export const choose: ActionHandler<ActionOf<"choose">> = {
  at: null,
  slots: 0,
  check(state, data, { event, choice }): Reason | null {
    const ev = pendingEventOf(state, data);
    if (!ev) return { code: "no_event" };
    if (ev.id !== event) return { code: "wrong_event", event, pending: ev.id };
    const c = ev.choices[choice];
    if (!c) return { code: "unknown_choice", event, choice };
    // P3-08: a choice whose condition does not hold is not there for the player.
    if (!choiceShown(state, data, c)) return { code: "choice_hidden", event, choice };
    if ("cost" in c) {
      const lacking = costLacking(state, c.cost);
      if (lacking.length > 0) return { code: "cannot_pay", lacking };
    }
    return null;
  },
  apply(draft, data, { choice: index }, ctx) {
    const ev = pendingEventOf(draft, data);
    const pending = draft.pendingEvent;
    const c = ev?.choices[index];
    if (!ev || !pending || !c) return;

    let success: boolean | null = null;
    if ("cost" in c) {
      const { coins, items, qi, qiCost, hp, time } = c.cost;
      if (coins !== undefined) {
        draft.coins -= coins;
        ctx.emit({ type: "coins", delta: -coins, total: draft.coins });
      }
      for (const { item, qty } of items ?? []) changeItem(draft, item, -qty, ctx);
      if (qi !== undefined) changeCultivatedQi(draft, -qi, ctx);
      if (qiCost !== undefined) {
        draft.castingQi -= qiCost;
        ctx.emit({ type: "casting_qi", delta: -qiCost, total: draft.castingQi });
      }
      // P3-08. check() made sure 1 hp is left and the day has the slots.
      if (hp !== undefined) changeHp(draft, data, -hp, ctx);
      if (time !== undefined) passEventTime(draft, time, ctx);
    }
    if ("check" in c) {
      const chance = checkChance(draft, data, c.check);
      success = ctx.rng.int(0, 99) < chance;
      ctx.emit({ type: "event_check", event: ev.id, choice: index, stat: c.check.stat, chance, success });
    }
    const outcome = "check" in c ? (success ? c.onSuccess : c.onFail) : c.result;
    ctx.emit({ type: "event_outcome", event: ev.id, choice: index, success, text: fillWorld(outcome.text, worldWords(draft, data)) });

    draft.pendingEvent = null;
    const next = applyEffects(draft, data, outcome.effects, ctx);
    ctx.emit({ type: "event_ended", event: ev.id });
    const target = next.goto === null ? undefined : findEvent(data, next.goto);
    if (target) beginEvent(draft, target, "goto", pending.depth, ctx);
    else if (next.fight.length > 0) {
      startFight(draft, data, { opponents: next.fight, kind: "scripted", depth: pending.depth }, ctx);
    }
  },
};

/** Looks for an event at the current place and slot (before the slot is spent). */
function seek(draft: GameState, data: GameData, action: SeekAction, depth: number | null, ctx: StepContext): void {
  const story = storyEvent(draft, data, depth);
  const ev: GameEvent | undefined = story ?? drawEvent(drawPool(draft, data, depth), ctx);
  if (ev) {
    beginEvent(draft, ev, story ? "story" : "seek", depth, ctx);
    return;
  }
  ctx.emit({ type: "event_none", action });
  changeCultivatedQi(draft, EVENTS.consolationQi, ctx);
}

export const talk: ActionHandler<ActionOf<"talk">> = {
  at: VILLAGE_SQUARE,
  slots: SLOTS_PER_ACTION,
  check: () => null,
  apply: (draft, data, _action, ctx) => seek(draft, data, "talk", null, ctx),
};

export const rumors: ActionHandler<ActionOf<"rumors">> = {
  at: INN,
  slots: SLOTS_PER_ACTION,
  check: () => null,
  apply: (draft, data, _action, ctx) => seek(draft, data, "rumors", null, ctx),
};

export const explore: ActionHandler<ActionOf<"explore">> = {
  at: FOREST,
  slots: SLOTS_PER_ACTION,
  check: (state, data, { depth }) => depthReason(state, data, depth),
  apply(draft, data, { depth }, ctx) {
    seek(draft, data, "explore", depth, ctx);
    // ON-08: eggs of this city's ground turn up while exploring, event or not.
    findEggs(draft, data, ctx);
  },
};
