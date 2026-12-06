// What the player can do, as plain data. A screen builds an Action and hands
// it to step(); the action log in GameState is a list of these, so a replay
// (or the phase 6 server) runs exactly the same objects again.
//
// The schema is the single source of the Action type. step() parses every
// action with it, so a malformed action from a hand-edited save or a tampered
// log is refused with a reason instead of crashing, and what is logged is the
// parsed copy, never the caller's object.
//
// Adding an action in a later phase: add its object here, then its handler in
// handlers/index.ts. The type check fails until both exist.
import { z } from "zod";
import { coreStatSchema, idSchema } from "../schema";
import { BREW_SIZES, FIRES } from "./rules";

export const fireSchema = z.enum(FIRES);
export type Fire = z.infer<typeof fireSchema>;
export const brewSizeSchema = z.enum(BREW_SIZES);
export type BrewSize = z.infer<typeof brewSizeSchema>;

/** The slots of gear that adds stats. */
export const EQUIP_SLOTS = ["weapon", "armor", "accessory"] as const;
/** ON-07a: every slot the player fills and empties: the gear's, and the relic's. */
export const WEAR_SLOTS = [...EQUIP_SLOTS, "relic"] as const;
export const equipSlotSchema = z.enum(WEAR_SLOTS);
export type EquipSlot = z.infer<typeof equipSlotSchema>;

/** Upper bound for the tester's numbers; keeps a typo from making a nonsense save. */
const TESTER_MAX_AMOUNT = 1_000_000;

const qty = z.int().positive();

/** A loadout or belt slot index, 0 to 3. */
const slotIndex = z.int().min(0).max(3);

/** One command of the player in a fight; the `fight` action carries it. */
export const fightCommandSchema = z.discriminatedUnion("kind", [
  /** The plain blow, x 1.0, the worn weapon's element. No casting qi. */
  z.strictObject({ kind: z.literal("attack") }),
  /** A skill set in the loadout. */
  z.strictObject({ kind: z.literal("skill"), skill: idSchema }),
  /** Take 60% less damage this round. */
  z.strictObject({ kind: z.literal("guard") }),
  /** Try to avoid every move aimed at the player this round. */
  z.strictObject({ kind: z.literal("dodge") }),
  /** Take one pill that is on the belt. */
  z.strictObject({ kind: z.literal("item"), item: idSchema }),
  /** Try to leave the fight. */
  z.strictObject({ kind: z.literal("run") }),
]);
export type FightCommand = z.infer<typeof fightCommandSchema>;
export type FightCommandKind = FightCommand["kind"];

