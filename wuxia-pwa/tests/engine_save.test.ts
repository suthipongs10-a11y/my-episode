// P1-01 acceptance 5: save versions, migrations, and saves that cannot load.
import { describe, expect, it } from "vitest";
import { type GameState, loadGame, type Migration, SAVE_VERSION, serializeGame } from "../src/engine";
import { fiveDays } from "./engine_helpers";

const envelope = (version: number, state: unknown) => JSON.stringify({ game: "wuxia-pwa", version, state });

/**
 * A pretend history. Version 1 of this story stored cultivated qi as `qiTotal`
 * and flags as an object; version 2 renamed `qiTotal`; version 3 is today's
 * shape. Each migration does one step.
 */
const toV2: Migration = (s) => {
  const { qiTotal, ...rest } = s as Record<string, unknown>;
  return { ...rest, cultivated: qiTotal };
};
const toV3: Migration = (s) => {
  const { cultivated, flags, ...rest } = s as Record<string, unknown>;
  return { ...rest, cultivatedQi: cultivated, flags: Object.keys(flags as object).sort() };
};
const pretend = { version: 3, migrations: { 1: toV2, 2: toV3 } };

function asVersion1(state: GameState): unknown {
  const { cultivatedQi, flags, ...rest } = state;
  return { ...rest, qiTotal: cultivatedQi, flags: Object.fromEntries(flags.map((f) => [f, true])) };
}

describe("acceptance 5: save versions", () => {
  const s: GameState = { ...fiveDays(), flags: ["met_elder", "saw_tomb"] };

  it("the current version is 9 (P4-08 added the training points) and a save of it loads unchanged", () => {
    expect(SAVE_VERSION).toBe(9); // P4-03 added the companion beast; P4-08 the training points
    const r = loadGame(serializeGame(s));
    expect(r).toEqual({ ok: true, state: s, fromVersion: 9 });
  });

  it("an older save is migrated one version at a time and loads", () => {
    const r = loadGame(envelope(1, asVersion1(s)), pretend);
    expect(r).toEqual({ ok: true, state: s, fromVersion: 1 });
    const mid = toV2(asVersion1(s));
    expect(loadGame(envelope(2, mid), pretend)).toEqual({ ok: true, state: s, fromVersion: 2 });
  });

  it("a migration that throws, or a missing step, is reported, not thrown", () => {
    const broken = { version: 3, migrations: { 1: toV2, 2: () => { throw new Error("boom"); } } };
    const r = loadGame(envelope(1, asVersion1(s)), broken);
    expect(r.ok === false && r.error).toMatchObject({ code: "corrupt" });
    const gap = { version: 3, migrations: { 2: toV3 } };
    expect(loadGame(envelope(1, asVersion1(s)), gap)).toMatchObject({ ok: false, error: { code: "corrupt" } });
  });
});

describe("acceptance 5: saves that cannot load, three different reasons", () => {
  const s = fiveDays();

  it("broken text: corrupt", () => {
    for (const text of ["", "{", "not json", "null", "[]", JSON.stringify({ hello: 1 }), envelope(0, s), envelope(1.5, s)]) {
      const r = loadGame(text);
      expect(r.ok, text).toBe(false);
      expect(!r.ok && r.error.code, text).toBe("corrupt");
    }
    const cut = serializeGame(s).slice(0, 200);
    expect(loadGame(cut)).toMatchObject({ ok: false, error: { code: "corrupt" } });
  });

  it("the wrong shape: invalid_shape, with the problems named", () => {
    const cases: [string, unknown][] = [
      ["missing field", { ...s, coins: undefined }],
      ["wrong type", { ...s, day: "six" }],
      ["extra field", { ...s, cheat: true }],
      ["slot out of range", { ...s, slot: 7 }],
      ["negative coins", { ...s, coins: -5 }],
      ["Set-like flags", { ...s, flags: { a: true } }],
      ["unsorted flags", { ...s, flags: ["b", "a"] }],
      ["worn item not carried", { ...s, bag: {} }],
      ["bad log entry", { ...s, log: [{ type: "fly" }] }],
      ["no state", undefined],
    ];
    for (const [name, state] of cases) {
      const r = loadGame(envelope(1, state));
      expect(r.ok, name).toBe(false);
      if (!r.ok) {
        expect(r.error.code, name).toBe("invalid_shape");
        if (r.error.code === "invalid_shape") expect(r.error.issues.length, name).toBeGreaterThan(0);
      }
    }
  });

  it("from a newer game: too_new", () => {
    expect(loadGame(envelope(SAVE_VERSION + 1, s))).toEqual({
      ok: false,
      error: { code: "too_new", version: SAVE_VERSION + 1, supported: SAVE_VERSION },
    });
  });
});
