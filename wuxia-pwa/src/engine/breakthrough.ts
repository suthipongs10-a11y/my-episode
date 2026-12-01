// Breakthroughs (P3-02): the rules of moving up a realm. GDD 4 and the work
// order P3-02; every number is BREAKTHROUGH in rules.ts.
//
//   when     at home, one slot, once the cultivated qi has reached the next
//            realm's qiRequired (a running total) and the realm's `requires`
//            condition holds
//   chance   a sum of parts (base, mind, failures, pill), capped. A later
//            source (the sect's training room) is one more part in
//            chanceParts(); the total never changes shape.
//   success  the realm goes up, hp and casting qi refill to the new maximums,
//            the qi is kept, the failure count goes back to 0. A step inside
//            a stage raises the chosen core stat, a major one every core
//            stat. Required pills are used up; other required items are kept.
//            A realm with foundation qualities records the quality (picked by
//            the grade of the foundation pill used) and ends the chapter.
//   failure  loses BREAKTHROUGH.failQiLoss of the qi gathered since the current realm (rounded down),
//            puts the fail status on, and adds one to the failure count. The
//            realm stays; nothing else is lost. Hp is not touched.
// A pill chosen for the attempt is used up either way.
//
// The breakthrough view (breakthroughView.ts) and the handler both read these
// functions, so the chance on the screen is the chance rolled.
import type { CoreStat, FoundationQuality, GameData, PillGrade, PillItem, Realm } from "../schema";
import { CORE_STATS } from "../schema";
import { evaluateCondition, unmetParts } from "./conditions";
import { combatStats, countItem, effectiveStats, findItem, findRealm } from "./derived";
import { addDayStatus } from "./events/statuses";
import type { StepContext } from "./handler";
import { changeCultivatedQi, changeItem } from "./mutate";
import type { ItemQty, Reason } from "./results";
import { BREAKTHROUGH, CHAPTER } from "./rules";
import type { GameState } from "./state";

/** Where a part of the chance comes from. */
export type ChanceSource = "base" | "mind" | "failures" | "pill" | "sect";

/** One part of a breakthrough chance, in whole percent. */
export interface ChancePart {
  source: ChanceSource;
  percent: number;
}

/** What the player chooses for an attempt. */
export interface Attempt {
  /** A breakthrough pill to take with it (items whose effect is breakthroughBonus), or null. */
  pill: string | null;
  /** The core stat to raise on a step inside a stage; unused on a major breakthrough. */
  stat: CoreStat | null;
  /**
   * P4-01: the foundation pill to use when the next realm needs one; null
   * (or absent) uses the one carried when only one grade is.
   */
  foundation?: string | null;
  /** P4-02: parts the place adds (the sect's training room), after the others. */
  extra?: readonly ChancePart[];
}

// ---------------------------------------------------------------------------
// Foundation pills of several grades (P4-01). A realm whose `requires.hasItem`
// names a foundation pill is satisfied by a foundation pill of any grade; the
// grade of the one used picks the foundation quality.

/** Pills with the foundation effect, in data order (low grade first in the data). */
export function foundationPills(data: GameData): PillItem[] {
  return data.items.filter((i): i is PillItem => i.kind === "pill" && i.effect.type === "foundation");
}

function isFoundationPill(data: GameData, id: string): boolean {
  const item = findItem(data, id);
  return item?.kind === "pill" && item.effect.type === "foundation";
}

/** Whether reaching `next` needs a foundation pill. */
export function needsFoundationPill(data: GameData, next: Realm): boolean {
  const id = next.requires.hasItem;
  return id !== undefined && isFoundationPill(data, id);
}

/** Foundation pills carried, in data order. */
export function carriedFoundationPills(state: GameState, data: GameData): string[] {
  return foundationPills(data)
    .map((p) => p.id)
    .filter((id) => countItem(state, id) > 0);
}

/**
 * The foundation pill an attempt at `next` would use: the one chosen, else the
 * only grade carried; null when `next` needs none, none is carried, or several
 * are and none was chosen.
 */
export function foundationPillFor(state: GameState, data: GameData, next: Realm, chosen: string | null | undefined): string | null {
  if (!needsFoundationPill(data, next)) return null;
  if (chosen !== null && chosen !== undefined) return chosen;
  const carried = carriedFoundationPills(state, data);
  return carried.length === 1 ? (carried[0] ?? null) : null;
}

/** `next.requires` with its foundation pill replaced by the one used (`pill`), when there is one. */
export function requirementsWith(data: GameData, next: Realm, pill: string | null): Realm["requires"] {
  return pill !== null && needsFoundationPill(data, next) ? { ...next.requires, hasItem: pill } : next.requires;
}

