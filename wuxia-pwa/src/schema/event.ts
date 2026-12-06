// Events: src/data/events/*.json, each file an array of events. Phase 3 writes
// them; this schema is what keeps that work honest. P3-01 makes the conditions
// and effects run. This file only fixes their shape.
//
// A choice is exactly one of three kinds, told by its keys:
//   check   { label, check: { stat, dc }, onSuccess, onFail }  roll against a stat
//   cost    { label, cost: { ... }, result }                    pay, then a fixed outcome
//   result  { label, result }                                   a fixed outcome
//
// P3-08: any choice may carry `requires`, a condition of the same shape as
// everywhere else. While it does not hold, the choice is not shown at all.
// Every event keeps at least MIN_OPEN_CHOICES choices without `requires`.
//
// An effect is an object with exactly one type key, and that key is its type:
// `{ "give": "mat_spirit_herb", "qty": 2 }` is a `give`.
import { z } from "zod";
import {
  artPath,
  coreStatSchema,
  eventTemplateSchema,
  idSchema,
  keyedUnion,
  nonZeroInt,
  pickUnion,
  positiveInt,
  slotListSchema,
  thaiText,
} from "./common";
import { conditionSchema, conditionShape, realmOrderMessage, realmOrderOk, sectRankOrderMessage, sectRankOrderOk } from "./conditions";

export const UNLOCK_KINDS = ["skill", "recipe", "location", "pet"] as const;

/** The 18 effect types, keyed by their type key. */
export const effectBranches = {
  /** Add items to the bag. */
  give: z.strictObject({ give: idSchema, qty: positiveInt }),
  /** Remove items from the bag. Use a cost choice when the player must be able to pay. */
  take: z.strictObject({ take: idSchema, qty: positiveInt }),
  virtue: z.strictObject({ virtue: nonZeroInt }),
  /** Coins, plus or minus. */
  coins: z.strictObject({ coins: nonZeroInt }),
  /** Cultivated qi toward the next breakthrough, plus or minus. Not the core stat `qi`. */
  qi: z.strictObject({ qi: nonZeroInt }),
  /** A core stat, plus or minus. */
  stat: z.strictObject({ stat: coreStatSchema, delta: nonZeroInt }),
  fame: z.strictObject({ fame: nonZeroInt }),
  /** Relationship with a character. */
  relation: z.strictObject({ relation: idSchema, delta: nonZeroInt }),
  setFlag: z.strictObject({ setFlag: idSchema }),
  clearFlag: z.strictObject({ clearFlag: idSchema }),
  unlock: z.strictObject({ unlock: z.enum(UNLOCK_KINDS), id: idSchema }),
  /** Bestiary knowledge of a monster, level 1 to 3. */
  knowledge: z.strictObject({ knowledge: idSchema, level: z.int().min(1).max(3) }),
  /** An out-of-combat status lasting some days. */
  status: z.strictObject({ status: idSchema, days: positiveInt }),
  /**
   * P3-08: current hp, plus or minus. Never below 1 (no one dies outside a
   * fight) and never above the maximum.
   */
  hp: z.strictObject({ hp: nonZeroInt }),
  /**
   * P3-08: time moves on by this many slots. It stops at the end of the day and
   * never begins a new one; no wayside event comes of it.
   */
  time: z.strictObject({ time: positiveInt }),
  /**
   * P4-03: bond points of the companion beast, plus or minus, kept within the
   * points of level 1 and of the top level. Nothing without a pet.
   */
  petBond: z.strictObject({ petBond: nonZeroInt }),
  /** Start a fight. Several `fight` effects in a row are one fight against all of them. */
  fight: z.strictObject({ fight: idSchema, count: positiveInt }),
  /** Continue straight into another event. */
  goto: z.strictObject({ goto: idSchema }),
} as const;

export const EFFECT_TYPES = Object.keys(effectBranches) as (keyof typeof effectBranches)[];

export const eventEffectSchema = keyedUnion("effect", effectBranches);

/** Type key of an effect. */
export function effectType(effect: EventEffect): EffectType {
  for (const k of EFFECT_TYPES) if (Object.hasOwn(effect, k)) return k;
  throw new Error("not an event effect");
}

