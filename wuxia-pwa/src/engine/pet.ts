// Companion beasts (P4-03), outside the fight itself: gaining one, the bond
// and its five levels, feeding, hunger, and the bond a won fight gives. What a
// pet does inside a fight is combat/fight.ts (petAct, and the guard in
// foeMove), reading abilityAt() from here.
//
//   one pet       the first beast an event gives stays; another one refuses
//                 to stay beside it (pet_refused) and nothing changes.
//   bond          points within PET.levelAt's first and last entries; the
//                 level follows from them and can go down again. The grown
//                 form comes at PET.grownAt and stays for good.
//   feeding       anywhere, free. Food every pet eats is items.json `petFood`;
//                 a pet's `likes` adds PET.likedBonus to that, or names its own
//                 points for an item only it eats. Points that count in a day
//                 are capped (PET.feedPerDay): once used up, feeding is refused
//                 before any food is lost.
//   hunger        checked when a new day begins: PET.hungryAfterDays whole days
//                 unfed and it is hungry, and every new day it starts hungry
//                 costs PET.hungerLoss points. One feeding ends it.
//   a won fight   in which it acted at least once: PET.winBond, at most
//                 PET.winsPerDay a day.
//
// Nothing here names a pet or an item: they come from pets.json and items.json.
import type { CombatEffect, GameData, Pet, PetAbilityKind } from "../schema";
import { PET_LEVELS } from "../schema";
import { countItem, findItem } from "./derived";
import type { FightPet } from "./combat/fightState";
import type { StepContext } from "./handler";
import { changeItem, doneToday } from "./mutate";
import type { PetBondSource, Reason } from "./results";
import { PET } from "./rules";
import type { GameState, PetState } from "./state";

export function findPet(data: GameData, id: string): Pet | undefined {
  return data.pets.find((p) => p.id === id);
}

/** The bond points of the top level: no more are kept. */
export const maxBond = (): number => PET.levelAt[PET.levelAt.length - 1] ?? 0;
/** The bond points of level 1: no fewer are kept. */
export const minBond = (): number => PET.levelAt[0] ?? 0;

/** The bond level (1 to PET_LEVELS) of `bond` points. */
export function petLevel(bond: number): number {
  let level = 1;
  PET.levelAt.forEach((at, i) => {
    if (bond >= at) level = i + 1;
  });
  return Math.min(level, PET_LEVELS);
}

/** Bond points that reach `level`; null above the top level. */
export function bondFor(level: number): number | null {
  return PET.levelAt[level - 1] ?? null;
}

/** What the pet's ability does at one bond level, its second ability folded in from PET.secondAt. */
export type PetAbilityNow =
  | { kind: "strike"; everyTurns: number; mult: number; effects: readonly CombatEffect[] }
  | { kind: "shield"; everyTurns: number; absorb: number; reflect: number }
  | { kind: "kindle"; everyTurns: number; qi: number; burnTurns: number };

export function abilityAt(pet: Pet, level: number): PetAbilityNow {
  const i = Math.min(PET_LEVELS, Math.max(1, level)) - 1;
  const second = level >= PET.secondAt;
  const a = pet.ability;
  switch (a.kind) {
    case "strike": {
      const l = a.levels[i] ?? a.levels[0];
      return { kind: "strike", everyTurns: l?.everyTurns ?? 1, mult: l?.mult ?? 1, effects: second ? a.second.effects : [] };
    }
    case "shield": {
      const l = a.levels[i] ?? a.levels[0];
      return { kind: "shield", everyTurns: l?.everyTurns ?? 1, absorb: l?.absorb ?? 1, reflect: second ? a.second.reflect : 0 };
    }
    case "kindle": {
      const l = a.levels[i] ?? a.levels[0];
      return {
        kind: "kindle",
        everyTurns: l?.everyTurns ?? 1,
        qi: second ? a.second.qi : (l?.qi ?? 0),
        burnTurns: l?.burnTurns ?? 1,
      };
    }
  }
}

/** The ability kind of a pet id; null for an id the data does not have. */
export function abilityKind(data: GameData, id: string): PetAbilityKind | null {
  return findPet(data, id)?.ability.kind ?? null;
}

// ---------------------------------------------------------------------------
// Food

/** What one `item` is worth to `pet`, and whether it is a liked one; null when the pet does not eat it. */
export function foodPoints(data: GameData, pet: Pet, item: string): { points: number; liked: boolean } | null {
  const it = findItem(data, item);
  if (!it) return null;
  const base = it.kind === "material" || it.kind === "misc" ? it.petFood : undefined;
  const like = pet.likes.find((l) => l.item === item);
  if (like?.points !== undefined) return { points: like.points, liked: true };
  if (base === undefined) return null;
  if (like) return { points: base + Math.floor(base * PET.likedBonus), liked: true };
  return { points: base, liked: false };
}

/** Every item `pet` eats, in items.json order. */
export function petFoods(data: GameData, pet: Pet): string[] {
  return data.items.filter((it) => foodPoints(data, pet, it.id) !== null).map((it) => it.id);
}

/** Bond points from feeding that may still count today. */
export function feedLeft(state: GameState): number {
  return Math.max(0, PET.feedPerDay - doneToday(state, PET.feedKey));
}

