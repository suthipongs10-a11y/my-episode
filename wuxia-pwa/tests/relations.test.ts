// P3-02 task 8 (criterion 15): relationships bounded, with levels, a
// condition on them, and the views that show them. Task 9 (criterion 16): an
// event says which character it is with.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { canHappen, eventView, levelOf, nextLevel, playerView, RELATION, step } from "../src/engine";
import { conditionProgress } from "../src/engine/conditions";
import { eventFileSchema, type GameEvent } from "../src/schema";
import { effectEvent, makeEvent, play, start, waiting, withEvents } from "./events_helpers";
import { exampleEvent, problemsWith, validateData } from "./fixtures_data";
import { realData } from "./fixtures_data";

const NPC = gameData.npcs[1]?.id as string;
const levels = RELATION.levels;
const at = (level: number) => levels.find((l) => l.level === level)?.at as number;

describe("criterion 15: relationship values and levels", () => {
  it("events and the tester pin the value to the range", () => {
    const up = effectEvent("fx_rel_up", [{ relation: NPC, delta: 90 }]);
    const down = effectEvent("fx_rel_down", [{ relation: NPC, delta: -250 }]);
    const d = withEvents([up, down]);
    let s = start(d);
    s = play(d, waiting(s, "fx_rel_up"), { type: "choose", event: "fx_rel_up", choice: 0 }).state;
    const second = play(d, waiting(s, "fx_rel_up"), { type: "choose", event: "fx_rel_up", choice: 0 });
    expect(second.state.relations[NPC]).toBe(RELATION.max);
    expect(second.events.find((e) => e.type === "relation")).toEqual({ type: "relation", npc: NPC, delta: RELATION.max - 90, total: RELATION.max });
    const low = play(d, waiting(second.state, "fx_rel_down"), { type: "choose", event: "fx_rel_down", choice: 0 }).state;
    expect(low.relations[NPC]).toBe(RELATION.min);
    const t = step(s, d, { type: "tester_set_relation", npc: NPC, value: 5000 });
    expect(t.ok && t.state.relations[NPC]).toBe(RELATION.max);
    const t2 = step(s, d, { type: "tester_set_relation", npc: NPC, value: -5000 });
    expect(t2.ok && t2.state.relations[NPC]).toBe(RELATION.min);
  });

  it("the level changes exactly at each threshold", () => {
    for (const l of levels) {
      if (l.level > 0) {
        expect(levelOf(l.at)).toBe(l.level);
        expect(levelOf(l.at - 1)).toBe(l.level - 1);
      } else {
        expect(levelOf(l.at)).toBe(l.level);
        expect(levelOf(l.at + 1)).toBe(l.level + 1);
      }
    }
    expect(levelOf(0)).toBe(0);
    expect(levelOf(RELATION.min)).toBe(Math.min(...levels.map((l) => l.level)));
    expect(levelOf(RELATION.max)).toBe(Math.max(...levels.map((l) => l.level)));
    expect(nextLevel(0)).toEqual({ level: 1, at: at(1) });
    expect(nextLevel(at(-1))).toEqual({ level: 0, at: at(-1) + 1 });
    expect(nextLevel(RELATION.max)).toBeNull();
  });

  it("the character view gives each touched character's level and the value of the next level", () => {
    const s = { ...start(gameData), relations: { [NPC]: at(2) + 1, n01_elder_chief: at(-1) } };
    const rel = playerView(s, gameData).relations;
    expect(rel.find((r) => r.id === NPC)).toMatchObject({ value: at(2) + 1, level: 2, next: { level: 3, at: at(3) } });
    expect(rel.find((r) => r.id === "n01_elder_chief")).toMatchObject({ level: -1, next: { level: 0, at: at(-1) + 1 } });
  });

  it("the new condition holds an event back below the level and lets it happen at it, with progress", () => {
    const ev = makeEvent("fx_needs_friend", { when: { relationMin: { [NPC]: 3 } } });
    const s = start(withEvents([ev]));
    const below = { ...s, relations: { [NPC]: at(3) - 1 } };
    const atLevel = { ...s, relations: { [NPC]: at(3) } };
    expect(canHappen(below, withEvents([ev]), ev, null)).toBe(false);
    expect(canHappen(atLevel, withEvents([ev]), ev, null)).toBe(true);
    expect(conditionProgress(ev.when, below, gameData)).toEqual([
      { kind: "relationMin", npc: NPC, level: 2, needLevel: 3, have: at(3) - 1, need: at(3) },
    ]);
    expect(conditionProgress(ev.when, atLevel, gameData)).toEqual([]);
  });

  it("works in a realm's requirements and a place's unlock too (one condition everywhere)", () => {
    const realms = gameData.realms.map((r) => (r.order === 2 ? { ...r, requires: { relationMin: { [NPC]: 1 } } } : r));
    const d = { ...gameData, realms };
    const s = { ...start(d), cultivatedQi: 999 };
    const r = step(s, d, { type: "breakthrough", pill: null, stat: "body" });
    expect(!r.ok && r.reason).toEqual({ code: "realm_locked", realm: 2, unmet: { relationMin: { [NPC]: 1 } } });
    expect(step({ ...s, relations: { [NPC]: at(1) } }, d, { type: "breakthrough", pill: null, stat: "body" }).ok).toBe(true);
    const places = gameData.locations.map((l) => (l.id === "market" ? { ...l, unlock: { relationMin: { [NPC]: 2 } } } : l));
    const d2 = { ...gameData, locations: places };
    expect(step(start(d2), d2, { type: "travel", to: "market" }).ok).toBe(false);
  });

  it("the validator rejects a character that is not in npcs.json, in events, realms and places", () => {
    const ev = exampleEvent();
    ev.when.relationMin = { n99_ghost: 2 };
    const p = validateData({ ...realData, "events/x.json": JSON.stringify([ev]) }).problems;
    expect(p).toEqual([
      { file: "events/x.json", path: "[0].when.relationMin.n99_ghost", entry: ev.id, message: 'character "n99_ghost" is not in npcs.json' },
    ]);
    const realm = problemsWith("realms.json", (d) => { d[1].requires = { relationMin: { n99_ghost: 1 } }; });
    expect(realm.map((x) => [x.file, x.path])).toEqual([["realms.json", "[1].requires.relationMin.n99_ghost"]]);
    const place = problemsWith("locations.json", (d) => { d[0].unlock = { relationMin: { n99_ghost: 1 } }; });
    expect(place.map((x) => [x.file, x.path])).toEqual([["locations.json", "[0].unlock.relationMin.n99_ghost"]]);
  });
});

