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
import { artPath, chanceSchema, coreStatSchema, idSchema, nonNegativeInt, positiveInt, thaiText, TIERS } from "./common";
import { bonusSchema } from "./item";
import { PET_GRADES } from "./pet";
import { ANNOUNCE_KINDS } from "./pool";
import { relicRulesSchema } from "./relic";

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
  /** ON-03: leaving a sect, betraying one, and the stigma a betrayal leaves. */
  law: z.lazy(() => sectLawSchema),
  /** ON-03: the sects' ladders, challenges between disciples, and the boards. */
  arena: z.lazy(() => arenaSchema),
  /** ON-07c: the central market, the auction house and the mailbox (online only). */
  market: z.lazy(() => marketSchema),
  /** ON-04: what the server announces to the whole realm, and the realm's chat. */
  feed: z.lazy(() => feedSchema),
  chat: z.lazy(() => chatSchema),
  /** ON-07a: how far a relic's awakened forms may go, per tier. */
  relic: relicRulesSchema,
  /** ON-09: the roads between the cities, the inn's bed, and the travel screen's words. */
  travel: z.lazy(() => travelSchema),
});

/**
 * ON-09: the words of travel, with placeholders the screens fill (written
 * %name%, apart from the story's {name} placeholders):
 *   %city% a city's name   %days% days on the road   %coins% coins paid
 *   %place% a place of the village, as the city the player is in names it
 */
export const TRAVEL_WORDS = [
  // the panel the village square's button opens
  "title",
  "back",
  "hint",
  "days",
  "coins",
  "go",
  "here",
  // the status bar, away from the home city
  "away",
  // what a journey and a night at the inn say
  "journeyed",
  "innRested",
  "carriedAway",
  // the day-over panel away from the home city
  "goInn",
  "restInn",
  // why not
  "unknownCity",
  "sameCity",
  "noCoins",
  "busy",
  "notYourSect",
  "notHomeCity",
  // the same, small enough for inside a button
  "unknownShort",
  "busyShort",
  "sectShort",
  "homeShort",
] as const;
export type TravelWord = (typeof TRAVEL_WORDS)[number];

export const travelRouteSchema = z.strictObject({
  /** Two cities of cities.json; the road is the same both ways. */
  between: z.tuple([idSchema, idSchema]),
  /** Whole days on the road: 1 between neighbours, never more than TRAVEL_MAX_DAYS. */
  days: positiveInt,
  /** Coins paid on leaving. */
  coins: positiveInt,
});
export type TravelRoute = z.infer<typeof travelRouteSchema>;

/** ON-09: the longest road, in days (work order ON-09 b.1). */
export const TRAVEL_MAX_DAYS = 3;

export const travelSchema = z.strictObject({
  /** The place of the village a journey leaves from and arrives at (the village square). */
  from: idSchema,
  /** One road for every pair of cities (checked by travelIssues). */
  routes: z.array(travelRouteSchema).min(1),
  /** A night at the inn, the only bed away from the home city: its place and price. */
  inn: z.strictObject({ place: idSchema, coins: positiveInt }),
  words: z.strictObject(Object.fromEntries(TRAVEL_WORDS.map((k) => [k, thaiText])) as Record<TravelWord, typeof thaiText>),
});
export type Travel = z.infer<typeof travelSchema>;

/**
 * ON-09: what is wrong with the road table, as [path, message] pairs: a road
 * to an unknown city or to itself, a pair given twice, a pair of cities with
 * no road, a road longer than TRAVEL_MAX_DAYS, a place that is not in the
 * village. Empty when the table is whole.
 */
