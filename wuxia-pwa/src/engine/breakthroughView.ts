// What the breakthrough screen draws (P3-02). Every number comes from the
// functions of breakthrough.ts that the action itself runs, so the chance and
// the price shown are the ones that apply.
import type { CoreStat, GameData, Realm, RealmStage } from "../schema";
import {
  breakthroughPills,
  carriedFoundationPills,
  type ChancePart,
  foundationPillFor,
  foundationPills,
  needsFoundationPill,
  requirementsWith,
  chanceOf,
  chanceParts,
  failureQiLoss,
  heldQi,
  nextRealmOf,
  pillPercent,
  qualityFor,
  statGains,
  usedOnSuccess,
} from "./breakthrough";
import { type ConditionPart, conditionParts } from "./conditions";
import { combatStats, countItem, effectiveStats, findRealm } from "./derived";
import { type RequirementWay, waysFor } from "./trainingView";
import type { ItemQty, Verdict } from "./results";
import { BREAKTHROUGH } from "./rules";
import type { GameState } from "./state";
import { canDo } from "./step";
import { sectChanceParts } from "./sect";

export interface RealmCard {
  order: number;
  name: string;
  stage: RealmStage;
  /** Reaching it is a major breakthrough (a new stage). */
  major: boolean;
}

/** Max hp, attack and defence: what the realm table changes. Equipment and stats included. */
export interface PowerStats {
  maxHp: number;
  atk: number;
  def: number;
}

export interface BreakthroughPillOption {
  item: string;
  /** How many are carried; 0 means it cannot be taken now. */
  have: number;
  /** What it adds, in percent. */
  percent: number;
  /** The total chance with it taken, after the cap. */
  chance: number;
}

/** P4-01: one foundation pill the attempt could use, and the quality it would give. */
export interface FoundationPillOption {
  item: string;
  have: number;
  quality: string | null;
  statBonus: number;
}

export interface BreakthroughView {
  realm: RealmCard;
  /** null at the last realm. */
  next: RealmCard | null;
  /**
   * Power now, and after a success. `after` counts what a success surely
   * gives: the new realm, every stat +1 on a major breakthrough, the
   * foundation quality; not the one stat a step inside a stage lets the player
   * choose (see `statGain`). null at the last realm.
   */
  power: { before: PowerStats; after: PowerStats | null };
  /** What a success raises: one chosen core stat ("one", the action's `stat`), or every one ("all"). null at the last realm. */
  statGain: { kind: "one" | "all"; amount: number } | null;
  /** Cultivated qi held, and what the next realm needs (null at the last realm). */
  qi: { have: number; need: number | null };
  /**
   * Every part of the next realm's `requires`, met or not, with progress (the
   * forest depths' shape plus `met`). P4-08: `ways` lists what the player can
   * do to meet a part that is not met (trainingView.ts waysFor); [] when met.
   */
  requirements: RequirementPart[];
  /**
   * P4-08: for a step inside a stage, the next major breakthrough after it and
   * its core stat requirements, with what the player has now (with equipment)
   * and how far short, so the stat picked for this step can be weighed. null
   * when the next step is itself major, or no major one follows.
   */
  nextMajor: NextMajorView | null;
  /** Items a success uses up (required pills). Other required items are only needed. */
  usedOnSuccess: ItemQty[];
  /** The foundation quality a success records (with `foundationChoice`), null when the next realm has none. */
  foundation: { quality: string; statBonus: number } | null;
  /**
   * P4-01: every foundation pill of the data, carried or not, with the
   * quality it gives, when the next realm needs one; [] otherwise.
   */
  foundationPills: FoundationPillOption[];
  /**
   * P4-01: the foundation pill the screen should send as the action's
   * `foundation`: the one asked for (breakthroughView's `foundation`) when it is
   * carried, else the highest grade carried; null when none is needed or carried.
   * `requirements`, `usedOnSuccess`, `foundation`, `power.after` and `verdict` are for this one.
   */
  foundationChoice: string | null;
  chance: {
    /** Base, mind, failures: the parts without a pill. */
    parts: ChancePart[];
    /** The total without a pill, after the cap. */
    withoutPill: number;
    cap: number;
    /** Each breakthrough pill of the data, carried or not, and the chance with it. */
    pills: BreakthroughPillOption[];
  };
  /** What a failure costs now: cultivated qi lost, the status put on and for how long, and the next attempt's extra percent. */
  failure: { qiLost: number; status: string; days: number; nextBonus: number };
  /** Failures since the last success. */
  fails: number;
  /**
   * canDo() of the attempt without a pill. For a step inside a stage it is
   * asked with a stat chosen (any stat gives the same answer); the action
   * itself must name one, or it is refused with stat_not_chosen.
   */
  verdict: Verdict;
}

/** A requirement of the next realm, with the ways to meet it (P4-08). */
export type RequirementPart = ConditionPart & { ways: RequirementWay[] };

export interface NextMajorView {
  realm: RealmCard;
  /** Every statMin of that realm: `have` with equipment, `short` = need - have (0 when met). */
  stats: { stat: CoreStat; need: number; have: number; short: number }[];
}

