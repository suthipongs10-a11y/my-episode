// Training a core stat (P4-08). GDD 3 and 4; every number is TRAINING in
// rules.ts, and what a place gives is its `statTraining` in locations.json.
//
//   where    a place whose data has `statTraining` (home; the sect yard, for
//            disciples only), one slot a session
//   gain     training points of that stat: the place's number for it, else
//            TRAINING.pointsPerSlot
//   raise    when the points reach the threshold of the stat's base value n
//            (n - thresholdOffset, at least thresholdMin), the stat goes up by
//            one and the threshold is taken off the points; the rest carries over
//   cap      training cannot take a base stat above capBase + the realm's
//            order. Breakthroughs, events and pills ignore the cap, but what
//            they give counts as base value against it. At the cap the points
//            left are dropped, and training that stat is refused until the realm rises.
//
// The view (trainingView.ts) and the handler both read these functions, so a
// number on the screen is the number the action uses.
import type { CoreStat, GameData, Location, StatTraining } from "../schema";
import { findLocation } from "./derived";
import type { StepContext } from "./handler";
import type { Reason } from "./results";
import { TRAINING } from "./rules";
import { isDisciple } from "./sect";
import type { GameState } from "./state";
import { findSectProfile } from "./world";

/** Training points needed to raise a base stat of `value` by one. */
export function trainThreshold(value: number): number {
  return Math.max(TRAINING.thresholdMin, value - TRAINING.thresholdOffset);
}

/** The highest base value training can reach at realm `realm` (its order). */
export function trainCap(realm: number): number {
  return TRAINING.capBase + realm;
}

/** The places where stats can be trained, in data order. */
export function trainingPlaces(data: GameData): Location[] {
  return data.locations.filter((l) => l.statTraining !== undefined);
}

/** The training table of a place, undefined where nothing can be trained. */
export function trainingAt(data: GameData, place: string): StatTraining | undefined {
  return findLocation(data, place)?.statTraining;
}

/** Points one session of `stat` gives at `place`; 0 where nothing can be trained. */
export function trainPoints(data: GameData, place: string, stat: CoreStat): number {
  const t = trainingAt(data, place);
  if (!t) return 0;
  return t.points?.[stat] ?? TRAINING.pointsPerSlot;
}

/**
 * ON-03: points a disciple's own sect adds to one session of `stat` at
 * `place`: its training room (a place for disciples only) trains the sect's
 * stat cheaper (world/sects.json `signature.room`). 0 anywhere else.
 */
export function sectRoomBonus(state: GameState, data: GameData, place: string, stat: CoreStat): number {
  if (trainingAt(data, place)?.disciples !== true || !isDisciple(state) || state.sect.id === null) return 0;
  const room = findSectProfile(data, state.sect.id)?.signature.room;
  return room?.stat === stat ? room.bonus : 0;
}

/** Points one session of `stat` gives the player at `place`: the place's number and their sect's room bonus. */
export function trainPointsFor(state: GameState, data: GameData, place: string, stat: CoreStat): number {
  const base = trainPoints(data, place, stat);
  return base === 0 ? 0 : base + sectRoomBonus(state, data, place, stat);
}

/**
 * Sessions it takes from the state now to bring the base value of `stat` to
 * `target`, with `perSession` points each; `capped` when the realm's cap
 * stops it first (then `sessions` counts up to the cap). 0 when it is there.
 */
export function sessionsTo(state: GameState, stat: CoreStat, target: number, perSession: number): { sessions: number; capped: boolean } {
  const cap = trainCap(state.realm);
  const goal = Math.min(target, cap);
  let value = state.stats[stat];
  let points = state.training[stat];
  let sessions = 0;
  if (perSession <= 0) return { sessions: 0, capped: value < target };
  while (value < goal) {
    sessions += 1;
    points += perSession;
    while (value < goal && points >= trainThreshold(value)) {
      points -= trainThreshold(value);
      value += 1;
    }
  }
  return { sessions, capped: target > cap && state.stats[stat] < target };
}

/** Why nothing can be trained at the current place, or null: the place's part of trainStatReason(). */
export function trainPlaceReason(state: GameState, data: GameData): Reason | null {
  const t = trainingAt(data, state.location);
  if (!t) return { code: "not_training_place", places: trainingPlaces(data).map((l) => l.id) };
  if (t.disciples === true && !isDisciple(state)) return { code: "not_disciple" };
  return null;
}

/**
 * Why `stat` cannot be trained here, or null. step() has already checked the
 * time. In order: a place without training (`not_training_place`, naming the
 * places that have it), a place for disciples only, the cap.
 */
export function trainStatReason(state: GameState, data: GameData, stat: CoreStat): Reason | null {
  const place = trainPlaceReason(state, data);
  if (place) return place;
  const cap = trainCap(state.realm);
  if (state.stats[stat] >= cap) return { code: "stat_at_cap", stat, cap, realm: state.realm };
  return null;
}

/** One session, on the draft; trainStatReason() returned null. */
export function trainStat(draft: GameState, data: GameData, stat: CoreStat, ctx: StepContext): void {
  const gained = trainPointsFor(draft, data, draft.location, stat);
  const cap = trainCap(draft.realm);
  const from = draft.stats[stat];
  let points = draft.training[stat] + gained;
  while (draft.stats[stat] < cap && points >= trainThreshold(draft.stats[stat])) {
    points -= trainThreshold(draft.stats[stat]);
    draft.stats[stat] += 1;
  }
  const atCap = draft.stats[stat] >= cap;
  if (atCap) points = 0;
  draft.training[stat] = points;
  ctx.emit({
    type: "train_points",
    stat,
    gained,
    points,
    need: atCap ? null : trainThreshold(draft.stats[stat]),
    cap,
  });
  if (draft.stats[stat] > from) ctx.emit({ type: "stat", stat, delta: draft.stats[stat] - from, total: draft.stats[stat] });
}
