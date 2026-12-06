// Which picture the market screens show. The art pack for them (bg_market_stalls,
// bg_auction_hall, bg_auction_counter, cg_act_stall_*, cg_act_auction_*) may not
// be imported yet: each place lists its pictures best first, and the first one
// the registry holds is used. The existing market picture is the last resort.
import manifest from "../../data/art-manifest.json";
import { isRegisteredArt } from "../components/Art";

const files = Object.keys((manifest as { files: Record<string, unknown> }).files);

/** The first of `paths` that is registered, else null. */
export function firstArt(paths: readonly string[]): string | null {
  return paths.find((p) => isRegisteredArt(p)) ?? null;
}

/** A hero picture of an activity by its name prefix (cg/cg_act_<prefix>…), preferring the player's own look (_f / _m). */
export function actArt(prefix: string, hero: "f" | "m"): string | null {
  const all = files.filter((f) => f.startsWith(`cg/cg_act_${prefix}`));
  return all.find((f) => f.endsWith(`_${hero}.webp`)) ?? all[0] ?? null;
}

export const STALLS_BG = ["bg/bg_market_stalls.webp", "bg/bg_market.webp"] as const;
export const HALL_BG = ["bg/bg_auction_hall.webp", "bg/bg_auction_house.webp", "bg/bg_market.webp"] as const;
export const COUNTER_BG = ["bg/bg_auction_counter.webp", "bg/bg_auction_hall.webp", "bg/bg_auction_house.webp", "bg/bg_market.webp"] as const;

/** The picture for the stalls (central market): the activity picture if drawn, else the stalls, else the old market. */
export function stallsArt(hero: "f" | "m"): string | null {
  return actArt("stall", hero) ?? firstArt(STALLS_BG);
}

/** The picture for the auction hall. */
export function hallArt(hero: "f" | "m"): string | null {
  return actArt("auction", hero) ?? firstArt(HALL_BG);
}

/** The picture for the counter where lots are deposited. */
export function counterArt(): string | null {
  return firstArt(COUNTER_BG);
}
