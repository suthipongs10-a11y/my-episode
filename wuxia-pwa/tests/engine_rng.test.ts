// P1-01 acceptance 9: the seeded random generator.
import { describe, expect, it } from "vitest";
import { createRng } from "../src/engine";
import { mulberry32, normalizeSeed } from "../src/engine/rng";

const draws = (seed: number, n: number) => {
  const rng = createRng(seed);
  return Array.from({ length: n }, () => rng.nextUint32());
};

describe("acceptance 9: the generator", () => {
  it("the same seed gives the same sequence", () => {
    expect(draws(42, 1000)).toEqual(draws(42, 1000));
  });

  it("different seeds give different sequences", () => {
    const a = draws(1, 100);
    for (const seed of [2, 3, 1000, 0xffffffff]) expect(draws(seed, 100)).not.toEqual(a);
  });

  it("pins the first values of seed 1, so a change in the algorithm cannot slip through", () => {
    // The published mulberry32 reference gives 0.6270739405881613 as the first
    // fraction for seed 1, i.e. 2693262067 / 2^32. Every browser and Node must agree.
    expect(draws(1, 3)).toEqual([2693262067, 11749833, 2265367787]);
    expect(createRng(1).next()).toBe(0.6270739405881613);
  });

  it("its state is a 32-bit unsigned integer, and resuming from it continues the sequence", () => {
    const rng = createRng(7);
    rng.next();
    rng.next();
    const saved = rng.state;
    expect(Number.isInteger(saved) && saved >= 0 && saved <= 0xffffffff).toBe(true);
    const rest = Array.from({ length: 5 }, () => rng.nextUint32());
    const resumed = createRng(saved);
    expect(Array.from({ length: 5 }, () => resumed.nextUint32())).toEqual(rest);
    expect(mulberry32(saved).value).toBe(rest[0]);
  });

  it("normalizes any number to a seed", () => {
    expect([normalizeSeed(-1), normalizeSeed(2 ** 32 + 5), normalizeSeed(NaN), normalizeSeed(3.9)]).toEqual([
      0xffffffff, 5, 0, 3,
    ]);
  });

  it("10,000 draws spread evenly: every tenth within 10% of 1,000, and chi-square below 27.88 (9 df, p = 0.001)", () => {
    for (const seed of [1, 12345, 20260729]) {
      const rng = createRng(seed);
      const buckets = new Array<number>(10).fill(0);
      for (let i = 0; i < 10_000; i++) {
        const x = rng.next();
        expect(x >= 0 && x < 1).toBe(true);
        buckets[Math.floor(x * 10)]! += 1;
      }
      for (const b of buckets) expect(Math.abs(b - 1000), `seed ${seed}: ${buckets.join(",")}`).toBeLessThan(100);
      const chi = buckets.reduce((sum, b) => sum + (b - 1000) ** 2 / 1000, 0);
      expect(chi, `seed ${seed}`).toBeLessThan(27.88);
    }
  });
});

describe("helpers", () => {
  it("float stays in [min, max)", () => {
    const rng = createRng(5);
    for (let i = 0; i < 1000; i++) {
      const x = rng.float(-2, 3);
      expect(x >= -2 && x < 3).toBe(true);
    }
  });

  it("int covers both ends and nothing outside, evenly", () => {
    const rng = createRng(9);
    const seen = new Map<number, number>();
    for (let i = 0; i < 6000; i++) {
      const x = rng.int(1, 6);
      seen.set(x, (seen.get(x) ?? 0) + 1);
    }
    expect([...seen.keys()].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    for (const n of seen.values()) expect(Math.abs(n - 1000)).toBeLessThan(120);
    expect(rng.int(4, 4)).toBe(4);
  });

  it("chance: 0 never, 1 always, 0.3 about 30%", () => {
    const rng = createRng(11);
    let hits = 0;
    for (let i = 0; i < 10_000; i++) {
      expect(rng.chance(0)).toBe(false);
      expect(rng.chance(1)).toBe(true);
      if (rng.chance(0.3)) hits++;
    }
    expect(Math.abs(hits - 3000)).toBeLessThan(200);
  });

  it("pick follows the weights and skips zero weights", () => {
    const rng = createRng(13);
    const items = [{ id: "a", w: 1 }, { id: "b", w: 3 }, { id: "z", w: 0 }];
    const count: Record<string, number> = { a: 0, b: 0, z: 0 };
    for (let i = 0; i < 8000; i++) count[rng.pick(items, (x) => x.w)!.id]! += 1;
    expect(count.z).toBe(0);
    expect(Math.abs(count.a! - 2000)).toBeLessThan(150);
    expect(rng.pick([], () => 1)).toBeUndefined();
    expect(rng.pick(items, () => 0)).toBeUndefined();
  });

  it("the helpers are deterministic too", () => {
    const run = () => {
      const rng = createRng(77);
      return [rng.float(0, 10), rng.int(1, 100), rng.chance(0.5), rng.pick(["x", "y", "z"], () => 1), rng.state];
    };
    expect(run()).toEqual(run());
  });
});