export function travelIssues(travel: Travel, cityIds: readonly string[], locationIds: ReadonlySet<string>): [(string | number)[], string][] {
  const out: [(string | number)[], string][] = [];
  const key = (a: string, b: string) => [a, b].sort().join("|");
  const seen = new Set<string>();
  travel.routes.forEach((r, i) => {
    const [a, b] = r.between;
    for (const [j, c] of [a, b].entries()) if (!cityIds.includes(c)) out.push([["routes", i, "between", j], `city "${c}" is not in world/cities.json`]);
    if (a === b) out.push([["routes", i, "between"], "a road joins two different cities"]);
    const k = key(a, b);
    if (seen.has(k)) out.push([["routes", i, "between"], `the road between "${a}" and "${b}" is given twice`]);
    seen.add(k);
    if (r.days > TRAVEL_MAX_DAYS) out.push([["routes", i, "days"], `a road takes at most ${TRAVEL_MAX_DAYS} days`]);
  });
  for (let i = 0; i < cityIds.length; i++) {
    for (let j = i + 1; j < cityIds.length; j++) {
      const a = cityIds[i]!;
      const b = cityIds[j]!;
      if (!seen.has(key(a, b))) out.push([["routes"], `no road between "${a}" and "${b}"`]);
    }
  }
  if (!locationIds.has(travel.from)) out.push([["from"], `place "${travel.from}" is not in locations.json`]);
  if (!locationIds.has(travel.inn.place)) out.push([["inn", "place"], `place "${travel.inn.place}" is not in locations.json`]);
  return out;
}

/**
 * ON-03: the consequences a confirmation lists before leaving (`leave`) or
 * betraying (`betray`), as lines of text with placeholders the engine fills
 * (written %name%, apart from the story's {name} placeholders):
 *   %sect% the sect left    %rank% the rank lost     %points% the points lost
 *   %token% the token       %skills% the sealed skills
 *   %days% %day% the wait after leaving (or between redemptions), and its last day
 *   %stigma% the stigma after a betrayal, %fame% the fame lost, %percent% the
 *   shops' markup with it, %floor% what it can never fall below after it
 * A line whose part does not apply (no points, no token, no skill to seal) is
 * left out by the engine; the keys say which part a line is.
 */
export const SECT_LAW_LINES = [
  "rank",
  "points",
  "token",
  "sealed",
  "noReturn",
  "wait",
  "stigma",
  "fame",
  "nine",
  "market",
  "ladder",
  "outlaw",
  "redeem",
  "redeemFloor",
] as const;
export type SectLawLine = (typeof SECT_LAW_LINES)[number];

export const sectLawSchema = z.strictObject({
  /** Leaving openly: no new exam for `waitDays` days. */
  leave: z.strictObject({ waitDays: positiveInt }),
  /** Betraying: `stigma` more stigma and `fame` less fame, each time. */
  betray: z.strictObject({ stigma: positiveInt, fame: positiveInt }),
  /**
   * The stigma: shops sell `marketPercent` dearer for each point (never more
   * than `marketCap` percent); one point is redeemed every `redeemDays` days
   * without a new betrayal, never below `floorAfterRepeat` once a life has
   * betrayed more than once.
   */
  stigma: z.strictObject({
    marketPercent: positiveInt,
    marketCap: positiveInt,
    redeemDays: positiveInt,
    floorAfterRepeat: positiveInt,
  }),
  lines: z.strictObject(Object.fromEntries(SECT_LAW_LINES.map((k) => [k, thaiText])) as Record<SectLawLine, typeof thaiText>),
});
export type SectLaw = z.infer<typeof sectLawSchema>;

/**
 * ON-03: where a board may be read.
 *   sect    one sect's ladder (by tier); only the ladder measure is read there
 *   city    the players of one city (the hidden sect's disciples never show)
 *   empire  every player
 */
export const BOARD_SCOPES = ["sect", "city", "empire"] as const;
export type BoardScope = (typeof BOARD_SCOPES)[number];

/**
 * ON-03: what a board counts. Each kind is a rule the engine runs for any
 * board that names it (src/engine/arena.ts stepScores); a new board with an
 * existing kind is data only.
 *   ladder    the sect's ladder itself (its order, not a score)
 *   duelWins  +1 for each win over another player's shadow
 *   defeats   + the opponent tier's weight for each opponent beaten
 *   brews     + floor(price / per) for each pill brewed whose price is at least minPrice
 *   wealth    coins and the price of everything carried, written each night
 *   outlaw    stigma x perStigma + betrayals x perBetrayal, written each night while there is any
 */