export const actionSchema = z.discriminatedUnion("type", [
  /** Walk to another place of the village. Free. */
  z.object({ type: z.literal("travel"), to: idSchema }),
  // ON-09: between the cities
  /**
   * Journey to city `to` (world/cities.json id), from the village square: the
   * road's coins paid, its days spent (each a new day, as sleeping starts one,
   * without the rest), then standing at the square of `to` at dawn.
   */
  z.object({ type: z.literal("journey"), to: idSchema }),
  /** A night at the inn for its price: the next day at dawn, hp and casting qi full, as sleeping at home. */
  z.object({ type: z.literal("inn_rest") }),
  /** Take a job from the elder, at the village square. One slot. */
  z.object({ type: z.literal("work") }),
  /** Sitting practice at home. One slot; adds cultivated qi. */
  z.object({ type: z.literal("meditate") }),
  /** Sleep at home: the next day at dawn, hp and casting qi full. */
  z.object({ type: z.literal("sleep") }),
  /** Buy at the shop of the place (P4-01: the market or the apothecary). Free. */
  z.object({ type: z.literal("buy"), item: idSchema, qty }),
  /** Sell to the shop of the place. Free. */
  z.object({ type: z.literal("sell"), item: idSchema, qty }),
  /** Raise the house one level, at home. Free. */
  z.object({ type: z.literal("upgrade_home") }),
  /** Wear an item from the bag in the slot of its kind, replacing what is there. Anywhere, free. */
  z.object({ type: z.literal("equip"), item: idSchema }),
  /** Take off what is worn in a slot. Anywhere, free. */
  z.object({ type: z.literal("unequip"), slot: equipSlotSchema }),

  // P2-01: hunting, fighting, the loadout and the bestiary.
  /** Hunt a random normal monster of an open forest depth, at the forest. One slot; starts a fight. */
  z.object({ type: z.literal("hunt"), depth: z.int().positive() }),
  /** Challenge an elite of an open forest depth that is not waiting to respawn, at the forest. One slot. */
  z.object({ type: z.literal("challenge"), monster: idSchema }),
  /** Fight a normal monster beaten 3 times, 3 to 5 times in a row, played out at once. At the forest. One slot. */
  z.object({ type: z.literal("hunt_streak"), monster: idSchema }),
  /** One command in the current fight. Free; the only action allowed while a fight is on. */
  z.object({ type: z.literal("fight"), command: fightCommandSchema }),
  /** Put a learned skill in an active slot (moving it from another slot), or empty the slot. Anywhere, free. */
  z.object({ type: z.literal("set_skill"), slot: slotIndex, skill: idSchema.nullable() }),
  /** Put a pill on a belt slot (moving it from another slot), or empty the slot. Anywhere, free. */
  z.object({ type: z.literal("set_belt"), slot: slotIndex, item: idSchema.nullable() }),
  /** Buy news of an opponent at the inn: knowledge level 1, or 2 (deep news). Free. */
  z.object({ type: z.literal("buy_news"), monster: idSchema, level: z.int().min(1).max(2) }),
  /** Read a hunter's notes: knowledge level 3 of an opponent already met. Uses one. Anywhere, free. */
  z.object({ type: z.literal("use_hunter_notes"), monster: idSchema }),

  // P2-02
  /**
   * Take a pill from the bag that heals, restores qi or cures. Anywhere, free,
   * never during a fight (there it is the `item` fight command, from the belt).
   */
  z.object({ type: z.literal("use_item"), item: idSchema }),

  // P3-01: events
  /**
   * Pick choice `choice` (0-based, in data order) of the event waiting for a
   * choice, whose id is `event`. Free; the only action allowed while an event
   * is waiting.
   */
  z.object({ type: z.literal("choose"), event: idSchema, choice: z.int().min(0).max(3) }),
  /** Talk with people at the village square: one slot, an event of the place if any can happen. */
  z.object({ type: z.literal("talk") }),
  /** Listen for rumours at the inn: one slot, an event of the place if any can happen. */
  z.object({ type: z.literal("rumors") }),
  /** Explore an open forest depth: one slot, an event of that depth if any can happen. */
  z.object({ type: z.literal("explore"), depth: z.int().positive() }),

  // P3-02: breakthroughs
  /**
   * Try to break through to the next realm, at home, in one slot. `pill`: a
   * breakthrough pill to take with the attempt, or null. `stat`: the core stat
   * a step inside a stage raises (required then); ignored for a major one.
   */
  z.object({
    type: z.literal("breakthrough"),
    pill: idSchema.nullable(),
    stat: coreStatSchema.nullable(),
    /**
     * P4-01: the foundation pill to use when the next realm needs one and
     * several grades are carried. Absent or null: the one carried, if only one
     * grade is. Absent in logs written before P4-01, so they replay unchanged.
     */
    foundation: idSchema.nullable().optional(),
  }),

  // P4-01: alchemy, crafting
  /** Learn a recipe at the apothecary, paying its price (or free once its condition holds). Free. */
  z.object({ type: z.literal("learn_recipe"), recipe: idSchema }),
  /**
   * Brew a known recipe at a furnace (the apothecary's, or the house's from
   * the level that has one). One slot. `choice`: the item put in for the
   * recipe's anyOf ingredient (required then, else null).
   */
  z.object({
    type: z.literal("brew"),
    recipe: idSchema,
    fire: fireSchema,
    size: brewSizeSchema,
    choice: idSchema.nullable(),
  }),
  /** Have the market's craftsman make a piece of gear from materials and a fee. Free, never fails. */
  z.object({ type: z.literal("craft"), item: idSchema }),

  // P4-02: the branch sect, at the place whose data has a `sect` (the sect yard)
  /** The entrance exam: qi and wit decided at once, then the body stage is a fight the player plays. Two slots. */
  /** ON-02: `sect` is the sect of the player's city the exam is for; the city's branch sect when absent. */
  z.object({ type: z.literal("sect_exam"), sect: idSchema.optional() }),
  /** Outer to inner disciple, once its conditions hold. Free. */
  z.object({ type: z.literal("sect_promote") }),
  /** Hand in `qty` of an offering item (a beast core) for points. Free. */
  z.object({ type: z.literal("sect_offer"), item: idSchema, qty }),
  /** The day's duty for points: one slot, once a day. */
  z.object({ type: z.literal("sect_duty") }),
  /** Buy one exchange offer with points; `offer` is its skill id or item id. Free. */
  z.object({ type: z.literal("sect_exchange"), offer: idSchema }),
  /** One slot in the training room: points for cultivated qi. */
  z.object({ type: z.literal("sect_train") }),
  /** A breakthrough in the training room: as at home (same fields), plus the room's percent, for points. One slot. */
  z.object({
    type: z.literal("sect_breakthrough"),
    pill: idSchema.nullable(),
    stat: coreStatSchema.nullable(),
    foundation: idSchema.nullable().optional(),
  }),
  /** Enter the tournament and fight its first round. Free; it ends the day when it is over. */
  z.object({ type: z.literal("tournament_enter") }),
  /** Fight the next round of the tournament. Free. */
  z.object({ type: z.literal("tournament_next") }),
  // ON-03: leaving the sect, at the sect yard, as a disciple. Both free; the
  // screen shows departureView() and asks first. Neither carries a number:
  // what is lost and the stigma gained are the data's (world/empire.json `law`).
  /** Leave openly: no stigma, a wait before a new exam, and the sect never takes the player back. */
  z.object({ type: z.literal("sect_leave") }),
  /** Leave as a traitor (to join another sect at once): the stigma, fame lost, the nine's doors shut. */
  z.object({ type: z.literal("sect_betray") }),

  // P4-03: companion beasts
  /**
   * Feed one `item` to a beast of the stable. Anywhere, free. ON-08: `pet` is
   * its key (PetState.key); absent, the follower (as every log before ON-08).
   */
  z.object({ type: z.literal("feed_pet"), item: idSchema, pet: z.int().positive().optional() }),

  // ON-08: the stable and eggs
  /** Make the kept beast `pet` (its key) the follower, the one that fights. At home, free. */
  z.object({ type: z.literal("pet_follow"), pet: z.int().positive() }),
  /** Sell the kept beast `pet` at the market (never the follower). Free; the screen asks first (petSaleView). */
  z.object({ type: z.literal("pet_sell"), pet: z.int().positive() }),
  /** Let the kept beast `pet` go, for nothing. At home, free. */
  z.object({ type: z.literal("pet_release"), pet: z.int().positive() }),
  /**
   * The first beast waiting for a place (petArrivals): take it in (`keep`),
   * letting the kept beast `release` go when there is no room, or let it go.
   * Anywhere, free.
   */
  z.object({ type: z.literal("pet_arrival"), keep: z.boolean(), release: z.int().positive().nullable() }),
  /** Lay an egg from the bag in the stable's nest. At home, free. */
  z.object({ type: z.literal("egg_incubate"), item: idSchema }),

  // P4-08: training a core stat
  /** One session of training `stat`, at a place whose data has statTraining (home; the sect yard for disciples). One slot. */
  z.object({ type: z.literal("train_stat"), stat: coreStatSchema }),

  // The tester's own group (handlers/tester.ts). Every one marks the game as
  // one that used it, for good. The screens offer them only behind ?dev=1.
  /** Adds coins. Anywhere, free. */
  z.object({ type: z.literal("tester_add_coins"), amount: z.int().positive().max(TESTER_MAX_AMOUNT) }),
  /** Sets the realm (`order` in realms.json) and refills hp and casting qi. Anywhere, free. */
  z.object({ type: z.literal("tester_set_realm"), realm: z.int().min(1).max(TESTER_MAX_AMOUNT) }),
  /** Puts items in the bag. Anywhere, free. */
  z.object({ type: z.literal("tester_give_item"), item: idSchema, qty }),
  /** Moves on to the next day at dawn, exactly as sleeping does, but anywhere. */
  z.object({ type: z.literal("tester_next_day") }),
  /** Teaches a player skill. Anywhere, free. */
  z.object({ type: z.literal("tester_learn_skill"), skill: idSchema }),
  /**
   * Starts a fight against any opponent by id, scripted ones included, with
   * its pack (P2-02). Anywhere, free; ignores habitats, time and respawn.
   */
  z.object({ type: z.literal("tester_start_fight"), monster: idSchema }),
  /** Makes an event wait for a choice now, by id, ignoring its conditions and the 10-day rule. Anywhere, free. */
  z.object({ type: z.literal("tester_trigger_event"), event: idSchema }),
  /** Sets a story flag. Anywhere, free. */
  z.object({ type: z.literal("tester_set_flag"), flag: idSchema }),
  /** Clears a story flag (never the tester's own mark). Anywhere, free. */
  z.object({ type: z.literal("tester_clear_flag"), flag: idSchema }),
  /** Sets the number of breakthrough failures since the last success. Anywhere, free. */
  z.object({ type: z.literal("tester_set_breakthrough_fails"), count: z.int().min(0).max(TESTER_MAX_AMOUNT) }),
  /** Sets the foundation quality (a realms.json qualities id), or none. Anywhere, free. */
  z.object({ type: z.literal("tester_set_foundation"), quality: idSchema.nullable() }),
  /** Sets the relationship with a character to `value` (pinned to the range). Anywhere, free. */
  z.object({
    type: z.literal("tester_set_relation"),
    npc: idSchema,
    value: z.int().min(-TESTER_MAX_AMOUNT).max(TESTER_MAX_AMOUNT),
  }),
]);

export type Action = z.infer<typeof actionSchema>;
/** The tester's own group: every action type named tester_*. */
export type TesterActionType = Extract<Action["type"], `tester_${string}`>;
/** Every action type there is, the tester's included. Handlers and the log are keyed by this. */
export type AnyActionType = Action["type"];
/** The actions of the game itself, the tester's group left out. A screen's table of the player's actions is keyed by this. */
export type ActionType = Exclude<AnyActionType, TesterActionType>;
export type ActionOf<T extends AnyActionType> = Extract<Action, { type: T }>;
