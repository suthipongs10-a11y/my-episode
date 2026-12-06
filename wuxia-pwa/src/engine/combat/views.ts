// Read-only answers for the hunting, fight, bestiary and news screens, so a
// screen draws them without any rule of its own. Every "can I?" is canDo() of
// the very action the button would send. What the player does not know about
// an opponent is never in these answers (knowledge.ts, monsterCard()).
import type { CombatStatus, Element, GameData, Item, LocationDepth, ModStat, PlayerSkill, Status, Tier } from "../../schema";
import type { FightCommand } from "../action";
import { type ConditionProgress, conditionProgress } from "../conditions";
import { findItem, findLocation } from "../derived";
import type { ItemQty, Verdict } from "../results";
import { BELT_SIZE, FOREST, KNOWLEDGE, LOADOUT_SIZE, STREAK } from "../rules";
import type { GameState } from "../state";
import { canDo } from "../step";
import { type FightPetView, fightPetView } from "../petView";
import type { FightKind } from "./fightState";
import { findStatus, skillPowerFactor } from "../events/statuses";
import { decideFoe, playerActsFirst, runChanceNow, skillMultNow } from "./fight";
import { capDodge, dodgeCommandChance, hpPercent } from "./formulas";
import { inCity, newsOnSale, newsPrice, openDepths, respawnDays } from "./hunting";
import {
  findMonster,
  knowledgeLevel,
  monsterCard,
  type MonsterCard,
  nextLevel,
  type NextLevel,
  knownFights,
  knownWins,
  winsAgainst,
} from "./knowledge";
import { skillNow } from "../relic";
import { carried, findMonsterSkill, findPlayerSkill, foeNumbers, modSum, playerNumbers } from "./numbers";

export interface StatusView {
  status: CombatStatus;
  turns: number;
}
export interface ModView {
  stat: ModStat;
  value: number;
  turns: number;
}

const statusViews = (list: { status: CombatStatus; turns: number }[]): StatusView[] =>
  list.map((s) => ({ status: s.status, turns: s.turns }));
const modViews = (list: { stat: ModStat; value: number; turns: number }[]): ModView[] =>
  list.map((m) => ({ stat: m.stat, value: m.value, turns: m.turns }));

// ---------------------------------------------------------------------------
// The fight screen

/** A move the foe is gathering. Always visible: the player sees the windup. */
export interface ChargeView {
  /** Ultimate or skill id. */
  move: string;
  name: string;
  ultimate: boolean;
  /** It lands on the foe's next action. */
  landsNext: boolean;
  /** An interrupt skill can stop it. */
  interruptible: boolean;
  /** Damage an interrupt must deal to stop it; 0 when any hit does; null when it cannot be stopped. */
  need: number | null;
  /**
   * A mimic charge: the player skill it copied, released on its next action.
   * null when the move gathered is not a mimic. Never filtered by knowledge:
   * the player sees the copy happen.
   */
  copied: CopiedMove | null;
}

/**
 * What a mimic charge holds. "wasted": nothing to copy, or a skill that does
 * not attack; its release does nothing (the foe loses that action).
 */
export type CopiedMove = { kind: "skill"; skill: string; name: string; element: Element } | { kind: "wasted" };

/** The foe's next action, as far as the player can see it. */
export type IntentView =
  | { kind: "attack" }
  | { kind: "skill"; skill: string; name: string }
  | { kind: "charge"; move: string; name: string; ultimate: boolean }
  | { kind: "release"; move: string; name: string; ultimate: boolean }
  | { kind: "gathering"; move: string; name: string; ultimate: boolean }
  | { kind: "stunned" }
  | { kind: "escape" }
  | { kind: "taunt" };

export interface SkillCard {
  slot: number;
  /** null for an empty slot. */
  skill: PlayerSkill | null;
  /**
   * P3-08: the multiplier the skill hits with now, the one the damage is
   * computed with: the data's `mult`, the core stat qi, and out-of-combat
   * statuses. null for an empty slot or a skill that does not attack.
   */
  mult: number | null;
  /** canDo() of using it now. */
  verdict: Verdict;
  /** It is an interrupt skill and the foe is gathering a move it can stop. */
  interrupts: boolean;
}

export interface BeltCard {
  slot: number;
  item: Item | null;
  /** Carried in the bag. */
  qty: number;
  /** The foe holds pills of it (one per steal) until it is beaten; the rest stay usable. */
  stolen: boolean;
  verdict: Verdict;
}

