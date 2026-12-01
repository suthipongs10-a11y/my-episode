// P4-03: feeding the companion beast. Anywhere, free; the rules are pet.ts.
import type { ActionOf } from "../action";
import type { ActionHandler } from "../handler";
import { feedPet as feed, feedReason } from "../pet";

export const feedPet: ActionHandler<ActionOf<"feed_pet">> = {
  at: null,
  slots: 0,
  check: (state, data, { item }) => feedReason(state, data, item),
  apply(draft, data, { item }, ctx) {
    feed(draft, data, item, ctx);
  },
};
