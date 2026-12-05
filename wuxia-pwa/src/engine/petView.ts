// What the companion beast's screen draws (P4-03), the stable's (ON-08), and
// the beast's part of the fight screen. Pure reads; the numbers come from
// pet.ts, so a screen and the rules cannot differ.
import type { GameData, Pet, PetGrade } from "../schema";
import { PET_LEVELS } from "../schema";
import { countItem } from "./derived";
import {
  type PetAbilityNow,
  abilityAt,
  bondFor,
  canFight,
  careOf,
  daysUnfed,
  feedLeft,
  feedOutcome,
  findEgg,
  findPet,
  follower,
  hungryOn,
  nextActRound,
  petFoods,
  petLevel,
  petPrice,
  stableCapacity,
  stableRoom,
  stableUsed,
  feedKeyOf,
} from "./pet";
import type { Verdict } from "./results";
import { PET, PET_GRADES } from "./rules";
import { canDo } from "./step";
import type { GameState, PetState } from "./state";

/** One item the beast eats, as the feeding list shows it. */
export interface PetFoodView {
  item: string;
  /** Carried in the bag. */
  have: number;
  /** Bond points one is worth to this beast (its care's bond rate applied). */
  points: number;
  /** One of the things it likes. */
  liked: boolean;
  /** Bond points feeding one now would really add: less when today's limit or the top level cuts it. */
  gain: number;
  verdict: Verdict;
}

export interface PetView {
  /** ON-08: the beast's key in the stable. */
  key: number;
  id: string;
  pet: Pet;
  /** ON-08 */
  grade: PetGrade;
  /** It follows the player (and fights). */
  following: boolean;
  /** The image to draw: the grown form once it has grown, else the young one. */
  art: string;
  grown: boolean;
  level: number;
  maxLevel: number;
  bond: number;
  /** Bond points where the current level starts, and where the next one does (null at the top). */
  from: number;
  next: number | null;
  /** What its ability does now (second ability folded in from PET.secondAt), and at the next level (null at the top). */
  ability: PetAbilityNow;
  nextAbility: PetAbilityNow | null;
  /** What the next level brings beyond numbers: its grown form, its second ability. */
  nextGrows: boolean;
  nextSecond: boolean;
  /** The second ability works now. */
  second: boolean;
  /** The level its form grows at, and its second ability comes at. */
  grownAt: number;
  secondAt: number;
  hungry: boolean;
  /** ON-08: it went hungry and sulks: no fighting until its bond is back at `sulkUntil`. */
  sulking: boolean;
  sulkUntil: number | null;
  /** It would fight beside the player now (were it the follower). */
  fights: boolean;
  /** Whole days since it was last fed (today not counted). */
  daysUnfed: number;
  /** Nights until it wakes hungry if not fed (1: tomorrow); null when it is hungry already. */
  hungryIn: number | null;
  fedToday: boolean;
  /** Bond points from feeding that still count today, of `feedLimit`. */
  feedLeft: number;
  feedLimit: number;
  /** Bond points from won fights already counted today, of `winLimit` (the follower's). */
  winsToday: number;
  winLimit: number;
  /** ON-08: what the market pays for it now. */
  price: number;
  /** ON-08: canDo of making it the follower, selling it, letting it go. */
  follow: Verdict;
  sell: Verdict;
  release: Verdict;
  /** Everything it eats, in items.json order: what is carried first is up to the screen. */
  foods: PetFoodView[];
}

