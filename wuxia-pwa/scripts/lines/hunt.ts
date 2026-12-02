// Hunting as a player plans it: which fights are worth a slot and safe enough.
// A fight is "safe" when the combat report gives the player's realm a win rate
// over 70% against it (safety.ts); a streak or a hunt that may meet several
// opponents is safe when every one of them is. A fight that cost the player a
// defeat twice at this realm is avoided whatever the report says. The value of
// a fight is what the line gets from the opponent: its drops at the line's
// worth for them, and the cultivated qi it gives.
import { type Action, dropChance, effectiveStats, type GameState } from "../../src/engine";
import { huntPool, openDepths, respawnDays } from "../../src/engine/combat/hunting";
import { winsAgainst } from "../../src/engine/combat/knowledge";
import { isNight } from "../../src/engine/combat/fight";
import type { Monster } from "../../src/schema";
import type { Agent } from "./agent";
import { itemValue } from "./value";

/** A win rate above this makes an opponent worth fighting. */
export const SAFE_ABOVE = 0.7;

export interface HuntPlan {
  action: Action;
  label: string;
  /** Expected coin-equivalents of the whole slot. */
  value: number;
  /** The hp, as a share of the maximum, the player wants before starting. */
  hpNeed: number;
  /** The casting qi share wanted before starting (a streak plays several fights on one bar). */
  qiNeed: number;
  /** The monsters the plan may meet. */
  foes: string[];
}

/** Fights lost to `foe` while the player was at the realm they are at now. */
export function lossesHere(a: Agent, foe: string): number {
  return a.lossesAt[`${foe}@${a.s.realm}`] ?? 0;
}

/** What one won fight against `m` is worth to the line: drops and cultivated qi. */
export function killValue(a: Agent, m: Monster, night: boolean): number {
  const luck = effectiveStats(a.s, a.data).luck;
  let v = m.qiReward * a.rates.qi;
  for (const d of m.drops) {
    const item = a.data.items.find((i) => i.id === d.item);
    if (!item) continue;
    v += dropChance(d.chance, luck, night) * d.qty * itemValue(a.line, a.rates, item, a.count(d.item));
  }
  return v;
}

function safeRow(a: Agent, m: Monster) {
  if (lossesHere(a, m.id) >= 2) return null;
  const row = a.safety.row(m.id, Math.min(a.s.realm, 6));
  return row && row.safe > SAFE_ABOVE ? row : null;
}

/**
 * What a fight at `depth` is worth beyond its loot: the next depth opens once
 * enough different monsters of this one are beaten, and the player sees that
 * count on the hunting screen. Returns the share of the pool not yet beaten
 * times a fixed bonus, 0 when the next depth is open or needs something else.
 */
function unlockShare(a: Agent, depth: number, pool: readonly Monster[]): number {
  const depths = a.data.locations.find((l) => l.id === "forest")?.depths ?? [];
  const next = depths.find((d) => d.depth === depth + 1);
  const need = next?.unlock?.defeat;
  if (!next || openDepths(a.s, a.data).includes(next.depth) || need?.distinct === undefined || pool.length === 0) return 0;
  const unseen = pool.filter((m) => (a.s.defeats[m.id] ?? 0) === 0).length;
  return (unseen / pool.length) * UNLOCK_BONUS;
}

/** The loot-free worth of getting the next forest depth open. */
const UNLOCK_BONUS = 45;

