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
import type { CombatStatus, Condition, Element, ModStat } from "../schema";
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
  | { code: "not_open_yet"; phase: number }

  // P2-01: fights, hunting, loadout, knowledge
  /** A fight is on: only fight commands can be done until it ends. */
  | { code: "in_fight" }
  /** A fight command with no fight going on. */
  | { code: "not_in_fight" }
  /** The place has no such depth. */
  | { code: "unknown_depth"; location: string; depth: number }
  /** The depth's unlock condition does not hold; `unmet` is the part that fails. */
  | { code: "depth_locked"; location: string; depth: number; unmet: Condition }
  /** No normal monster of that depth roams at this time of day. */
  | { code: "nothing_to_hunt"; depth: number }
  | { code: "unknown_monster"; monster: string }
  /** Not an elite that roams an open depth of this place at this time. */
  | { code: "cannot_challenge"; monster: string }
  /** Beaten recently; it can be challenged again in `days` days. */
  | { code: "respawning"; monster: string; days: number }
  /** Not a normal monster that roams an open depth here at this time, so no streak. */
  | { code: "cannot_streak"; monster: string }
  /** Not beaten often enough for a streak. */
  | { code: "streak_locked"; monster: string; wins: number; need: number }
  /** The skill id is not a player skill of the data. */
  | { code: "unknown_skill"; skill: string }
  | { code: "skill_not_learned"; skill: string }
  | { code: "skill_already_learned"; skill: string }
  /** A fight command with a skill that is not in the loadout. */
  | { code: "skill_not_set"; skill: string }
  /** Not enough casting qi for the skill. */
  | { code: "not_enough_qi"; need: number; have: number }
  /** Only pills that heal, restore qi or cure go on the belt. */
  | { code: "not_belt_item"; item: string }
  /** A fight command with a pill that is not on the belt. */
  | { code: "not_in_belt"; item: string }
  /** The opponent holds every pill of that belt slot that was left. */
  | { code: "item_stolen"; item: string }
  /** Bound: the dodge command cannot be used. */
  | { code: "bound" }
  /** There is no running from this opponent. */
  | { code: "cannot_run"; monster: string }
  /** The inn has no news of an opponent outside the forest depths the player can enter. */
  | { code: "news_unavailable"; monster: string }
  /** Already knows the opponent this well. */
  | { code: "already_known"; monster: string; level: number }
  /** Deep news needs the level before it first. */
  | { code: "knowledge_needed"; monster: string; need: number }
  /** Hunter's notes are only for an opponent already fought. */
  | { code: "not_met"; monster: string }

  // P2-02
  /** use_item with an item that is not a pill that heals, restores qi or cures. */
  | { code: "cannot_use_item"; item: string }
  /**
   * use_item would change nothing: hp (or casting qi) is already full, or it
   * cures poison and burn, which only exist during a fight.
   */
  | { code: "no_effect"; item: string };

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
  | { type: "unequipped"; slot: EquipSlot; item: string }

  // P2-01: fights. In the order things happen, so a screen can play them one
  // beat at a time. `hp` of the foe is null while the player does not know its
  // hp (knowledge level 0); `hpPercent` is always given.
  /** A fight began against `foe`. */
  | { type: "fight_started"; foe: string; kind: FightKindName; night: boolean }
  /** The next opponent of the fight stepped in at full hp. */
  | { type: "foe_entered"; foe: string }
  | { type: "fight_round"; round: number }
  /** Who does what. `move` is a skill or ultimate id, `item` a pill. */
  | {
      type: "fight_turn";
      side: Side;
      kind: TurnKind;
      move: string | null;
      item: string | null;
      /** The move is an ultimate (for charge and release). */
      ultimate: boolean;
    }
  /** One hit that landed. */
  | {
      type: "fight_hit";
      by: Side;
      target: Side;
      move: string | null;
      damage: number;
      crit: boolean;
      element: Element;
      /** The element beat the target's (strong), lost to it (weak), or neither. */
      advantage: Advantage;
      /** The target was guarding. */
      guarded: boolean;
      hp: number | null;
      hpPercent: number;
    }
  /** A move that did not land. */
  | { type: "fight_miss"; by: Side; target: Side; move: string | null; cause: "dodged" | "blind" }
  /** A status put on, taken off, shrugged off by mind, or blocked by gear. */
  | { type: "fight_status"; target: Side; status: CombatStatus; turns: number; change: StatusChange }
  /** A stat raised or lowered for some turns (value as in MOD_STATS). */
  | { type: "fight_mod"; target: Side; stat: ModStat; value: number; turns: number }
  /** Poison or burn at the end of a round. */
  | { type: "fight_tick"; target: Side; status: CombatStatus; damage: number; hp: number | null; hpPercent: number }
  | { type: "fight_heal"; target: Side; amount: number; hp: number | null; hpPercent: number }
  /** The player's casting qi changed in a fight. */
  | { type: "fight_qi"; delta: number; castingQi: number }
  /** An interrupt skill hit a move being gathered. `need` is the damage the cancel needed (0: any hit). */
  | { type: "fight_interrupt"; move: string; success: boolean; damage: number; need: number }
  | { type: "fight_phase"; foe: string; phase: number }
  /** The foe took pills (one, COMBAT.stealQty) from a belt slot. */
  | { type: "fight_stolen"; item: string; qty: number }
  | { type: "fight_run"; success: boolean; chance: number }
  /** An opponent is out of the fight: beaten, or gone with the player rewarded (`escaped`). */
  | { type: "foe_defeated"; foe: string; escaped: boolean }
  | { type: "fight_ended"; outcome: FightOutcome; foe: string }
  /** Bag full: a dropped item was left behind. */
  | { type: "loot_lost"; item: string; qty: number }
  /** Knowledge of an opponent reached `level` (0: met for the first time). */
  | { type: "knowledge"; monster: string; level: number }
  /** Lost a fight: carried home, the day is over. */
  | { type: "carried_home"; coinsLost: number }
  /** A streak is over. hpLost counts from before the first fight. */
  | { type: "streak_summary"; monster: string; planned: number; fought: number; won: number; hpLost: number; lost: boolean }
  | { type: "skill_learned"; skill: string }
  | { type: "loadout_set"; slot: number; skill: string | null }
  | { type: "belt_set"; slot: number; item: string | null }

  // P2-02
  /** A pill taken outside a fight: what it gave, and hp and casting qi now. */
  | { type: "item_used"; item: string; hpGained: number; qiGained: number; hp: number; castingQi: number }

  // P2-06
  /**
   * Lost a fight: every item of this outing's loot taken from the bag, once,
   * right before carried_home. Empty when there was nothing to take. The
   * `item` events for the same items come before it, as they always did.
   */
  | { type: "outing_lost"; items: ItemQty[] };

