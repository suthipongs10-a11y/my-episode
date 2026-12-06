// The fight in progress, as plain JSON-safe data inside GameState.fight, so a
// save taken mid-fight loads into the same round and a replay of the log
// rebuilds it exactly. Everything here is checked by the save schema.
//
// The player's hp and casting qi are not here: they are GameState.hp and
// GameState.castingQi, which a fight changes directly (they do not refill
// between fights). What is here is what only exists during a fight.
import { z } from "zod";
import { combatStatusSchema, idSchema, MOD_STATS } from "../../schema";
import { SECOND_PHASE } from "../rules";

const count = z.int().nonnegative();

/**
 * A status on one side. `fresh` is true in the round it was put on: it does
 * not tick or count down at the end of that round, so "2 turns" means the two
 * full rounds after the one it landed in. Stun is the exception: `turns` is
 * the number of its holder's next actions it costs, whenever they come, and it
 * goes down by one with each action skipped.
 */
export const statusInstSchema = z.strictObject({
  status: combatStatusSchema,
  turns: z.int().positive(),
  fresh: z.boolean(),
  /** Poison: hp lost each turn. 0 for every other status. */
  perTurn: count,
});

/** A raise or a drop of a combat stat. A new one from the same source and stat replaces the old. */
export const modInstSchema = z.strictObject({
  stat: z.enum(MOD_STATS),
  value: z.number(),
  turns: z.int().positive(),
  fresh: z.boolean(),
  /** The skill, ultimate or behaviour key that made it; null for none. */
  source: z.string().nullable(),
});

export const sideStateSchema = z.strictObject({
  statuses: z.array(statusInstSchema),
  mods: z.array(modInstSchema),
});

/** A move being gathered: an ultimate, or a skill with a windup. */
export const chargeSchema = z.strictObject({
  kind: z.enum(["ultimate", "skill"]),
  /** The ultimate id or the skill id. */
  move: idSchema,
  /** The foe's actions still spent gathering before the move lands; 1 means it lands on the next one. */
  wait: z.int().positive(),
  /** A mimicking skill: the player skill it copies, null when there was none to copy. */
  copied: idSchema.nullable(),
});

/** The state of one ultimate's trigger. */
export const ultimateStateSchema = z.strictObject({
  /** Turn trigger: the foe turn at or after which it is next due; null when it will not come again. */
  next: z.int().positive().nullable(),
  /** hpBelow trigger: whether it may still fire (it re-arms when hp climbs back over the line, unless `once`). */
  armed: z.boolean(),
});

export const foeStateSchema = z.strictObject({
  id: idSchema,
  hp: count,
  /** Its actions so far in this fight, counting the current one once it has begun. Turn triggers count these. */
  turn: count,
  statuses: z.array(statusInstSchema),
  mods: z.array(modInstSchema),
  charge: chargeSchema.nullable(),
  /** Skill id -> the foe turn from which it may be picked again. */
  ready: z.record(idSchema, z.int().positive()),
  /** Once-only things already spent: once-per-fight skills, "taunt". */
  used: z.array(z.string()),
  /** One entry per ultimate in monsters.json order. */
  ultimates: z.array(ultimateStateSchema),
  /** 1, or 2 once a `phase2` monster has crossed its line. */
  phase: z.int().min(1).max(SECOND_PHASE),
  /** Venom stacks (venomStack effects). */
  stacks: count,
  /**
   * The random part of its next action, drawn at the end of the previous
   * round so a screen can show it in advance: "attack" or a skill id. Rules
   * that come first (an ultimate, a priority skill...) still apply on top.
   */
  plan: z.string().nullable(),
});

/**
 * P4-03: the companion beast in this fight; null when the player keeps none,
 * or it was hungry when the fight began (it does not fight then).
 */
export const fightPetSchema = z.strictObject({
  /** pets.json id. */
  id: idSchema,
  /** It has acted at least once in this fight (a win then strengthens the bond). */
  acted: z.boolean(),
  /** A shield pet stands guard: the next blow that would land on the player is its. */
  guard: z.boolean(),
});

export const FIGHT_KINDS = ["hunt", "challenge", "streak", "scripted"] as const;

/**
 * P4-02: what losing does. "carried_home": the player is carried home, the
 * day is over, a share of the coins and this outing's loot are lost (every
 * fight before P4-02). "stay": the fight ends where it is, nothing is taken,
 * and hp is left at COMBAT.lossHp (the sect's exam and tournament).
 */
export const LOSS_RULES = ["carried_home", "stay"] as const;
export type LossRule = (typeof LOSS_RULES)[number];

export const fightStateSchema = z.strictObject({
  /** How it began. */
  kind: z.enum(FIGHT_KINDS),
  /** Began in the evening or at night: opponents hit harder and drop more. */
  night: z.boolean(),
  /** The forest depth it is in, null when it is not a forest fight. */
  depth: z.int().positive().nullable(),
  /** The round about to be played, from 1. */
  round: z.int().positive(),
  foe: foeStateSchema,
  /** Opponents still to come, in order, after the current one. */
  queue: z.array(idSchema),
  player: sideStateSchema,
  /** The player's most recent skill in this fight, for mimicking. */
  lastSkill: idSchema.nullable(),
  /** The player guarded in the previous round. */
  guarded: z.boolean(),
  /** Pills taken off the belt by the opponent; they come back when it is beaten. */
  stolen: z.array(z.strictObject({ item: idSchema, qty: z.int().positive() })),
  /**
   * P4-02: the fight ends ("time_up", not a win) once this many rounds are
   * over with the foe still standing; null for no limit. Chosen by whoever
   * starts the fight.
   */
  roundLimit: z.int().positive().nullable(),
  /** P4-02: what losing does (LOSS_RULES). */
  onLoss: z.enum(LOSS_RULES),
  /** P4-03: the companion beast fighting beside the player, or null. */
  pet: fightPetSchema.nullable(),
  /** ON-07a: the relic's opening has been used in this fight (absent: not yet). */
  relicOpened: z.literal(true).optional(),
});

export type StatusInst = z.infer<typeof statusInstSchema>;
export type ModInst = z.infer<typeof modInstSchema>;
export type SideState = z.infer<typeof sideStateSchema>;
export type Charge = z.infer<typeof chargeSchema>;
export type FoeState = z.infer<typeof foeStateSchema>;
export type FightKind = (typeof FIGHT_KINDS)[number];
export type FightState = z.infer<typeof fightStateSchema>;
export type FightPet = z.infer<typeof fightPetSchema>;
