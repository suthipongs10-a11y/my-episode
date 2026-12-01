// P3-02 task 7 (criterion 14): a wayside event may follow a fight that a hunt
// or a challenge began, once it is won, run from, or the opponent ran; never
// after a defeat, never after a fight an event began, once per streak.
import { describe, expect, it } from "vitest";
import { type Action, EVENTS, type GameState, runFight, step, type StepEvent } from "../src/engine";
import type { GameData } from "../src/schema";
import { ofType, player } from "./combat_helpers";
import { makeEvent, withEvents } from "./events_helpers";

/** A repeatable forest event at any depth (or only at `depth`), any slot. */
const forestEvent = (id: string, depth?: number) =>
  makeEvent(id, { repeatable: true, when: { location: "forest", ...(depth === undefined ? {} : { depth }) } });

const fx = withEvents([forestEvent("fx_forest_any")]);

/** Wins at forest depth 1 by everyone at depth 1 already, so depth 2 is open too. */
const DEPTH1 = fx.monsters.filter((m) => m.tier === "normal" && m.habitats.some((h) => h.location === "forest" && h.depth === 1));
const opened = Object.fromEntries(DEPTH1.map((m) => [m.id, 3]));

function strong(seed: number, d: GameData = fx): GameState {
  const s = player({ realm: 7, stats: { body: 10 } }, d, seed);
  return { ...s, rng: seed, defeats: { ...opened } };
}

const waysideIn = (events: StepEvent[]) => ofType(events, "event_started").filter((e) => e.via === "wayside");

/** Hunts, plays the fight out with the fixed chooser, and returns the last step's events and the outcome. */
function huntOnce(s: GameState, d: GameData, a: Action = { type: "hunt", depth: 1 }) {
  const r = step(s, d, a);
  if (!r.ok) expect.fail(JSON.stringify(r.reason));
  const done = runFight(r.state, d);
  const outcome = ofType(done.events, "fight_ended").at(-1)?.outcome;
  // Only the step that ended the fight can have started a wayside event.
  return { state: done.state, events: done.events, outcome, started: [...waysideIn(r.events), ...waysideIn(done.events)] };
}

