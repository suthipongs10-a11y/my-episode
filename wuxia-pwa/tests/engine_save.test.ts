// P1-01 acceptance 5: save versions, migrations, and saves that cannot load.
import { describe, expect, it } from "vitest";
import { type GameState, LEGACY_SAVE_VERSION, loadGame, type Migration, runOf, SAVE_VERSION, serializeGame } from "../src/engine";
import { LEGACY_FORMAT } from "../src/engine/save";
import { fiveDays, singleStateOf } from "./engine_helpers";

/** A save before A0: one state. */
const envelope = (version: number, state: unknown) => JSON.stringify({ game: "wuxia-pwa", version, state });
/** A0: a save of two parts, the run at `version`, the legacy of `s`. */
const parts = (version: number, run: unknown, s: GameState) =>
  JSON.stringify({ game: "wuxia-pwa", run: { version, state: run }, legacy: { version: LEGACY_SAVE_VERSION, state: s.legacy } });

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
  const { cultivatedQi, flags, ...rest } = runOf(state);
  return { ...rest, qiTotal: cultivatedQi, flags: Object.fromEntries(flags.map((f) => [f, true])) };
}

describe("acceptance 5: save versions", () => {
  const s: GameState = { ...fiveDays(), flags: ["met_elder", "saw_tomb"] };

  it("the current version is 15 (A0 split the save into run and legacy; ON-02 added the world; ON-03 the sect token and stigma; ON-08 the stable; ON-07a the relic slot; ON-09 the city the player is in) and a save of it loads unchanged", () => {
    expect(SAVE_VERSION).toBe(15); // P4-03 added the companion beast; P4-08 the training points; A0 the split; ON-02 the world (city, sect id); ON-03 the sect token and stigma; ON-08 the stable; ON-07a the relic slot; ON-09 the city the player is in
    const r = loadGame(serializeGame(s));
    expect(r).toEqual({ ok: true, state: s, fromVersion: 15 });
  });

  it("an older save is migrated one version at a time and loads", () => {
    const formats = { run: pretend, legacy: LEGACY_FORMAT };
    const r = loadGame(parts(1, asVersion1(s), s), formats);
    expect(r).toEqual({ ok: true, state: s, fromVersion: 1 });
    const mid = toV2(asVersion1(s));
    expect(loadGame(parts(2, mid, s), formats)).toEqual({ ok: true, state: s, fromVersion: 2 });
  });

  it("a migration that throws, or a missing step, is reported, not thrown", () => {
    const broken = { version: 3, migrations: { 1: toV2, 2: () => { throw new Error("boom"); } } };
    const r = loadGame(parts(1, asVersion1(s), s), { run: broken, legacy: LEGACY_FORMAT });
    expect(r.ok === false && r.error).toMatchObject({ code: "corrupt" });
    const gap = { version: 3, migrations: { 2: toV3 } };
    expect(loadGame(parts(1, asVersion1(s), s), { run: gap, legacy: LEGACY_FORMAT })).toMatchObject({ ok: false, error: { code: "corrupt" } });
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
    const valid = singleStateOf(s);
    expect(loadGame(envelope(9, valid)).ok).toBe(true);
    const cases: [string, unknown][] = [
      ["missing field", { ...valid, coins: undefined }],
      ["wrong type", { ...valid, day: "six" }],
      ["extra field", { ...valid, cheat: true }],
      ["slot out of range", { ...valid, slot: 7 }],
      ["negative coins", { ...valid, coins: -5 }],
      ["Set-like flags", { ...valid, flags: { a: true } }],
      ["unsorted flags", { ...valid, flags: ["b", "a"] }],
      ["worn item not carried", { ...valid, bag: {} }],
      ["bad log entry", { ...valid, log: [{ type: "fly" }] }],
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
    expect(loadGame(parts(SAVE_VERSION + 1, runOf(s), s))).toEqual({
      ok: false,
      error: { code: "too_new", part: "run", version: SAVE_VERSION + 1, supported: SAVE_VERSION },
    });
    // A single-state save numbered past the last one (9) can only be from a newer game too.
    expect(loadGame(envelope(SAVE_VERSION + 1, s))).toMatchObject({ ok: false, error: { code: "too_new" } });
  });
});