/** An item id and a count. */
export interface ItemQty {
  item: string;
  qty: number;
}

/** The two sides of a fight. */
export type Side = "player" | "foe";
export type FightKindName = "hunt" | "challenge" | "streak" | "scripted";
export type TurnKind =
  | "attack"
  | "skill"
  | "guard"
  | "dodge"
  | "item"
  | "run"
  /** Began gathering a move (an ultimate, or a skill with a windup). */
  | "charge"
  /** Still gathering. */
  | "gathering"
  /** The gathered move lands. */
  | "release"
  /** Lost the action to a stun. */
  | "stunned"
  /** Lost the action gloating. */
  | "taunt"
  /** A mimic with nothing to copy, or an interrupted pill: nothing happens. */
  | "wasted"
  /** Leaves the fight. */
  | "escape";
export type Advantage = "strong" | "weak" | "none";
export type StatusChange = "added" | "removed" | "resisted" | "immune";
/** won: every opponent beaten (or gone as a win); lost: the player fell; fled: the player ran; foe_fled: it got away. */
export type FightOutcome = "won" | "lost" | "fled" | "foe_fled";

export type StepEventType = StepEvent["type"];

/**
 * The result of step(). On failure `state` is the very object passed in,
 * unchanged, and nothing is logged.
 */
export type StepResult =
  | { ok: true; state: GameState; events: StepEvent[] }
  | { ok: false; state: GameState; reason: Reason };
