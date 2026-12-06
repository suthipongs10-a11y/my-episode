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
import type { CombatStatus, CoreStat, Condition, Element, ModStat, PetAbilityKind, SectRank, TournamentPlace } from "../schema";
import type { BrewSize, EquipSlot, Fire } from "./action";
import type { DAY_SLOTS } from "./rules";
import type { ChancePart } from "./breakthrough";
import type { EventVia, GameState, SectDeparture } from "./state";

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
  /** use_item with an item that is not a pill it takes (rules.ts USE_EFFECTS: heal, qi, cure, and since P3-02 cultivate and statUp). */
  | { code: "cannot_use_item"; item: string }
  /**
   * use_item would change nothing: hp (or casting qi) is already full, or it
   * cures poison and burn, which only exist during a fight.
   */
  | { code: "no_effect"; item: string }

  // P3-01: events
  /** An event is waiting for a choice: only `choose` can be done until it is over. */
  | { code: "in_event"; event: string }
  /** `choose` with no event waiting. */
  | { code: "no_event" }
  /** `choose` names another event than the one waiting (a stale button). */
  | { code: "wrong_event"; event: string; pending: string }
  /** The waiting event has no choice with that index. */
  | { code: "unknown_choice"; event: string; choice: number }
  /** A cost choice the player cannot pay; `lacking` lists every part that is short. */
  | { code: "cannot_pay"; lacking: CostLack[] }
  /** No event with that id in the data. */
  | { code: "unknown_event"; event: string }
  /** No character with that id in npcs.json. */
  | { code: "unknown_npc"; npc: string }
  /**
   * P3-08: the choice's `requires` does not hold, so it is not shown. Says no
   * more than that: what it needs stays hidden, like the choice itself.
   */
  | { code: "choice_hidden"; event: string; choice: number }

  // P3-02: breakthroughs and pills
  /** At the last realm: there is nothing to break through to. */
  | { code: "realm_max"; realm: number }
  /** Cultivated qi has not reached the next realm's qiRequired. */
  | { code: "qi_short"; need: number; have: number }
  /** The next realm's own requirement does not hold; `unmet` is the part that fails (as location_locked). */
  | { code: "realm_locked"; realm: number; unmet: Condition }
  /** The pill chosen for a breakthrough is not a breakthrough pill. */
  | { code: "not_breakthrough_pill"; item: string }
  /** The breakthrough pill chosen is not carried. */
  | { code: "no_breakthrough_pill"; item: string }
  /** A step inside a stage needs the core stat to raise to be chosen. */
  | { code: "stat_not_chosen" }
  /** A pill with a daily limit was already taken `limit` times today. */
  | { code: "pill_daily_limit"; item: string; limit: number }
  /** A pill with a lifetime limit was already taken `limit` times. */
  | { code: "pill_max_uses"; item: string; limit: number }

  // P4-01: foundation pills of several grades
  /** The next realm needs a foundation pill and several grades are carried: say which (`options`, data order). */
  | { code: "foundation_pill_needed"; options: string[] }
  /** The item named as the foundation pill is not one. */
  | { code: "not_foundation_pill"; item: string }
  /** A foundation pill was named, but the next realm does not need one. */
  | { code: "foundation_pill_unused"; item: string }

  // P4-01: alchemy
  /** No recipe with that id in recipes.json. */
  | { code: "unknown_recipe"; recipe: string }
  /** Learning a recipe already known. */
  | { code: "recipe_known"; recipe: string }
  /** The apothecary does not teach this recipe (only an event gives it). */
  | { code: "recipe_not_taught"; recipe: string }
  /** The recipe's condition to be taught does not hold yet; `unmet` is the part that fails. */
  | { code: "recipe_locked"; recipe: string; unmet: Condition }
  /** Brewing where there is no furnace. `places`: the places that have one of their own (the house's comes with a level). */
  | { code: "no_furnace"; places: string[] }
  /** Brewing a recipe not learned. */
  | { code: "recipe_not_learned"; recipe: string }
  /** The recipe needs a higher alchemy skill. */
  | { code: "alchemy_too_low"; recipe: string; need: number; have: number }
  /** Not enough of the ingredients for this size; each short item with what is needed and carried. */
  | { code: "missing_ingredients"; recipe: string; lacking: ItemLack[] }
  /** The recipe has an anyOf ingredient and no item of it was chosen. */
  | { code: "choice_needed"; recipe: string; options: string[] }
  /** The chosen item is not one of the recipe's anyOf items, or the recipe has none. */
  | { code: "bad_choice"; recipe: string; item: string; options: string[] }
  /** A full furnace of a recipe brewed one pill at a time. */
  | { code: "single_brew"; recipe: string }

  // P4-01: crafting
  /** The craftsman does not make this item. */
  | { code: "not_craftable"; item: string }

  // P4-02: the sect
  /** Only a disciple can do this at the sect (everything but the exam). */
  | { code: "not_disciple" }
  /** The exam, by someone who is already a disciple. */
  | { code: "already_disciple"; rank: SectRank }
  /** A failed exam can be taken again from day `day`. */
  | { code: "exam_wait"; day: number }
  /** ON-02: the exam was asked for a sect that is not one of the player's city. */
  | { code: "unknown_sect"; sect: string }
  /** Promotion at the top rank. */
  | { code: "rank_max"; rank: SectRank }
  /** Promotion before its two conditions hold: points ever earned, and the realm. */
  | { code: "promotion_locked"; earned: { need: number; have: number }; realm: { need: number; have: number } }
  /** Not enough sect points (contribution) now. */
  | { code: "not_enough_contribution"; need: number; have: number }
  /** The sect takes nothing but its offerings (the beast cores of the data). */
  | { code: "not_offering"; item: string }
  /** Today's duty is done. */
  | { code: "duty_done_today"; limit: number }
  /** The exchange has no offer of this skill or item. */
  | { code: "unknown_offer"; offer: string }
  /** The offer, or the tournament, is for a higher rank. */
  | { code: "rank_too_low"; need: SectRank; have: SectRank }
  /** The tournament needs a higher realm. */
  | { code: "realm_too_low"; need: number; have: number }
  /** The tournament is entered once: it is on now, or over. */
  | { code: "tournament_done" }
  /** The tournament starts from dawn up to `last`; later in the day it is too late. */
  | { code: "tournament_hours"; last: TimeSlot }
  /** Between two rounds of the tournament only the next round, the loadout, the belt, gear and pills are open. */
  | { code: "in_tournament" }
  /** tournament_next when no round is waiting to be fought. */
  | { code: "not_between_rounds" }

  // P4-03: companion beasts
  /** Feeding with no companion beast. */
  | { code: "no_pet" }
  /** The companion beast does not eat this item (no petFood, and not one of its likes). */
  | { code: "pet_wont_eat"; pet: string; item: string }
  /** Today's bond points from feeding (`limit`) are used up: more food would be lost for nothing. */
  | { code: "pet_feed_limit"; limit: number }

  // ON-08: the stable and eggs
  /** No beast of the stable has this key. */
  | { code: "unknown_beast"; key: number }
  /** pet_follow of the beast that already follows. */
  | { code: "already_following"; key: number }
  /** The follower is not sold: another must follow first (at home). */
  | { code: "pet_is_follower"; key: number }
  /** Every place of the stable (`capacity` at this house level) is taken; an egg in the nest takes one. */
  | { code: "stable_full"; capacity: number }
  /** An egg (`egg`) is already in the nest: one at a time. */
  | { code: "nest_taken"; egg: string }
  /** egg_incubate of an item that is not an egg. */
  | { code: "not_an_egg"; item: string }
  /** pet_arrival with no beast waiting. */
  | { code: "no_arrival" }

  // P4-08: training a core stat
  /** Stats are trained only at these places (ids, data order); the sect yard also needs a disciple (not_disciple). */
  | { code: "not_training_place"; places: string[] }
  /** The base value of `stat` is at the cap of this realm (`cap`); a higher realm raises it. */
  | { code: "stat_at_cap"; stat: CoreStat; cap: number; realm: number }

  // ON-03: the sect's own skills, leaving and betraying
  /** The exam of a sect this life has left (openly or as a traitor): it never takes the player back. */
  | { code: "former_sect"; sect: string }
  /** The exam of one of the nine sects by someone who carries a stigma. */
  | { code: "stigma_refused"; sect: string; stigma: number }
  /** A skill sealed when its sect was left: still known, never used or set. */
  | { code: "skill_sealed"; skill: string }
  /** A skill under silence (the status): only plain blows, guard, dodge, items and running. */
  | { code: "silenced" }

  // ON-09: between the cities
  /** journey.to names no city of world/cities.json. */
  | { code: "unknown_city"; city: string }
  /** journey.to is the city the player is in. */
  | { code: "same_city"; city: string }
  /** Fewer coins than the road (or the inn's bed) costs. */
  | { code: "no_coins"; need: number; have: number }
  /** Something holds the player where they are: the sect's exam or tournament on. */
  | { code: "busy" }
  /** The sect yard of a city not the player's home, whose sects the player is no disciple of. */
  | { code: "not_your_sect"; city: string }
  /** The house, away from the home city (`city`): the inn is the bed there. */
  | { code: "not_home_city"; city: string };

