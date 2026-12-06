// Walking between the places of the village: free, also after the night slot,
// and only to places whose unlock condition holds. ON-09: away from the home
// city the house is not the player's, and the sect yard is open to that
// city's disciples only (journey.ts awayRefusal).
import type { ActionOf } from "../action";
import { unmetParts } from "../conditions";
import { findLocation } from "../derived";
import type { ActionHandler } from "../handler";
import { awayRefusal } from "../journey";

export const travel: ActionHandler<ActionOf<"travel">> = {
  at: null,
  slots: 0,
  check(state, data, { to }) {
    const place = findLocation(data, to);
    if (!place) return { code: "unknown_location", location: to };
    if (state.location === to) return { code: "already_here", location: to };
    const away = awayRefusal(state, data, to);
    if (away) return away;
    const unmet = unmetParts(place.unlock, state, data);
    if (Object.keys(unmet).length > 0) return { code: "location_locked", location: to, unmet };
    return null;
  },
  apply(draft, _data, { to }, ctx) {
    const from = draft.location;
    draft.location = to;
    // Loot is only at risk on the outing it was found in: leaving the place banks it.
    draft.outing = {};
    ctx.emit({ type: "traveled", from, to });
  },
};