export const boardMeasureSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ladder") }),
  z.strictObject({ kind: z.literal("duelWins") }),
  z.strictObject({
    kind: z.literal("defeats"),
    tiers: z.strictObject({ normal: nonNegativeInt, elite: nonNegativeInt, king: nonNegativeInt, boss: nonNegativeInt }),
  }),
  z.strictObject({ kind: z.literal("brews"), minPrice: positiveInt, per: positiveInt }),
  z.strictObject({ kind: z.literal("wealth") }),
  z.strictObject({ kind: z.literal("outlaw"), perStigma: positiveInt, perBetrayal: nonNegativeInt }),
]);
export type BoardMeasure = z.infer<typeof boardMeasureSchema>;
export type BoardMeasureKind = BoardMeasure["kind"];

export const boardSchema = z
  .strictObject({
    id: idSchema,
    name: thaiText,
    /** Where it may be read; the first is the screens' default. */
    scopes: z.array(z.enum(BOARD_SCOPES)).min(1),
    measure: boardMeasureSchema,
  })
  .superRefine((b, ctx) => {
    if (new Set(b.scopes).size !== b.scopes.length) ctx.addIssue({ code: "custom", path: ["scopes"], message: "a scope is listed twice" });
    const ladder = b.measure.kind === "ladder";
    if (ladder !== (b.scopes.length === 1 && b.scopes[0] === "sect")) {
      ctx.addIssue({ code: "custom", path: ["scopes"], message: "the ladder is read in the sect scope only, and nothing else is" });
    }
  });
export type Board = z.infer<typeof boardSchema>;

/**
 * ON-03: the ladders and the boards; every number the server's arena uses.
 *   calendar   the server's day starts at midnight of UTC + offsetMinutes
 *              (the daily challenges count by it, never by the game's day)
 *   ladder     `size` places per sect and tier, filled with disciples the
 *              server makes; a challenge reaches at most `reach` places up,
 *              `daily` times a server day; a duel ends (not won) after
 *              `roundLimit` rounds; one left untouched `staleMinutes` is forfeited
 *   npc        the disciples the server makes: core stats from statFrom (the
 *              weakest) to statTo (the strongest), the sect's own stat
 *              `favoredBonus` higher; from `robeFrom` of strength they wear the
 *              robe, from `weaponFrom` the weapon, from `guardFrom` they know the
 *              guard; `femaleShare` of them are women
 *   duel       a shadow's skill that costs casting qi waits `skillCooldown` of
 *              its turns before it is used again (a shadow has no qi bar)
 *   looks      the card's poor look below `poorBelow` of wealth, rich from `richFrom`
 *   pageSize   entries in one page of a board
 *   words      the shadow's trait in a fight, and the news a hunted traitor
 *              reads (%name% the hunter, %sect% the sect betrayed: written %key%, apart from the story's {placeholders})
 *   boards     the boards, in the order shown
 */
export const arenaSchema = z
  .strictObject({
    calendar: z.strictObject({ offsetMinutes: z.int().min(-720).max(840) }),
    ladder: z.strictObject({
      size: z.int().min(2),
      reach: positiveInt,
      daily: positiveInt,
      roundLimit: positiveInt,
      staleMinutes: positiveInt,
    }),
    npc: z
      .strictObject({
        statFrom: positiveInt,
        statTo: positiveInt,
        favoredBonus: nonNegativeInt,
        robeFrom: chanceSchema,
        weaponFrom: chanceSchema,
        guardFrom: chanceSchema,
        femaleShare: chanceSchema,
      })
      .refine((n) => n.statFrom <= n.statTo, { message: "statFrom must not be above statTo" }),
    duel: z.strictObject({ skillCooldown: nonNegativeInt }),
    looks: z
      .strictObject({ poorBelow: nonNegativeInt, richFrom: positiveInt })
      .refine((l) => l.poorBelow < l.richFrom, { message: "poorBelow must be below richFrom" }),
    pageSize: positiveInt,
    words: z.strictObject({ shadowTrait: thaiText, huntedWon: thaiText, huntedLost: thaiText }),
    boards: z.array(boardSchema).min(1),
  })
  .superRefine((a, ctx) => {
    const ids = a.boards.map((b) => b.id);
    ids.forEach((id, i) => {
      if (ids.indexOf(id) !== i) ctx.addIssue({ code: "custom", path: ["boards", i, "id"], message: `board "${id}" is listed twice` });
    });
    if (a.boards.filter((b) => b.measure.kind === "ladder").length > 1) {
      ctx.addIssue({ code: "custom", path: ["boards"], message: "one board at most reads the ladder" });
    }
  });
