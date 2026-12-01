// P4-02: the branch sect. Two fixed value sets the engine's rules and the
// conditions share (a disciple's rank, a tournament's result), and the shape
// of the sect's content: a `sect` table on the place that holds it
// (locations.json, the sect yard). Every number a player pays or earns at the
// sect lives here, in the data; the rules that are not content (how long the
// exam takes, how many stages pass it, the days before a retry, the burden of
// a disciple) are SECT in src/engine/rules.ts.
import { z } from "zod";
import { coreStatSchema, idSchema, nonNegativeInt, positiveInt } from "./common";

/** A disciple's rank, lowest first: not a disciple, outer disciple, inner disciple. */
export const SECT_RANKS = ["none", "outer", "inner"] as const;
export const sectRankSchema = z.enum(SECT_RANKS);
export type SectRank = z.infer<typeof sectRankSchema>;

/** How the tournament went: not entered (or not over yet), won it, lost the final, lost an earlier round. */
export const TOURNAMENT_RESULTS = ["none", "champion", "runner_up", "out"] as const;
export const tournamentResultSchema = z.enum(TOURNAMENT_RESULTS);
export type TournamentResult = z.infer<typeof tournamentResultSchema>;
/** The places a finished tournament can give: every result but "none". */
export type TournamentPlace = Exclude<TournamentResult, "none">;

/** A rank that something at the sect asks for: never "none". */
const discipleRankSchema = sectRankSchema.refine((r) => r !== "none", { message: 'a rank asked for must be "outer" or "inner"' });

const itemQtySchema = z.strictObject({ item: idSchema, qty: positiveInt });

/** What one place of the tournament gives. */
export const tournamentPrizeSchema = z.strictObject({
  items: z.array(itemQtySchema),
  fame: nonNegativeInt,
  /** A story flag set for good (events may read it). */
  flag: idSchema.optional(),
});

/** One entry of the exchange: a skill, or `qty` of an item, for `cost` points, from `rank` up. */
export const exchangeOfferSchema = z
  .strictObject({
    skill: idSchema.optional(),
    item: idSchema.optional(),
    qty: positiveInt.optional(),
    cost: positiveInt,
    rank: discipleRankSchema,
  })
  .refine((o) => (o.skill === undefined) !== (o.item === undefined), { message: "an offer is exactly one of skill or item" })
  .refine((o) => o.skill === undefined || o.qty === undefined, { message: "a skill offer has no qty", path: ["qty"] });

export const sectSchema = z.strictObject({
  /** The entrance exam: three stages, in this order. */
  exam: z.strictObject({
    /** Passed at once when the cultivated qi has reached this. */
    qi: z.strictObject({ cultivatedQi: positiveInt }),
    /** One roll, the same check events make (a core stat or fame against `dc`). */
    wit: z.strictObject({ stat: z.union([coreStatSchema, z.literal("fame")]), dc: positiveInt }),
    /** A fight the player plays: beat `monster` within `rounds` rounds. It never carries the player home. */
    body: z.strictObject({ monster: idSchema, rounds: positiveInt }),
    /** Passing: this skill (a player skill), and fame; `perfectFame` more when all three stages passed. */
    reward: z.strictObject({ skill: idSchema, fame: nonNegativeInt, perfectFame: nonNegativeInt }),
  }),
  /** Outer to inner disciple: points ever earned, and a realm (`order` in realms.json). */
  promote: z.strictObject({ earned: positiveInt, realmMin: positiveInt }),
  /** Items handed in for points, each. */
  offerings: z.array(z.strictObject({ item: idSchema, points: positiveInt })).min(1),
  /** The day's duty: points for one slot, once a day. */
  duty: z.strictObject({ points: positiveInt }),
  /** The training room: points for one slot of cultivation. */
  training: z.strictObject({ cost: positiveInt, qi: positiveInt }),
  /** A breakthrough in the training room: points per attempt, and the percent it adds. */
  breakthrough: z.strictObject({ cost: positiveInt, percent: positiveInt }),
  /** What points buy, in the order shown. */
  exchange: z.array(exchangeOfferSchema).min(1),
  /** The new disciples' tournament: once a chapter. */
  tournament: z.strictObject({
    rank: discipleRankSchema,
    realmMin: positiveInt,
    /** The opponent of each round, in order; losing the last one is the runner-up's place. */
    rounds: z.array(idSchema).min(2),
    /** Points for each round won. */
    winPoints: positiveInt,
    prizes: z.strictObject({ champion: tournamentPrizeSchema, runner_up: tournamentPrizeSchema, out: tournamentPrizeSchema }),
  }),
});

export type Sect = z.infer<typeof sectSchema>;
export type ExchangeOffer = z.infer<typeof exchangeOfferSchema>;
export type TournamentPrize = z.infer<typeof tournamentPrizeSchema>;
