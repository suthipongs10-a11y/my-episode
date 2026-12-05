// A0-01: the save split into the run (one life) and the legacy (what lasts
// across lives). Old saves load with their progress kept, a new life keeps the
// legacy and resets the run, and each part saves and loads on its own.
import { describe, expect, it } from "vitest";
import {
  type Action,
  ALCHEMY,
  bestiaryView,
  canDo,
  type GameState,
  joinGame,
  knowledgeLevel,
  LEGACY_SAVE_VERSION,
  loadGame,
  loadLegacy,
  loadRun,
  newGame,
  newLegacy,
  replay,
  RUN_SAVE_VERSION,
  runOf,
  serializeGame,
  serializeLegacy,
  serializeRun,
  startNewRun,
  step,
} from "../src/engine";
import { FIRST_DAY, START_COINS, START_REALM, START_SKILLS } from "../src/engine/rules";
import { createMemoryStore } from "../src/platform/saveStore";
import { createGameStore } from "../src/ui/store/gameStore";
import { singleStateOf } from "./engine_helpers";
import { effectEvent, withEvents } from "./events_helpers";

const RAT = "m01_rat_ironfang";
const WOLF = "m05_wolf_silverfur";
const BOOST = "pill_boost"; // minSkill 2
const GIFT = "t13_legacy_gift_test";
const D = withEvents([
  effectEvent(GIFT, [
    { unlock: "recipe", id: BOOST },
    { knowledge: WOLF, level: 2 },
  ]),
]);

function act(s: GameState, ...actions: Action[]): GameState {
  let state = s;
  for (const a of actions) {
    const r = step(state, D, a);
    if (!r.ok) expect.fail(`${JSON.stringify(a)} refused: ${JSON.stringify(r.reason)}`);
    state = r.state;
  }
  return state;
}

/** Fights the rat to the end, attacking. */
function beatRat(s: GameState): GameState {
  let state = act(s, { type: "tester_start_fight", monster: RAT });
  for (let i = 0; i < 60 && state.fight; i++) state = act(state, { type: "fight", command: { kind: "attack" } });
  expect(state.fight).toBeNull();
  return state;
}

/** A first life: an event that gives a recipe and knowledge, a won fight, coins and a realm. */
function lifeOne(): GameState {
  let s = newGame(D, { seed: 11, protagonist: "p_male" });
  s = act(s, { type: "tester_trigger_event", event: GIFT }, { type: "choose", event: GIFT, choice: 0 });
  s = act(s, { type: "tester_set_realm", realm: 7 }, { type: "tester_give_item", item: "mat_spirit_herb", qty: 3 });
  return beatRat(s);
}

const envelope = (version: number, state: unknown) => JSON.stringify({ game: "wuxia-pwa", version, state });

describe("the legacy holds what lasts, and is written by play", () => {
  const s = lifeOne();

  it("recipes, knowledge, fights and events go to the legacy; the run keeps its own counts", () => {
    expect(s.legacy.recipes).toEqual([BOOST]);
    expect(s.legacy.knowledge).toEqual({ [WOLF]: 2 });
    expect(s.legacy.eventsSeen).toEqual([GIFT]);
    expect(s.legacy.fights[RAT]).toBe(1);
    expect(s.legacy.defeats[RAT]).toBe(1);
    expect(s.fights[RAT]).toBe(1);
    expect(s.defeats[RAT]).toBe(1);
    expect(s.legacy.lives).toBe(1);
    expect(s.origin.legacy).toEqual(newLegacy());
    expect(knowledgeLevel(s, D, RAT)).toBe(1);
    expect(knowledgeLevel(s, D, WOLF)).toBe(2);
  });

  it("the legacy's fields and their starting values", () => {
    expect(newLegacy()).toEqual({
      knowledge: {},
      fights: {},
      defeats: {},
      recipes: [],
      endingsSeen: [],
      titles: [],
      eventsSeen: [],
      lifeRecords: [],
      merit: 0,
      unlockedOrigins: [],
      lives: 1,
    });
  });

  it("knowledge counts the legacy's wins, not this life's", () => {
    const runOnly = { ...s, legacy: { ...s.legacy, fights: {}, defeats: {} } };
    expect(knowledgeLevel(runOnly, D, RAT)).toBeNull();
  });
});

