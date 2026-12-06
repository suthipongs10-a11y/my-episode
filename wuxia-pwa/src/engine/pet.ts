// Companion beasts (P4-03) and the stable (ON-08), outside the fight itself:
// gaining one, the bond and its five levels, feeding, hunger, the follower,
// selling and letting go, and eggs. What a beast does inside a fight is
// combat/fight.ts (petAct, and the guard in foeMove), reading abilityAt() from
// here; only the follower fights.
//
//   the stable    every beast kept (state.pets), up to stableCapacity() by
//                 the house level, an egg in the nest taking one place. One
//                 of them is the follower (state.activePet), changed at home.
//                 A beast that comes while the stable is full waits in
//                 state.petArrivals until the player takes it in (giving one
//                 kept up) or lets it go: none is lost unasked.
//   bond          points within PET.levelAt's first and last entries; the
//                 level follows from them and can go down again. The grown
//                 form comes at PET.grownAt and stays for good.
//   care          each beast's keeping is pets.json `care`, every key left
//                 out being rules.ts PET's number (careOf).
//   feeding       anywhere, free, one beast at a time. Food every beast eats
//                 is items.json `petFood`; a beast's `likes` adds
//                 PET.likedBonus to that, or names its own points for an item
//                 only it eats; a beast with care.onlyLikes eats nothing else.
//                 The points are x care.bondRate. Points that count in a day
//                 are capped per beast (care.feedPerDay): once used up,
//                 feeding is refused before any food is lost.
//   hunger        checked for every beast when a new day begins:
//                 care.hungryAfterDays whole days unfed and it is hungry, and
//                 every new day it starts hungry costs care.hungerLoss points.
//                 One feeding ends it. A beast of a grade that sulks
//                 (rules.ts PET_GRADES) then refuses to fight until its bond
//                 is back at that grade's level.
//   a won fight   in which the follower acted at least once: PET.winBond, at
//                 most PET.winsPerDay a day.
//   eggs          laid in the nest at home, one at a time, in a free place of
//                 the stable; on the first waking from hatchDays days after,
//                 one beast of its `hatches` is drawn with the step's random
//                 generator and takes the nest's place.
//
// Nothing here names a beast or an item: they come from pets.json and items.json.
import type { CombatEffect, EggItem, GameData, Pet, PetAbilityKind, PetCare } from "../schema";
import { PET_LEVELS } from "../schema";
import { countItem, findItem } from "./derived";
import type { FightPet } from "./combat/fightState";
import type { StepContext } from "./handler";
import { changeCoins, changeItem, doneToday } from "./mutate";
import type { PetBondSource, Reason } from "./results";
import { PET, PET_GRADES, PET_SALE, STABLE } from "./rules";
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

/** ON-08: how a beast is kept, every number filled in (care left out: rules.ts PET). */
export function careOf(pet: Pet | undefined): Required<PetCare> {
  const c = pet?.care ?? {};
  return {
    bondRate: c.bondRate ?? 1,
    hungryAfterDays: c.hungryAfterDays ?? PET.hungryAfterDays,
    hungerLoss: c.hungerLoss ?? PET.hungerLoss,
    feedPerDay: c.feedPerDay ?? PET.feedPerDay,
    onlyLikes: c.onlyLikes ?? false,
  };
}

// ---------------------------------------------------------------------------
// The stable

/** The beast that follows the player and fights; null for none. */
export function follower(state: GameState): PetState | null {
  return state.activePet === null ? null : (state.pets.find((p) => p.key === state.activePet) ?? null);
}

/** The kept beast with this key. */
export function keptPet(state: GameState, key: number): PetState | undefined {
  return state.pets.find((p) => p.key === key);
}

/** The beast a pet-targeting action means: `key`, or the follower when absent. */
function targetOf(state: GameState, key: number | undefined): PetState | undefined {
  return key === undefined ? (follower(state) ?? undefined) : keptPet(state, key);
}

/** Places of the stable at the current house level. */
export function stableCapacity(state: GameState): number {
  const caps = STABLE.capacity;
  return caps[Math.min(Math.max(1, state.homeLevel), caps.length) - 1] ?? caps[caps.length - 1] ?? 0;
}

