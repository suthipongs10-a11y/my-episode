// The simulated player's body: it holds the game state, does everything through
// step(), settles whatever step() leaves waiting (a fight, an event) as a
// player would, and keeps the books the report is made of. It never writes the
// state: the only thing it sets itself is the protagonist chosen at the start.
// Policies (lines.ts and the files beside it) decide what to do; this decides
// nothing about the line, only how to play a fight and an event well.
import { isDeepStrictEqual } from "node:util";
import {
  type Action,
  canDo,
  conditionParts,
  DAY_SLOTS,
  type FightCommand,
  fightView,
  type FightView,
  type GameState,
  newGame,
  nextRealmOf,
  replay,
  type StepEvent,
  step,
} from "../../src/engine";
import { carriedFoundationPills, combatStats, type CoreStats, effectiveStats } from "../../src/engine";
import { requirementsWith } from "../../src/engine/breakthrough";
import { gearEffects } from "../../src/engine/combat/numbers";
import type { GameData } from "../../src/schema";
import { pickChoice } from "./events";
import { POLICIES, type Seen } from "../sim/policies";
import type { Safety } from "./safety";
import {
  BLOCKER_KEYS,
  type BlockerKey,
  DAYS,
  EXPENSE_KEYS,
  type ExpenseKey,
  INCOME_KEYS,
  type IncomeKey,
  type LineId,
  PERIOD_DAYS,
  PERIODS,
  type Period,
  type RealmStep,
  type RunResult,
  TIME_KEYS,
  type TimeKey,
} from "./types";
import { type Rates, ratesFor } from "./value";