export type Arena = z.infer<typeof arenaSchema>;
export type Empire = z.infer<typeof empireSchema>;

/**
 * ON-02C: how one place of the village looks in a city. The place's workings
 * (actions, prices, tables) stay those of locations.json; only its name, its
 * picture and an optional line of description change from city to city.
 *   name   what the map, the place's page and the story's placeholder say
 *   art    the place's picture in this city; absent: the place's own (locations.json)
 *   intro  one line of description; absent: none
 */
export const placeFaceSchema = z.strictObject({
  name: thaiText,
  art: artPath("bg").optional(),
  /** The city's own picture of the place from dusk on; none keeps the day picture. */
  nightArt: artPath("bg").optional(),
  intro: thaiText.optional(),
});
export type PlaceFace = z.infer<typeof placeFaceSchema>;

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
  /**
   * ON-02C: every place of locations.json (by its id) as it looks in this
   * city. The validator asks for all of them and no other.
   */
  places: z.record(idSchema, placeFaceSchema),
  /** ON-02C: the village map of this city. */
  map: artPath("ui"),
  /** ON-02C: the player's house at each of its levels (locations.json home levels, in order). */
  homeArt: z.array(artPath("bg")).min(1),
});
export type City = z.infer<typeof citySchema>;

/** The stat a sect favours: a core stat, or fame. */
export const sectStatSchema = z.union([coreStatSchema, z.literal("fame")]);
export type SectStat = z.infer<typeof sectStatSchema>;

/**
 * ON-02C: where a sect stands in the legend.
 *   nine    one of the nine sects: no price, the branch exam
 *   outer   outside the nine: one price, an easier exam
 *   hidden  outside every rule: unseen until the player has met it (the flag
 *           WORLD.hiddenFlag), its exam told only in hints, its price sealedLips
 */
export const SECT_STANDINGS = ["nine", "outer", "hidden"] as const;
export const sectStandingSchema = z.enum(SECT_STANDINGS);
export type SectStanding = z.infer<typeof sectStandingSchema>;

/**
 * The one price a sect outside the nine makes its disciples pay, enforced by
 * the engine. Exactly one key tells the kind.
 *
 *   examFee            the exam costs `coins`, paid when it starts
 *   exchangeMarkup     every exchange price is `percent` higher (rounded up)
 *   breakthroughToll   the training room's breakthrough adds `percent` less (never below 0)
 *   strictDuty         points are lost after `neglectDays` days without duty, instead of the usual
 *   trainingToll       each training-room session costs `hpPercent` of max hp (never the last point)
 *   sealedLips         (ON-02C, the hidden sect only) a disciple is ranked in the sect under an alias
 *                      the server gives, and never shows on the city's roll. Kept and shown only;
 *                      the ladder that honours it is ON-03.
 */
export const sectPriceSchema = z.union([
  z.strictObject({ examFee: z.strictObject({ coins: positiveInt }) }),
  z.strictObject({ exchangeMarkup: z.strictObject({ percent: positiveInt }) }),
  z.strictObject({ breakthroughToll: z.strictObject({ percent: positiveInt }) }),
  z.strictObject({ strictDuty: z.strictObject({ neglectDays: positiveInt }) }),
  z.strictObject({ trainingToll: z.strictObject({ hpPercent: positiveInt }) }),
  z.strictObject({ sealedLips: z.strictObject({}) }),
]);
export type SectPrice = z.infer<typeof sectPriceSchema>;

/** ON-03: the price and the rank of one signature piece in the exchange. */
const signatureOfferSchema = z.strictObject({ cost: positiveInt, rank: z.enum(["outer", "inner"]) });