/** Places taken: the beasts kept, and the egg in the nest. */
export function stableUsed(state: GameState): number {
  return state.pets.length + (state.nest === null ? 0 : 1);
}

/** Free places of the stable. */
export function stableRoom(state: GameState): number {
  return Math.max(0, stableCapacity(state) - stableUsed(state));
}

/** The key the next beast kept gets. */
function nextKey(state: GameState): number {
  return state.pets.reduce((m, p) => Math.max(m, p.key), 0) + 1;
}

/** It fights beside the player: not hungry, not sulking, and a beast the data knows. */
export function canFight(data: GameData, p: PetState | null): boolean {
  return p !== null && !p.hungry && !p.sulking && findPet(data, p.id) !== undefined;
}

/** The daily key counting today's food bond points of one beast. */
export function feedKeyOf(p: PetState): string {
  return `${PET.feedKey}_${p.key}`;
}

// ---------------------------------------------------------------------------
// Food

/** What one `item` is worth to `pet` (before care.bondRate), and whether it is a liked one; null when the pet does not eat it. */
export function foodPoints(data: GameData, pet: Pet, item: string): { points: number; liked: boolean } | null {
  const it = findItem(data, item);
  if (!it) return null;
  const base = it.kind === "material" || it.kind === "misc" ? it.petFood : undefined;
  const like = pet.likes.find((l) => l.item === item);
  if (like?.points !== undefined) return { points: like.points, liked: true };
  if (base === undefined) return null;
  if (like) return { points: base + Math.floor(base * PET.likedBonus), liked: true };
  if (careOf(pet).onlyLikes) return null;
  return { points: base, liked: false };
}

/** Bond points one `item` gives `pet` once its care's bond rate is applied; null when it does not eat it. */
export function feedPoints(data: GameData, pet: Pet, item: string): { points: number; liked: boolean } | null {
  const food = foodPoints(data, pet, item);
  if (!food) return null;
  const rate = careOf(pet).bondRate;
  return { points: rate === 1 ? food.points : Math.max(1, Math.round(food.points * rate)), liked: food.liked };
}

/** Every item `pet` eats, in items.json order. */
export function petFoods(data: GameData, pet: Pet): string[] {
  return data.items.filter((it) => foodPoints(data, pet, it.id) !== null).map((it) => it.id);
}

/** Bond points from feeding that may still count today for one beast (the follower when `key` is absent). */
export function feedLeft(state: GameState, data: GameData, key?: number): number {
  const ps = targetOf(state, key);
  if (!ps) return 0;
  return Math.max(0, careOf(findPet(data, ps.id)).feedPerDay - doneToday(state, feedKeyOf(ps)));
}

/** Why `item` cannot be fed to the beast `key` (the follower when absent) now, or null. */
export function feedReason(state: GameState, data: GameData, item: string, key?: number): Reason | null {
  const ps = targetOf(state, key);
  if (key !== undefined && !ps) return { code: "unknown_beast", key };
  const pet = ps ? findPet(data, ps.id) : undefined;
  if (!ps || !pet) return { code: "no_pet" };
  if (!findItem(data, item)) return { code: "unknown_item", item };
  if (!feedPoints(data, pet, item)) return { code: "pet_wont_eat", pet: pet.id, item };
  const have = countItem(state, item);
  if (have < 1) return { code: "not_enough_items", item, need: 1, have };
  if (feedLeft(state, data, ps.key) <= 0) return { code: "pet_feed_limit", limit: careOf(pet).feedPerDay };
  return null;
}

/** What feeding `item` to the beast `key` (the follower when absent) now would do: points it is worth, points counted today, bond gained. */
export function feedOutcome(
  state: GameState,
  data: GameData,
  item: string,
  key?: number,
): { points: number; liked: boolean; counted: number; gained: number } | null {
  const ps = targetOf(state, key);
  const pet = ps ? findPet(data, ps.id) : undefined;
  const food = pet ? feedPoints(data, pet, item) : null;
  if (!ps || !food) return null;
  const counted = Math.min(food.points, feedLeft(state, data, ps.key));
  const gained = Math.max(0, Math.min(counted, maxBond() - ps.bond));
  return { ...food, counted, gained };
}