/** The realm a breakthrough from the current one leads to; undefined at the last realm. */
export function nextRealmOf(state: GameState, data: GameData): Realm | undefined {
  return findRealm(data, state.realm + 1);
}

/** Pills that add to a breakthrough chance, in data order. */
export function breakthroughPills(data: GameData): PillItem[] {
  return data.items.filter((i): i is PillItem => i.kind === "pill" && i.effect.type === "breakthroughBonus");
}

/** What a breakthrough pill adds, in whole percent; 0 for any other item. */
export function pillPercent(data: GameData, id: string): number {
  const item = findItem(data, id);
  return item?.kind === "pill" && item.effect.type === "breakthroughBonus" ? Math.round(item.effect.value * 100) : 0;
}

/** The parts of the chance of breaking through to `next` now, with `pill` taken or not (null). */
export function chanceParts(
  state: GameState,
  data: GameData,
  next: Realm,
  pill: string | null,
  extra: readonly ChancePart[] = [],
): ChancePart[] {
  const parts: ChancePart[] = [
    { source: "base", percent: next.major ? BREAKTHROUGH.baseMajor : BREAKTHROUGH.baseMinor },
    { source: "mind", percent: effectiveStats(state, data).mind * BREAKTHROUGH.perMind },
    { source: "failures", percent: state.breakthroughFails * BREAKTHROUGH.perFailure },
  ];
  if (pill !== null) parts.push({ source: "pill", percent: pillPercent(data, pill) });
  return [...parts, ...extra];
}

/** The chance the parts give: their sum, never above BREAKTHROUGH.cap nor below 0. */
export function chanceOf(parts: readonly ChancePart[]): number {
  const sum = parts.reduce((a, p) => a + p.percent, 0);
  return Math.min(BREAKTHROUGH.cap, Math.max(0, sum));
}

/**
 * Cultivated qi a failure would take from `qi`: BREAKTHROUGH.failQiLoss of what
 * was gathered since the realm the player is in (whose own threshold is
 * `held`), rounded down, integer arithmetic. A failure therefore never drops
 * the total below the realm already reached, and costs a share of this step's
 * work, not of every step before it (P3-02 review: 30% of the total cost 750 qi
 * at the last step, 75% of that step).
 */
export function failureQiLoss(qi: number, held: number): number {
  const perHundred = Math.round(BREAKTHROUGH.failQiLoss * 100);
  return Math.floor((Math.max(0, qi - held) * perHundred) / 100);
}

/** The cultivated qi the realm the player is in needed: what a failure cannot take. */
export function heldQi(state: GameState, data: GameData): number {
  return data.realms.find((r) => r.order === state.realm)?.qiRequired ?? 0;
}

/**
 * The items of `next.requires` that a success uses up: the required pills, one
 * each. `foundation` (P4-01): the foundation pill used in place of the one the
 * realm names.
 */
export function usedOnSuccess(data: GameData, next: Realm, foundation: string | null = null): ItemQty[] {
  const id = requirementsWith(data, next, foundation).hasItem;
  return id !== undefined && findItem(data, id)?.kind === "pill" ? [{ item: id, qty: 1 }] : [];
}

/**
 * The foundation quality a success to `next` records, or null when `next` has
 * no qualities. The grade comes from the foundation pill the success uses
 * (BREAKTHROUGH.defaultPillGrade when it names none, or when none is required); the
 * quality is the realm's quality of that grade, else its first one.
 */
export function qualityFor(data: GameData, next: Realm, foundation: string | null = null): FoundationQuality | null {
  const qualities = next.qualities;
  if (!qualities || qualities.length === 0) return null;
  let grade: PillGrade = BREAKTHROUGH.defaultPillGrade;
  for (const { item } of usedOnSuccess(data, next, foundation)) {
    const pill = findItem(data, item);
    if (pill?.kind === "pill" && pill.effect.type === "foundation") grade = pill.effect.grade ?? BREAKTHROUGH.defaultPillGrade;
  }
  return qualities.find((q) => q.pillGrade === grade) ?? qualities[0] ?? null;
}

/** Core stats a success to `next` raises, and by how much: the chosen one (a step), or all of them (major). */
export function statGains(next: Realm, stat: CoreStat | null): { stat: CoreStat; delta: number }[] {
  if (next.major) return CORE_STATS.map((s) => ({ stat: s, delta: BREAKTHROUGH.majorStatGain }));
  return stat === null ? [] : [{ stat, delta: BREAKTHROUGH.minorStatGain }];
}

