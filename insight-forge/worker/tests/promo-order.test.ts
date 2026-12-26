import { describe, expect, it } from "vitest";
import { buildPromoParams, DEFAULT_FORM, DELIVERABLES, promoItemCounts, type PromoForm } from "../../pwa/src/media/promoOrder";
import { checkParams } from "../src/jobtypes/promo/params";
import { researchIds, writingItems } from "../src/jobtypes/promo/prompts";

/**
 * The PWA builds promo.kit params with its own pure module. These tests run
 * what it builds through the worker's checks, so the two cannot drift apart.
 */
const ALL = DELIVERABLES.map(([v]) => v);
const form = (over: Partial<PromoForm>): PromoForm => ({ ...DEFAULT_FORM, name: "จอมยุทธ์", pitch: "เกมมือถือแนวกำลังภายใน", ...over });

/** Every subset of the eight deliverables, walked by bit mask. */
const subsets = Array.from({ length: (1 << ALL.length) - 1 }, (_, m) => ALL.filter((_, i) => ((m + 1) >> i) & 1));

describe("PWA promo order builder against the worker", () => {
  it("builds valid params, with the item count the worker makes, for every deliverable set, research on and off", () => {
    for (const deliverables of subsets) {
      for (const research of [true, false]) {
        const f = form({ deliverables, research, languages: ["th", "en", "ja"], regions: ["TH", "SEA"] });
        const { params, errors } = checkParams(buildPromoParams(f));
        expect(errors, JSON.stringify({ deliverables, research })).toEqual([]);
        const counts = promoItemCounts(f);
        expect(counts.research, JSON.stringify({ deliverables, research })).toBe(researchIds(params!).length);
        expect(counts.writing, JSON.stringify({ deliverables, research })).toBe(writingItems(params!).length);
        expect(counts.plan).toBe(1);
      }
    }
  });

  it("handles console-only games: valid with stores chosen, and the worker refuses a store listing with none", () => {
    const withStores = checkParams(buildPromoParams(form({ platforms: ["console"], stores: ["steam"] })));
    expect(withStores.errors).toEqual([]);
    const without = checkParams(buildPromoParams(form({ platforms: ["console"], stores: null })));
    expect(without.errors.map((e) => e.field)).toContain("params.stores");
  });

  it("sends the defaults as valid params, and leaves out fields the owner left empty", () => {
    const built = buildPromoParams(form({}));
    expect(checkParams(built).errors).toEqual([]);
    const game = built.game as Record<string, unknown>;
    expect(Object.keys(game)).not.toContain("genre");
    expect(built).not.toHaveProperty("context_paths");
  });
});
