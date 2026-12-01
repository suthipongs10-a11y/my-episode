// Helpers for the event tests (P3-01): the real data with test events added
// (they live under tests/fixtures/events/, never in src/data/events/), events
// built in code, and a way to put an event in front of the player directly.
import { readFileSync } from "node:fs";
import { expect } from "vitest";
import { gameData } from "../src/data";
import { type Action, type GameState, newGame, step, type StepEvent } from "../src/engine";
import { eventFileSchema, type GameData, type GameEvent } from "../src/schema";

export const FIXTURE_FILE = new URL("./fixtures/events/p3_01_test_events.json", import.meta.url);
export const fixtureText = readFileSync(FIXTURE_FILE, "utf8");
export const fixtureEvents: GameEvent[] = eventFileSchema.parse(JSON.parse(fixtureText));

/** The real data with these events (and no others). */
export function withEvents(events: readonly GameEvent[]): GameData {
  return { ...gameData, events: [...events] };
}

export const fxData = withEvents(fixtureEvents);

/** A plain event built in code. `when` and `choices` are merged over a default at home, any slot. */
export function makeEvent(id: string, over: Partial<Omit<GameEvent, "when">> & { when?: Partial<GameEvent["when"]> } = {}): GameEvent {
  const { when, ...rest } = over;
  return eventFileSchema.parse([
    {
      id,
      template: "T13",
      title: "เหตุการณ์ทดสอบ",
      text: "ข้อความทดสอบของเหตุการณ์",
      repeatable: false,
      choices: [
        { label: "ทางแรก", result: { text: `ผลแรกของ ${id} ทดสอบ`, effects: [] } },
        { label: "ทางที่สอง", result: { text: `ผลที่สองของ ${id} ทดสอบ`, effects: [] } },
      ],
      ...rest,
      when: { location: "home", slots: ["any"], weight: 1, ...when },
    },
  ])[0] as GameEvent;
}

/** An event whose first choice runs `effects`. */
export function effectEvent(id: string, effects: unknown[]): GameEvent {
  return makeEvent(id, {
    choices: [
      { label: "รับผล", result: { text: "ผลของการทดสอบ", effects } },
      { label: "ไม่รับ", result: { text: "ไม่มีอะไรเกิดขึ้น", effects: [] } },
    ] as GameEvent["choices"],
  });
}

export function start(data: GameData, seed = 20261201): GameState {
  return newGame(data, { seed, protagonist: "p_female" });
}

/** The state with `id` waiting for a choice, as if it had just happened. */
export function waiting(s: GameState, id: string, depth: number | null = null): GameState {
  return { ...s, pendingEvent: { id, via: "story", depth } };
}

/** Runs actions in order; every one must succeed. Returns the state and every event. */
export function play(data: GameData, s: GameState, ...actions: Action[]): { state: GameState; events: StepEvent[] } {
  let state = s;
  const events: StepEvent[] = [];
  for (const a of actions) {
    const r = step(state, data, a);
    if (!r.ok) expect.fail(`${JSON.stringify(a)} refused: ${JSON.stringify(r.reason)}`);
    state = r.state;
    events.push(...r.events);
  }
  return { state, events };
}