/**
 * Why an attempt cannot be made now, or null. step() has already checked the
 * place (home) and that a slot is left. In order: no next realm, not enough
 * qi, the realm's own requirements, the pill, the stat choice.
 */
export function breakthroughReason(state: GameState, data: GameData, a: Attempt): Reason | null {
  const next = nextRealmOf(state, data);
  if (!next) return { code: "realm_max", realm: state.realm };
  if (state.cultivatedQi < next.qiRequired) return { code: "qi_short", need: next.qiRequired, have: state.cultivatedQi };
  // P4-01: which foundation pill, when the next realm needs one.
  const chosen = a.foundation ?? null;
  if (chosen !== null) {
    if (!findItem(data, chosen)) return { code: "unknown_item", item: chosen };
    if (!isFoundationPill(data, chosen)) return { code: "not_foundation_pill", item: chosen };
    if (!needsFoundationPill(data, next)) return { code: "foundation_pill_unused", item: chosen };
    if (countItem(state, chosen) === 0) return { code: "not_enough_items", item: chosen, need: 1, have: 0 };
  } else if (needsFoundationPill(data, next)) {
    const carried = carriedFoundationPills(state, data);
    if (carried.length > 1) return { code: "foundation_pill_needed", options: carried };
  }
  const requires = requirementsWith(data, next, foundationPillFor(state, data, next, chosen));
  if (!evaluateCondition(requires, state, data)) {
    return { code: "realm_locked", realm: next.order, unmet: unmetParts(requires, state, data) };
  }
  if (a.pill !== null) {
    if (!findItem(data, a.pill)) return { code: "unknown_item", item: a.pill };
    if (pillPercent(data, a.pill) === 0) return { code: "not_breakthrough_pill", item: a.pill };
    if (countItem(state, a.pill) === 0) return { code: "no_breakthrough_pill", item: a.pill };
  }
  if (!next.major && a.stat === null) return { code: "stat_not_chosen" };
  return null;
}

/** The attempt itself, on the draft; breakthroughReason() returned null. */
export function attemptBreakthrough(draft: GameState, data: GameData, a: Attempt, ctx: StepContext): void {
  const next = nextRealmOf(draft, data);
  if (!next) return;
  const from = draft.realm;
  const parts = chanceParts(draft, data, next, a.pill, a.extra ?? []);
  const chance = chanceOf(parts);
  const success = ctx.rng.int(0, 99) < chance;
  ctx.emit({ type: "breakthrough_rolled", from, to: next.order, chance, parts, pill: a.pill, success });
  if (a.pill !== null) changeItem(draft, a.pill, -1, ctx);

  if (!success) {
    const lost = failureQiLoss(draft.cultivatedQi, heldQi(draft, data));
    changeCultivatedQi(draft, -lost, ctx);
    addDayStatus(draft, data, BREAKTHROUGH.failStatus, BREAKTHROUGH.failStatusDays, ctx);
    draft.breakthroughFails += 1;
    ctx.emit({ type: "breakthrough_failed", qiLost: lost, qi: draft.cultivatedQi, fails: draft.breakthroughFails });
    return;
  }

  const foundation = foundationPillFor(draft, data, next, a.foundation);
  for (const { item, qty } of usedOnSuccess(data, next, foundation)) changeItem(draft, item, -qty, ctx);
  for (const { stat, delta } of statGains(next, a.stat)) {
    draft.stats[stat] += delta;
    ctx.emit({ type: "stat", stat, delta, total: draft.stats[stat] });
  }
  draft.realm = next.order;
  draft.breakthroughFails = 0;
  const quality = qualityFor(data, next, foundation);
  if (quality) {
    draft.foundation = quality.id;
    ctx.emit({ type: "foundation_set", quality: quality.id, statBonus: quality.statBonus });
  }
  const max = combatStats(draft, data);
  draft.hp = max.maxHp;
  draft.castingQi = max.maxCastingQi;
  ctx.emit({ type: "realm_reached", from, realm: next.order, hp: draft.hp, castingQi: draft.castingQi });
  if (quality) {
    if (!draft.flags.includes(CHAPTER.endFlag)) draft.flags = [...draft.flags, CHAPTER.endFlag].sort();
    ctx.emit({ type: "chapter_ended", chapter: CHAPTER.number, foundation: quality.id });
  }
}

/** The first realm with foundation qualities, by order; undefined when the data has none. */
export function foundationRealm(data: GameData): Realm | undefined {
  return [...data.realms].sort((x, y) => x.order - y.order).find((r) => (r.qualities?.length ?? 0) > 0);
}