describe("criterion 16: who an event is with", () => {
  const fixture: GameEvent[] = eventFileSchema.parse(
    JSON.parse(readFileSync(new URL("./fixtures/events/p3_02_npc_event.json", import.meta.url), "utf8")),
  );
  const withNpc = fixture[0] as GameEvent;
  const plain = makeEvent("fx_plain");
  const d = withEvents([withNpc, plain]);

  it("an event with npc shows its name, art and relationship level; one without shows null", () => {
    const npc = gameData.npcs.find((n) => n.id === withNpc.npc);
    expect(npc).toBeDefined();
    const s = { ...start(d), relations: { [withNpc.npc as string]: at(1) + 2 } };
    expect(eventView(waiting(s, withNpc.id), d)?.npc).toEqual({
      id: npc?.id,
      name: npc?.name,
      art: npc?.art,
      relation: { value: at(1) + 2, level: 1 },
    });
    expect(eventView(waiting(start(d), withNpc.id), d)?.npc?.relation).toEqual({ value: 0, level: 0 });
    expect(eventView(waiting(s, plain.id), d)?.npc).toBeNull();
  });

  it("changes nothing about the event: it happens and plays as before", () => {
    const s = { ...start(d), location: "inn", flags: ["fx_npc_on"] };
    expect(canHappen(s, d, withNpc, null)).toBe(true);
    const r = play(d, waiting(s, withNpc.id), { type: "choose", event: withNpc.id, choice: 0 });
    expect(r.state.relations[withNpc.npc as string]).toBe(5);
  });

  it("the validator rejects an unknown npc, naming the file, the event and the path", () => {
    const ev = exampleEvent();
    ev.npc = "n99_ghost";
    const p = validateData({ ...realData, "events/x.json": JSON.stringify([ev]) }).problems;
    expect(p).toEqual([{ file: "events/x.json", path: "[0].npc", entry: ev.id, message: 'character "n99_ghost" is not in npcs.json' }]);
    const fine = validateData({ ...realData, "events/x.json": JSON.stringify(fixture) });
    expect(fine.problems).toEqual([]);
  });
});
