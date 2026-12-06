// ON-07a: relics (src/data/relics.json), the fourth kind of thing a player
// wears. A relic adds no stats: it "awakens" one or more player skills. While
// it is worn and active, each skill it names is used in its awakened form,
// which the engine builds from the skill and the form's modifiers
// (src/engine/relic.ts). Nothing in the engine knows a relic by id.
//
// The modifiers, each a change to how the skill behaves:
//   power     the damage multiplier x (1 + value)
//   status    one more status effect (a combat effect of kind "status")
//   retarget  the effect at `effect` (its index in the skill's effects) goes
//             to `to` instead
//   cost      the casting qi cost x (1 + value) (value below 0: cheaper)
//   tempo     the timing: every effect with turns lasts `turns` longer, and/or
//             the skill may interrupt a move being gathered
//   opening   once per fight, the first use of an awakened skill hits
//             (1 + value) harder still (a legend's opening move)
// How far a form may go is capped per tier (world/empire.json `relic`), checked
// by the validator, so no number is set in code.
import { z } from "zod";
import { artPath, chanceSchema, checkArtPrefix, combatStatusSchema, descText, idSchema, positiveInt, thaiText } from "./common";
import { SKILL_TARGETS } from "./skill";

export const RELIC_TIERS = ["mid", "high", "legend"] as const;
export type RelicTier = (typeof RELIC_TIERS)[number];
/** What it is, as the ON-07 table names it: a weapon, armour or a charm. It is always worn in the relic slot. */
export const RELIC_SLOTS = ["weapon", "armor", "charm"] as const;
export type RelicSlot = (typeof RELIC_SLOTS)[number];

const positiveFraction = z.number().positive().max(1);
const negativeFraction = z.number().min(-1).lt(0);

export const relicModifierSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("power"), value: positiveFraction }),
  z.strictObject({
    kind: z.literal("status"),
    target: z.enum(SKILL_TARGETS),
    status: combatStatusSchema,
    turns: positiveInt.optional(),
    chance: chanceSchema.optional(),
  }),
  z.strictObject({ kind: z.literal("retarget"), effect: z.int().nonnegative(), to: z.enum(SKILL_TARGETS) }),
  z.strictObject({ kind: z.literal("cost"), value: negativeFraction }),
  z
    .strictObject({ kind: z.literal("tempo"), turns: positiveInt.optional(), interrupt: z.literal(true).optional() })
    .refine((t) => t.turns !== undefined || t.interrupt !== undefined, { message: "a tempo modifier changes turns or interrupt" }),
  z.strictObject({ kind: z.literal("opening"), value: positiveFraction }),
]);
export type RelicModifier = z.infer<typeof relicModifierSchema>;
export type RelicModifierKind = RelicModifier["kind"];
export const RELIC_MODIFIER_KINDS = ["power", "status", "retarget", "cost", "tempo", "opening"] as const satisfies readonly RelicModifierKind[];

/** An awakened form: its own name (else the tier rules' template), and what changes. */
export const relicFormSchema = z
  .strictObject({
    name: thaiText.optional(),
    mods: z.array(relicModifierSchema).min(1),
  })
  .refine((f) => new Set(f.mods.map((m) => m.kind)).size === f.mods.length, { message: "a form names each kind of modifier once" });
export type RelicForm = z.infer<typeof relicFormSchema>;

export const relicAwakenSchema = z.strictObject({ skill: idSchema, form: relicFormSchema });
export type RelicAwaken = z.infer<typeof relicAwakenSchema>;

export const relicSchema = z
  .strictObject({
    id: idSchema,
    kind: z.literal("relic"),
    name: thaiText,
    tier: z.enum(RELIC_TIERS),
    slot: z.enum(RELIC_SLOTS),
    /** The sect (world/sects.json id) whose disciples alone awaken it; absent for a relic of no sect. */
    sect: idSchema.optional(),
    awakens: z
      .array(relicAwakenSchema)
      .min(1)
      .refine((a) => new Set(a.map((x) => x.skill)).size === a.length, { message: "awakens names each skill once" }),
    /** Its legend, shown on its card. */
    legend: descText,
    /** Relic fragments a smith asks to make it; null: never made to order (a legend). */
    fragmentCost: positiveInt.nullable(),
    /** Never in a shop: relics have no price. Kept so every item reads alike. */
    price: z.undefined().optional(),
    story: z.undefined().optional(),
    untradable: z.literal(true).optional(),
    art: artPath("icon"),
  })
  .superRefine((r, ctx) => checkArtPrefix(ctx, r.id, r.art, ["art"]));
export type Relic = z.infer<typeof relicSchema>;

/** How far the awakened forms of one tier may go. */
export const relicCapSchema = z.strictObject({
  /** The largest power modifier. */
  power: positiveFraction,
  /** The largest cut of the qi cost (0.3: the cost modifier is -0.3 at most). */
  cost: chanceSchema,
  /** The highest chance of an added status (a status with no chance always lands, and counts as 1). */
  statusChance: chanceSchema,
  /** The longest added status, and the most turns a tempo modifier adds. */
  turns: positiveInt,
  /** Modifiers besides power and opening a form may have. */
  extras: z.int().nonnegative(),
  /** The largest opening modifier; 0: this tier has none. */
  opening: chanceSchema,
});
export type RelicCap = z.infer<typeof relicCapSchema>;

/**
 * ON-07a: the relics' rules (world/empire.json `relic`).
 *   caps        per tier, what a form may do (validator)
 *   formName    the awakened name of a skill whose form names none (%skill% the skill's name)
 */
export const relicRulesSchema = z.strictObject({
  caps: z.strictObject({ mid: relicCapSchema, high: relicCapSchema, legend: relicCapSchema }),
  formName: thaiText,
});
export type RelicRules = z.infer<typeof relicRulesSchema>;
