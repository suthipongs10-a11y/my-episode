// P4-03: feeding a beast; ON-08: the stable (follower, selling, letting go,
// beasts waiting for a place) and eggs. The rules are pet.ts.
import type { ActionOf } from "../action";
import type { ActionHandler } from "../handler";
import {
  arrivalReason,
  feedPet as feed,
  feedReason,
  followReason,
  incubate,
  incubateReason,
  releasePet,
  releaseReason,
  sellPet,
  sellPetReason,
  setFollower,
  settleArrival,
} from "../pet";
import { PET_SALE, STABLE } from "../rules";

export const feedPet: ActionHandler<ActionOf<"feed_pet">> = {
  at: null,
  slots: 0,
  check: (state, data, { item, pet }) => feedReason(state, data, item, pet),
  apply(draft, data, { item, pet }, ctx) {
    feed(draft, data, item, pet, ctx);
  },
};

export const petFollow: ActionHandler<ActionOf<"pet_follow">> = {
  at: STABLE.place,
  slots: 0,
  check: (state, _data, { pet }) => followReason(state, pet),
  apply: (draft, _data, { pet }, ctx) => setFollower(draft, pet, ctx),
};

export const petSell: ActionHandler<ActionOf<"pet_sell">> = {
  at: PET_SALE.place,
  slots: 0,
  check: (state, _data, { pet }) => sellPetReason(state, pet),
  apply: (draft, data, { pet }, ctx) => sellPet(draft, data, pet, ctx),
};

export const petRelease: ActionHandler<ActionOf<"pet_release">> = {
  at: STABLE.place,
  slots: 0,
  check: (state, _data, { pet }) => releaseReason(state, pet),
  apply: (draft, _data, { pet }, ctx) => releasePet(draft, pet, ctx),
};

export const petArrival: ActionHandler<ActionOf<"pet_arrival">> = {
  at: null,
  slots: 0,
  check: (state, _data, { keep, release }) => arrivalReason(state, keep, release),
  apply: (draft, _data, { keep, release }, ctx) => settleArrival(draft, keep, release, ctx),
};

export const eggIncubate: ActionHandler<ActionOf<"egg_incubate">> = {
  at: STABLE.place,
  slots: 0,
  check: (state, data, { item }) => incubateReason(state, data, item),
  apply: (draft, data, { item }, ctx) => incubate(draft, data, item, ctx),
};