/** An item short of what is needed (P4-01). */
export interface ItemLack {
  item: string;
  need: number;
  have: number;
}

/** One part of a cost the player cannot pay: have is below need. */
export type CostLack =
  | { kind: "coins"; need: number; have: number }
  /** Cultivated qi. */
  | { kind: "qi"; need: number; have: number }
  /** Casting qi. */
  | { kind: "qiCost"; need: number; have: number }
  /** `have` leaves out a worn piece, which cannot be paid. */
  | { kind: "item"; item: string; need: number; have: number }
  /**
   * P3-08: current hp. 1 hp must be left after paying, so `need` is the cost
   * plus 1 and `have` is the hp now: a cost of 10 with 8 hp is need 11, have 8.
   */
  | { kind: "hp"; need: number; have: number }
  /** P3-08: time slots; `have` is the slots left in the day (0 once the night slot is used). */
  | { kind: "time"; need: number; have: number };

export type ReasonCode = Reason["code"];

export type Verdict = { ok: true } | { ok: false; reason: Reason };

export type StepEvent =
  | { type: "traveled"; from: string; to: string }
  /** ON-09: a journey from city `from` reached city `to` after `days` days on the road, `coins` paid. */
  | { type: "journeyed"; from: string; to: string; days: number; coins: number }
  /** ON-09: a night at the inn `place`, `coins` paid (the new day and the rest follow as their own events). */
  | { type: "inn_rested"; place: string; coins: number }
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
  /**
   * ON-07a: the worn relic awakened a skill as it was used. `opening`: its
   * opening hit harder; `bound`: the first time, so the relic is bound now.
   */
  | { type: "relic_awakened"; relic: string; skill: string; opening: boolean; bound: boolean }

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
  /**
   * Lost a fight: carried home, the day is over. ON-09: away from the home
   * city there is no house to be carried to; `place` is where the player was
   * carried instead (the inn), absent at home.
   */
  | { type: "carried_home"; coinsLost: number; place?: string }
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
  | { type: "outing_lost"; items: ItemQty[] }

  // P3-01: events. In the order things happen. A choice gives:
  //   [paid parts of a cost] [event_check] event_outcome [one event per effect]
  //   event_ended, then the next event's event_started (goto) or the fight's
  //   own events (fight).
  /** An event now waits for a choice. `via` says how it came. */
  | { type: "event_started"; event: string; via: EventVia }
  /** A stat check of choice `choice`: the chance shown (percent) is the chance rolled. */
  | { type: "event_check"; event: string; choice: number; stat: CheckStat; chance: number; success: boolean }
  /** The outcome of the choice: its text from the data; `success` is null for a choice without a check. */
  | { type: "event_outcome"; event: string; choice: number; success: boolean | null; text: string }
  /** The event is over (a goto's next event, or a fight, may follow). */
  | { type: "event_ended"; event: string }
  /** talk, rumors or explore found no event that can happen; the consolation follows. */
  | { type: "event_none"; action: SeekAction }
  /** Casting qi changed outside a fight (a cost that takes it). */
  | { type: "casting_qi"; delta: number; total: number }
  | { type: "virtue"; delta: number; total: number }
  | { type: "fame"; delta: number; total: number }
  /** A core stat (before equipment) changed. */
  | { type: "stat"; stat: CoreStat; delta: number; total: number }
  /** Relationship with a character changed. */
  | { type: "relation"; npc: string; delta: number; total: number }
  /** A story flag was set (`set` true) or cleared. Reported even when it already was. */
  | { type: "flag"; flag: string; set: boolean }
  /** A recipe, place or pet was unlocked (a skill gives skill_learned instead). Nothing when it already was. */
  | { type: "unlocked"; kind: UnlockKind; id: string }
  /** An out-of-combat status was put on; `days` is how many days it now has left. */
  | { type: "status_added"; status: string; days: number }
  /** An out-of-combat status ran out at the start of a day. */
  | { type: "status_ended"; status: string }

  // P3-08: hp and time from an event (a cost paid, or an effect)
  /** Current hp changed outside a fight: by `delta` (never 0), now `total`, at most `max`. */
  | { type: "hp"; delta: number; total: number; max: number }
  /**
   * Time moved on by `slots` (never 0) because of an event, without a new day:
   * `slot` is the slot now current, null when the day is over. step() emits
   * time_passed only for an action's own time; this is the event's.
   */
  | { type: "time_spent"; slots: number; day: number; slot: TimeSlot | null }

  // P3-02: breakthroughs. In order on a success:
  //   breakthrough_rolled [item: the pill taken] [item: required pills used]
  //   [stat ...] [foundation_set] realm_reached [chapter_ended]
  // and on a failure:
  //   breakthrough_rolled [item: the pill taken] [cultivated_qi] [status_added] breakthrough_failed
  /** An attempt: the chance rolled (whole percent, after the cap), its parts, the pill taken, and the result. */
  | { type: "breakthrough_rolled"; from: number; to: number; chance: number; parts: ChancePart[]; pill: string | null; success: boolean }
  /** A failed attempt: qi lost, qi left, and failures since the last success (each adds to the next chance). */
  | { type: "breakthrough_failed"; qiLost: number; qi: number; fails: number }
  /** The new realm; hp and casting qi refilled to its maximums. */
  | { type: "realm_reached"; from: number; realm: number; hp: number; castingQi: number }
  /** A foundation was built with this quality (a realms.json qualities id); statBonus 0.1 is +10%. */
  | { type: "foundation_set"; quality: string; statBonus: number }
  /** The chapter is over (the game goes on). */
  | { type: "chapter_ended"; chapter: number; foundation: string }

  // P4-01: alchemy and crafting. A brew gives, in order:
  //   brew_rolled [item: each ingredient used] [item: the pills made]
  //   [alchemy_xp] [alchemy_level]
  /** A brew: the chance rolled (whole percent), and on a success the product and how many. `qty` is 0 on a failure. */
  | {
      type: "brew_rolled";
      recipe: string;
      product: string;
      fire: Fire;
      size: BrewSize;
      chance: number;
      success: boolean;
      qty: number;
    }
  /** Alchemy experience gained: now `xp` in all, skill `level`. */
  | { type: "alchemy_xp"; delta: number; xp: number; level: number }
  /** The alchemy skill went up a level. */
  | { type: "alchemy_level"; level: number }
  /** The craftsman made `item` (after the item events of the materials and the coins of the fee). */
  | { type: "crafted"; item: string; labor: number }

  // P4-02: fights with rules of their own
  /** The fight's round limit ran out (`rounds`), the foe still standing; fight_ended "time_up" follows. */
  | { type: "fight_time_up"; rounds: number }
  /** Lost a fight whose loss does not carry the player home: nothing taken, hp now `hp`. After fight_ended "lost". */
  | { type: "fight_spared"; hp: number }

  // P4-02: the sect. The exam gives, in order:
  //   sect_exam_stage (qi) sect_exam_stage (wit) fight_started ... (the body stage is a fight)
  // and when that fight ends: sect_exam_stage (body) sect_exam_ended
  //   [sect_rank] [skill_learned] [fame]
  /** Sect points changed by `delta` (never 0), now `total`; `earned` is every point ever earned. */
  | { type: "contribution"; delta: number; total: number; earned: number; source: ContributionSource }
  /** A stage of the exam was decided. `chance`: the percent rolled (the wit stage), null for one decided without a roll. */
  | { type: "sect_exam_stage"; stage: ExamStage; passed: boolean; chance: number | null }
  /** The exam is over. `retryDay`: the first day it can be taken again, null when passed. */
  | { type: "sect_exam_ended"; passed: boolean; qi: boolean; wit: boolean; body: boolean; retryDay: number | null }
  /** The player's rank in the sect is now `rank` (joined, or promoted). */
  | { type: "sect_rank"; rank: SectRank }
  /** A disciple who did no duty for `days` days lost `lost` points (now `total`): the sect's warning. */
  | { type: "sect_neglect"; days: number; lost: number; total: number }
  /**
   * ON-03: the sect's token was given (`given`, on passing the exam) or taken
   * back (on leaving). It is worn in its own slot and never taken off by hand.
   */
  | { type: "sect_token"; item: string; given: boolean }
  /**
   * ON-03: the player left `sect` (`how`: openly or as a traitor), having been
   * `rank` there with `points` points, all lost; `sealed` are its skills now
   * sealed; `rejoinDay` the first day of a new exam (null: no wait). Followed
   * by sect_token, sect_rank (none), and for a traitor stigma and fame.
   */
  | { type: "sect_left"; sect: string; how: SectDeparture; rank: SectRank; points: number; sealed: string[]; rejoinDay: number | null }
  /** ON-03: the stigma changed by `delta` (a betrayal, or a point redeemed) and is now `total`. */
  | { type: "stigma"; delta: number; total: number }
  // The tournament: tournament_started tournament_round fight_started ...; when a round's fight
  // ends: tournament_round_won [contribution] [hp] (next round waits), or tournament_ended
  // [item ...] [fame] [flag] time_passed.
  | { type: "tournament_started"; rounds: string[] }
  /** Round `round` (from 1) begins, against `foe`. */
  | { type: "tournament_round"; round: number; foe: string }
  | { type: "tournament_round_won"; round: number; foe: string }
  /** The tournament is over: the place reached, and the round it ended at. */
  | { type: "tournament_ended"; place: TournamentPlace; round: number }

  // P4-03: companion beasts. Gaining one (an event's unlock): unlocked pet_joined.
  // Feeding: item pet_fed [pet_bond [pet_level] [pet_grown]] [pet_sated].
  // A new day: [pet_hungry] [pet_bond (source hunger) [pet_level]].
  // In a fight, right after the player's action in a round it is due:
  //   pet_act then, by its ability, pet_hit or pet_miss [fight_mod ...] (strike),
  //   nothing more (shield: it stands guard), or fight_qi fight_status (kindle);
  // a guard is used up by the next blow that would land: pet_block, in place of
  // that blow's fight_hit. A won fight it acted in: after fight_ended, pet_bond.
  /** The companion beast joined the player (after the `unlocked` of the same pet). ON-08: it came into the stable and follows, none following before. */
  | { type: "pet_joined"; pet: string }
  // ON-08: the stable. A new beast while one follows: pet_stabled; while the
  // stable is full: pet_waiting (it waits in petArrivals). pet_arrival:
  // [pet_released] pet_joined | pet_stabled, or pet_let_go. A new day may end
  // with egg_hatched, then what a new beast brings. Exploring may add
  // egg_found then its item.
  /** A new beast came into the stable (key `key`) beside the follower. */
  | { type: "pet_stabled"; pet: string; key: number }
  /** A new beast came while all `capacity` places were taken: it waits for the player's choice. */
  | { type: "pet_waiting"; pet: string; capacity: number }
  /** A waiting beast was let go. */
  | { type: "pet_let_go"; pet: string }
  /** The beast `key` follows now, in place of `from` (null: none did). */
  | { type: "pet_follows"; pet: string; key: number; from: number | null }
  /** Sold at the market for `price` coins (then a coins event). */
  | { type: "pet_sold"; pet: string; key: number; price: number }
  /** Let go from the stable, for nothing. */
  | { type: "pet_released"; pet: string; key: number }
  /** A beast of a grade that sulks went hungry: it will not fight until its bond is back at level `until`. */
  | { type: "pet_sulking"; pet: string; until: number }
  /** It is fed and its bond is back: it fights again. */
  | { type: "pet_sulk_over"; pet: string }
  /** An egg was laid in the nest; it hatches on the first waking from `hatchDay`. */
  | { type: "egg_laid"; egg: string; hatchDay: number }
  /** The egg in the nest hatched into `pet` (then pet_joined, pet_stabled or pet_waiting). */
  | { type: "egg_hatched"; egg: string; pet: string }
  /** Exploring turned up an egg (then its item event). */
  | { type: "egg_found"; egg: string }
  /**
   * Fed one `item`, worth `points` to this pet; `counted` of them counted
   * against today's limit, and `gained` went into the bond (less at the top level).
   */
  | { type: "pet_fed"; pet: string; item: string; points: number; counted: number; gained: number; liked: boolean }
  /** Bond points changed by `delta` (never 0), now `bond`, level `level`. */
  | { type: "pet_bond"; pet: string; delta: number; bond: number; level: number; source: PetBondSource }
  /** The bond level went from `from` to `level`, up or down. */
  | { type: "pet_level"; pet: string; level: number; from: number }
  /** The beast took its grown form (its second image), for good. */
  | { type: "pet_grown"; pet: string }
  /** Unfed for `days` whole days: hungry, it will not fight until fed. */
  | { type: "pet_hungry"; pet: string; days: number }
  /** Fed while hungry: no longer hungry. */
  | { type: "pet_sated"; pet: string }
  /** The beast acts in round `round` of a fight with its ability. */
  | { type: "pet_act"; pet: string; ability: PetAbilityKind; round: number }
  /** A strike landed on the foe (hp as fight_hit gives it). */
  | { type: "pet_hit"; pet: string; damage: number; hp: number | null; hpPercent: number }
  /** A strike the foe dodged. */
  | { type: "pet_miss"; pet: string }
  /**
   * The guarding beast took a blow of `move` (null: the plain attack) meant for
   * the player: `absorbed` damage kept off the player, `reflected` sent back to
   * the foe (0 below the second ability). hp and hpPercent are the foe's after it.
   */
  | { type: "pet_block"; pet: string; move: string | null; absorbed: number; reflected: number; hp: number | null; hpPercent: number }

  // P4-08: a training session gives train_points, then a `stat` event when the
  // stat went up (points left over carry to the next +1).
  /**
   * `gained` points of `stat`; `points` now held toward the next +1, of `need`
   * (null at the cap of this realm, `cap`, where the points are dropped).
   */
  | { type: "train_points"; stat: CoreStat; gained: number; points: number; need: number | null; cap: number };

/** Where bond points came from, or went (P4-03). */
export type PetBondSource = "feed" | "fight" | "hunger" | "event";

/** Where sect points came from, or went (P4-02). */
export type ContributionSource = "offering" | "duty" | "tournament" | "exchange" | "training" | "breakthrough" | "neglect";
/** The three stages of the sect's exam, in order (P4-02). */
export type ExamStage = "qi" | "wit" | "body";

/** What a check in an event can test: a core stat or fame. */
export type CheckStat = CoreStat | "fame";
/** The actions that look for an event of a place. */
export type SeekAction = "talk" | "rumors" | "explore";
export type UnlockKind = "recipe" | "location" | "pet";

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
/**
 * won: every opponent beaten (or gone as a win); lost: the player fell; fled:
 * the player ran; foe_fled: it got away; time_up (P4-02): the fight's round
 * limit ran out with the foe still standing.
 */
export type FightOutcome = "won" | "lost" | "fled" | "foe_fled" | "time_up";

export type StepEventType = StepEvent["type"];

/**
 * The result of step(). On failure `state` is the very object passed in,
 * unchanged, and nothing is logged.
 */
export type StepResult =
  | { ok: true; state: GameState; events: StepEvent[] }
  | { ok: false; state: GameState; reason: Reason };
