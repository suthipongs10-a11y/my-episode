// ON-02: the world every online player lives in. One empire, its cities, and
// the sects of each city. Names, colours and prices are data: renaming a city
// or a sect never touches code.
//
//   world/empire.json  one object: the empire's name, and how birth cities are drawn
//   world/cities.json  the cities, in the order shown
//   world/sects.json   the sects, each in one city, in the order shown
//
// A sect's working table (exam, exchange, tournament ...) is the branch table
// of the sect yard (locations.json) with the sect's own changes laid over it:
// its exam factor, its signature offer and, for a sect outside the nine, its
// price. src/engine/world.ts builds it.
import { z } from "zod";
import { artPath, coreStatSchema, idSchema, positiveInt, thaiText } from "./common";
import { exchangeOfferSchema } from "./sect";

/** A colour token: #rrggbb. */
export const colorTokenSchema = z.string().regex(/^#[0-9a-f]{6}$/, { message: "a colour must look like #rrggbb (lower case)" });

export const empireSchema = z.strictObject({
  name: thaiText,
  /** One short paragraph for the screens. */
  intro: thaiText,
  /**
   * How a new life's birth city is drawn (online only; a local game is always
   * born in the home city). Each city's weight is 1 / (players + smoothing),
   * so the emptier cities get more newcomers; a larger smoothing evens it out.
   */
  birth: z.strictObject({ smoothing: positiveInt }),
});
export type Empire = z.infer<typeof empireSchema>;

export const citySchema = z.strictObject({
  id: idSchema,
  name: thaiText,
  /** Where it lies and what the land is like. */
  direction: thaiText,
  terrain: thaiText,
  /** The border village a life born here starts in. */
  village: thaiText,
  /** What the city is known for. */
  goods: z.array(thaiText).min(1),
  /** The sect whose branch keeps the village's sect yard: what `{sect}` means before the player joins one. */
  branchSect: idSchema,
  art: artPath("bg"),
  /** Two lines for the birth-city scene. */
  intro: z.array(thaiText).length(2),
});
export type City = z.infer<typeof citySchema>;

/** The stat a sect favours: a core stat, or fame. */
export const sectStatSchema = z.union([coreStatSchema, z.literal("fame")]);
export type SectStat = z.infer<typeof sectStatSchema>;

/**
 * The one price a sect outside the nine makes its disciples pay, enforced by
 * the engine. Exactly one key tells the kind.
 *
 *   examFee            the exam costs `coins`, paid when it starts
 *   exchangeMarkup     every exchange price is `percent` higher (rounded up)
 *   breakthroughToll   the training room's breakthrough adds `percent` less (never below 0)
 *   strictDuty         points are lost after `neglectDays` days without duty, instead of the usual
 *   trainingToll       each training-room session costs `hpPercent` of max hp (never the last point)
 */
export const sectPriceSchema = z.union([
  z.strictObject({ examFee: z.strictObject({ coins: positiveInt }) }),
  z.strictObject({ exchangeMarkup: z.strictObject({ percent: positiveInt }) }),
  z.strictObject({ breakthroughToll: z.strictObject({ percent: positiveInt }) }),
  z.strictObject({ strictDuty: z.strictObject({ neglectDays: positiveInt }) }),
  z.strictObject({ trainingToll: z.strictObject({ hpPercent: positiveInt }) }),
]);
export type SectPrice = z.infer<typeof sectPriceSchema>;

export const sectProfileSchema = z.strictObject({
  id: idSchema,
  name: thaiText,
  /** cities.json id. */
  city: idSchema,
  /** One of the nine sects of the legend. */
  nine: z.boolean(),
  /** The robe as words, e.g. what `{sectRobe}` says. */
  robe: thaiText,
  /** The sect's seat, e.g. what `{sectSeat}` says. */
  seat: thaiText,
  /** Two colour tokens: the robe and its trim. */
  colors: z.strictObject({ main: colorTokenSchema, trim: colorTokenSchema }),
  stat: sectStatSchema,
  /** A few words on how it fights. */
  style: thaiText,
  /**
   * The exam's qi and wit thresholds are the branch table's times this,
   * rounded up (1 keeps them). Below 1 for a sect outside the nine.
   */
  examFactor: z.number().positive().max(1),
  /** The sect's own skill in the exchange, after the branch's offers; null while it is still empty. */
  signature: exchangeOfferSchema.nullable(),
  /** Null for the nine sects; one price for each of the others. */
  price: sectPriceSchema.nullable(),
  /**
   * gate: the sect's yard; emblem: its crest. The optional ones are kept for
   * what comes later (a signature weapon, the robe, the token given on
   * passing the exam, the sect's effect in battle) and drive nothing yet.
   */
  art: z.strictObject({
    gate: artPath("bg"),
    emblem: artPath("icon"),
    weapon: artPath("icon").optional(),
    robe: artPath("icon").optional(),
    token: artPath("icon").optional(),
    effect: artPath("ui", "cg", "bg").optional(),
  }),
  intro: thaiText,
});
export type SectProfile = z.infer<typeof sectProfileSchema>;

/** The world as the game holds it. */
export interface World {
  empire: Empire;
  cities: City[];
  sects: SectProfile[];
}
