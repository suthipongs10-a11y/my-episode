// F02: text pools, src/data/pools/*.json. Lines the game will draw from at
// random: names for characters, the news cried when something happens in the
// world, the words of a challenge, and the line that greets the player on
// arriving at a place of their city. They are data only for now: nothing in
// the engine or on a screen reads them yet, only the validator and the tests.
//
// Each pool file is one whole value checked by one schema (not a list of
// entries checked one at a time), because a pool is meaningful as a whole:
// names are unique, a city's intros cover every place of the village.
import { z } from "zod";
import { idSchema, thaiText } from "./common";

/** Longest line of any pool, in characters. */
export const POOL_TEXT_MAX = 120;
/** Longest name in a name pool. */
export const POOL_NAME_MAX = 12;

/** The placeholders an announcement or a challenge line may use, filled in when it is drawn. */
export const POOL_PLACEHOLDERS = ["name", "sect", "city", "realm", "rank", "boss", "pet"] as const;

/** What happened, for an announcement of the world's news. */
export const ANNOUNCE_KINDS = [
  "breakthrough",
  "boss_first",
  "ladder_top",
  "betray",
  "join_sect",
  "tournament_sect",
  "tournament_city",
  "tournament_empire",
  "rare_pill",
  "egg_hatch",
  // ON-07c: a lot closed at or above market.auction.announceFrom
  "auction_sale",
  // ON-07b: a relic of rules.json announceFrom or above was born (the city is told, never the name)
  "relic_born",
] as const;

/** Which moment of a challenge between two players a line is for. */
export const CHALLENGE_KINDS = ["challenge_open", "accept", "win", "lose", "news_lost_rank", "news_kept_rank"] as const;

const LATIN = /[A-Za-z]/;
const PLACEHOLDER = /\{([^{}]*)\}/g;
const DOUBLED = /สำนัก\{sect\}|เมือง\{city\}|นคร\{city\}|ขั้น\{realm\}/;

/** A line of a pool: Thai, no Latin letter, within POOL_TEXT_MAX. */
const poolLine = thaiText
  .refine((s) => s.length <= POOL_TEXT_MAX, { message: `a pool line is at most ${POOL_TEXT_MAX} characters` })
  .refine((s) => !LATIN.test(s.replace(PLACEHOLDER, "")), { message: "a pool line has no Latin letter outside its placeholders" });

/** A pool line that may use the placeholders of POOL_PLACEHOLDERS and no other, each in whole braces. */
const placeholderLine = poolLine.superRefine((s, ctx) => {
  for (const m of s.matchAll(PLACEHOLDER)) {
    const name = m[1] ?? "";
    if (!(POOL_PLACEHOLDERS as readonly string[]).includes(name)) {
      ctx.addIssue({ code: "custom", message: `placeholder {${name}} is not one of {${POOL_PLACEHOLDERS.join("} {")}}` });
    }
  }
  if (/[{}]/.test(s.replace(PLACEHOLDER, ""))) ctx.addIssue({ code: "custom", message: "a brace that opens no whole placeholder" });
  // The words a placeholder stands for already say what they are (the
  // engine's world words): {sect} is "สำนัก...", {city} "เมือง..." or "นคร...",
  // {realm} "... ขั้น n". Writing the kind again doubles it.
  const doubled = s.match(DOUBLED);
  if (doubled) ctx.addIssue({ code: "custom", message: `"${doubled[0]}" says the kind twice; the placeholder's word already starts with it` });
});

/** Thai text with no placeholder at all. */
const plainLine = poolLine.refine((s) => !/[{}]/.test(s), { message: "this pool takes no placeholder" });

const unique = <T>(key: (x: T) => string, what: string) => (list: T[], ctx: z.RefinementCtx) => {
  const seen = new Set<string>();
  list.forEach((x, i) => {
    const k = key(x);
    if (seen.has(k)) ctx.addIssue({ code: "custom", message: `${what} "${k}" is listed twice`, path: [i] });
    seen.add(k);
  });
};

/** A list of personal names: Thai, one word, unique. */
export const namePoolSchema = z
  .array(
    poolLine.refine((s) => s.length <= POOL_NAME_MAX && !/\s/.test(s) && !/[{}]/.test(s), {
      message: `a name is one word of at most ${POOL_NAME_MAX} characters`,
    }),
  )
  .min(1)
  .superRefine(unique((s: string) => s, "name"));

/** A list of sobriquets (nicknames earned in the world): the same rules as names. Slot for a later order. */
export const aliasPoolSchema = namePoolSchema;

export const announceLineSchema = z.strictObject({ kind: z.enum(ANNOUNCE_KINDS), text: placeholderLine });
export const announcePoolSchema = z
  .array(announceLineSchema)
  .min(1)
  .superRefine(unique((l: { text: string }) => l.text, "line"))
  .refine((l) => ANNOUNCE_KINDS.every((k) => l.some((x) => x.kind === k)), { message: "every kind of announcement needs at least one line" });

export const challengeLineSchema = z.strictObject({ kind: z.enum(CHALLENGE_KINDS), text: placeholderLine });
export const challengePoolSchema = z
  .array(challengeLineSchema)
  .min(1)
  .superRefine(unique((l: { text: string }) => l.text, "line"))
  .refine((l) => CHALLENGE_KINDS.every((k) => l.some((x) => x.kind === k)), { message: "every moment of a challenge needs at least one line" });

/**
 * The line read on arriving at a place, by city (world/cities.json id) and
 * place (locations.json id). A city that is listed names every place; the
 * validator checks the ids. A city left out keeps the plain place text.
 */
export const placeIntroPoolSchema = z
  .record(idSchema, z.record(idSchema, plainLine))
  .refine((r) => Object.keys(r).length > 0, { message: "name at least one city" });

/**
 * Every pool file and its schema. `required` files must exist; the others are
 * slots kept for pools still being written (male names, sobriquets): when one
 * is added, it is checked like the rest.
 */
export const POOL_FILES = {
  "pools/names_f.json": { schema: namePoolSchema, required: true },
  "pools/names_m.json": { schema: namePoolSchema, required: false },
  "pools/alias.json": { schema: aliasPoolSchema, required: false },
  "pools/announce.json": { schema: announcePoolSchema, required: true },
  "pools/challenge.json": { schema: challengePoolSchema, required: true },
  "pools/place_intros.json": { schema: placeIntroPoolSchema, required: true },
} as const satisfies Record<string, { schema: z.ZodType; required: boolean }>;

export type PoolFile = keyof typeof POOL_FILES;
export const REQUIRED_POOL_FILES = (Object.keys(POOL_FILES) as PoolFile[]).filter((f) => POOL_FILES[f].required);

export type NamePool = z.infer<typeof namePoolSchema>;
export type AnnounceLine = z.infer<typeof announceLineSchema>;
export type ChallengeLine = z.infer<typeof challengeLineSchema>;
export type PlaceIntroPool = z.infer<typeof placeIntroPoolSchema>;