// ---------------------------------------------------------------------------
// Changes

/** Moves one beast's bond by `delta` within its range and reports it, with the level and the grown form it leads to. */
export function changeBondOf(draft: GameState, data: GameData, pet: PetState, delta: number, source: PetBondSource, ctx: StepContext): void {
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
  settleSulk(draft, data, pet, ctx);
}

/** The follower's bond, as P4-03 had it. */
export function changeBond(draft: GameState, data: GameData, delta: number, source: PetBondSource, ctx: StepContext): void {
  const pet = follower(draft);
  if (pet) changeBondOf(draft, data, pet, delta, source, ctx);
}

/** A sulking beast that is fed and back at its grade's level fights again. */
function settleSulk(_draft: GameState, data: GameData, pet: PetState, ctx: StepContext): void {
  if (!pet.sulking || pet.hungry) return;
  const grade = findPet(data, pet.id)?.grade;
  const until = grade ? (PET_GRADES[grade].sulkUntil ?? 0) : 0;
  if (petLevel(pet.bond) < until) return;
  pet.sulking = false;
  ctx.emit({ type: "pet_sulk_over", pet: pet.id });
}

export function newPetState(id: string, day: number, key = 1): PetState {
  return { key, id, bond: minBond(), fedDay: day, grown: false, hungry: false, sulking: false };
}

/** Puts a new beast in the stable (callers made sure there is room); it follows when none does. */
function house(draft: GameState, id: string, ctx: StepContext): PetState {
  const ps = newPetState(id, draft.day, nextKey(draft));
  draft.pets.push(ps);
  if (draft.activePet === null) {
    draft.activePet = ps.key;
    ctx.emit({ type: "pet_joined", pet: id });
  } else {
    ctx.emit({ type: "pet_stabled", pet: id, key: ps.key });
  }
  return ps;
}

/**
 * A new beast, from an event's `unlock` of a pet. It joins the stable (and
 * follows when none does); a full stable keeps it waiting for the player's choice.
 */
export function gainPet(draft: GameState, data: GameData, id: string, ctx: StepContext): void {
  if (!findPet(data, id)) return;
  if (!draft.unlocked.pets.includes(id)) {
    draft.unlocked.pets.push(id);
    ctx.emit({ type: "unlocked", kind: "pet", id });
  }
  if (stableRoom(draft) > 0) house(draft, id, ctx);
  else {
    draft.petArrivals.push(id);
    ctx.emit({ type: "pet_waiting", pet: id, capacity: stableCapacity(draft) });
  }
}

/** Feeds `item` to the beast `key` (the follower when absent). Callers have checked feedReason(). */
export function feedPet(draft: GameState, data: GameData, item: string, key: number | undefined, ctx: StepContext): void {
  const pet = targetOf(draft, key);
  const outcome = feedOutcome(draft, data, item, key);
  if (!pet || !outcome) return;
  changeItem(draft, item, -1, ctx);
  const fk = feedKeyOf(pet);
  draft.daily[fk] = doneToday(draft, fk) + outcome.counted;
  ctx.emit({ type: "pet_fed", pet: pet.id, item, points: outcome.points, counted: outcome.counted, gained: outcome.gained, liked: outcome.liked });
  changeBondOf(draft, data, pet, outcome.gained, "feed", ctx);
  pet.fedDay = draft.day;
  if (pet.hungry) {
    pet.hungry = false;
    ctx.emit({ type: "pet_sated", pet: pet.id });
  }
  settleSulk(draft, data, pet, ctx);
}

/** Whole days since the beast (the follower when absent) was last fed, today not counted. */
export function daysUnfed(state: GameState, key?: number): number {
  const p = targetOf(state, key);
  return p ? Math.max(0, state.day - p.fedDay - 1) : 0;
}