describe("old saves (versions 1 to 9) load with nothing lost", () => {
  const s = lifeOne();
  const v9 = singleStateOf(s);

  it("a version 9 save loads as exactly the same game, its lasting progress in the legacy", () => {
    const r = loadGame(envelope(9, v9));
    expect(r).toEqual({ ok: true, state: s, fromVersion: 9 });
    expect(r.ok && serializeGame(r.state)).toBe(serializeGame(s));
    // and the game it gives replays from its origin to the same bytes
    const again = replay(D, s.origin, s.log);
    expect(again.ok && serializeGame(again.state)).toBe(serializeGame(s));
  });

  it("each part of a version 9 save can be read alone", () => {
    const run = loadRun(envelope(9, v9));
    const legacy = loadLegacy(envelope(9, v9));
    expect(run).toEqual({ ok: true, run: runOf(s), fromVersion: 9 });
    expect(legacy).toEqual({ ok: true, legacy: s.legacy, fromVersion: LEGACY_SAVE_VERSION });
  });

  it("every older version loads, its recipes and knowledge in the legacy", () => {
    for (let version = 1; version <= 9; version++) {
      const r = loadGame(envelope(version, v9));
      expect(r.ok, `version ${version}`).toBe(true);
      if (!r.ok) continue;
      expect(r.fromVersion).toBe(version);
      expect(Object.hasOwn(r.state, "knowledge"), `version ${version}`).toBe(false);
      expect(Object.hasOwn(r.state.unlocked, "recipes"), `version ${version}`).toBe(false);
      // Version 1 had no knowledge, version 2 no recipes: their migrations start those empty.
      expect(r.state.legacy.knowledge, `version ${version}`).toEqual(version >= 2 ? { [WOLF]: 2 } : {});
      expect(r.state.legacy.recipes, `version ${version}`).toEqual(version >= 3 ? [BOOST] : []);
      expect(r.state.legacy.eventsSeen, `version ${version}`).toEqual(version >= 3 ? [GIFT] : []);
      expect(r.state.legacy.defeats, `version ${version}`).toEqual(r.state.defeats);
      expect(r.state.legacy.lives).toBe(1);
    }
  });
});

describe("startNewRun: a new life on the same legacy", () => {
  const one = lifeOne();
  const two = startNewRun(one.legacy, D, { seed: 5, protagonist: "p_female" });

  it("keeps knowledge, recipes and events seen; counts one more life; changes nothing it was given", () => {
    expect(two.legacy).toEqual({ ...one.legacy, lives: 2 });
    expect(one.legacy.lives).toBe(1);
    expect(two.origin).toEqual({ seed: 5, protagonist: "p_female", city: "c_jade_stream", legacy: two.legacy }); // ON-02: the birth city
    expect(knowledgeLevel(two, D, RAT)).toBe(knowledgeLevel(one, D, RAT));
    expect(knowledgeLevel(two, D, WOLF)).toBe(2);
    expect(bestiaryView(two, D).map((e) => e.card.id)).toEqual(bestiaryView(one, D).map((e) => e.card.id));
  });

  it("coins, items, skills, realm, day and flags are back at their start", () => {
    expect(runOf(two)).toEqual(runOf(newGame(D, { seed: 5, protagonist: "p_female", legacy: two.legacy })));
    expect(two.coins).toBe(START_COINS);
    expect(two.realm).toBe(START_REALM);
    expect(two.skills).toEqual([...START_SKILLS]);
    expect(two.day).toBe(FIRST_DAY);
    expect(two.flags).toEqual([]);
    expect(two.bag).toEqual(newGame(D, { seed: 5, protagonist: "p_female" }).bag);
    expect(two.fights).toEqual({});
    expect(two.defeats).toEqual({});
    expect(two.eventDays).toEqual({});
    expect(two.log).toEqual([]);
  });

  it("a recipe in the legacy brews without learning it again once the skill is reached, and not before", () => {
    const at = (xp: number): GameState => ({
      ...two,
      day: 2,
      location: "apothecary",
      alchemyXp: xp,
      bag: { ...two.bag, mat_beast_core_low: 1, mat_spirit_herb: 1 },
    });
    const brew: Action = { type: "brew", recipe: BOOST, fire: "mid", size: "small", choice: null };
    expect(canDo(at(ALCHEMY.xpFor[0] ?? 0), D, brew)).toEqual({ ok: true });
    expect(canDo(at(0), D, brew)).toMatchObject({ ok: false, reason: { code: "alchemy_too_low", recipe: BOOST } });
    expect(canDo(at(0), D, { type: "learn_recipe", recipe: BOOST })).toEqual({ ok: false, reason: { code: "recipe_known", recipe: BOOST } });
  });

  it("the new life's fights add to the legacy's; streaks and conditions count this life's only", () => {
    const won = beatRat(act(two, { type: "tester_set_realm", realm: 7 }));
    expect(won.fights[RAT]).toBe(1);
    expect(won.legacy.fights[RAT]).toBe(2);
    expect(won.legacy.defeats[RAT]).toBe(2);
    expect(knowledgeLevel(won, D, RAT)).toBe(1);
  });

  it("a later life replays from its origin to the same bytes, and saves and loads", () => {
    let s = act(two, { type: "tester_trigger_event", event: GIFT }, { type: "choose", event: GIFT, choice: 1 });
    s = beatRat(act(s, { type: "tester_set_realm", realm: 7 }));
    const again = replay(D, s.origin, s.log);
    expect(again.ok && serializeGame(again.state)).toBe(serializeGame(s));
    expect(loadGame(serializeGame(s))).toEqual({ ok: true, state: s, fromVersion: RUN_SAVE_VERSION });
  });
});

