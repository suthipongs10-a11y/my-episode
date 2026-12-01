// Playing fights without a screen: the fixed command chooser that hunt
// streaks use, and the entry points a script (the simulator of P2-02, tests)
// uses to start a fight against any opponent by id and drive it.
//
// A chooser sees exactly what a screen sees (fightView, filtered by knowledge)
// and returns a command. Every command still goes through the same rules, so a
// scripted fight and a played one cannot differ.
import type { GameData } from "../../schema";
import type { FightCommand } from "../action";
import type { StepContext } from "../handler";
import type { Reason, StepEvent } from "../results";
import { createRng } from "../rng";
import { COMBAT, STREAK } from "../rules";
import type { GameState } from "../state";
import { step } from "../step";
import { type FightSetup, startFight } from "./fight";
import { findMonster } from "./knowledge";
import type { FightView } from "./views";
import { fightView } from "./views";

/** Picks the player's next command from what the fight screen would show. */
export type CommandChooser = (view: FightView, data: GameData) => FightCommand;

/**
 * The fixed chooser of hunt streaks, deterministic:
 *   1. a move being gathered that can be interrupted: the strongest usable interrupt skill
 *   2. a move about to land that cannot be stopped: guard
 *   3. hp below STREAK.healBelow of max: the first usable belt pill that heals
 *   4. the usable damaging skill with the highest multiplier (ties: the first slot)
 *      when it beats the attack command's x1.0
 *   5. otherwise attack
 */
export const autoCommand: CommandChooser = (view) => {
  const usable = view.skills.filter((c) => c.skill !== null && c.verdict.ok);
  const byMult = (cards: typeof usable) =>
    cards.reduce<(typeof usable)[number] | null>(
      (best, c) => ((c.skill?.mult ?? 0) > (best?.skill?.mult ?? 0) ? c : best),
      null,
    );
  const charge = view.foe.charging;
  if (charge?.interruptible) {
    const best = byMult(usable.filter((c) => c.interrupts && c.skill?.mult !== null));
    if (best?.skill) return { kind: "skill", skill: best.skill.id };
  }
  if (charge?.landsNext) return { kind: "guard" };
  if (view.player.hp < STREAK.healBelow * view.player.maxHp) {
    const pill = view.belt.find((b) => b.verdict.ok && b.item?.kind === "pill" && b.item.effect.type === "healHp");
    if (pill?.item) return { kind: "item", item: pill.item.id };
  }
  const best = byMult(usable.filter((c) => c.skill?.mult !== null && c.skill?.mult !== undefined));
  if (best?.skill && (best.skill.mult ?? 0) > COMBAT.attackMult) return { kind: "skill", skill: best.skill.id };
  return { kind: "attack" };
};

export type BeginResult =
  | { ok: true; state: GameState; events: StepEvent[] }
  | { ok: false; state: GameState; reason: Reason };

/**
 * Starts a fight against any opponents by id, scripted ones included, outside
 * the action log: for events of later phases and for the simulator. The state
 * is set up by the caller (realm, stats, equipment, bag, skills, loadout,
 * belt; see the delivery report of P2-01). Randomness comes from state.rng
 * exactly as step() would use it, so the same state gives the same fight.
 */
export function beginFight(state: GameState, data: GameData, setup: FightSetup): BeginResult {
  if (state.fight) return { ok: false, state, reason: { code: "in_fight" } };
  const missing = setup.opponents.find((id) => !findMonster(data, id));
  if (missing !== undefined || setup.opponents.length === 0) {
    return { ok: false, state, reason: { code: "unknown_monster", monster: missing ?? "" } };
  }
  const draft = structuredClone(state);
  const events: StepEvent[] = [];
  const rng = createRng(draft.rng);
  const ctx: StepContext = { rng, emit: (e) => events.push(e) };
  startFight(draft, data, setup, ctx);
  draft.rng = rng.state;
  return { ok: true, state: draft, events };
}

export interface RunResult {
  state: GameState;
  events: StepEvent[];
  /** Fight actions taken. */
  commands: number;
  /** false when maxCommands ran out with the fight still on. */
  finished: boolean;
}

/**
 * Drives the current fight with `choose` through step() until it ends (or
 * `maxCommands` commands). A command the rules refuse is replaced by attack.
 * Every command is logged in state.log like a played one.
 */
export function runFight(
  state: GameState,
  data: GameData,
  choose: CommandChooser = autoCommand,
  maxCommands: number = STREAK.roundLimit,
): RunResult {
  let s = state;
  const events: StepEvent[] = [];
  let commands = 0;
  while (s.fight && commands < maxCommands) {
    const view = fightView(s, data);
    if (!view) break;
    let r = step(s, data, { type: "fight", command: choose(view, data) });
    if (!r.ok) r = step(s, data, { type: "fight", command: { kind: "attack" } });
    if (!r.ok) break;
    s = r.state;
    events.push(...r.events);
    commands += 1;
  }
  return { state: s, events, commands, finished: s.fight === null };
}