export interface FightView {
  kind: FightKind;
  night: boolean;
  round: number;
  depth: number | null;
  player: {
    hp: number;
    maxHp: number;
    castingQi: number;
    maxCastingQi: number;
    atk: number;
    def: number;
    spd: number;
    statuses: StatusView[];
    mods: ModView[];
  };
  foe: {
    /** Filtered by knowledge. */
    card: MonsterCard;
    level: number;
    /** Exact hp only from knowledge level 1; hpPercent always. */
    hp: number | null;
    maxHp: number | null;
    hpPercent: number;
    phase: number;
    statuses: StatusView[];
    mods: ModView[];
    charging: ChargeView | null;
    /** Only with gear that shows intent; null otherwise. */
    intent: IntentView | null;
  };
  /** The player moves before the foe this round. */
  actsFirst: boolean;
  commands: {
    attack: Verdict;
    guard: Verdict;
    dodge: Verdict & { chance: number };
    run: Verdict & { chance: number };
  };
  skills: SkillCard[];
  belt: BeltCard[];
  /**
   * P3-08: out-of-combat statuses on the player (statuses.json, they last
   * days) and what they do to skills in this fight; null when there are none.
   */
  outside: OutsideStatusesView | null;
  /** P4-02: the fight ends as "time_up" after this round; null for no limit. */
  roundLimit: number | null;
  /**
   * P4-08: rounds left before the limit, counting the round about to be
   * played (the last round reads 1); null for no limit.
   */
  roundsLeft: number | null;
  /** P4-02: losing carries the player home ("carried_home") or ends the fight where it is ("stay"). */
  onLoss: "carried_home" | "stay";
  /** P4-03: the companion beast, null for a player who keeps none. */
  pet: FightPetView | null;
}

/** One out-of-combat status on the player, seen from a fight (P3-08). */
export interface OutsideStatusView {
  id: string;
  /** null only if the state holds an id the data does not have. */
  status: Status | null;
  /** Days left, counting today. */
  daysLeft: number;
  /** Its own factor on skill power; 1 when it does not touch skills. */
  skillPower: number;
}

export interface OutsideStatusesView {
  /** In the order put on. */
  statuses: OutsideStatusView[];
  /** All of them together on skill power (the product); 0.8 is skills at 80%. Not the attack command. */
  skillPower: number;
}

function outsideView(state: GameState, data: GameData): OutsideStatusesView | null {
  const entries = Object.entries(state.dayStatuses);
  if (entries.length === 0) return null;
  return {
    statuses: entries.map(([id, daysLeft]) => {
      const status = findStatus(data, id) ?? null;
      return { id, status, daysLeft, skillPower: status?.effects.skillPower ?? 1 };
    }),
    skillPower: skillPowerFactor(state, data),
  };
}

function moveName(data: GameData, monsterId: string, move: string): string {
  const u = findMonster(data, monsterId)?.ultimates.find((x) => x.id === move);
  return u?.name ?? data.skills.find((s) => s.id === move)?.name ?? "";
}

function chargeView(state: GameState, data: GameData): ChargeView | null {
  const f = state.fight;
  const charge = f?.foe.charge;
  const m = f ? findMonster(data, f.foe.id) : undefined;
  if (!f || !charge || !m) return null;
  let mode: "none" | "any" | "threshold" = "none";
  if (charge.kind === "ultimate") mode = m.ultimates.find((u) => u.id === charge.move)?.interruptible ? "threshold" : "none";
  else mode = findMonsterSkill(data, charge.move)?.windup?.interrupt ?? "none";
  const threshold = playerNumbers(state, data).gear.interruptThreshold;
  let copied: CopiedMove | null = null;
  if (charge.kind === "skill" && findMonsterSkill(data, charge.move)?.mimic) {
    // The same test release() makes (fight.ts): a copy that cannot attack is wasted.
    const s = charge.copied === null ? undefined : findPlayerSkill(data, charge.copied);
    copied = s && s.mult !== null ? { kind: "skill", skill: s.id, name: s.name, element: s.element } : { kind: "wasted" };
  }
  return {
    move: charge.move,
    name: moveName(data, m.id, charge.move),
    ultimate: charge.kind === "ultimate",
    landsNext: charge.wait <= 1,
    interruptible: mode !== "none",
    need: mode === "none" ? null : mode === "any" ? 0 : Math.ceil(threshold * m.stats.hp),
    copied,
  };
}

