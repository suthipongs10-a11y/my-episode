// Seeded random numbers: mulberry32. Its whole state is one unsigned 32-bit
// integer, kept in GameState.rng, so a save carries it and a replay from the
// same seed draws the same numbers on every machine. The core uses only 32-bit
// integer operations (Math.imul, shifts, xor); a draw becomes a fraction by
// dividing by 2^32, which is exact in IEEE doubles.
//
// The engine creates one Rng per step from the stored state and writes
// `rng.state` back afterwards. Nothing else in src/engine/ may produce
// randomness.

const TWO_POW_32 = 4294967296;
const INCREMENT = 0x6d2b79f5;

export interface Rng {
  /** Current state, an unsigned 32-bit integer; store it to continue later. */
  readonly state: number;
  /** Next raw draw, an unsigned 32-bit integer. */
  nextUint32(): number;
  /** A fraction in [0, 1). */
  next(): number;
  /** A number in [min, max). */
  float(min: number, max: number): number;
  /**
   * An integer in [min, max], both ends included. Bounds are rounded inward;
   * an empty range gives the rounded min. Always draws once.
   */
  int(min: number, max: number): number;
  /** true with probability p (p <= 0 never, p >= 1 always). Always draws once. */
  chance(p: number): boolean;
  /**
   * One item, chosen with probability weight / total weight. Items with a
   * weight of 0 or less (or not a finite number) are never chosen. Returns
   * undefined, without drawing, when no item has a positive weight.
   */
  pick<T>(items: readonly T[], weight: (item: T) => number): T | undefined;
}

/** Any number to a valid state: its low 32 bits, unsigned. NaN and infinities give 0. */
export function normalizeSeed(seed: number): number {
  return Number.isFinite(seed) ? Math.trunc(seed) >>> 0 : 0;
}

/** One mulberry32 step: the draw and the next state. */
export function mulberry32(state: number): { value: number; state: number } {
  const s = (state + INCREMENT) >>> 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { value: (t ^ (t >>> 14)) >>> 0, state: s };
}

export function createRng(seedOrState: number): Rng {
  let state = normalizeSeed(seedOrState);

  const nextUint32 = (): number => {
    const r = mulberry32(state);
    state = r.state;
    return r.value;
  };
  const next = (): number => nextUint32() / TWO_POW_32;

  return {
    get state() {
      return state;
    },
    nextUint32,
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
      const weights = items.map((it) => {
        const w = weight(it);
        return Number.isFinite(w) && w > 0 ? w : 0;
      });
      const total = weights.reduce((a, b) => a + b, 0);
      if (total <= 0) return undefined;
      let roll = next() * total;
      let last: T | undefined;
      for (let i = 0; i < items.length; i++) {
        const w = weights[i] ?? 0;
        if (w <= 0) continue;
        last = items[i];
        if (roll < w) return items[i];
        roll -= w;
      }
      // Rounding can leave roll a hair above the last weight.
      return last;
    },
  };
}