/** The page of one kept beast. */
export function keptPetView(state: GameState, data: GameData, ps: PetState): PetView | null {
  const pet = findPet(data, ps.id);
  if (!pet) return null;
  const level = petLevel(ps.bond);
  const top = level >= PET_LEVELS;
  const on = hungryOn(state, data, ps.key);
  const care = careOf(pet);
  return {
    key: ps.key,
    id: pet.id,
    pet,
    grade: pet.grade,
    following: state.activePet === ps.key,
    art: (ps.grown ? pet.art[1] : pet.art[0]) ?? pet.art[0] ?? "",
    grown: ps.grown,
    level,
    maxLevel: PET_LEVELS,
    bond: ps.bond,
    from: bondFor(level) ?? 0,
    next: top ? null : bondFor(level + 1),
    ability: abilityAt(pet, level),
    nextAbility: top ? null : abilityAt(pet, level + 1),
    nextGrows: !top && !ps.grown && level + 1 >= PET.grownAt,
    nextSecond: !top && level + 1 === PET.secondAt,
    second: level >= PET.secondAt,
    grownAt: PET.grownAt,
    secondAt: PET.secondAt,
    hungry: ps.hungry,
    sulking: ps.sulking,
    sulkUntil: PET_GRADES[pet.grade].sulkUntil,
    fights: canFight(data, ps),
    daysUnfed: daysUnfed(state, ps.key),
    hungryIn: on === null ? null : Math.max(1, on - state.day),
    fedToday: ps.fedDay === state.day,
    feedLeft: feedLeft(state, data, ps.key),
    feedLimit: care.feedPerDay,
    winsToday: Object.hasOwn(state.daily, PET.winKey) ? (state.daily[PET.winKey] ?? 0) : 0,
    winLimit: PET.winsPerDay * PET.winBond,
    price: petPrice(data, ps),
    follow: canDo(state, data, { type: "pet_follow", pet: ps.key }),
    sell: canDo(state, data, { type: "pet_sell", pet: ps.key }),
    release: canDo(state, data, { type: "pet_release", pet: ps.key }),
    foods: petFoods(data, pet).map((item) => {
      const o = feedOutcome(state, data, item, ps.key);
      return {
        item,
        have: countItem(state, item),
        points: o?.points ?? 0,
        liked: o?.liked ?? false,
        gain: o?.gained ?? 0,
        // The follower is fed by the P4-03 action, with no key: its log entries stay as they were.
        verdict: canDo(state, data, state.activePet === ps.key ? { type: "feed_pet", item } : { type: "feed_pet", item, pet: ps.key }),
      };
    }),
  };
}

/** The follower's page (P4-03's companion beast); null for a player with no follower. */
export function petView(state: GameState, data: GameData): PetView | null {
  const ps = follower(state);
  return ps ? keptPetView(state, data, ps) : null;
}

/** ON-08: an egg carried, as the nest's list shows it. */
export interface EggView {
  item: string;
  have: number;
  hatchDays: number;
  /** The beasts it may hatch into, with their share (0 to 1). */
  hatches: { pet: string; share: number }[];
  /** canDo of laying it in the nest now. */
  verdict: Verdict;
}

/** ON-08: everything the stable's page draws. */
export interface StableView {
  /** Places at this house level, places taken (an egg counts), free places. */
  capacity: number;
  used: number;
  room: number;
  /** Every kept beast, in the order they came. */
  pets: PetView[];
  /** The follower's key, or null. */
  follower: number | null;
  /** The egg in the nest: its id, the day it hatches, nights left (1: on the next waking). null when empty. */
  nest: { egg: string; laidDay: number; hatchDay: number; nightsLeft: number } | null;
  /** Eggs in the bag that could be laid. */
  eggs: EggView[];
  /**
   * Beasts waiting for a place, first first. The screen offers the first one:
   * keep (when there is room), swap with a kept beast, or let it go.
   */
  arrivals: string[];
  /** canDo of taking the first waiting beast in with no swap, and of letting it go. null when none waits. */
  arrival: { keep: Verdict; letGo: Verdict } | null;
}