describe("the two parts save and load apart", () => {
  const s = startNewRun(lifeOne().legacy, D, { seed: 9, protagonist: "p_male" });

  it("serializeGame holds both parts, each with its version", () => {
    const raw = JSON.parse(serializeGame(s)) as Record<string, unknown>;
    expect(raw).toEqual({
      game: "wuxia-pwa",
      run: { version: RUN_SAVE_VERSION, state: JSON.parse(JSON.stringify(runOf(s))) },
      legacy: { version: LEGACY_SAVE_VERSION, state: JSON.parse(JSON.stringify(s.legacy)) },
    });
  });

  it("loadRun and loadLegacy read their own part, from its own text or from the whole save", () => {
    const run = loadRun(serializeRun(s));
    const legacy = loadLegacy(serializeLegacy(s.legacy));
    expect(run).toEqual({ ok: true, run: runOf(s), fromVersion: RUN_SAVE_VERSION });
    expect(legacy).toEqual({ ok: true, legacy: s.legacy, fromVersion: LEGACY_SAVE_VERSION });
    if (run.ok && legacy.ok) expect(joinGame(run.run, legacy.legacy)).toEqual(s);
    expect(loadRun(serializeGame(s))).toEqual(run);
    expect(loadLegacy(serializeGame(s))).toEqual(legacy);
    expect(serializeRun(runOf(s))).toBe(serializeRun(s));
  });

  it("a part of the wrong kind is refused", () => {
    expect(loadRun(serializeLegacy(s.legacy))).toMatchObject({ ok: false, error: { code: "corrupt" } });
    expect(loadLegacy(serializeRun(s))).toMatchObject({ ok: false, error: { code: "corrupt" } });
  });

  it("a legacy newer than this game knows is refused with too_new, not a crash", () => {
    const newer = JSON.stringify({ game: "wuxia-pwa", part: "legacy", version: LEGACY_SAVE_VERSION + 1, state: s.legacy });
    expect(loadLegacy(newer)).toEqual({
      ok: false,
      error: { code: "too_new", part: "legacy", version: LEGACY_SAVE_VERSION + 1, supported: LEGACY_SAVE_VERSION },
    });
    const whole = JSON.parse(serializeGame(s)) as { legacy: { version: number } };
    whole.legacy.version = LEGACY_SAVE_VERSION + 1;
    expect(loadGame(JSON.stringify(whole))).toMatchObject({ ok: false, error: { code: "too_new", part: "legacy" } });
  });

  it("a legacy of the wrong shape is invalid_shape, named by part", () => {
    const bad = JSON.stringify({ game: "wuxia-pwa", part: "legacy", version: 1, state: { ...s.legacy, eventsSeen: ["b", "a"], lives: 0 } });
    const r = loadLegacy(bad);
    expect(r.ok).toBe(false);
    if (!r.ok && r.error.code === "invalid_shape") {
      expect(r.error.issues.some((i) => i.startsWith("legacy.eventsSeen"))).toBe(true);
      expect(r.error.issues.some((i) => i.startsWith("legacy.lives"))).toBe(true);
    } else expect.fail("not invalid_shape");
  });
});

describe("erasing everything clears both parts", () => {
  it("the save slot is emptied, and a new game starts on a first life's legacy", async () => {
    const saves = createMemoryStore();
    const store = createGameStore({ data: D, saves, newSeed: () => 3, dev: true });
    await store.getState().boot();
    await store.getState().startNew("p_male");
    const game = store.getState().game;
    if (!game) throw new Error("no game");
    // a game with lasting progress, saved
    await saves.save(serializeGame(lifeOne()));
    await store.getState().eraseSave();
    expect(await saves.load()).toBeNull();
    expect(store.getState().slot.status).toBe("empty");
    await store.getState().startNew("p_male");
    expect(store.getState().game?.legacy).toEqual(newLegacy());
    const text = await saves.load();
    const legacy = loadLegacy(text ?? "");
    expect(legacy.ok && legacy.legacy).toEqual(newLegacy());
  });
});