/** The day at whose start an unfed beast (the follower when absent) turns hungry; null when it is hungry already or there is none. */
export function hungryOn(state: GameState, data: GameData, key?: number): number | null {
  const p = targetOf(state, key);
  if (!p || p.hungry) return null;
  return p.fedDay + careOf(findPet(data, p.id)).hungryAfterDays + 1;
}

/** A new day began (state.day is the new day): hunger and its cost for every beast kept, then the egg in the nest. */
export function passPetDay(draft: GameState, data: GameData, ctx: StepContext): void {
  for (const pet of draft.pets) {
    const care = careOf(findPet(data, pet.id));
    const days = Math.max(0, draft.day - pet.fedDay - 1);
    if (!pet.hungry && days >= care.hungryAfterDays) {
      pet.hungry = true;
      ctx.emit({ type: "pet_hungry", pet: pet.id, days });
      const grade = findPet(data, pet.id)?.grade;
      if (grade !== undefined && PET_GRADES[grade].sulkUntil !== null && !pet.sulking) {
        pet.sulking = true;
        ctx.emit({ type: "pet_sulking", pet: pet.id, until: PET_GRADES[grade].sulkUntil ?? 0 });
      }
    }
    if (pet.hungry) changeBondOf(draft, data, pet, -care.hungerLoss, "hunger", ctx);
  }
  hatchNest(draft, data, ctx);
}

/** The beast as it enters a fight: the follower, unless there is none or it will not fight. */
export function fightPetOf(state: GameState, data: GameData): FightPet | null {
  const p = follower(state);
  if (!p || !canFight(data, p)) return null;
  return { id: p.id, acted: false, guard: false };
}

/** A fight was won with the follower having acted in it. */
export function petWonFight(draft: GameState, data: GameData, ctx: StepContext): void {
  if (!follower(draft)) return;
  const today = doneToday(draft, PET.winKey);
  if (today >= PET.winsPerDay * PET.winBond) return;
  const gain = Math.min(PET.winBond, PET.winsPerDay * PET.winBond - today);
  draft.daily[PET.winKey] = today + gain;
  changeBond(draft, data, gain, "fight", ctx);
}

/** Bond points an event's effect adds or takes: the follower's. */
export function eventBond(draft: GameState, data: GameData, delta: number, ctx: StepContext): void {
  changeBond(draft, data, delta, "event", ctx);
}

/** The round number (from `round` on) in which an ability acting every `every` rounds acts next. */
export function nextActRound(round: number, every: number): number {
  return Math.ceil(round / every) * every;
}

// ---------------------------------------------------------------------------
// Follower, selling, letting go, arrivals

export function followReason(state: GameState, key: number): Reason | null {
  if (!keptPet(state, key)) return { code: "unknown_beast", key };
  return state.activePet === key ? { code: "already_following", key } : null;
}

export function setFollower(draft: GameState, key: number, ctx: StepContext): void {
  const p = keptPet(draft, key);
  if (!p) return;
  const from = draft.activePet;
  draft.activePet = key;
  ctx.emit({ type: "pet_follows", pet: p.id, key, from });
}

/** What a kept beast fetches at the market now. */
export function petPrice(data: GameData, p: PetState): number {
  const grade = findPet(data, p.id)?.grade;
  if (!grade) return 0;
  return Math.floor(PET_SALE.base * PET_GRADES[grade].sellMult * (1 + PET_SALE.perLevel * (petLevel(p.bond) - 1)));
}

export function sellPetReason(state: GameState, key: number): Reason | null {
  if (!keptPet(state, key)) return { code: "unknown_beast", key };
  return state.activePet === key ? { code: "pet_is_follower", key } : null;
}

export function releaseReason(state: GameState, key: number): Reason | null {
  return keptPet(state, key) ? null : { code: "unknown_beast", key };
}

/** Takes one beast out of the stable; the follower's place is left empty. */
function removePet(draft: GameState, key: number): PetState | undefined {
  const i = draft.pets.findIndex((p) => p.key === key);
  const [p] = i < 0 ? [] : draft.pets.splice(i, 1);
  if (draft.activePet === key) draft.activePet = null;
  return p;
}

