// What step() answers with. Screens turn these into Thai sentences; nothing
// here is player-facing text.
//
//   Reason     why an action cannot be done. `code` picks the sentence, the
//              other fields fill it in.
//   StepEvent  one thing that happened when an action succeeded, in order.
//
// A new code or event type in a later phase is added to these unions; the
// screen's translation table is typed against them, so it stops compiling
// until the new case has its sentence.
import type { Condition } from "../schema";
import type { EquipSlot } from "./action";
import type { DAY_SLOTS } from "./rules";
import type { GameState } from "./state";

export type TimeSlot = (typeof DAY_SLOTS)[number];

export type Reason =
  /** The action object is malformed (unknown type, missing field, qty not a positive integer). */
  | { code: "invalid_action"; detail: string }
  /** travel.to names no place in the data. */
  | { code: "unknown_location"; location: string }
  /** travel.to is where the player already is. */
  | { code: "already_here"; location: string }
  /** The place's unlock condition does not hold; `unmet` is the part that fails. */
  | { code: "location_locked"; location: string; unmet: Condition }
  /** The action is done at another place. */
  | { code: "wrong_location"; need: string }
  /** The night slot is used; only actions that take no time, travel and sleep remain. */
  | { code: "day_over" }
  /** A once-a-day action (the elder's job) was already done today. */
  | { code: "already_done_today"; limit: number }
  /** The item id is not in the data. */
  | { code: "unknown_item"; item: string }
  /** The market does not sell this item (it has no price). */
  | { code: "not_for_sale"; item: string }
  /** The market does not buy this item (it has no price). */
  | { code: "cannot_sell"; item: string }
  | { code: "not_enough_coins"; need: number; have: number }
  /** Buying a kind not yet carried when every bag slot is in use. */
  | { code: "bag_full"; capacity: number }
  /** Fewer carried than the action needs. For a worn item, see item_equipped. */
  | { code: "not_enough_items"; item: string; need: number; have: number }
  /** Selling would take the worn one. Take it off first. */
  | { code: "item_equipped"; item: string; slot: EquipSlot }
  /** The house is at its top level. */
  | { code: "home_max_level"; level: number }
  /** Equipping an item that is not a weapon, armour or accessory. */
  | { code: "not_equipment"; item: string }
  /** Equipping an item already worn in its slot. */
  | { code: "already_equipped"; item: string; slot: EquipSlot }
  /** Taking off a slot with nothing in it. */
  | { code: "slot_empty"; slot: EquipSlot }
  /** A place action that exists in the data but opens in a later phase. Only from placeActions(). */
  | { code: "not_open_yet"; phase: number };

export type ReasonCode = Reason["code"];

export type Verdict = { ok: true } | { ok: false; reason: Reason };

export type StepEvent =
  | { type: "traveled"; from: string; to: string }
  /** A slot was used. `slot` is the slot now current, null when the day is over. */
  | { type: "time_passed"; day: number; slot: TimeSlot | null }
  /** Slept into a new day at dawn. */
  | { type: "new_day"; day: number }
  /** hp and casting qi refilled to these values. */
  | { type: "restored"; hp: number; castingQi: number }
  | { type: "coins"; delta: number; total: number }
  | { type: "cultivated_qi"; delta: number; total: number }
  | { type: "item"; item: string; delta: number; total: number }
  | { type: "home_upgraded"; level: number }
  /** `replaced` is what was worn in that slot before, back in the bag only. */
  | { type: "equipped"; slot: EquipSlot; item: string; replaced: string | null }
  | { type: "unequipped"; slot: EquipSlot; item: string };

export type StepEventType = StepEvent["type"];

/**
 * The result of step(). On failure `state` is the very object passed in,
 * unchanged, and nothing is logged.
 */
export type StepResult =
  | { ok: true; state: GameState; events: StepEvent[] }
  | { ok: false; state: GameState; reason: Reason };