/**
 * ON-03: a sect's own things.
 *   attack, guard  its two player skills (skills.json), bought in the exchange
 *   weapon, robe   its weapon and robe (items.json), bought in the exchange
 *   token          its token (items.json, kind token): given on passing the exam,
 *                  worn in its own slot, taken back on leaving
 *   effect         the picture its skills flash in a fight; while it is not drawn,
 *                  the screens fall back to the effect of the skill's element
 *   offers         what each of the four costs in the exchange, and from which rank
 *   setBonus       added while the weapon, the robe and the token are all worn
 *   room           the training room trains `stat` with `bonus` more points a
 *                  session than the yard gives anyone (the sect's speciality;
 *                  the stat of a sect whose speciality is fame is its nearest core stat)
 */
export const sectSignatureSchema = z.strictObject({
  attack: idSchema,
  guard: idSchema,
  weapon: idSchema,
  robe: idSchema,
  token: idSchema,
  effect: artPath("ui"),
  offers: z.strictObject({
    attack: signatureOfferSchema,
    guard: signatureOfferSchema,
    weapon: signatureOfferSchema,
    robe: signatureOfferSchema,
  }),
  setBonus: bonusSchema.refine((b) => Object.keys(b).length > 0, { message: "a set bonus adds something" }),
  room: z.strictObject({ stat: coreStatSchema, bonus: positiveInt }),
});
export type SectSignature = z.infer<typeof sectSignatureSchema>;

export const sectProfileSchema = z.strictObject({
  id: idSchema,
  name: thaiText,
  /** cities.json id. */
  city: idSchema,
  /** ON-02C: one of the nine sects of the legend, an outer sect, or the hidden one (replaces `nine`). */
  standing: sectStandingSchema,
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
  /** ON-03: what only this sect has (its two skills, weapon, robe, token, battle effect). */
  signature: sectSignatureSchema,
  /** Null for the nine sects; one price for each of the others (sealedLips for the hidden one). */
  price: sectPriceSchema.nullable(),
  /**
   * gate: the sect's yard; emblem: its crest. ON-03: weapon, robe and token
   * are what the sect's own pieces (`signature`) show while their own art is
   * not drawn yet; the emblem when absent. `effect` drives nothing yet (the
   * signature's `effect` is the battle effect).
   */
  art: z.strictObject({
    gate: artPath("bg"),
    emblem: artPath("icon"),
    weapon: artPath("icon").optional(),
    robe: artPath("icon").optional(),
    token: artPath("icon").optional(),
    effect: artPath("ui", "cg", "bg").optional(),
  }),
  /** For the hidden sect, a hint: never its exam in numbers. */
  intro: thaiText,
});
export type SectProfile = z.infer<typeof sectProfileSchema>;

/** The world as the game holds it. */
export interface World {
  empire: Empire;
  cities: City[];
  sects: SectProfile[];
}

/**
 * ON-02C: a sect entry as written before `standing` replaced `nine`, moved to
 * the new shape (nine: true -> "nine", false -> "outer"). An entry that
 * already has `standing`, or is not an object, comes back as it is. Pure; the
 * data was moved with it once, and it stays for any copy of the old shape.
 */
export function migrateSectStanding(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return raw;
  const entry = raw as Record<string, unknown>;
  if (!("nine" in entry) || "standing" in entry) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(entry)) {
    if (k === "nine") out.standing = v === true ? "nine" : "outer";
    else out[k] = v;
  }
  return out;
}

// ---------------------------------------------------------------------------
// ON-07c: the central market and the auction house

/** A price multiple of an item's reference price (0.5 = half of it). */
const priceMult = z.number().positive();

/**
 * ON-07c: trading between players, online only (src/engine/market.ts).
 *   places      the run must be at one of these locations to list, buy, deposit or bid
 *   tradable    item kinds that may be traded (a new kind, e.g. relics, is added here),
 *               whether beasts may be, and item ids that never may. Story items,
 *               sect pieces bought with standing (`contribution`, a sect's signature)
 *               and items marked `untradable` never may, whatever their kind.
 *   refPrices   reference prices of items with no shop price (id -> coins)
 *   beastRefMult a beast's reference price: its level-1 sale price times this
 *   fixed       the central market: fees in percent (listFee paid up front, at least
 *               listFeeMin, never returned; saleFee taken from the seller's coins
 *               when it sells), the unit price bounds as multiples of the reference
 *               price, open listings per account, hours a listing stays, page size
 *   auction     the auction house: deposit fee (up front, at least depositFeeMin),
 *               closeFee from the closing price; the opening price at least `openMin`
 *               x the stack's reference, no bid above `bidMax` x it; the rounds close
 *               at `closesAt` (minutes after the server calendar's midnight, arena
 *               `calendar`) and stop taking lots `cutoffMinutes` before; a bid beats
 *               the current one by `increment` (percent, at least `min` coins); a bid
 *               in the last `snipe.windowMinutes` adds `snipe.extendMinutes`; a sale
 *               of `announceFrom` coins or more is announced (when the feed exists)
 *   stigma      percent points added to every fee per point of stigma, at most `cap`
 *   settlePerRequest  lots and listings settled lazily per request, at most
 *   words       mailbox and inbox lines (%item% %qty% %price% %fee% %net% %name%)
 *   refusals    the Thai sentence for each refusal code the routes answer
 */
