// What the companion beast's screen draws (P4-03), and the beast's part of the
// fight screen. Pure reads; the numbers come from pet.ts, so a screen and the
// rules cannot differ.
import type { GameData, Pet } from "../schema";
import { PET_LEVELS } from "../schema";
import { countItem } from "./derived";
import { type PetAbilityNow, abilityAt, bondFor, daysUnfed, feedLeft, feedOutcome, findPet, hungryOn, nextActRound, petFoods, petLevel } from "./pet";
import type { Verdict } from "./results";
import { PET } from "./rules";
import { canDo } from "./step";
import type { GameState } from "./state";

/** One item the beast eats, as the feeding list shows it. */
export interface PetFoodView {
  item: string;
  /** Carried in the bag. */
  have: number;
  /** Bond points one is worth to this beast. */
  points: number;
  /** One of the things it likes. */
  liked: boolean;
  /** Bond points feeding one now would really add: less when today's limit or the top level cuts it. */
  gain: number;
  verdict: Verdict;
}

export interface PetView {
  id: string;
  pet: Pet;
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
  /** Whole days since it was last fed (today not counted). */
  daysUnfed: number;
  /** Nights until it wakes hungry if not fed (1: tomorrow); null when it is hungry already. */
  hungryIn: number | null;
  fedToday: boolean;
  /** Bond points from feeding that still count today, of `feedLimit`. */
  feedLeft: number;
  feedLimit: number;
  /** Bond points from won fights already counted today, of `winLimit`. */
  winsToday: number;
  winLimit: number;
  /** Everything it eats, in items.json order: what is carried first is up to the screen. */
  foods: PetFoodView[];
}

/** The companion beast's page; null for a player who keeps none. */
export function petView(state: GameState, data: GameData): PetView | null {
  const ps = state.pet;
  const pet = ps ? findPet(data, ps.id) : undefined;
  if (!ps || !pet) return null;
  const level = petLevel(ps.bond);
  const top = level >= PET_LEVELS;
  const on = hungryOn(state);
  return {
    id: pet.id,
    pet,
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
    daysUnfed: daysUnfed(state),
    hungryIn: on === null ? null : Math.max(1, on - state.day),
    fedToday: ps.fedDay === state.day,
    feedLeft: feedLeft(state),
    feedLimit: PET.feedPerDay,
    winsToday: Object.hasOwn(state.daily, PET.winKey) ? (state.daily[PET.winKey] ?? 0) : 0,
    winLimit: PET.winsPerDay * PET.winBond,
    foods: petFoods(data, pet).map((item) => {
      const o = feedOutcome(state, data, item);
      return {
        item,
        have: countItem(state, item),
        points: o?.points ?? 0,
        liked: o?.liked ?? false,
        gain: o?.gained ?? 0,
        verdict: canDo(state, data, { type: "feed_pet", item }),
      };
    }),
  };
}

/** The beast as the fight screen shows it. */
export interface FightPetView {
  id: string;
  pet: Pet;
  art: string;
  level: number;
  /** Hungry: it sits fights out until fed. */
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

/** The beast's part of the fight screen; null when there is no fight or no beast. */
export function fightPetView(state: GameState, data: GameData): FightPetView | null {
  const f = state.fight;
  const ps = state.pet;
  const pet = ps ? findPet(data, ps.id) : undefined;
  if (!f || !ps || !pet) return null;
  const level = petLevel(ps.bond);
  const ability = abilityAt(pet, level);
  // A beast that was hungry when the fight began is not in it (fight.pet is null).
  const fighting = f.pet !== null && !ps.hungry;
  const nextRound = fighting ? nextActRound(f.round, ability.everyTurns) : null;
  return {
    id: pet.id,
    pet,
    art: (ps.grown ? pet.art[1] : pet.art[0]) ?? pet.art[0] ?? "",
    level,
    hungry: ps.hungry,
    inFight: fighting,
    ability,
    nextRound,
    roundsLeft: nextRound === null ? null : nextRound - f.round,
    guard: f.pet?.guard ?? false,
    acted: f.pet?.acted ?? false,
  };
}