function intentView(state: GameState, data: GameData): IntentView | null {
  const f = state.fight;
  const m = f ? findMonster(data, f.foe.id) : undefined;
  if (!f || !m || !playerNumbers(state, data).gear.seeIntent) return null;
  const d = decideFoe(state, data, f.foe.turn + 1);
  const named = (move: string) => ({ move, name: moveName(data, m.id, move) });
  switch (d.kind) {
    case "attack":
    case "stunned":
    case "escape":
    case "taunt":
      return { kind: d.kind };
    case "release":
    case "gathering":
      return f.foe.charge ? { kind: d.kind, ...named(f.foe.charge.move), ultimate: f.foe.charge.kind === "ultimate" } : null;
    case "ultimate": {
      const u = m.ultimates[d.index];
      return u ? { kind: "charge", ...named(u.id), ultimate: true } : null;
    }
    case "skill": {
      const s = findMonsterSkill(data, d.skill);
      if (s?.windup) return { kind: "charge", ...named(s.id), ultimate: false };
      return { kind: "skill", skill: d.skill, name: s?.name ?? "" };
    }
  }
}

const verdictOf = (state: GameState, data: GameData, command: FightCommand): Verdict =>
  canDo(state, data, { type: "fight", command });

/** Everything the fight screen draws. null when there is no fight. */
export function fightView(state: GameState, data: GameData): FightView | null {
  const f = state.fight;
  const fn = f ? foeNumbers(f, data) : undefined;
  if (!f || !fn) return null;
  const p = playerNumbers(state, data);
  const level = knowledgeLevel(state, data, f.foe.id) ?? 0;
  const charging = chargeView(state, data);
  const dodge = capDodge(dodgeCommandChance(p.stats.wit) + p.gear.dodge + modSum(f.player, "dodge"));
  return {
    kind: f.kind,
    night: f.night,
    round: f.round,
    depth: f.depth,
    roundLimit: f.roundLimit,
    roundsLeft: f.roundLimit === null ? null : Math.max(0, f.roundLimit - f.round + 1),
    onLoss: f.onLoss,
    player: {
      hp: state.hp,
      maxHp: p.maxHp,
      castingQi: state.castingQi,
      maxCastingQi: p.maxCastingQi,
      atk: Math.round(p.atk),
      def: Math.round(p.def),
      spd: Math.round(p.spd),
      statuses: statusViews(f.player.statuses),
      mods: modViews(f.player.mods),
    },
    foe: {
      card: monsterCard(data, fn.monster, level),
      level,
      hp: level >= KNOWLEDGE.reveal.basics ? f.foe.hp : null,
      maxHp: level >= KNOWLEDGE.reveal.basics ? fn.maxHp : null,
      hpPercent: hpPercent(f.foe.hp, fn.maxHp),
      phase: f.foe.phase,
      statuses: statusViews(f.foe.statuses),
      mods: modViews(f.foe.mods),
      charging,
      intent: intentView(state, data),
    },
    actsFirst: playerActsFirst(state, data),
    commands: {
      attack: verdictOf(state, data, { kind: "attack" }),
      guard: verdictOf(state, data, { kind: "guard" }),
      dodge: { ...verdictOf(state, data, { kind: "dodge" }), chance: dodge },
      run: { ...verdictOf(state, data, { kind: "run" }), chance: runChanceNow(state, data) },
    },
    skills: Array.from({ length: LOADOUT_SIZE }, (_, slot): SkillCard => {
      const id = state.loadout[slot] ?? null;
      const plain = id === null ? undefined : findPlayerSkill(data, id);
      // ON-07a: the card shows the awakened form when the worn relic awakens it
      const skill = plain === undefined ? null : skillNow(state, data, plain, state.fight?.relicOpened !== true).skill;
      return {
        slot,
        skill,
        mult: skill === null || skill.mult === null ? null : skillMultNow(state, data, skill.mult),
        verdict: skill
          ? verdictOf(state, data, { kind: "skill", skill: skill.id })
          : { ok: false, reason: { code: "skill_not_set", skill: "" } },
        interrupts: skill !== null && skill.interrupt && charging !== null && charging.interruptible,
      };
    }),
    belt: beltCards(state, data),
    outside: outsideView(state, data),
    pet: fightPetView(state, data),
  };
}

