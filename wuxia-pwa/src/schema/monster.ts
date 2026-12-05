// monsters.json: every opponent, beasts and people alike.
import { z } from "zod";
import {
  artPath,
  chanceSchema,
  checkArtPrefix,
  combatStatusSchema,
  descText,
  elementSchema,
  idSchema,
  multSchema,
  nonNegativeInt,
  positiveInt,
  slotListSchema,
  thaiText,
  tierSchema,
} from "./common";
import { combatEffectSchema } from "./skill";

/**
 * Where and when a monster is met. No `depth` means every depth of that place.
 * ON-08: `city` (world/cities.json id) keeps the habitat to the hunting ground
 * of one city; none means the place in every city.
 */
export const habitatSchema = z.strictObject({
  location: idSchema,
  city: idSchema.optional(),
  depth: positiveInt.optional(),
  slots: slotListSchema,
});

export const dropSchema = z.strictObject({
  item: idSchema,
  qty: positiveInt,
  chance: chanceSchema.refine((c) => c > 0, { message: "a drop with chance 0 never drops" }),
});

export const ultimateTriggerSchema = z.discriminatedUnion("type", [
  /** When hp falls below a fraction of max; `once` means only the first time. */
  z.strictObject({ type: z.literal("hpBelow"), value: chanceSchema, once: z.boolean().optional() }),
  /** On turn `first`, then every `every` turns if given. */
  z.strictObject({ type: z.literal("turn"), first: positiveInt, every: positiveInt.optional() }),
]);

export const ultimateSchema = z.strictObject({
  id: idSchema,
  name: thaiText,
  trigger: ultimateTriggerSchema,
  hits: positiveInt,
  /** Damage multiplier per hit; null when the move does something other than damage. */
  mult: multSchema.nullable(),
  interruptible: z.boolean(),
  note: descText.optional(),
  /** Effects on a hit that land before the damage (e.g. a stun, then the blow). */
  preEffects: z.array(combatEffectSchema).optional(),
  /** Effects on a hit that land after the damage; for a move with mult null, all it does. */
  effects: z.array(combatEffectSchema).optional(),
});

const effectList = z.array(combatEffectSchema).min(1);
const statusList = z.array(combatStatusSchema).min(1);

/**
 * What makes an opponent fight unlike the others. Every key is a reusable
 * mechanism the engine runs for any monster that carries it; nothing in the
 * engine names a monster. All optional; a monster without `behavior` fights
 * by the plain rules.
 */
export const behaviorSchema = z.strictObject({
  /**
   * Weights of the random pick among usable moves: "attack" (the plain blow,
   * x 1.0) and the monster's skill ids. Missing keys weigh 1. 0 never picks it.
   */
  weights: z.record(idSchema, z.number().nonnegative()).optional(),
  /** Its first action of every fight is this skill (one of its own). */
  opener: idSchema.optional(),
  /** Innate chance to dodge the player's moves. */
  dodge: chanceSchema.optional(),
  /** In the round after the player guarded, the player's moves cannot be dodged. */
  sureHitAfterGuard: z.literal(true).optional(),
  /**
   * Comes as `count` in a row: when one is beaten the next enters at full hp,
   * with no rest between. None follow while the player carries `blockedByItem`.
   */
  pack: z.strictObject({ count: z.int().min(2), blockedByItem: idSchema.optional() }).optional(),
  /** Effects on the player whenever one of its moves hits. */
  onHit: effectList.optional(),
  /** When a player move of `element` hits it: clear these statuses from the player, then these effects. */
  onElementHit: z
    .array(
      z.strictObject({
        element: elementSchema,
        clearEnemy: statusList.optional(),
        effects: z.array(combatEffectSchema),
      }),
    )
    .optional(),
  /** When it gets `status`: clear these from the player, and/or drop its venom stacks. */
  onSelfStatus: z
    .array(
      z.strictObject({
        status: combatStatusSchema,
        clearEnemy: statusList.optional(),
        clearStacks: z.literal(true).optional(),
      }),
    )
    .optional(),
  /** Heals this fraction of max hp at the end of every round. */
  regen: chanceSchema.optional(),
  /** Effects when one of its ultimates is interrupted. Target "self" is the monster. */
  onInterrupted: effectList.optional(),
  /** An interrupt still cancels its move, but it loses only that action: no further stun (COMBAT.interruptStun). */
  steady: z.literal(true).optional(),
  /** Effects when one of its ultimates ends, landed or interrupted. */
  afterUltimate: effectList.optional(),
  /** Damage it takes from player moves that spend no casting qi (the attack command included) is multiplied by this. */
  noQiDamageMult: z.number().positive().optional(),
  /** On its action with hp below `hpBelow` of max it leaves the fight. */
  escape: z.strictObject({ hpBelow: chanceSchema, countsAsWin: z.boolean() }).optional(),
  /** The first time the player's hp is below `playerHpBelow` of max, it wastes its action gloating. */
  taunt: z.strictObject({ playerHpBelow: chanceSchema }).optional(),
  /** Effects at the start of the fight, before the first round. */
  startEffects: effectList.optional(),
});

export const monsterSchema = z
  .strictObject({
    id: idSchema,
    name: thaiText,
    tier: tierSchema,
    element: elementSchema,
    stats: z.strictObject({ hp: positiveInt, atk: positiveInt, def: positiveInt, spd: positiveInt }),
    /** wild: met by exploring; scripted: only through events and story. */
    spawn: z.enum(["wild", "scripted"]),
    habitats: z.array(habitatSchema).min(1),
    traits: z.array(thaiText).min(1),
    hiddenWeakness: thaiText,
    skills: z.array(idSchema),
    ultimates: z.array(ultimateSchema),
    drops: z.array(dropSchema),
    /** Cultivated qi the player gains for beating it. */
    qiReward: nonNegativeInt,
    behavior: behaviorSchema.optional(),
    coins: z
      .strictObject({ min: nonNegativeInt, max: nonNegativeInt })
      .refine((c) => c.min <= c.max, { message: "coins.min must not be greater than coins.max" })
      .optional(),
    phase2: z
      .strictObject({
        hpBelow: chanceSchema,
        atkMult: multSchema,
        defMult: multSchema,
        art: artPath("monster", "char"),
      })
      .optional(),
    art: artPath("monster", "char"),
  })
  .superRefine((m, ctx) => {
    checkArtPrefix(ctx, m.id, m.art, ["art"]);
    if (m.phase2) checkArtPrefix(ctx, m.id, m.phase2.art, ["phase2", "art"]);
  });

export type Habitat = z.infer<typeof habitatSchema>;
export type Drop = z.infer<typeof dropSchema>;
export type UltimateTrigger = z.infer<typeof ultimateTriggerSchema>;
export type Ultimate = z.infer<typeof ultimateSchema>;
export type Monster = z.infer<typeof monsterSchema>;
export type Behavior = z.infer<typeof behaviorSchema>;
