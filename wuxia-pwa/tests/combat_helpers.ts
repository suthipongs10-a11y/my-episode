// Helpers for the combat tests (P2-01): a player set up by hand, a fight
// started directly, one round played with a scripted random generator, and a
// copy of the data with test-only monsters and items added.
import { gameData } from "../src/data";
import { combatStats, type FightCommand, type GameState, newGame, type StepEvent } from "../src/engine";
import type { StepContext } from "../src/engine/handler";
import type { Rng } from "../src/engine/rng";
import { type FightSetup, playRound, startFight } from "../src/engine/combat/fight";
import type { CoreStats } from "../src/engine/state";
import type { GameData, Item, Monster } from "../src/schema";

export const data = gameData;

/**
 * A generator that returns `values` in turn, then `fallback` for ever. With
 * the default 0.5 every variance draw is exactly 1.0 and every chance below
 * 50% fails; with 0.1 every chance above 10% succeeds and the variance is 0.92.
 */
export function seqRng(values: number[] = [], fallback = 0.5): Rng & { draws: number } {
  const queue = [...values];
  let draws = 0;
  const next = () => {
    draws += 1;
    return queue.length > 0 ? (queue.shift() as number) : fallback;
  };
  return {
    get state() {
      return 0;
    },
    get draws() {
      return draws;
    },
    nextUint32: () => Math.floor(next() * 4294967296),
    next,
    float: (min, max) => min + (max - min) * next(),
    int: (min, max) => {
      const lo = Math.ceil(min);
      const hi = Math.floor(max);
      if (hi <= lo) {
        next();
        return lo;
      }
      return lo + Math.floor(next() * (hi - lo + 1));
    },
    chance: (p) => next() < p,
    pick: <T>(items: readonly T[], weight: (item: T) => number): T | undefined => {
      const w = items.map((it) => Math.max(0, weight(it)));
      const total = w.reduce((a, b) => a + b, 0);
      if (total <= 0) return undefined;
      let r = next() * total;
      for (let i = 0; i < items.length; i++) {
        if (r < (w[i] ?? 0)) return items[i];
        r -= w[i] ?? 0;
      }
      return items[items.length - 1];
    },
  };
}

export interface PlayerSetup {
  realm?: number;
  stats?: Partial<CoreStats>;
  /** Skills learned (s_basic_strike is always there). */
  skills?: string[];
  /** Loadout; defaults to the learned skills in order. */
  loadout?: (string | null)[];
  /** Extra items carried. */
  bag?: Record<string, number>;
  belt?: (string | null)[];
  equipment?: Partial<GameState["equipment"]>;
  slot?: number;
  coins?: number;
}

/** A new game with a player set up by hand, hp and casting qi full. */
export function player(setup: PlayerSetup = {}, d: GameData = data, seed = 7): GameState {
  const s = newGame(d, { seed, protagonist: "p_male" });
  s.realm = setup.realm ?? 1;
  s.stats = { ...s.stats, ...setup.stats };
  s.skills = ["s_basic_strike", ...(setup.skills ?? []).filter((x) => x !== "s_basic_strike")];
  const loadout = setup.loadout ?? s.skills;
  s.loadout = [0, 1, 2, 3].map((i) => loadout[i] ?? null);
  s.bag = { ...s.bag, ...setup.bag };
  for (const id of Object.values(setup.equipment ?? {})) if (id) s.bag[id] = s.bag[id] ?? 1;
  s.equipment = { ...s.equipment, ...setup.equipment };
  s.belt = [0, 1, 2, 3].map((i) => setup.belt?.[i] ?? null);
  s.slot = setup.slot ?? 0;
  s.coins = setup.coins ?? s.coins;
  s.location = "forest";
  return refill(s, d);
}

/** hp and casting qi to their max. */
export function refill(s: GameState, d: GameData = data): GameState {
  const max = combatStats(s, d);
  return { ...s, hp: max.maxHp, castingQi: max.maxCastingQi };
}

export interface Played {
  state: GameState;
  events: StepEvent[];
}

function ctxFor(rng: Rng, events: StepEvent[]): StepContext {
  return { rng, emit: (e) => events.push(e) };
}

/** Starts a fight directly (no action, no time) with a scripted generator. */
export function fightWith(
  s: GameState,
  opponents: string | string[],
  rng: Rng = seqRng(),
  d: GameData = data,
  kind: FightSetup["kind"] = "scripted",
): Played {
  const draft = structuredClone(s);
  const events: StepEvent[] = [];
  startFight(draft, d, { opponents: typeof opponents === "string" ? [opponents] : opponents, kind, depth: null }, ctxFor(rng, events));
  return { state: draft, events };
}

/** One round (plus any stunned rounds) with a scripted generator. */
export function round(s: GameState, cmd: FightCommand | null, rng: Rng = seqRng(), d: GameData = data): Played {
  const draft = structuredClone(s);
  const events: StepEvent[] = [];
  playRound(draft, d, cmd, ctxFor(rng, events));
  return { state: draft, events };
}

/** Changes the fight's foe in place, e.g. its hp or its planned move. */
export function withFoe(s: GameState, edit: (foe: NonNullable<GameState["fight"]>["foe"]) => void): GameState {
  const c = structuredClone(s);
  if (!c.fight) throw new Error("no fight");
  edit(c.fight.foe);
  return c;
}

export function withFight(s: GameState, edit: (f: NonNullable<GameState["fight"]>) => void): GameState {
  const c = structuredClone(s);
  if (!c.fight) throw new Error("no fight");
  edit(c.fight);
  return c;
}

export const ofType = <T extends StepEvent["type"]>(events: StepEvent[], type: T) =>
  events.filter((e): e is Extract<StepEvent, { type: T }> => e.type === type);

/** A monster with no skills, for testing the plain formulas. */
export function dummy(over: Partial<Monster> = {}): Monster {
  return {
    id: "x_dummy",
    name: "หุ่นไม้",
    tier: "normal",
    element: "none",
    stats: { hp: 1000, atk: 30, def: 10, spd: 1 },
    spawn: "scripted",
    habitats: [{ location: "forest", depth: 1, slots: ["any"] }],
    traits: ["หุ่นฝึก"],
    hiddenWeakness: "ไม้ผุ",
    skills: [],
    ultimates: [],
    drops: [],
    qiReward: 0,
    art: "monster/x_dummy.webp",
    ...over,
  };
}

/** The real data plus test-only monsters and items. Never written to disk. */
export function dataWith(monsters: Monster[] = [], items: Item[] = []): GameData {
  const d = structuredClone(gameData);
  d.monsters.push(...monsters);
  d.items.push(...items);
  return d;
}