function beltCards(state: GameState, data: GameData): BeltCard[] {
  return Array.from({ length: BELT_SIZE }, (_, slot): BeltCard => {
    const id = state.belt[slot] ?? null;
    const item = id === null ? null : (findItem(data, id) ?? null);
    return {
      slot,
      item,
      qty: id === null ? 0 : carried(state, id),
      stolen: id !== null && (state.fight?.stolen.some((s) => s.item === id) ?? false),
      verdict:
        id === null
          ? { ok: false, reason: { code: "not_in_belt", item: "" } }
          : state.fight
            ? verdictOf(state, data, { kind: "item", item: id })
            : { ok: false, reason: { code: "not_in_fight" } },
    };
  });
}

// ---------------------------------------------------------------------------
// Loadout screen (outside a fight)

export interface LoadoutView {
  /** The four active slots. */
  slots: (PlayerSkill | null)[];
  /** Every learned skill, with the slot it is in (or null). */
  learned: { skill: PlayerSkill; slot: number | null }[];
  /** The belt's four slots (verdict: not_in_fight outside a fight). */
  belt: BeltCard[];
  /** Pills in the bag that may go on the belt. */
  beltable: { item: Item; qty: number; slot: number | null }[];
}

export function loadoutView(state: GameState, data: GameData): LoadoutView {
  const slotOf = (list: (string | null)[], id: string) => {
    const i = list.indexOf(id);
    return i < 0 ? null : i;
  };
  return {
    slots: state.loadout.map((id) => (id === null ? null : (findPlayerSkill(data, id) ?? null))),
    learned: state.skills.flatMap((id) => {
      const skill = findPlayerSkill(data, id);
      return skill ? [{ skill, slot: slotOf(state.loadout, id) }] : [];
    }),
    belt: beltCards(state, data),
    beltable: Object.entries(state.bag).flatMap(([id, qty]) => {
      const item = findItem(data, id);
      if (!item || canDo(state, data, { type: "set_belt", slot: 0, item: id }).ok === false) return [];
      return [{ item, qty, slot: slotOf(state.belt, id) }];
    }),
  };
}

// ---------------------------------------------------------------------------
// The hunting screen

export interface ChallengeEntry {
  /** Level-filtered (an elite not yet met shows only picture, name and tier). */
  monster: MonsterCard;
  verdict: Verdict;
  /** Days until it can be challenged again; 0 when it can be now. */
  respawnDays: number;
}

export interface DepthEntry {
  depth: number;
  name: string;
  art: string;
  /** The player may enter it. */
  open: boolean;
  /** canDo() of hunting here now (depth_locked carries the unmet condition). */
  hunt: Verdict;
  /** The elites of this depth. */
  elites: ChallengeEntry[];
  /** A locked depth: each unmet part of its unlock condition with have/need. Empty when open. */
  progress: ConditionProgress[];
}

export interface StreakEntry {
  monster: MonsterCard;
  wins: number;
  /** Wins a streak needs (STREAK.minWins). */
  need: number;
  /** canDo() of the streak; streak_locked (with wins and need) while wins < need. */
  verdict: Verdict;
}

export interface HuntView {
  depths: DepthEntry[];
  /** Every wild normal monster beaten at least once, with whether a streak can be run now. */
  streaks: StreakEntry[];
  /**
   * Loot of this outing that a lost fight would take: what is still carried of
   * it. Empty outside an outing. It is safe once the player travels to another
   * place (any place; the rule is the same everywhere).
   */
  atRisk: ItemQty[];
}

const cardOf = (state: GameState, data: GameData, id: string): MonsterCard | null => {
  const m = findMonster(data, id);
  return m ? monsterCard(data, m, knowledgeLevel(state, data, id) ?? 0) : null;
};

export function huntView(state: GameState, data: GameData): HuntView {
  const depths: LocationDepth[] = findLocation(data, FOREST)?.depths ?? [];
  return {
    depths: depths.map((d) => {
      const hunt = canDo(state, data, { type: "hunt", depth: d.depth });
      const open = !(hunt.ok === false && (hunt.reason.code === "depth_locked" || hunt.reason.code === "unknown_depth"));
      const elites = data.monsters.filter(
        (m) =>
          m.tier !== "normal" &&
          m.spawn === "wild" &&
          m.habitats.some((h) => h.location === FOREST && inCity(h, state) && (h.depth === undefined || h.depth === d.depth)),
      );
      return {
        depth: d.depth,
        name: d.name,
        art: d.art,
        open,
        hunt,
        elites: open
          ? elites.flatMap((m) => {
              const card = cardOf(state, data, m.id);
              return card
                ? [{ monster: card, verdict: canDo(state, data, { type: "challenge", monster: m.id }), respawnDays: respawnDays(state, m.id) }]
                : [];
            })
          : [],
        progress: open ? [] : conditionProgress(d.unlock ?? {}, state, data),
      };
    }),
    streaks: data.monsters
      .filter((m) => m.tier === "normal" && m.spawn === "wild" && winsAgainst(state, m.id) > 0)
      .flatMap((m) => {
        const card = cardOf(state, data, m.id);
        const verdict = canDo(state, data, { type: "hunt_streak", monster: m.id });
        return card ? [{ monster: card, wins: winsAgainst(state, m.id), need: STREAK.minWins, verdict }] : [];
      }),
    // What a loss would take (fight.ts loseFight): the outing's count, at most what is carried.
    atRisk: Object.entries(state.outing).flatMap(([item, qty]) => {
      const n = Math.min(qty, carried(state, item));
      return n > 0 ? [{ item, qty: n }] : [];
    }),
  };
}

