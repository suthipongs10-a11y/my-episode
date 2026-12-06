// ON-07a: relics. A relic adds no stats; worn in its own slot
// (equipment.relic) it awakens skills: each skill its `awakens` names is used
// in an awakened form, built here from the skill and the form's modifiers
// (src/schema/relic.ts). The fight (combat/fight.ts) and the duel's shadow
// (arena.ts duelFoe) both use the same transform, so a relic does the same
// thing whoever holds it. Nothing here knows a relic or a skill by id.
//
//   active   a relic of a sect awakens only for a disciple of that sect; one
//            who left keeps it, asleep. A relic of no sect awakens for anyone.
//   bound    the first time an awakened form is used in a fight, the relic is
//            bound to the character (state.relicsBound): it may no longer be
//            listed or deposited (market.ts, code relic_bound).
//   opening  a form with an opening modifier hits harder still the first
//            time an awakened skill is used in a fight (fight.relicOpened).
import type { CombatEffect, GameData, PlayerSkill, Relic, RelicForm, RelicModifier, RelicRules } from "../schema";
import { findItem } from "./derived";
import type { GameState } from "./state";
import { memberSectId } from "./world";

export const relicRulesOf = (data: GameData): RelicRules => data.world.empire.relic;

export function findRelic(data: GameData, id: string): Relic | undefined {
  const item = findItem(data, id);
  return item?.kind === "relic" ? item : undefined;
}

/** The relic worn, or undefined. */
export function wornRelic(state: GameState, data: GameData): Relic | undefined {
  const id = state.equipment.relic;
  return id === null ? undefined : findRelic(data, id);
}

/** Whether a relic awakens anything for a holder who is a disciple of `sect` (null: of none). */
export function relicAwakensFor(relic: Pick<Relic, "sect">, sect: string | null): boolean {
  return relic.sect === undefined || relic.sect === sect;
}

/** The sect the run is a disciple of, null for none. */
export function discipleOf(state: GameState, data: GameData): string | null {
  return state.sect.rank === "none" ? null : memberSectId(state, data);
}

/** Whether the worn relic, if any, awakens for this run. */
export function relicActive(state: GameState, data: GameData, relic: Relic): boolean {
  return relicAwakensFor(relic, discipleOf(state, data));
}

/** The form `relic` gives `skill`, or undefined when it does not awaken it. */
export function formOf(relic: Pick<Relic, "awakens">, skill: string): RelicForm | undefined {
  return relic.awakens.find((a) => a.skill === skill)?.form;
}

const modOf = <K extends RelicModifier["kind"]>(form: RelicForm, kind: K): Extract<RelicModifier, { kind: K }> | undefined =>
  form.mods.find((m): m is Extract<RelicModifier, { kind: K }> => m.kind === kind);

/** The opening modifier of a form: how much harder its first awakened use in a fight hits (0 for none). */
export const openingOf = (form: RelicForm): number => modOf(form, "opening")?.value ?? 0;

/** An effect lasting `extra` more turns, when it lasts some. */
function longer(e: CombatEffect, extra: number): CombatEffect {
  if ((e.kind === "mod" || e.kind === "status") && e.turns !== undefined) return { ...e, turns: e.turns + extra };
  return e;
}

/**
 * The awakened form of `skill`: the same skill with the form's modifiers
 * applied, its name from the form (or the rules' template). The opening is not
 * applied here (it depends on the fight); `opening` x it when given.
 */
export function awakenSkill(skill: PlayerSkill, form: RelicForm, rules: RelicRules, opening = false): PlayerSkill {
  let effects: CombatEffect[] = [...skill.effects];
  let mult = skill.mult;
  let qiCost = skill.qiCost;
  let interrupt = skill.interrupt;
  for (const m of form.mods) {
    switch (m.kind) {
      case "power":
        if (mult !== null) mult = mult * (1 + m.value);
        break;
      case "opening":
        if (opening && mult !== null) mult = mult * (1 + m.value);
        break;
      case "cost":
        qiCost = Math.max(0, Math.round(qiCost * (1 + m.value)));
        break;
      case "status": {
        const { kind: _kind, ...rest } = m;
        effects.push({ kind: "status", ...rest });
        break;
      }
      case "retarget":
        effects = effects.map((e, i) => (i === m.effect && "target" in e ? { ...e, target: m.to } : e));
        break;
      case "tempo":
        if (m.turns !== undefined) effects = effects.map((e) => longer(e, m.turns ?? 0));
        if (m.interrupt) interrupt = true;
        break;
    }
  }
  return {
    ...skill,
    name: form.name ?? rules.formName.replace("%skill%", skill.name),
    mult,
    qiCost,
    interrupt,
    effects,
  };
}

/** What a run's skill is right now: its awakened form when the worn relic is active and awakens it. */
export interface SkillNow {
  skill: PlayerSkill;
  /** The relic that awakened it, or null for the plain skill. */
  relic: Relic | null;
  /** The opening was applied (the first awakened use in this fight). */
  opened: boolean;
}

/**
 * The skill `skill` as the run uses it now. `opening`: the fight has not yet
 * had its awakened opening (the fight passes it; screens may leave it false).
 */
export function skillNow(state: GameState, data: GameData, skill: PlayerSkill, opening = false): SkillNow {
  const relic = wornRelic(state, data);
  const form = relic && relicActive(state, data, relic) ? formOf(relic, skill.id) : undefined;
  if (!relic || !form) return { skill, relic: null, opened: false };
  const opened = opening && openingOf(form) > 0 && skill.mult !== null;
  return { skill: awakenSkill(skill, form, relicRulesOf(data), opened), relic, opened };
}

/** Whether `relic` is bound to this run (awakened once). */
export const relicBound = (state: Pick<GameState, "relicsBound">, relic: string): boolean => state.relicsBound.includes(relic);

/** Binds `relic` to the run (a draft); true when it was not bound before. */
export function bindRelic(draft: GameState, relic: string): boolean {
  if (relicBound(draft, relic)) return false;
  draft.relicsBound = [...draft.relicsBound, relic].sort();
  return true;
}
