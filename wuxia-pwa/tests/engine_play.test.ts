// P1-01 acceptance 2, 3 and 4: five days played by a test, replayed from the
// log, and carried through a save.
import { describe, expect, it } from "vitest";
import { loadGame, replay, serializeGame, timeOf } from "../src/engine";
import { data, fiveDays, SEED, standardDay, start } from "./engine_helpers";

describe("acceptance 2: five days of work, practice and sleep", () => {
  const s = fiveDays();

  it("ends on day 6 at dawn with 120 coins and 375 cultivated qi", () => {
    expect(timeOf(s)).toEqual({ day: 6, slot: "dawn", slotIndex: 0, dayOver: false });
    expect(s.coins).toBe(120);
    expect(s.cultivatedQi).toBe(375);
  });

  it("logged every successful action and nothing else", () => {
    // per day: travel, work, travel, 5 x meditate, sleep
    expect(s.log).toHaveLength(5 * 9);
    expect(s.log.slice(0, 9).map((a) => a.type)).toEqual([
      "travel", "work", "travel", "meditate", "meditate", "meditate", "meditate", "meditate", "sleep",
    ]);
  });

  it("starts where the work order says", () => {
    const s0 = start();
    expect(timeOf(s0)).toEqual({ day: 1, slot: "dawn", slotIndex: 0, dayOver: false });
    expect(s0.coins).toBe(20);
    expect(s0.stats).toEqual({ body: 5, qi: 5, mind: 5, wit: 5, luck: 5 });
    expect(s0.equipment).toEqual({ weapon: null, armor: "a_cloth_robe", accessory: null, sectToken: null, relic: null }); // ON-03 added the token slot; ON-07a the relic slot
    expect(s0.bag).toEqual({ a_cloth_robe: 1 });
    expect(s0.realm).toBe(1);
    expect(s0.hp).toBe(100);
    expect(s0.castingQi).toBe(50);
  });
});

describe("acceptance 3: replaying the log gives the same state", () => {
  it("replays five days to an identical state", () => {
    const s = fiveDays();
    const r = replay(data, s.origin, s.log);
    expect(r.ok).toBe(true);
    expect(r.state).toEqual(s);
    expect(JSON.stringify(r.state)).toBe(JSON.stringify(s));
  });

  it("is plain JSON: a round trip through JSON.stringify changes nothing", () => {
    const s = fiveDays();
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });

  it("stops at the first entry that cannot be done and says which", () => {
    const s = fiveDays();
    const log = [...s.log.slice(0, 2), { type: "work" }, { type: "fly" }];
    const r = replay(data, s.origin, log);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.index).toBe(2);
      expect(r.reason.code).toBe("already_done_today");
      expect(r.state.log).toHaveLength(2);
    }
    const bad = replay(data, s.origin, [{ type: "fly" }]);
    expect(!bad.ok && bad.reason.code).toBe("invalid_action");
  });
});

describe("acceptance 4: save, load, and play on", () => {
  it("loads back every value and plays one more day the same", () => {
    const s = fiveDays();
    const text = serializeGame(s);
    const loaded = loadGame(text);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.state).toEqual(s);
    expect(serializeGame(loaded.state)).toBe(text);

    const fromSave = standardDay(loaded.state);
    const fromOriginal = standardDay(s);
    expect(fromSave).toEqual(fromOriginal);
    expect(fromSave.day).toBe(7);
    expect(fromSave.coins).toBe(140);
    expect(fromSave.cultivatedQi).toBe(450);
  });

  it("a different seed changes only the origin and the generator state", () => {
    const a = fiveDays(SEED);
    const b = fiveDays(SEED + 1);
    expect({ ...a, origin: null, rng: null }).toEqual({ ...b, origin: null, rng: null });
    expect(a.origin.seed).not.toBe(b.origin.seed);
  });
});