describe("criterion 14: events after fights", () => {
  it("2,000 won hunts: about a quarter get a wayside event, from the step that ended the fight", () => {
    let won = 0;
    let withEvent = 0;
    for (let i = 1; won < 2000 && i < 5000; i++) {
      const { outcome, started, state } = huntOnce(strong(i * 7919), fx);
      if (outcome !== "won") continue;
      won += 1;
      expect(started.length).toBeLessThanOrEqual(1);
      if (started.length === 1) {
        withEvent += 1;
        expect(state.pendingEvent).toEqual({ id: "fx_forest_any", via: "wayside", depth: 1 });
        expect(state.daily[EVENTS.waysideKey]).toBe(1);
      }
    }
    expect(won).toBe(2000);
    expect(Math.abs(withEvent / won - EVENTS.waysideChance)).toBeLessThanOrEqual(0.03);
  });

  it("never more than waysidePerDay a day, however many hunts are won", () => {
    let s = strong(99);
    let today = 0;
    for (let i = 0; i < 40; i++) {
      const r = step(s, fx, { type: "hunt", depth: 1 });
      if (!r.ok) {
        expect(r.reason.code).toBe("day_over");
        break;
      }
      const done = runFight(r.state, fx);
      s = done.state;
      today += waysideIn(done.events).length;
      if (s.pendingEvent) s = step(s, fx, { type: "choose", event: s.pendingEvent.id, choice: 0 }).state;
      if (s.location !== "forest") break;
    }
    expect(today).toBeLessThanOrEqual(EVENTS.waysidePerDay);
    // With six slots and a quarter chance the cap is usually what stopped it; force it to show.
    let capped = strong(1);
    capped = { ...capped, daily: { [EVENTS.waysideKey]: EVENTS.waysidePerDay } };
    for (let i = 0; i < 200; i++) {
      const { started } = huntOnce({ ...capped, rng: i + 1 }, fx);
      expect(started).toEqual([]);
    }
  });

  it("a fight run from, or an opponent that ran, may bring one; a lost fight never does", () => {
    let afterRun = 0;
    for (let i = 1; i < 400; i++) {
      const r = step(strong(i), fx, { type: "hunt", depth: 1 });
      if (!r.ok) expect.fail(JSON.stringify(r.reason));
      const ran = runFight(r.state, fx, () => ({ kind: "run" }));
      if (ofType(ran.events, "fight_ended").at(-1)?.outcome === "fled") afterRun += waysideIn(ran.events).length;
    }
    expect(afterRun).toBeGreaterThan(0);

    let lost = 0;
    for (let i = 1; i < 300; i++) {
      const weak = { ...player({ realm: 1, stats: { body: 1 } }, fx, i), rng: i, hp: 1 };
      const { outcome, started } = huntOnce(weak, fx);
      if (outcome !== "lost") continue;
      lost += 1;
      expect(started).toEqual([]);
    }
    expect(lost).toBeGreaterThan(50);
  });

  it("a fight that an event began brings no event after it", () => {
    const fightEvent = makeEvent("fx_ambush", {
      repeatable: true,
      when: { location: "forest", flags: ["fx_never"] },
      choices: [
        { label: "สู้", result: { text: "อสูรกระโจนเข้าใส่เจ้า", effects: [{ fight: DEPTH1[0]?.id as string, count: 1 }] } },
        { label: "หนี", result: { text: "เจ้าถอยไป", effects: [] } },
      ],
    });
    const d = withEvents([forestEvent("fx_forest_any"), fightEvent]);
    let fights = 0;
    for (let i = 1; i < 400; i++) {
      const s: GameState = { ...strong(i, d), pendingEvent: { id: "fx_ambush", via: "seek", depth: 1 } };
      const r = step(s, d, { type: "choose", event: "fx_ambush", choice: 0 });
      if (!r.ok) expect.fail(JSON.stringify(r.reason));
      expect(r.state.fight?.kind).toBe("scripted");
      const done = runFight(r.state, d);
      if (ofType(done.events, "fight_ended").at(-1)?.outcome !== "won") continue;
      fights += 1;
      expect(waysideIn(done.events)).toEqual([]);
    }
    expect(fights).toBeGreaterThan(300);
  });

  it("a streak draws once, after all its fights", () => {
    const target = DEPTH1.find((m) => m.habitats.some((h) => h.slots.includes("any")))?.id as string;
    let streaks = 0;
    let events = 0;
    for (let i = 1; i <= 2000; i++) {
      const s = strong(i * 31);
      const r = step(s, fx, { type: "hunt_streak", monster: target });
      if (!r.ok) expect.fail(JSON.stringify(r.reason));
      const summary = ofType(r.events, "streak_summary")[0];
      const started = waysideIn(r.events);
      expect(started.length).toBeLessThanOrEqual(1);
      if (summary?.lost) {
        expect(started).toEqual([]);
        continue;
      }
      expect(summary?.fought).toBeGreaterThanOrEqual(3);
      streaks += 1;
      events += started.length;
      // It comes after the summary: one draw for the whole streak.
      if (started.length === 1) expect(r.events.findIndex((e) => e.type === "event_started")).toBeGreaterThan(r.events.findIndex((e) => e.type === "streak_summary"));
    }
    expect(Math.abs(events / streaks - EVENTS.waysideChance)).toBeLessThanOrEqual(0.03);
  });

  it("an event tied to a depth only follows fights at that depth", () => {
    const d = withEvents([forestEvent("fx_depth_two", 2)]);
    let at1 = 0;
    let at2 = 0;
    for (let i = 1; i < 400; i++) {
      at1 += huntOnce(strong(i, d), d, { type: "hunt", depth: 1 }).started.length;
      at2 += huntOnce(strong(i, d), d, { type: "hunt", depth: 2 }).started.length;
    }
    expect(at1).toBe(0);
    expect(at2).toBeGreaterThan(0);
  });
});