export const marketSchema = z
  .strictObject({
    places: z.array(idSchema).min(1),
    tradable: z.strictObject({
      kinds: z.array(idSchema).min(1),
      beasts: z.boolean(),
      untradable: z.array(idSchema),
    }),
    refPrices: z.record(idSchema, positiveInt),
    beastRefMult: priceMult,
    fixed: z.strictObject({
      listFeePercent: nonNegativeInt,
      listFeeMin: nonNegativeInt,
      saleFeePercent: nonNegativeInt,
      priceMin: priceMult,
      priceMax: priceMult,
      maxQty: positiveInt,
      maxOpen: positiveInt,
      hours: positiveInt,
      pageSize: positiveInt,
    }),
    auction: z.strictObject({
      depositFeePercent: nonNegativeInt,
      depositFeeMin: nonNegativeInt,
      closeFeePercent: nonNegativeInt,
      openMin: priceMult,
      bidMax: priceMult,
      closesAt: z.array(z.int().min(0).max(1439)).min(1),
      cutoffMinutes: nonNegativeInt,
      increment: z.strictObject({ percent: nonNegativeInt, min: positiveInt }),
      snipe: z.strictObject({ windowMinutes: positiveInt, extendMinutes: positiveInt }),
      maxQty: positiveInt,
      maxOpen: positiveInt,
      pageSize: positiveInt,
      announceFrom: positiveInt,
    }),
    stigma: z.strictObject({ percentPerPoint: nonNegativeInt, cap: nonNegativeInt }),
    settlePerRequest: positiveInt,
    words: z.strictObject({
      bought: thaiText,
      sold: thaiText,
      returned: thaiText,
      expired: thaiText,
      refund: thaiText,
      outbid: thaiText,
      won: thaiText,
      auctionSold: thaiText,
      unsold: thaiText,
      withdrawn: thaiText,
      /** Told to the whole realm when a lot closes at or above auction.announceFrom. */
      announce: thaiText,
    }),
    refusals: z.record(z.string().regex(/^[a-z_]+$/), thaiText),
  })
  .superRefine((m, ctx) => {
    if (m.fixed.priceMin > m.fixed.priceMax) ctx.addIssue({ code: "custom", path: ["fixed"], message: "priceMin must not be above priceMax" });
    if (m.auction.openMin > m.auction.bidMax) ctx.addIssue({ code: "custom", path: ["auction"], message: "openMin must not be above bidMax" });
    const closes = m.auction.closesAt;
    if (closes.some((c, i) => i > 0 && c <= (closes[i - 1] ?? -1))) {
      ctx.addIssue({ code: "custom", path: ["auction", "closesAt"], message: "closesAt must rise through the day" });
    }
    if (m.auction.cutoffMinutes >= 1440 / closes.length) {
      ctx.addIssue({ code: "custom", path: ["auction", "cutoffMinutes"], message: "cutoff would close every round to new lots" });
    }
  });
export type MarketRules = z.infer<typeof marketSchema>;
// ON-04: the feed (announcements) and the chat

/**
 * What a step's results must show for a rule to announce. A new rule of an
 * existing trigger is data only.
 *   tier_break  a realm reached that starts a new tier (a major breakthrough)
 *   foe_beaten  a foe of one of `tiers` beaten; with `firstOnly`, only the first
 *               time anyone on the server beats that foe
 *   sect_joined the exam passed and a sect joined
 *   ladder_top  a duel won that takes the first place of a sect's ladder
 *   betrayal    a sect betrayed (left with a stigma)
 *   egg_grade   an egg hatched into a beast of one of `grades`
 */