/** The first major realm after the next one, for a step inside a stage. */
function nextMajorOf(state: GameState, data: GameData, next: Realm): NextMajorView | null {
  if (next.major) return null;
  const major = [...data.realms].sort((a, b) => a.order - b.order).find((r) => r.order > next.order && r.major);
  if (!major) return null;
  const eff = effectiveStats(state, data);
  const stats = (Object.entries(major.requires.statMin ?? {}) as [CoreStat, number | undefined][]).flatMap(([stat, need]) =>
    need === undefined ? [] : [{ stat, need, have: eff[stat], short: Math.max(0, need - eff[stat]) }],
  );
  return { realm: card(major), stats };
}

const card = (r: Realm): RealmCard => ({ order: r.order, name: r.name, stage: r.stage, major: r.major });

function power(state: GameState, data: GameData): PowerStats {
  const c = combatStats(state, data);
  return { maxHp: c.maxHp, atk: c.atk, def: c.def };
}

/** A stat to ask canDo() with when the attempt is a step inside a stage. */
const ANY_STAT: CoreStat = "body";

/**
 * P4-02: `where` "sect" is the attempt in the sect's training room: its parts
 * include the room's percent, and `verdict` is the sect_breakthrough action's.
 */
/**
 * `foundation` (P4-08): the foundation pill the player picked, when several
 * grades are carried; the view (requirements, power, quality, verdict) is then
 * for that one instead of the highest grade.
 */
export function breakthroughView(
  state: GameState,
  data: GameData,
  where: "home" | "sect" = "home",
  foundation: string | null = null,
): BreakthroughView | null {
  const extra = where === "sect" ? sectChanceParts(state, data) : [];
  const ask = (pill: string | null, stat: CoreStat | null, foundation?: string | null) =>
    where === "sect"
      ? canDo(state, data, { type: "sect_breakthrough", pill, stat, foundation })
      : canDo(state, data, { type: "breakthrough", pill, stat, foundation });
  const realm = findRealm(data, state.realm);
  if (!realm) return null;
  const next = nextRealmOf(state, data) ?? null;
  const qiLost = failureQiLoss(state.cultivatedQi, heldQi(state, data));
  const failure = {
    qiLost,
    status: BREAKTHROUGH.failStatus,
    days: BREAKTHROUGH.failStatusDays,
    nextBonus: BREAKTHROUGH.perFailure,
  };
  if (!next) {
    return {
      realm: card(realm),
      next: null,
      power: { before: power(state, data), after: null },
      statGain: null,
      qi: { have: state.cultivatedQi, need: null },
      requirements: [],
      nextMajor: null,
      usedOnSuccess: [],
      foundation: null,
      foundationPills: [],
      foundationChoice: null,
      chance: { parts: [], withoutPill: 0, cap: BREAKTHROUGH.cap, pills: [] },
      failure,
      fails: state.breakthroughFails,
      verdict: ask(null, null),
    };
  }

  const carried = carriedFoundationPills(state, data);
  const picked = foundation !== null && carried.includes(foundation) ? foundation : null;
  const choice = needsFoundationPill(data, next) ? (picked ?? carried[carried.length - 1] ?? null) : null;
  const used = foundationPillFor(state, data, next, choice);
  const quality = qualityFor(data, next, used);
  const after: GameState = {
    ...state,
    realm: next.order,
    stats: { ...state.stats },
    foundation: quality?.id ?? state.foundation,
  };
  for (const { stat, delta } of statGains(next, null)) after.stats[stat] += delta;

  const parts = chanceParts(state, data, next, null, extra);
  return {
    realm: card(realm),
    next: card(next),
    power: { before: power(state, data), after: power(after, data) },
    statGain: next.major
      ? { kind: "all", amount: BREAKTHROUGH.majorStatGain }
      : { kind: "one", amount: BREAKTHROUGH.minorStatGain },
    qi: { have: state.cultivatedQi, need: next.qiRequired },
    requirements: conditionParts(requirementsWith(data, next, used), state, data).map((p) => ({ ...p, ways: waysFor(p, state, data) })),
    nextMajor: nextMajorOf(state, data, next),
    usedOnSuccess: usedOnSuccess(data, next, used),
    foundation: quality ? { quality: quality.id, statBonus: quality.statBonus } : null,
    foundationPills: needsFoundationPill(data, next)
      ? foundationPills(data).map((p) => {
          const q = qualityFor(data, next, p.id);
          return { item: p.id, have: countItem(state, p.id), quality: q?.id ?? null, statBonus: q?.statBonus ?? 0 };
        })
      : [],
    foundationChoice: choice,
    chance: {
      parts,
      withoutPill: chanceOf(parts),
      cap: BREAKTHROUGH.cap,
      pills: breakthroughPills(data).map((p) => ({
        item: p.id,
        have: countItem(state, p.id),
        percent: pillPercent(data, p.id),
        chance: chanceOf(chanceParts(state, data, next, p.id, extra)),
      })),
    },
    failure,
    fails: state.breakthroughFails,
    verdict: ask(null, next.major ? null : ANY_STAT, choice),
  };
}