// ---------------------------------------------------------------------------
// The bestiary

export interface BestiaryEntry {
  card: MonsterCard;
  /** Wins over every life (A0). */
  wins: number;
  /** Fights finished over every life, won or lost. */
  fights: number;
  /** What the next level needs by wins or fights; null at level 3. */
  next: NextLevel | null;
  /** News of the next level at the inn, when the inn sells it (levels 1 and 2 only). */
  news: { level: number; price: number; verdict: Verdict } | null;
  /** Hunter's notes would reveal level 3 (only for an opponent already fought). */
  hunterNotes: Verdict;
}

/** Every opponent met or heard of, in data order. */
export function bestiaryView(state: GameState, data: GameData): BestiaryEntry[] {
  return data.monsters.flatMap((m) => {
    const level = knowledgeLevel(state, data, m.id);
    if (level === null) return [];
    const nextNews = level + 1;
    return [
      {
        card: monsterCard(data, m, level),
        // A0: the counts knowledge climbs by, over every life.
        wins: knownWins(state, m.id),
        fights: knownFights(state, m.id),
        next: nextLevel(state, m, level),
        news:
          nextNews <= KNOWLEDGE.newsMaxLevel && newsOnSale(state, data, m)
            ? {
                level: nextNews,
                price: newsPrice(m, nextNews),
                verdict: canDo(state, data, { type: "buy_news", monster: m.id, level: nextNews }),
              }
            : null,
        hunterNotes: canDo(state, data, { type: "use_hunter_notes", monster: m.id }),
      },
    ];
  });
}

// ---------------------------------------------------------------------------
// News at the inn

export interface NewsOffer {
  /** As known now: the card shows what buying adds only after buying. */
  monster: MonsterCard;
  tier: Tier;
  /** The level this news gives. */
  level: number;
  price: number;
  verdict: Verdict;
  /**
   * The shallowest open forest depth it lives in, and that depth's name (as
   * huntView gives it). P4-02: null for an opponent of the sect's tournament
   * that lives in no open depth; depthName is then the name of the sect's place.
   */
  depth: number | null;
  depthName: string;
  /** What the next level needs by wins or fights instead of buying, as bestiaryView says; null at level 3. */
  next: NextLevel | null;
}

/**
 * The news the inn has: for every opponent of a forest depth the player can
 * enter, the next level it sells (1, then 2). An opponent never met shows
 * only its tier and that news exists (`monster` has name and picture: the
 * inn names what it sells).
 */
export function newsView(state: GameState, data: GameData): NewsOffer[] {
  const open = openDepths(state, data);
  const forestDepths = findLocation(data, FOREST)?.depths ?? [];
  const sectPlace = data.locations.find((l) => l.sect !== undefined);
  return data.monsters.flatMap((m) => {
    if (!newsOnSale(state, data, m)) return [];
    const have = knowledgeLevel(state, data, m.id) ?? 0;
    const level = have + 1;
    if (level > KNOWLEDGE.newsMaxLevel) return [];
    const lives = open.filter((d) => m.habitats.some((h) => h.location === FOREST && inCity(h, state) && (h.depth === undefined || h.depth === d)));
    const depth = lives.length > 0 ? Math.min(...lives) : null;
    return [
      {
        monster: monsterCard(data, m, have),
        tier: m.tier,
        level,
        price: newsPrice(m, level),
        verdict: canDo(state, data, { type: "buy_news", monster: m.id, level }),
        depth,
        depthName: depth === null ? (sectPlace?.name ?? "") : (forestDepths.find((d) => d.depth === depth)?.name ?? ""),
        next: nextLevel(state, m, have),
      },
    ];
  });
}