export const feedTriggerSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("tier_break") }),
  z.strictObject({ type: z.literal("foe_beaten"), tiers: z.array(z.enum(TIERS)).min(1), firstOnly: z.boolean() }),
  z.strictObject({ type: z.literal("sect_joined") }),
  z.strictObject({ type: z.literal("ladder_top") }),
  z.strictObject({ type: z.literal("betrayal") }),
  z.strictObject({ type: z.literal("egg_grade"), grades: z.array(z.enum(PET_GRADES)).min(1) }),
]);
export type FeedTrigger = z.infer<typeof feedTriggerSchema>;

export const FEED_SCOPES = ["city", "empire"] as const;
export type FeedScope = (typeof FEED_SCOPES)[number];

/** One announcement: when `trigger` shows in a step, a line of pools/announce.json of `kind` is told in `scope`. */
export const feedRuleSchema = z.strictObject({
  kind: z.enum(ANNOUNCE_KINDS),
  scope: z.enum(FEED_SCOPES),
  trigger: feedTriggerSchema,
});
export type FeedRule = z.infer<typeof feedRuleSchema>;

/**
 * ON-04: the feed.
 *   keep           rows kept; older ones are deleted as new ones are written
 *   pageSize       rows in one answer
 *   pollSeconds    how often an open game asks for new rows
 *   tickerSeconds  the least time the running line gives one announcement
 *   tickerCount    how many of the newest announcements the running line goes round
 *   words          what stands in for what must not be told: a sealed sect's
 *                  name, and the name of a sealed disciple who has no alias yet
 *   rules          what is announced, in the order checked
 */
export const feedSchema = z.strictObject({
  keep: positiveInt,
  pageSize: positiveInt,
  pollSeconds: positiveInt,
  tickerSeconds: positiveInt,
  tickerCount: positiveInt,
  words: z.strictObject({ sealedSect: thaiText, anon: thaiText, top: thaiText }),
  rules: z.array(feedRuleSchema).min(1),
});
export type Feed = z.infer<typeof feedSchema>;

export const CHAT_CHANNELS = ["empire", "city", "sect"] as const;
export type ChatChannel = (typeof CHAT_CHANNELS)[number];

/**
 * ON-04: the chat.
 *   maxChars     a message is at most this many characters, after repeated spaces are cut
 *   keep         messages kept in each channel; older ones are deleted as new ones come
 *   pageSize     messages in one answer
 *   pollSeconds  how often an open chat asks for new messages
 *   rate         at most `max` messages from one account in `windowSeconds`
 *   minDays      the game day a life must have reached before it speaks in each channel
 *   reports      a message reported by `hideAt` different accounts is hidden from everyone;
 *                `reasons` are the reasons a report may give (the client writes their words)
 */
export const chatSchema = z.strictObject({
  maxChars: positiveInt,
  keep: positiveInt,
  pageSize: positiveInt,
  pollSeconds: positiveInt,
  rate: z.strictObject({ windowSeconds: positiveInt, max: positiveInt }),
  minDays: z.strictObject({ empire: positiveInt, city: positiveInt, sect: positiveInt }),
  reports: z.strictObject({ hideAt: positiveInt, reasons: z.array(idSchema).min(1) }),
});
export type Chat = z.infer<typeof chatSchema>;

/**
 * ON-04: the words the chat refuses. `thai` entries match anywhere inside the
 * message once spaces and invisible characters are taken out (Thai has no
 * spaces between words); `latin` entries match whole words, ignoring case and
 * letters repeated more than twice; `fragments` (lower case) refuse a link
 * wherever they appear. Add a word to its list and it is refused; nothing else changes.
 */
export const wordFilterSchema = z.strictObject({
  thai: z.array(z.string().min(1)).min(1),
  latin: z.array(z.string().regex(/^[a-z]+$/, { message: "a latin word is lower case letters only" })).min(1),
  fragments: z.array(z.string().min(1)).min(1),
});
export type WordFilter = z.infer<typeof wordFilterSchema>;
