// How the simulated player picks a command. A policy is a pure function of
// what the player can see: the fight screen (fightView, already filtered by
// the player's knowledge of the opponent), the fight's log of events so far
// (the lines the screen shows), and the player's own character sheet. It is
// never given GameData, so it cannot read anything about the opponent that
// its knowledge level does not open.
import type { Element } from "../../src/schema";
import type { FightCommand, FightView, SkillCard, StepEvent } from "../../src/engine";
import { COMBAT, elementMult, skillMult } from "../../src/engine";
import type { PolicyKey } from "./tables";

/** What the player knows about themselves (the status screen). */
export interface Sheet {
  /** The worn weapon's element: the element of the attack command. */
  weaponElement: Element;
  /** The core stat qi, which scales every skill's multiplier. */
  qiStat: number;
}

/** Everything a policy may look at. */
export interface Seen {
  view: FightView;
  /** Every event since the fight began, as the screen narrated them. */
  log: readonly StepEvent[];
  self: Sheet;
}

export type Policy = (seen: Seen) => FightCommand;

/** A card with a skill that deals damage and that the rules allow now. */
type DamageCard = SkillCard & { skill: NonNullable<SkillCard["skill"]> & { mult: number } };

function usableDamage(view: FightView): DamageCard[] {
  return view.skills.filter((c): c is DamageCard => c.skill !== null && c.skill.mult !== null && c.verdict.ok);
}

// ---------------------------------------------------------------------------
// Novice: the strongest skill there is qi for, else attack. Never guards,
// never dodges, ignores the opponent's gathering.

export const novice: Policy = ({ view }) => {
  const best = usableDamage(view).reduce<DamageCard | null>((b, c) => (b === null || c.skill.mult > b.skill.mult ? c : b), null);
  return best ? { kind: "skill", skill: best.skill.id } : { kind: "attack" };
};

// ---------------------------------------------------------------------------
// Aware: a reader of the bestiary.

/**
 * The opponent's defence as the player can judge it: from the damage numbers
 * of their own hits in the log. Each non-crit hit that did not ignore defence
 * gives def ~ (atk x mult - damage / element) / defFactor, taking the variance
 * as 1. 0 before any hit. Qi-less hits are skipped when there are hits with qi
 * (an opponent that shrugs off plain blows would read as armoured).
 */
export function judgeDefence(seen: Seen): number {
  const { view, log, self } = seen;
  const skills = new Map(view.skills.flatMap((c) => (c.skill ? [[c.skill.id, c.skill] as const] : [])));
  const atk = view.player.atk;
  const reads: { def: number; qi: boolean }[] = [];
  for (const e of log) {
    if (e.type !== "fight_hit" || e.by !== "player" || e.crit) continue;
    const s = e.move === null ? null : skills.get(e.move);
    if (e.move !== null && (!s || s.mult === null || s.ignoreDef)) continue;
    const mult = s ? skillMult(s.mult ?? COMBAT.attackMult, self.qiStat) : COMBAT.attackMult;
    const elem = e.advantage === "strong" ? COMBAT.elementStrong : e.advantage === "weak" ? COMBAT.elementWeak : 1;
    const raw = e.damage / elem;
    if (raw <= COMBAT.minDamage + 1) continue; // floored: says little
    reads.push({ def: Math.max(0, (atk * mult - raw) / COMBAT.defFactor), qi: s !== null && s !== undefined && s.qiCost > 0 });
  }
  const pool = reads.some((r) => r.qi) ? reads.filter((r) => r.qi) : reads;
  return pool.length === 0 ? 0 : pool.reduce((t, r) => t + r.def, 0) / pool.length;
}

/** Expected damage of a move against the opponent as the player sees it (no crit, variance 1). */
function expected(seen: Seen, def: number, mult: number, element: Element, ignoreDef: boolean): number {
  const foeElement = seen.view.foe.card.element; // known from knowledge level 1
  const base = Math.max(COMBAT.minDamage, seen.view.player.atk * mult - (ignoreDef ? 0 : def) * COMBAT.defFactor);
  return base * (foeElement === undefined ? 1 : elementMult(element, foeElement));
}

const cardDamage = (seen: Seen, def: number, c: DamageCard) =>
  expected(seen, def, skillMult(c.skill.mult, seen.self.qiStat), c.skill.element, c.skill.ignoreDef);

/**
 *   1. The opponent gathers an ultimate: interrupt with the interrupt skill
 *      expected to reach the damage the screen says is needed, if there is qi
 *      for one; otherwise guard.
 *   2. It gathers a skill: interrupt it if a usable interrupt skill can; a
 *      windup no skill can stop (a charge, a copied move) is guarded; one that
 *      could be stopped but cannot be now (a pill) is not worth a guard.
 *   3. Otherwise the move with the highest expected damage, element and the
 *      judged defence counted, keeping enough casting qi for one interrupt
 *      while the opponent has an ultimate the player knows of (level 2) and
 *      the interrupt would be strong enough. Ties go to the cheaper move.
 */
export const aware: Policy = (seen) => {
  const { view } = seen;
  const def = judgeDefence(seen);
  const usable = usableDamage(view);
  const charge = view.foe.charging;
  if (charge) {
    if (charge.interruptible && charge.need !== null) {
      const need = charge.need;
      const stop = usable
        .filter((c) => c.interrupts && cardDamage(seen, def, c) >= need)
        .reduce<DamageCard | null>((b, c) => (b === null || cardDamage(seen, def, c) > cardDamage(seen, def, b) ? c : b), null);
      if (stop) return { kind: "skill", skill: stop.skill.id };
    }
    if (charge.landsNext && (charge.ultimate || !charge.interruptible)) return { kind: "guard" };
  }

  // The interrupt to keep qi for: the strongest interrupt skill in the loadout, if it could stop an ultimate.
  let reserve = 0;
  const knowsUltimate = (view.foe.card.ultimates?.length ?? 0) > 0;
  if (knowsUltimate) {
    const interrupts = view.skills.filter((c): c is DamageCard => c.skill !== null && c.skill.interrupt && c.skill.mult !== null);
    const need = view.foe.maxHp === null ? null : Math.ceil(COMBAT.interruptThreshold * view.foe.maxHp);
    const able = interrupts.filter((c) => need === null || cardDamage(seen, def, c) >= need);
    if (able.length > 0) reserve = Math.min(...able.map((c) => c.skill.qiCost));
  }

  let best: { cmd: FightCommand; dmg: number; cost: number } = {
    cmd: { kind: "attack" },
    dmg: expected(seen, def, COMBAT.attackMult, seen.self.weaponElement, false),
    cost: 0,
  };
  for (const c of usable) {
    if (view.player.castingQi - c.skill.qiCost < reserve && c.skill.qiCost > 0) continue;
    const dmg = cardDamage(seen, def, c);
    if (dmg > best.dmg || (dmg === best.dmg && c.skill.qiCost < best.cost)) {
      best = { cmd: { kind: "skill", skill: c.skill.id }, dmg, cost: c.skill.qiCost };
    }
  }
  return best.cmd;
};

export const POLICIES: Record<PolicyKey, Policy> = { aware, novice };

export const POLICY_NAME: Record<PolicyKey, string> = { aware: "รู้ทัน", novice: "มือใหม่" };