/**
 * Effects run in order. A fight or a goto hands control elsewhere, so they come
 * last: other effects first, then either one or more `fight`s or one `goto`.
 */
function effectOrderProblem(effects: EventEffect[]): string | undefined {
  const types = effects.map(effectType);
  const firstEnd = types.findIndex((t) => t === "fight" || t === "goto");
  if (firstEnd < 0) return undefined;
  const tail = types.slice(firstEnd);
  if (tail.some((t) => t !== "fight" && t !== "goto")) {
    return "fight and goto must come after every other effect";
  }
  if (tail.includes("goto") && tail.length > 1) {
    return "goto must be the only fight/goto effect and the last effect";
  }
  return undefined;
}

export const outcomeSchema = z.strictObject({
  text: thaiText,
  effects: z
    .array(eventEffectSchema)
    .superRefine((effects, ctx) => {
      const problem = effectOrderProblem(effects);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    })
    .default([]),
});

/** A stat check. The engine turns stat and dc into a success chance and shows it as a percentage. */
export const checkSchema = z.strictObject({
  /** A core stat, or fame. */
  stat: z.union([coreStatSchema, z.literal("fame")]),
  dc: positiveInt,
});

/**
 * What a cost choice takes. The engine compares it with the player's state
 * before the choice is pressed, and greys the choice out when it cannot be
 * paid. Paid on choosing, so the result must not take it again.
 */
export const costSchema = z
  .strictObject({
    coins: positiveInt.optional(),
    items: z
      .array(z.strictObject({ item: idSchema, qty: positiveInt }))
      .min(1)
      .refine((a) => new Set(a.map((x) => x.item)).size === a.length, {
        message: "list each item once, with its full qty",
      })
      .optional(),
    /** Cultivated qi. */
    qi: positiveInt.optional(),
    /** Casting qi from the qi bar. */
    qiCost: positiveInt.optional(),
    /** P3-08: current hp. Cannot be paid unless at least 1 hp is left afterwards. */
    hp: positiveInt.optional(),
    /** P3-08: time slots. Cannot be paid unless the day has this many slots left. */
    time: positiveInt.optional(),
  })
  .refine((c) => Object.keys(c).length > 0, { message: "cost must take something" });

/**
 * P3-08: what must hold for a choice to be shown, in the shape of every other
 * condition (flags, relationMin, hasItem, statMin, realmMin ...). A choice
 * whose `requires` does not hold is left out of the event: the player never
 * learns it exists, and choosing it is refused.
 */
export const choiceRequiresSchema = conditionSchema.refine((c) => Object.keys(c).length > 0, {
  message: "requires must name at least one condition; leave it out for a choice that is always shown",
});

/** Choices without `requires` every event must have, so the player always has a real choice. */
export const MIN_OPEN_CHOICES = 2;

export const checkChoiceSchema = z.strictObject({
  label: thaiText,
  requires: choiceRequiresSchema.optional(),
  check: checkSchema,
  onSuccess: outcomeSchema,
  onFail: outcomeSchema,
});

export const costChoiceSchema = z.strictObject({
  label: thaiText,
  requires: choiceRequiresSchema.optional(),
  cost: costSchema,
  result: outcomeSchema,
});

export const resultChoiceSchema = z.strictObject({
  label: thaiText,
  requires: choiceRequiresSchema.optional(),
  result: outcomeSchema,
});

const CHOICE_KINDS = "check (with onSuccess and onFail), cost (with result), or result alone";

export const choiceSchema = pickUnion(
  "choice",
  { check: checkChoiceSchema, cost: costChoiceSchema, result: resultChoiceSchema },
  (c) => {
    const has = (k: string) => Object.hasOwn(c, k);
    if (has("check")) {
      const extra = ["cost", "result"].filter(has);
      if (extra.length > 0) {
        return { error: `a choice with check cannot also have ${extra.join(" or ")}; a choice is ${CHOICE_KINDS}` };
      }
      return { branch: "check" };
    }
    if (has("cost")) return { branch: "cost" };
    if (has("result")) return { branch: "result" };
    return { error: `a choice needs one of: ${CHOICE_KINDS}` };
  },
);