/** Why `item` cannot be fed now, or null. */
export function feedReason(state: GameState, data: GameData, item: string): Reason | null {
  const pet = state.pet ? findPet(data, state.pet.id) : undefined;
  if (!state.pet || !pet) return { code: "no_pet" };
  if (!findItem(data, item)) return { code: "unknown_item", item };
  if (!foodPoints(data, pet, item)) return { code: "pet_wont_eat", pet: pet.id, item };
  const have = countItem(state, item);
  if (have < 1) return { code: "not_enough_items", item, need: 1, have };
  if (feedLeft(state) <= 0) return { code: "pet_feed_limit", limit: PET.feedPerDay };
  return null;
}

/** What feeding `item` now would do: points it is worth, points counted today, bond gained. */
export function feedOutcome(state: GameState, data: GameData, item: string): { points: number; liked: boolean; counted: number; gained: number } | null {
  const pet = state.pet ? findPet(data, state.pet.id) : undefined;
  const food = pet ? foodPoints(data, pet, item) : null;
  if (!state.pet || !food) return null;
  const counted = Math.min(food.points, feedLeft(state));
  const gained = Math.max(0, Math.min(counted, maxBond() - state.pet.bond));
  return { ...food, counted, gained };
}

// ---------------------------------------------------------------------------
// Changes

/** Moves the bond by `delta` within its range and reports it, with the level and the grown form it leads to. */
export function changeBond(draft: GameState, delta: number, source: PetBondSource, ctx: StepContext): void {
  const pet = draft.pet;
  if (!pet) return;
  const before = pet.bond;
  const bond = Math.min(maxBond(), Math.max(minBond(), before + delta));
  if (bond === before) return;
  const from = petLevel(before);
  pet.bond = bond;
  const level = petLevel(bond);
  ctx.emit({ type: "pet_bond", pet: pet.id, delta: bond - before, bond, level, source });
  if (level !== from) ctx.emit({ type: "pet_level", pet: pet.id, level, from });
  if (!pet.grown && level >= PET.grownAt) {
    pet.grown = true;
    ctx.emit({ type: "pet_grown", pet: pet.id });
  }
}

/** A new companion, from an event's `unlock` of a pet. The first one stays; another refuses. */
export function gainPet(draft: GameState, data: GameData, id: string, ctx: StepContext): void {
  if (!findPet(data, id)) return;
  if (draft.pet !== null) {
    if (draft.pet.id !== id) ctx.emit({ type: "pet_refused", pet: id, current: draft.pet.id });
    return;
  }
  if (!draft.unlocked.pets.includes(id)) draft.unlocked.pets.push(id);
  ctx.emit({ type: "unlocked", kind: "pet", id });
  draft.pet = newPetState(id, draft.day);
  ctx.emit({ type: "pet_joined", pet: id });
}

export function newPetState(id: string, day: number): PetState {
  return { id, bond: minBond(), fedDay: day, grown: false, hungry: false };
}

/** Feeds `item`. Callers have checked feedReason(). */
export function feedPet(draft: GameState, data: GameData, item: string, ctx: StepContext): void {
  const pet = draft.pet;
  const outcome = feedOutcome(draft, data, item);
  if (!pet || !outcome) return;
  changeItem(draft, item, -1, ctx);
  draft.daily[PET.feedKey] = doneToday(draft, PET.feedKey) + outcome.counted;
  ctx.emit({ type: "pet_fed", pet: pet.id, item, points: outcome.points, counted: outcome.counted, gained: outcome.gained, liked: outcome.liked });
  changeBond(draft, outcome.gained, "feed", ctx);
  pet.fedDay = draft.day;
  if (pet.hungry) {
    pet.hungry = false;
    ctx.emit({ type: "pet_sated", pet: pet.id });
  }
}

/** Whole days since the pet was last fed, today not counted. */
export function daysUnfed(state: GameState): number {
  return state.pet ? Math.max(0, state.day - state.pet.fedDay - 1) : 0;
}

/** The day at whose start an unfed pet turns hungry; null when it is hungry already or there is none. */
export function hungryOn(state: GameState): number | null {
  if (!state.pet || state.pet.hungry) return null;
  return state.pet.fedDay + PET.hungryAfterDays + 1;
}

/** A new day began (state.day is the new day): hunger, and its cost. */
export function passPetDay(draft: GameState, ctx: StepContext): void {
  const pet = draft.pet;
  if (!pet) return;
  const days = daysUnfed(draft);
  if (!pet.hungry && days >= PET.hungryAfterDays) {
    pet.hungry = true;
    ctx.emit({ type: "pet_hungry", pet: pet.id, days });
  }
  if (pet.hungry) changeBond(draft, -PET.hungerLoss, "hunger", ctx);
}

/** The beast as it enters a fight: null when there is none, or it is hungry. */
export function fightPetOf(state: GameState, data: GameData): FightPet | null {
  if (!state.pet || state.pet.hungry || !findPet(data, state.pet.id)) return null;
  return { id: state.pet.id, acted: false, guard: false };
}

/** A fight was won with the beast having acted in it. */
export function petWonFight(draft: GameState, ctx: StepContext): void {
  if (!draft.pet) return;
  const today = doneToday(draft, PET.winKey);
  if (today >= PET.winsPerDay * PET.winBond) return;
  const gain = Math.min(PET.winBond, PET.winsPerDay * PET.winBond - today);
  draft.daily[PET.winKey] = today + gain;
  changeBond(draft, gain, "fight", ctx);
}

/** Bond points an event's effect adds or takes. */
export function eventBond(draft: GameState, delta: number, ctx: StepContext): void {
  changeBond(draft, delta, "event", ctx);
}

/** The round number (from `round` on) in which an ability acting every `every` rounds acts next. */
export function nextActRound(round: number, every: number): number {
  return Math.ceil(round / every) * every;
}