const zero = <K extends string>(keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

export class Agent {
  s: GameState;
  readonly rates: Rates;
  readonly periods: Period[] = Array.from({ length: PERIODS }, () => ({ income: zero(INCOME_KEYS), expense: zero(EXPENSE_KEYS), cashEnd: 0 }));
  readonly time: Record<TimeKey, number> = zero(TIME_KEYS);
  readonly refused: Record<string, number> = {};
  readonly fights = { won: 0, lost: 0, fled: 0 };
  readonly lostTo: Record<string, number> = {};
  /** Fights lost to "foe@realm": a foe that beat the player twice at one realm is left alone there. */
  readonly lossesAt: Record<string, number> = {};
  readonly steps: RealmStep[] = [];
  /** What was paid for, by key: an item id (bought), "craft:<id>", "recipe:<id>", "exchange:<offer>", "news". */
  readonly bought: Record<string, number> = {};
  /** Pills and other products brewed successfully, by item id. */
  readonly brewed: Record<string, number> = {};
  /** The slots used until the foundation realm was reached, null when it was not. */
  private timeAtDone: Record<TimeKey, number> | null = null;
  readonly events: Record<string, number> = {};
  /** Events of the fight in progress, as the fight screen would have narrated them. */
  private fightLog: StepEvent[] = [];
  private readonly cashAtDayStart = new Map<number, number>();
  private blocked: Record<BlockerKey, number> = zero(BLOCKER_KEYS);
  private lastUnmet: Record<BlockerKey, number> = zero(BLOCKER_KEYS);
  private failuresSince = 0;
  /** The day the sect exam was passed on, null before. */
  examDay: number | null = null;
  /** Set when a waiting event or fight could not be settled; the run stops there. */
  stuck: string | null = null;
  /** Debugging aid: told every action done, with the day, slot and place it was done at. */
  trace: ((line: string) => void) | null = null;

  /** The order of the last realm: the foundation, which the report counts as the end of the chapter. */
  private readonly finalRealm: number;

  constructor(
    readonly data: GameData,
    readonly line: LineId,
    readonly seed: number,
    readonly safety: Safety,
  ) {
    // The protagonist is the one thing chosen at the start; everything else is played.
    this.s = newGame(data, { seed: seed * 7919, protagonist: seed % 2 ? "p_male" : "p_female" });
    this.rates = ratesFor(line);
    this.finalRealm = Math.max(...data.realms.map((r) => r.order));
    this.cashAtDayStart.set(1, this.s.coins);
  }

  // -------------------------------------------------------------------------
  // Doing things

  can(a: Action): boolean {
    return canDo(this.s, this.data, a).ok;
  }

  /** An action the player expects to work; a refusal is counted as the player's own miss. */
  act(a: Action): boolean {
    const before = this.s;
    const r = step(before, this.data, a);
    if (!r.ok) {
      const key = `${a.type}:${r.reason.code}`;
      this.refused[key] = (this.refused[key] ?? 0) + 1;
      return false;
    }
    this.account(before, r.state, a, r.events);
    this.s = r.state;
    this.trace?.(`d${before.day} s${before.slot} ${before.location} ${JSON.stringify(a)} coins ${before.coins}->${r.state.coins} qi ${r.state.cultivatedQi} hp ${r.state.hp} realm ${r.state.realm}`);
    // A fight or an event the action brought up is answered at once, as a player would: nothing else can be done until it is.
    if (!this.settling) this.settle();
    return true;
  }

  /** An action done only if the rules allow it now; no refusal is possible, none is counted. */
  tryAct(a: Action): boolean {
    return this.can(a) && this.act(a);
  }

  /** Whether `a` could be done at `place`, the player standing there (travel is free, so planning can ask). */
  canAt(place: string, a: Action): boolean {
    if (place !== this.s.location && !this.can({ type: "travel", to: place })) return false;
    return canDo({ ...this.s, location: place }, this.data, a).ok;
  }

  maxes() {
    return combatStats(this.s, this.data);
  }

  effective(): CoreStats {
    return effectiveStats(this.s, this.data);
  }

  /** Walks to `place`; false when something on the way (a lost fight carries the player home) left them elsewhere. */
  go(place: string): boolean {
    if (this.s.location !== place && !this.act({ type: "travel", to: place })) return false;
    return this.s.location === place;
  }

  get slotsLeft(): number {
    return Math.max(0, DAY_SLOTS.length - this.s.slot);
  }

  count(item: string): number {
    return this.s.bag[item] ?? 0;
  }

  // -------------------------------------------------------------------------
  // Settling fights and events

  /** Plays out whatever waits: a fight, then an event (which may begin another fight). */
  settle(): void {
    if (this.settling) return;
    this.settling = true;
    try {
      this.settleLoop();
    } finally {
      this.settling = false;
    }
  }

  private settling = false;

  private settleLoop(): void {
    for (let guard = 0; guard < 400 && (this.s.fight !== null || this.s.pendingEvent !== null); guard++) {
      const ok = this.s.fight !== null ? this.playFightRound() : this.playEvent();
      if (!ok) {
        this.stuck = this.s.fight !== null ? "fight" : `event ${this.s.pendingEvent?.id ?? ""}`;
        return;
      }
    }
  }

  private playEvent(): boolean {
    const pick = pickChoice({ s: this.s, data: this.data, line: this.line, rates: this.rates, safety: this.safety });
    return pick !== null && this.act({ type: "choose", event: pick.event, choice: pick.choice });
  }

  private playFightRound(): boolean {
    const view = fightView(this.s, this.data);
    if (!view) return false;
    const cmd = this.fightCommand(view);
    if (this.can({ type: "fight", command: cmd }) && this.act({ type: "fight", command: cmd })) return true;
    // A command the rules refuse (a skill with no qi left) is replaced by the plain attack, as a player's tap would be.
    return this.act({ type: "fight", command: { kind: "attack" } });
  }

  /**
   * The "aware" policy of the combat simulator, with the pills a player would
   * add: a healing pill from the belt below a third of the hp, a qi pill when
   * no skill can be cast and the opponent still has a good part of its hp.
   */
  private fightCommand(view: FightView): FightCommand {
    const belt = view.belt.filter((b) => b.verdict.ok && b.item?.kind === "pill");
    const heal = belt.find((b) => b.item?.kind === "pill" && b.item.effect.type === "healHp");
    if (heal?.item && view.player.hp < 0.35 * view.player.maxHp) return { kind: "item", item: heal.item.id };
    const qiPill = belt.find((b) => b.item?.kind === "pill" && b.item.effect.type === "restoreQi");
    const canCast = view.skills.some((c) => c.skill !== null && c.skill.mult !== null && c.verdict.ok);
    if (qiPill?.item && !canCast && view.player.maxCastingQi >= 40 && view.foe.hpPercent > 40) return { kind: "item", item: qiPill.item.id };
    const seen: Seen = { view, log: this.fightLog, self: { weaponElement: gearEffects(this.s, this.data).weaponElement, qiStat: this.s.stats.qi } };
    return POLICIES.aware(seen);
  }

  // -------------------------------------------------------------------------
  // The books

  private account(before: GameState, after: GameState, a: Action, events: readonly StepEvent[]): void {
    const per = this.periods[Math.min(PERIODS - 1, Math.floor((before.day - 1) / PERIOD_DAYS))];
    if (!per) return;

    // Coins: what really moved (the engine never lets coins go below 0, so the event's own delta can overstate).
    let prev = before.coins;
    for (const e of events) {
      if (e.type !== "coins") continue;
      const real = e.total - prev;
      prev = e.total;
      this.bookCoins(per, a, real);
    }
    if (prev !== after.coins) this.bookCoins(per, { type: "travel", to: "" }, after.coins - prev);

    // Time: slots the action took (a defeat or the end of the tournament also takes the rest of the day).
    if (a.type === "sleep") {
      this.time.early_sleep += Math.max(0, DAY_SLOTS.length - before.slot);
    } else if (after.day === before.day && after.slot > before.slot) {
      const used = after.slot - before.slot;
      const carried = events.some((e) => e.type === "carried_home");
      if (carried && a.type === "hunt_streak") {
        this.time.hunt += 1;
        this.time.defeat += used - 1;
      } else if (a.type === "fight") {
        this.time[carried ? "defeat" : events.some((e) => e.type === "tournament_ended") ? "tournament" : "event"] += used;
      } else {
        this.time[this.timeKey(a)] += used;
      }
    }

    for (const e of events) {
      switch (e.type) {
        case "fight_started":
          this.fightLog = [];
          break;
        case "fight_ended":
          if (e.outcome === "lost") {
            this.fights.lost += 1;
            this.lostTo[e.foe] = (this.lostTo[e.foe] ?? 0) + 1;
            const key = `${e.foe}@${before.realm}`;
            this.lossesAt[key] = (this.lossesAt[key] ?? 0) + 1;
          } else if (e.outcome === "won" || e.outcome === "foe_fled") this.fights.won += 1;
          else this.fights.fled += 1;
          break;
        case "event_started":
          this.events[e.event] = (this.events[e.event] ?? 0) + 1;
          break;
        case "breakthrough_failed":
          this.failuresSince += 1;
          break;
        case "brew_rolled":
          if (e.success) this.brewed[e.product] = (this.brewed[e.product] ?? 0) + e.qty;
          break;
        case "realm_reached":
          if (e.realm === this.finalRealm) this.timeAtDone = { ...this.time };
          this.steps.push({
            realm: e.realm,
            day: before.day,
            blocked: { ...this.blocked },
            last: this.lastBlocker(),
            failures: this.failuresSince,
          });
          this.blocked = zero(BLOCKER_KEYS);
          this.lastUnmet = zero(BLOCKER_KEYS);
          this.failuresSince = 0;
          break;
        case "sect_exam_ended":
          if (e.passed && this.examDay === null) this.examDay = before.day;
          break;
        default:
          break;
      }
    }
    const key = a.type === "buy" ? a.item : a.type === "craft" ? `craft:${a.item}` : a.type === "learn_recipe" ? `recipe:${a.recipe}` : a.type === "sect_exchange" ? `exchange:${a.offer}` : a.type === "buy_news" ? "news" : null;
    if (key !== null) this.bought[key] = (this.bought[key] ?? 0) + (a.type === "buy" ? a.qty : 1);
    this.fightLog = after.fight === null ? [] : [...this.fightLog, ...events];
    if (after.day > before.day) this.cashAtDayStart.set(after.day, after.coins);
  }

  private timeKey(a: Action): TimeKey {
    switch (a.type) {
      case "hunt":
      case "hunt_streak":
      case "challenge":
        return "hunt";
      case "meditate":
        return "meditate";
      case "train_stat":
        return "train_stat";
      case "work":
        return "work";
      case "brew":
        return "brew";
      case "sect_duty":
        return "duty";
      case "sect_train":
        return "sect_train";
      case "explore":
        return "explore";
      case "breakthrough":
      case "sect_breakthrough":
        return "breakthrough";
      case "sect_exam":
        return "exam";
      case "talk":
      case "rumors":
        return "seek_event";
      case "tournament_enter":
      case "tournament_next":
        return "tournament";
      default:
        return "event";
    }
  }

  private bookCoins(per: Period, a: Action, real: number): void {
    if (real === 0) return;
    const gain = real > 0;
    const amount = Math.abs(real);
    const item = (id: string) => this.data.items.find((i) => i.id === id);
    if (gain) {
      let key: IncomeKey = "other";
      if (a.type === "work") key = "work";
      else if (a.type === "choose") key = "event";
      else if (a.type === "sell") {
        const kind = item(a.item)?.kind;
        key = kind === "pill" ? "sell_pill" : kind === "material" || kind === "misc" ? "sell_loot" : "sell_gear";
      }
      per.income[key] += amount;
      return;
    }
    let key: ExpenseKey = "other";
    switch (a.type) {
      case "buy": {
        const it = item(a.item);
        if (it?.kind === "weapon" || it?.kind === "armor" || it?.kind === "accessory") key = "gear";
        else if (it?.kind === "pill") key = it.effect.type === "foundation" ? "foundation" : "pill";
        else if (it?.kind === "material") key = "material";
        else if (it?.kind === "misc" && it.use?.type === "learnSkill") key = "manual";
        break;
      }
      case "upgrade_home":
        key = "home";
        break;
      case "buy_news":
        key = "news";
        break;
      case "craft":
        key = "labor";
        break;
      case "learn_recipe":
        key = "recipe";
        break;
      case "choose":
        key = "event";
        break;
      case "fight":
      case "hunt_streak":
        key = "defeat";
        break;
      default:
        break;
    }
    per.expense[key] += amount;
  }

  // -------------------------------------------------------------------------
  // What stands in the way of the next breakthrough

  private lastBlocker(): BlockerKey | null {
    let best: BlockerKey | null = null;
    for (const k of BLOCKER_KEYS) {
      if (this.lastUnmet[k] > 0 && (best === null || this.lastUnmet[k] > this.lastUnmet[best])) best = k;
    }
    return best;
  }

  /** Called when the player is about to sleep: what keeps the next realm out of reach today. */
  observeDay(): void {
    const s = this.s;
    const next = nextRealmOf(s, this.data);
    if (!next) return;
    const flags: Record<BlockerKey, boolean> = { qi: false, stat: false, item: false, money: false, retry: false };
    if (s.cultivatedQi < next.qiRequired) flags.qi = true;
    const carried = carriedFoundationPills(s, this.data)[0] ?? null;
    for (const p of conditionParts(requirementsWith(this.data, next, carried), s, this.data)) {
      if (p.met) continue;
      if (p.kind === "statMin") flags.stat = true;
      else if (p.kind === "hasItem") {
        const it = this.data.items.find((i) => i.id === p.item);
        const sold = this.data.locations.some((l) => l.shop?.sells.some((x) => x.item === p.item));
        if (sold && it?.price !== undefined && s.coins < it.price) flags.money = true;
        else flags.item = true;
      } else flags.item = true;
    }
    if (!flags.qi && !flags.stat && !flags.item && !flags.money) flags.retry = true;
    for (const k of BLOCKER_KEYS) {
      if (!flags[k]) continue;
      this.blocked[k] += 1;
      this.lastUnmet[k] = s.day;
    }
  }

  // -------------------------------------------------------------------------
  // The end

  result(): RunResult {
    const origin = this.s.origin;
    const again = replay(this.data, origin, this.s.log);
    const replayOk = again.ok && isDeepStrictEqual(again.state, this.s);
    // The period ends at the start of the next period's first day; the last at the end of the run.
    this.periods.forEach((p, i) => {
      p.cashEnd = this.cashAtDayStart.get((i + 1) * PERIOD_DAYS + 1) ?? this.s.coins;
    });
    const s = this.s;
    return {
      line: this.line,
      seed: this.seed,
      days: Math.min(DAYS, s.day - 1),
      steps: this.steps,
      periods: this.periods,
      time: this.time,
      refused: this.refused,
      fights: this.fights,
      lostTo: this.lostTo,
      finalStats: { ...s.stats },
      equipment: { ...s.equipment },
      skills: [...s.skills],
      realm: s.realm,
      coins: s.coins,
      cultivatedQi: s.cultivatedQi,
      foundation: s.foundation,
      homeLevel: s.homeLevel,
      alchemyXp: s.alchemyXp,
      // ON-08: the follower
      pet: ((p) => (p ? { id: p.id, bond: p.bond } : null))(s.pets.find((x) => x.key === s.activePet)),
      sect: { rank: s.sect.rank, earned: s.sect.earned, contribution: s.contribution, result: s.sect.result, examDay: this.examDay },
      bought: this.bought,
      brewed: this.brewed,
      timeAtDone: this.timeAtDone,
      actions: s.log.length,
      replayOk,
      events: this.events,
      stuck: this.stuck,
    };
  }
}
