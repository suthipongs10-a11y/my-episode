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
import { idSchema } from "../schema";

export const EQUIP_SLOTS = ["weapon", "armor", "accessory"] as const;
export const equipSlotSchema = z.enum(EQUIP_SLOTS);
export type EquipSlot = z.infer<typeof equipSlotSchema>;

const qty = z.int().positive();

export const actionSchema = z.discriminatedUnion("type", [
  /** Walk to another place of the village. Free. */
  z.object({ type: z.literal("travel"), to: idSchema }),
  /** Take a job from the elder, at the village square. One slot. */
  z.object({ type: z.literal("work") }),
  /** Sitting practice at home. One slot; adds cultivated qi. */
  z.object({ type: z.literal("meditate") }),
  /** Sleep at home: the next day at dawn, hp and casting qi full. */
  z.object({ type: z.literal("sleep") }),
  /** Buy at the market. Free. */
  z.object({ type: z.literal("buy"), item: idSchema, qty }),
  /** Sell to the market. Free. */
  z.object({ type: z.literal("sell"), item: idSchema, qty }),
  /** Raise the house one level, at home. Free. */
  z.object({ type: z.literal("upgrade_home") }),
  /** Wear an item from the bag in the slot of its kind, replacing what is there. Anywhere, free. */
  z.object({ type: z.literal("equip"), item: idSchema }),
  /** Take off what is worn in a slot. Anywhere, free. */
  z.object({ type: z.literal("unequip"), slot: equipSlotSchema }),
]);

export type Action = z.infer<typeof actionSchema>;
export type ActionType = Action["type"];
export type ActionOf<T extends ActionType> = Extract<Action, { type: T }>;