export function sellPet(draft: GameState, data: GameData, key: number, ctx: StepContext): void {
  const p = keptPet(draft, key);
  if (!p) return;
  const price = petPrice(data, p);
  removePet(draft, key);
  ctx.emit({ type: "pet_sold", pet: p.id, key, price });
  changeCoins(draft, price, ctx);
}

export function releasePet(draft: GameState, key: number, ctx: StepContext): void {
  const p = removePet(draft, key);
  if (p) ctx.emit({ type: "pet_released", pet: p.id, key });
}

/**
 * The first waiting beast: taken in (`keep`), giving up the kept beast
 * `release` when the stable has no room, or let go.
 */
export function arrivalReason(state: GameState, keep: boolean, release: number | null): Reason | null {
  if (state.petArrivals.length === 0) return { code: "no_arrival" };
  if (!keep) return release === null ? null : { code: "invalid_action", detail: "release: only when keeping" };
  if (release !== null) return keptPet(state, release) ? null : { code: "unknown_beast", key: release };
  return stableRoom(state) > 0 ? null : { code: "stable_full", capacity: stableCapacity(state) };
}

export function settleArrival(draft: GameState, keep: boolean, release: number | null, ctx: StepContext): void {
  const id = draft.petArrivals.shift();
  if (id === undefined) return;
  if (!keep) {
    ctx.emit({ type: "pet_let_go", pet: id });
    return;
  }
  if (release !== null) releasePet(draft, release, ctx);
  house(draft, id, ctx);
}

// ---------------------------------------------------------------------------
// Eggs

export function findEgg(data: GameData, id: string): EggItem | undefined {
  const it = findItem(data, id);
  return it?.kind === "egg" ? it : undefined;
}

export function incubateReason(state: GameState, data: GameData, item: string): Reason | null {
  if (!findItem(data, item)) return { code: "unknown_item", item };
  if (!findEgg(data, item)) return { code: "not_an_egg", item };
  const have = countItem(state, item);
  if (have < 1) return { code: "not_enough_items", item, need: 1, have };
  if (state.nest !== null) return { code: "nest_taken", egg: state.nest.egg };
  return stableRoom(state) > 0 ? null : { code: "stable_full", capacity: stableCapacity(state) };
}

export function incubate(draft: GameState, data: GameData, item: string, ctx: StepContext): void {
  const egg = findEgg(data, item);
  if (!egg) return;
  changeItem(draft, item, -1, ctx);
  draft.nest = { egg: item, laidDay: draft.day, hatchDay: draft.day + egg.hatchDays };
  ctx.emit({ type: "egg_laid", egg: item, hatchDay: draft.nest.hatchDay });
}

/** The egg in the nest hatches on waking from its hatch day on: one of its beasts, drawn by weight. */
export function hatchNest(draft: GameState, data: GameData, ctx: StepContext): void {
  const nest = draft.nest;
  if (!nest || draft.day < nest.hatchDay) return;
  const egg = findEgg(data, nest.egg);
  draft.nest = null;
  const hatch = egg ? ctx.rng.pick(egg.hatches.filter((h) => findPet(data, h.pet)), (h) => h.weight) : undefined;
  if (!hatch) return;
  ctx.emit({ type: "egg_hatched", egg: nest.egg, pet: hatch.pet });
  gainPet(draft, data, hatch.pet, ctx);
}

/** The eggs exploring the hunting ground of the city the player is in (ON-09) can turn up, each with its chance. */
export function eggFinds(state: GameState, data: GameData): { egg: string; chance: number }[] {
  return data.items.flatMap((it) => (it.kind === "egg" && it.find?.city === state.cityNow ? [{ egg: it.id, chance: it.find.explore }] : []));
}

/** After exploring: each egg of this city's ground is found with its chance (one draw each). */
export function findEggs(draft: GameState, data: GameData, ctx: StepContext): void {
  for (const f of eggFinds(draft, data)) {
    if (!ctx.rng.chance(f.chance)) continue;
    ctx.emit({ type: "egg_found", egg: f.egg });
    changeItem(draft, f.egg, 1, ctx);
  }
}