/**
 * F02: conditions only an event's `when` can name, about where the life is
 * lived and what it carries. They are not part of conditionSchema (realm
 * requirements, place unlocks and choice `requires` do not take them), so the
 * screens that phrase a condition need no new words. The engine checks them
 * in events/happen.ts, next to the place and the hour.
 */
export const eventWorldConditionShape = {
  /** The city the player is in now (world/cities.json id) is this one (ON-09; before it, the birth city, which was the same). */
  city: idSchema.optional(),
  /** The player is a disciple (rank above "none") of this sect (world/sects.json id). Taking its exam is not enough. */
  sect: idSchema.optional(),
  /** The player is a disciple of some sect (true), or of none (false). */
  sectMember: z.boolean().optional(),
  /** The stigma of betrayal is at least this (ON-03, GameState.stigma). */
  stigmaMin: positiveInt.optional(),
};

const sectMemberOk = (w: { sect?: string | undefined; sectMember?: boolean | undefined }) =>
  !(w.sect !== undefined && w.sectMember === false);
const sectMemberMessage = { message: "sect already asks for a disciple of that sect; sectMember false can never hold with it", path: ["sectMember"] };

/** When an event may happen. Shares every condition key with conditionSchema, plus the F02 world keys. */
export const eventWhenSchema = z
  .strictObject({
    ...conditionShape,
    ...eventWorldConditionShape,
    location: idSchema,
    /** Depth of the location; absent means every depth. */
    depth: positiveInt.optional(),
    slots: slotListSchema,
    /** Relative weight in the random draw among events that may happen. */
    weight: positiveInt,
  })
  .refine(realmOrderOk, realmOrderMessage)
  .refine(sectRankOrderOk, sectRankOrderMessage)
  .refine(sectMemberOk, sectMemberMessage);

export const eventSchema = z.strictObject({
  id: idSchema,
  template: eventTemplateSchema,
  title: thaiText,
  when: eventWhenSchema,
  text: thaiText,
  art: artPath("bg", "cg").optional(),
  /**
   * P3-02: the character the player meets in this event (npcs.json id), so the
   * screen can show a portrait. It changes nothing about when the event
   * happens or what it does.
   */
  npc: idSchema.optional(),
  /**
   * A story event (P3-01): it happens as soon as `when` holds at that place and
   * slot, before any random draw, instead of being drawn by weight. When several
   * hold at once they happen one at a time, in file order. `weight` is then
   * unused. Leave it out (or false) for an event drawn at random.
   */
  priority: z.boolean().optional(),
  /**
   * Days this event rests after it happened, instead of the rule's own
   * (EVENTS.repeatDays, or EVENTS.repeatableDays when `repeatable`). For a
   * small scene that may come back, but not every week.
   */
  restDays: positiveInt.optional(),
  /**
   * An event does not happen again within 10 days of the last time (GDD).
   * true lifts that rule. To make an event happen only once, set a flag in its
   * outcomes and list it in when.flagsNot.
   */
  repeatable: z.boolean().default(false),
  choices: z
    .array(choiceSchema)
    .min(2)
    .max(4)
    .refine((cs) => cs.filter((c) => c.requires === undefined).length >= MIN_OPEN_CHOICES, {
      message: `an event needs at least ${MIN_OPEN_CHOICES} choices without requires, so the player always has a real choice`,
    }),
});

export const eventFileSchema = z.array(eventSchema);

export type EffectType = keyof typeof effectBranches;
export type EventEffect = z.infer<typeof eventEffectSchema>;
export type Outcome = z.infer<typeof outcomeSchema>;
export type Check = z.infer<typeof checkSchema>;
export type Cost = z.infer<typeof costSchema>;
export type CheckChoice = z.infer<typeof checkChoiceSchema>;
export type CostChoice = z.infer<typeof costChoiceSchema>;
export type ResultChoice = z.infer<typeof resultChoiceSchema>;
export type EventChoice = z.infer<typeof choiceSchema>;
export type ChoiceRequires = z.infer<typeof choiceRequiresSchema>;
export type EventWhen = z.infer<typeof eventWhenSchema>;
export type EventWorldCondition = Pick<EventWhen, keyof typeof eventWorldConditionShape>;
export type GameEvent = z.infer<typeof eventSchema>;