export function stableView(state: GameState, data: GameData): StableView {
  const eggs = data.items.flatMap((it) => {
    if (it.kind !== "egg") return [];
    const have = countItem(state, it.id);
    if (have < 1) return [];
    const total = it.hatches.reduce((a, h) => a + h.weight, 0);
    return [
      {
        item: it.id,
        have,
        hatchDays: it.hatchDays,
        hatches: it.hatches.map((h) => ({ pet: h.pet, share: total > 0 ? h.weight / total : 0 })),
        verdict: canDo(state, data, { type: "egg_incubate", item: it.id }),
      },
    ];
  });
  const nest = state.nest;
  return {
    capacity: stableCapacity(state),
    used: stableUsed(state),
    room: stableRoom(state),
    pets: state.pets.flatMap((p) => {
      const v = keptPetView(state, data, p);
      return v ? [v] : [];
    }),
    follower: state.activePet,
    nest: nest && findEgg(data, nest.egg) ? { ...nest, nightsLeft: Math.max(1, nest.hatchDay - state.day) } : null,
    eggs,
    arrivals: [...state.petArrivals],
    arrival:
      state.petArrivals.length === 0
        ? null
        : {
            keep: canDo(state, data, { type: "pet_arrival", keep: true, release: null }),
            letGo: canDo(state, data, { type: "pet_arrival", keep: false, release: null }),
          },
  };
}

/** ON-08: one beast at the market, with its price and whether it can be sold (the follower cannot). */
export interface PetSaleEntry {
  key: number;
  id: string;
  grade: PetGrade;
  level: number;
  price: number;
  verdict: Verdict;
}

export function petSaleView(state: GameState, data: GameData): PetSaleEntry[] {
  return state.pets.flatMap((p) => {
    const pet = findPet(data, p.id);
    if (!pet) return [];
    return [{ key: p.key, id: p.id, grade: pet.grade, level: petLevel(p.bond), price: petPrice(data, p), verdict: canDo(state, data, { type: "pet_sell", pet: p.key }) }];
  });
}

/** Today's food bond points already counted for the beast `key` (for a screen that shows the daily key). */
export function fedPointsToday(state: GameState, key: number): number {
  const p = state.pets.find((x) => x.key === key);
  if (!p) return 0;
  const k = feedKeyOf(p);
  return Object.hasOwn(state.daily, k) ? (state.daily[k] ?? 0) : 0;
}

/** The beast as the fight screen shows it. */
export interface FightPetView {
  id: string;
  pet: Pet;
  art: string;
  level: number;
  /** Hungry (or, ON-08, sulking): it sits fights out. */
  hungry: boolean;
  /** It fights in this one (false: it was hungry when the fight began, or the fight began before it joined). */
  inFight: boolean;
  ability: PetAbilityNow;
  /** The round it acts in next (counting the one about to be played), and how many rounds after this one that is (0: this round). null when it is not in the fight. */
  nextRound: number | null;
  roundsLeft: number | null;
  /** A shield beast stands guard: the next blow that would land on the player is its. */
  guard: boolean;
  /** It has acted in this fight. */
  acted: boolean;
}

/** The follower's part of the fight screen; null when there is no fight or no follower. */
export function fightPetView(state: GameState, data: GameData): FightPetView | null {
  const f = state.fight;
  const ps = follower(state);
  const pet = ps ? findPet(data, ps.id) : undefined;
  if (!f || !ps || !pet) return null;
  const level = petLevel(ps.bond);
  const ability = abilityAt(pet, level);
  // A beast that was hungry when the fight began is not in it (fight.pet is null).
  const fighting = f.pet !== null && canFight(data, ps);
  const nextRound = fighting ? nextActRound(f.round, ability.everyTurns) : null;
  return {
    id: pet.id,
    pet,
    art: (ps.grown ? pet.art[1] : pet.art[0]) ?? pet.art[0] ?? "",
    level,
    hungry: ps.hungry || ps.sulking,
    inFight: fighting,
    ability,
    nextRound,
    roundsLeft: nextRound === null ? null : nextRound - f.round,
    guard: f.pet?.guard ?? false,
    acted: f.pet?.acted ?? false,
  };
}
