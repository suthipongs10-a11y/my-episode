// ON-09: a journey to another city, and a night at the inn (the bed away from
// home). The rules are in ../journey.ts; the roads and prices in the data.
import type { ActionOf } from "../action";
import type { ActionHandler } from "../handler";
import { innPrice, innRestRefusal, journeyRefusal, routeBetween, travelOf } from "../journey";
import { changeCoins } from "../mutate";
import { beginNewDay, restore } from "./home";

/**
 * Free of slots (it spends whole days instead), so also after the night one.
 * The coins are paid on leaving; each day on the road is a new day as
 * sleeping starts one (statuses, the sect, the stable, the day's counts), but
 * with no bed: hp and casting qi are not refilled. The player then stands at
 * the village square of `to` at dawn.
 */
export const journey: ActionHandler<ActionOf<"journey">> = {
  at: null,
  slots: 0,
  check: (state, data, { to }) => journeyRefusal(state, data, to),
  apply(draft, data, { to }, ctx) {
    const road = routeBetween(data, draft.cityNow, to);
    if (!road) return;
    const from = draft.cityNow;
    changeCoins(draft, -road.coins, ctx);
    // Loot is only at risk on the outing it was found in: leaving the place banks it.
    draft.outing = {};
    for (let d = 0; d < road.days; d++) beginNewDay(draft, data, ctx);
    draft.cityNow = to;
    draft.location = travelOf(data).from;
    ctx.emit({ type: "journeyed", from, to, days: road.days, coins: road.coins });
  },
};

/** Any slot, even after the night one: the inn's price paid, then the next day at dawn, rested as at home. */
export const innRest: ActionHandler<ActionOf<"inn_rest">> = {
  at: null,
  slots: 0,
  check: (state, data) => innRestRefusal(state, data),
  apply(draft, data, _action, ctx) {
    const coins = innPrice(draft, data);
    changeCoins(draft, -coins, ctx);
    ctx.emit({ type: "inn_rested", place: draft.location, coins });
    beginNewDay(draft, data, ctx);
    restore(draft, data, ctx);
  },
};