/** Every fight the player could take now that passes the safety test, with its value. */
export function huntPlans(a: Agent): HuntPlan[] {
  const s: GameState = a.s;
  const night = isNight(s);
  const plans: HuntPlan[] = [];

  // A random hunt at an open depth: the pool of the hour.
  for (const depth of openDepths(s, a.data)) {
    if (!a.canAt("forest", { type: "hunt", depth })) continue;
    const pool = huntPool(s, a.data, depth);
    const rows = pool.map((m) => ({ m, row: safeRow(a, m) }));
    if (rows.length === 0 || rows.some((r) => r.row === null)) continue;
    const value = rows.reduce((t, { m, row }) => t + (row?.win ?? 0) * killValue(a, m, night), 0) / rows.length + unlockShare(a, depth, pool);
    const cost = Math.max(...rows.map(({ row }) => 1 - (row?.hpLeft ?? 0)));
    // The report's player starts every fight with full hp and qi; one who fights on from a worn bar wants a margin.
    const trivial = cost < 0.1;
    plans.push({
      action: { type: "hunt", depth },
      label: `ล่าป่าชั้น ${depth}`,
      value,
      hpNeed: Math.min(0.95, (trivial ? 1 : 2) * cost + 0.25),
      qiNeed: trivial ? 0 : 0.5,
      foes: pool.map((m) => m.id),
    });
  }

  // A streak against one beaten monster: three to five fights in one slot.
  for (const m of a.data.monsters) {
    if (m.tier !== "normal" || m.spawn !== "wild" || winsAgainst(s, m.id) < 3) continue;
    const act: Action = { type: "hunt_streak", monster: m.id };
    if (!a.canAt("forest", act)) continue;
    const row = safeRow(a, m);
    if (!row) continue;
    const cost = 1 - row.hpLeft;
    const need = 5.5 * cost + 0.25;
    if (need > 0.98) continue;
    plans.push({
      action: act,
      label: `ล่าต่อเนื่อง ${m.name}`,
      value: 4 * row.win * killValue(a, m, night),
      hpNeed: need,
      qiNeed: cost < 0.1 ? 0.3 : 0.7,
      foes: [m.id],
    });
  }

  // An elite of an open depth.
  for (const m of a.data.monsters) {
    if (m.tier === "normal" || m.spawn !== "wild") continue;
    const act: Action = { type: "challenge", monster: m.id };
    if (!a.canAt("forest", act) || respawnDays(s, m.id) > 0) continue;
    const row = safeRow(a, m);
    if (!row || row.win <= SAFE_ABOVE) continue;
    const deeper = a.data.locations.find((l) => l.id === "forest")?.depths?.some((d) => d.depth === 3 && !openDepths(s, a.data).includes(3)) ?? false;
    plans.push({
      action: act,
      label: `ท้าสู้ ${m.name}`,
      value: row.win * killValue(a, m, night) + (deeper && m.habitats.some((h) => h.depth === 2) ? 60 : 0),
      hpNeed: Math.min(0.97, 1 - row.hpLeft + 0.35),
      qiNeed: 0.8,
      foes: [m.id],
    });
  }
  return plans.sort((x, y) => y.value - x.value);
}

/**
 * Makes the player ready for `plan`: a healing pill while the hp is short, a qi
 * pill while the casting bar is, each only when the plan pays for the pill.
 * True when the player is ready.
 */
export function prepare(a: Agent, plan: HuntPlan): boolean {
  for (let guard = 0; guard < 6; guard++) {
    const max = a.maxes();
    const hpOk = a.s.hp >= plan.hpNeed * max.maxHp;
    const qiOk = max.maxCastingQi === 0 || a.s.castingQi >= plan.qiNeed * max.maxCastingQi;
    if (hpOk && qiOk) return true;
    if (!hpOk) {
      const missing = max.maxHp - a.s.hp;
      const pill = a.data.items.find((i) => i.id === "pill_heal");
      const gain = pill && pill.kind === "pill" && pill.effect.type === "healHp" ? pill.effect.value : 0;
      if (a.count("pill_heal") > 0 && plan.value >= 40 && missing >= 0.7 * gain && a.tryAct({ type: "use_item", item: "pill_heal" })) continue;
      return false;
    }
    if (a.count("pill_qi") > 0 && plan.value >= 60 && a.tryAct({ type: "use_item", item: "pill_qi" })) continue;
    // No pill for the bar: the player does not go on.
    return false;
  }
  return false;
}
