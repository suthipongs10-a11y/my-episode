// P1-03 acceptance 9: the tester's actions go through step(), are logged, and
// mark the game for good (also across a save and a replay). A game that never
// used them is untouched.
import { describe, expect, it } from "vitest";
import {
  type Action,
  bagCapacity,
  combatStats,
  loadGame,
  replay,
  serializeGame,
  step,
  TESTER_FLAG,
  usedTester,
} from "../src/engine";
import { data, fiveDays, run, start } from "./engine_helpers";

const reason = (s: ReturnType<typeof start>, a: Action) => {
  const r = step(s, data, a);
  return r.ok ? null : r.reason;
};

describe("the tester's actions", () => {
  it("a game that never used them is not marked", () => {
    const s = fiveDays();
    expect(usedTester(s)).toBe(false);
    expect(s.flags).toEqual([]);
  });

  it("add coins: adds them, logs the action, marks the game", () => {
    const s = run(start(), { type: "tester_add_coins", amount: 500 });
    expect(s.coins).toBe(520);
    expect(s.log).toEqual([{ type: "tester_add_coins", amount: 500 }]);
    expect(usedTester(s)).toBe(true);
    expect(s.flags).toEqual([TESTER_FLAG]);
  });

  it("set realm: changes the realm and refills hp and casting qi", () => {
    const s = run(start(), { type: "tester_set_realm", realm: 4 });
    expect(s.realm).toBe(4);
    const max = combatStats(s, data);
    expect(max.maxHp).toBe(240);
    expect([s.hp, s.castingQi]).toEqual([max.maxHp, max.maxCastingQi]);
    expect(usedTester(s)).toBe(true);
    // going back down never leaves hp above the new maximum
    expect(run(s, { type: "tester_set_realm", realm: 1 }).hp).toBe(100);
  });

  it("set realm: a realm that does not exist is refused and does not mark", () => {
    const s = start();
    expect(reason(s, { type: "tester_set_realm", realm: 99 })?.code).toBe("invalid_action");
    expect(step(s, data, { type: "tester_set_realm", realm: 99 }).state).toBe(s);
    expect(usedTester(s)).toBe(false);
  });

  it("give item: adds to the bag; refuses unknown items and a full bag", () => {
    const s = run(start(), { type: "tester_give_item", item: "it_tomb_token", qty: 1 });
    expect(s.bag.it_tomb_token).toBe(1);
    expect(usedTester(s)).toBe(true);
    expect(reason(start(), { type: "tester_give_item", item: "it_nothing", qty: 1 })?.code).toBe("unknown_item");
    const full = start();
    const cap = bagCapacity(full, data);
    const others = data.items.filter((i) => i.id !== "a_cloth_robe" && i.id !== "it_tomb_token").slice(0, cap - 1);
    for (const i of others) full.bag[i.id] = 1;
    expect(Object.keys(full.bag)).toHaveLength(cap);
    expect(reason(full, { type: "tester_give_item", item: "it_tomb_token", qty: 1 })?.code).toBe("bag_full");
    // a kind already carried still fits
    expect(reason(full, { type: "tester_give_item", item: "a_cloth_robe", qty: 1 })).toBeNull();
  });

  it("next day: the same as sleeping, from anywhere, even with the day over", () => {
    const a = run(start(), { type: "travel", to: "forest" }, { type: "tester_next_day" });
    expect([a.day, a.slot, a.location]).toEqual([2, 0, "forest"]);
    expect(usedTester(a)).toBe(true);
    const b = run(start(), { type: "sleep" });
    expect([a.day, a.slot, a.hp, a.castingQi, a.daily]).toEqual([b.day, b.slot, b.hp, b.castingQi, b.daily]);
  });

  it("rejects malformed numbers", () => {
    const s = start();
    for (const bad of [
      { type: "tester_add_coins", amount: 0 },
      { type: "tester_add_coins", amount: -5 },
      { type: "tester_add_coins", amount: 1.5 },
      { type: "tester_add_coins", amount: 1e9 },
      { type: "tester_give_item", item: "it_tomb_token", qty: 0 },
    ]) {
      expect(reason(s, bad as Action)?.code).toBe("invalid_action");
    }
  });

  it("the mark is permanent: nothing the game does removes it, and flags stay sorted", () => {
    let s = run(start(), { type: "tester_add_coins", amount: 1 });
    s = run(s, { type: "travel", to: "village_square" }, { type: "work" }, { type: "travel", to: "home" }, { type: "sleep" });
    expect(s.flags).toEqual([TESTER_FLAG]);
    s = run(s, { type: "tester_give_item", item: "it_tomb_token", qty: 2 });
    expect(s.flags).toEqual([TESTER_FLAG]);
  });

  it("survives a save and a load, and a replay of the log", () => {
    let s = run(start(), { type: "tester_set_realm", realm: 4 }, { type: "tester_add_coins", amount: 1000 });
    s = run(s, { type: "tester_next_day" }, { type: "upgrade_home" });
    const loaded = loadGame(serializeGame(s));
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.state).toEqual(s);
      expect(usedTester(loaded.state)).toBe(true);
    }
    const r = replay(data, s.origin, s.log);
    expect(r.ok).toBe(true);
    expect(r.state).toEqual(s);
    expect(usedTester(r.state)).toBe(true);
  });

  it("a save from before the tester existed still loads and is not marked", () => {
    const loaded = loadGame(serializeGame(fiveDays()));
    expect(loaded.ok && usedTester(loaded.state)).toBe(false);
  });
});
