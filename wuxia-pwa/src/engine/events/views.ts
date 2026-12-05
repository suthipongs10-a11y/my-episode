// What the event screen draws (P3-01). The view carries everything needed to
// draw the waiting event and its choices, and nothing of what a choice leads
// to: no outcome text, no effect, so the player cannot see a result before
// choosing.
import type { EventTemplate, GameData, LocationDepth } from "../../schema";
import { findLocation } from "../derived";
import type { CheckStat, Verdict } from "../results";
import { FOREST } from "../rules";
import type { EventVia, GameState } from "../state";
import { canDo } from "../step";
import { checkChance, checkValue, choiceShown } from "./choices";
import { pendingEventOf } from "./happen";
import { findNpc, relationInfo } from "../relations";
import { fillWorld, worldWords } from "../world";

/** One part of what a cost choice takes. */
export type CostPart =
  | { kind: "coins"; amount: number }
  /** Cultivated qi. */
  | { kind: "qi"; amount: number }
  /** Casting qi. */
  | { kind: "qiCost"; amount: number }
  | { kind: "item"; item: string; qty: number }
  /** P3-08: current hp (at least 1 is always left). */
  | { kind: "hp"; amount: number }
  /** P3-08: time slots of today. */
  | { kind: "time"; amount: number };

export interface EventChoiceView {
  /** Pass as `choice` of the choose action. */
  index: number;
  kind: "check" | "cost" | "result";
  label: string;
  /**
   * P3-08: the choice has a `requires` and it holds now, so the screen can
   * mark it as a way only this player has. false for an ordinary choice.
   */
  special: boolean;
  /** kind cost: what it takes, in this order: coins, items, cultivated qi, casting qi, hp, time. [] otherwise. */
  cost: CostPart[];
  /** kind check: the stat, its value now, and the success chance in percent (the one rolled). null otherwise. */
  check: { stat: CheckStat; value: number; chance: number } | null;
  /** Whether it can be chosen now: canDo() of the very action the button sends (cannot_pay when it cannot be paid). */
  verdict: Verdict;
}

export interface EventView {
  id: string;
  template: EventTemplate;
  title: string;
  text: string;
  /** Image path, null for none. */
  art: string | null;
  via: EventVia;
  /**
   * P3-02: the character met in this event, for a portrait: name and art from
   * npcs.json, the relationship from the state. null when the event names none
   * (or names one the data does not have).
   */
  npc: EventNpc | null;
  /**
   * The choices shown, in data order. P3-08: a choice whose `requires` does not
   * hold is left out entirely (nothing of it is here, not even a count), and
   * `index` keeps its place in the file, so indexes may skip a number.
   */
  choices: EventChoiceView[];
}

export interface EventNpc {
  id: string;
  name: string;
  art: string;
  relation: { value: number; level: number };
}

function npcOf(state: GameState, data: GameData, id: string | undefined): EventNpc | null {
  const npc = id === undefined ? undefined : findNpc(data, id);
  if (!npc) return null;
  const { value, level } = relationInfo(state, npc.id);
  return { id: npc.id, name: npc.name, art: npc.art, relation: { value, level } };
}

/**
 * The event waiting for a choice, ready to draw; null when none waits.
 * ON-02: its title, text and labels have the world's placeholders filled in
 * for this player (world.ts fillWorld).
 */
export function eventView(state: GameState, data: GameData): EventView | null {
  const ev = pendingEventOf(state, data);
  if (!ev || !state.pendingEvent) return null;
  const words = worldWords(state, data);
  const fill = (text: string) => fillWorld(text, words);
  return {
    id: ev.id,
    template: ev.template,
    title: fill(ev.title),
    text: fill(ev.text),
    art: ev.art ?? null,
    via: state.pendingEvent.via,
    npc: npcOf(state, data, ev.npc),
    choices: ev.choices.flatMap((c, index): EventChoiceView[] => {
      if (!choiceShown(state, data, c)) return [];
      const verdict = canDo(state, data, { type: "choose", event: ev.id, choice: index });
      const special = c.requires !== undefined;
      if ("check" in c) {
        return [
          {
            index,
            kind: "check",
            label: fill(c.label),
            special,
            cost: [],
            check: { stat: c.check.stat, value: checkValue(state, data, c.check.stat), chance: checkChance(state, data, c.check) },
            verdict,
          },
        ];
      }
      if ("cost" in c) {
        const cost: CostPart[] = [];
        if (c.cost.coins !== undefined) cost.push({ kind: "coins", amount: c.cost.coins });
        for (const { item, qty } of c.cost.items ?? []) cost.push({ kind: "item", item, qty });
        if (c.cost.qi !== undefined) cost.push({ kind: "qi", amount: c.cost.qi });
        if (c.cost.qiCost !== undefined) cost.push({ kind: "qiCost", amount: c.cost.qiCost });
        if (c.cost.hp !== undefined) cost.push({ kind: "hp", amount: c.cost.hp });
        if (c.cost.time !== undefined) cost.push({ kind: "time", amount: c.cost.time });
        return [{ index, kind: "cost", label: fill(c.label), special, cost, check: null, verdict }];
      }
      return [{ index, kind: "result", label: fill(c.label), special, cost: [], check: null, verdict }];
    }),
  };
}

export interface ExploreDepth {
  depth: number;
  name: string;
  /** canDo() of explore at this depth. */
  verdict: Verdict;
}

/** The forest depths for the explore button, each with whether it can be explored now. */
export function exploreView(state: GameState, data: GameData): ExploreDepth[] {
  const depths: LocationDepth[] = findLocation(data, FOREST)?.depths ?? [];
  return depths.map((d) => ({ depth: d.depth, name: d.name, verdict: canDo(state, data, { type: "explore", depth: d.depth }) }));
}
