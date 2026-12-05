// ON-03: the sect's token, the sealed skills of a sect left behind, and the
// stigma of betrayal. Every number is the empire's law (world/empire.json
// `law`); which token and which skills are a sect's is its `signature`
// (world/sects.json). Nothing here names a sect, an item or a skill.
//
//   token     given when the exam is passed (and, for a disciple of an older
//             save, on the next new day), worn in equipment.sectToken, taken
//             back on leaving. Never put on or taken off by hand.
//   sealed    a sect left keeps its own two skills: still known, never used
//             in a fight or set in the loadout (state.sect.sealed).
//   stigma    gained by betraying; costs fame, shuts the nine sects' doors,
//             makes the shops dearer. One point is redeemed every
//             `redeemDays` days without a new betrayal, never below
//             `floorAfterRepeat` once a life has betrayed more than once.
import type { GameData, SectLaw, SectProfile } from "../schema";
import { countItem, findItem } from "./derived";
import type { StepContext } from "./handler";
import { changeItem } from "./mutate";
import type { Reason } from "./results";
import { COMBAT } from "./rules";
import type { GameState } from "./state";
import { findSectProfile } from "./world";

export const lawOf = (data: GameData): SectLaw => data.world.empire.law;

// ---------------------------------------------------------------------------
// The token

/** The token of the player's sect, or null when the player is no disciple (or the data has none). */
export function tokenFor(state: GameState, data: GameData): string | null {
  if (state.sect.rank === "none" || state.sect.id === null) return null;
  const token = findSectProfile(data, state.sect.id)?.signature.token;
  return token !== undefined && findItem(data, token)?.kind === "token" ? token : null;
}

/** Takes the worn token back (from the slot and the bag). Nothing when none is worn. */
export function takeSectToken(draft: GameState, ctx: StepContext): string | null {
  const id = draft.equipment.sectToken;
  if (id === null) return null;
  draft.equipment.sectToken = null;
  const have = countItem(draft, id);
  if (have > 0) changeItem(draft, id, -have, ctx);
  ctx.emit({ type: "sect_token", item: id, given: false });
  return id;
}

/** A disciple wears their sect's token: given (into the bag and the slot) when it is not worn yet. Idempotent. */
export function giveSectToken(draft: GameState, data: GameData, ctx: StepContext): void {
  const token = tokenFor(draft, data);
  if (token === null || draft.equipment.sectToken === token) return;
  if (draft.equipment.sectToken !== null) takeSectToken(draft, ctx);
  if (countItem(draft, token) === 0) changeItem(draft, token, 1, ctx);
  draft.equipment.sectToken = token;
  ctx.emit({ type: "sect_token", item: token, given: true });
}

// ---------------------------------------------------------------------------
// Sealed skills

export const isSealed = (state: GameState, skill: string): boolean => state.sect.sealed.includes(skill);

/** The skills of `profile` the player knows and that leaving it seals. */
export function skillsToSeal(state: GameState, profile: SectProfile | undefined): string[] {
  if (!profile) return [];
  const { attack, guard } = profile.signature;
  return [attack, guard].filter((s) => state.skills.includes(s) && !isSealed(state, s));
}

// ---------------------------------------------------------------------------
// The stigma

/** How many times this life betrayed a sect. */
export function betrayals(state: GameState): number {
  return state.sect.past.filter((p) => p.how === "betrayed").length;
}

/** The stigma never falls below this: 0, or the law's floor once a life has betrayed more than once. */
export function stigmaFloor(state: GameState, data: GameData): number {
  return betrayals(state) > 1 ? lawOf(data).stigma.floorAfterRepeat : 0;
}

/** Percent the shops add to their prices for `stigma` (the law's percent per point, capped). */
export function stigmaMarkup(data: GameData, stigma: number): number {
  const s = lawOf(data).stigma;
  return Math.min(s.marketCap, stigma * s.marketPercent);
}

/** What a shop asks the player for one item of base price `price`: dearer with a stigma, rounded up. */
export function buyPrice(state: GameState, data: GameData, price: number): number {
  const pct = stigmaMarkup(data, state.stigma);
  return pct === 0 ? price : Math.ceil((price * (COMBAT.percent + pct)) / COMBAT.percent);
}

/** The first day a point of stigma will be redeemed, null when none will (none, or at the floor). */
export function nextRedeemDay(state: GameState, data: GameData): number | null {
  if (state.stigma <= stigmaFloor(state, data) || state.sect.redeemDay === null) return null;
  return state.sect.redeemDay + lawOf(data).stigma.redeemDays;
}

/** A new day began (state.day is the new day): a point of stigma is redeemed when its day has come. */
export function redeemStigma(draft: GameState, data: GameData, ctx: StepContext): void {
  const day = nextRedeemDay(draft, data);
  if (day === null || draft.day < day) return;
  draft.stigma -= 1;
  draft.sect.redeemDay = draft.day;
  ctx.emit({ type: "stigma", delta: -1, total: draft.stigma });
}

/** Raises the stigma by `delta` (a betrayal); the redemption counts again from today. */
export function addStigma(draft: GameState, delta: number, ctx: StepContext): void {
  if (delta <= 0) return;
  draft.stigma += delta;
  draft.sect.redeemDay = draft.day;
  ctx.emit({ type: "stigma", delta, total: draft.stigma });
}

// ---------------------------------------------------------------------------
// What the other sections read (the character card, the ladder, the boards)

/** The sects this life betrayed: their disciples may challenge the player whatever the rank (section 3). */
export function betrayedSects(state: GameState): string[] {
  return [...new Set(state.sect.past.filter((p) => p.how === "betrayed").map((p) => p.id))];
}

/** The player's name is on the outlaws' board while they carry a stigma (section 4 scores it). */
export const isOutlaw = (state: GameState): boolean => state.stigma > 0;

// ---------------------------------------------------------------------------
// The exam

/**
 * Why `profile` will not examine the player, under the law: the wait after
 * leaving openly, a sect left before (it never takes them back), or one of the
 * nine and a stigma. null when the law does not stand in the way.
 */
export function lawExamReason(state: GameState, profile: SectProfile): Reason | null {
  const s = state.sect;
  if (s.rejoinDay !== null && state.day < s.rejoinDay) return { code: "exam_wait", day: s.rejoinDay };
  if (s.past.some((p) => p.id === profile.id)) return { code: "former_sect", sect: profile.id };
  if (state.stigma > 0 && profile.standing === "nine") return { code: "stigma_refused", sect: profile.id, stigma: state.stigma };
  return null;
}
