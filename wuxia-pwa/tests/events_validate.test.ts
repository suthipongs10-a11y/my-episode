// P3-01 criterion 13: the data validator refuses each kind of broken event
// file, naming the file, the event id and the place in it. One break at a time,
// on a copy of the T04 example from tests/fixtures/events/.
import { describe, expect, it } from "vitest";
import { realData, validateData } from "./fixtures_data";
import { fixtureText } from "./events_helpers";

type Json = any;
const t04 = (): Json => structuredClone(JSON.parse(fixtureText)[0]);
const all = (): Json[] => structuredClone(JSON.parse(fixtureText));

const problems = (events: Json[], more: Record<string, string> = {}) =>
  validateData({ ...realData, "events/test.json": JSON.stringify(events), ...more }).problems;

function only(events: Json[], more: Record<string, string> = {}) {
  const p = problems(events, more);
  expect(p, JSON.stringify(p, null, 2)).toHaveLength(1);
  return p[0]!;
}

describe("criterion 13: the validator on event files", () => {
  it("accepts the test events of tests/fixtures/events/ as they are", () => {
    expect(problems(all())).toEqual([]);
  });

  const cases: [string, (ev: Json) => void, string, string][] = [
    ["an item that does not exist", (ev) => { ev.choices[0].onSuccess.effects[0].give = "mat_none"; }, "[0].choices[0].onSuccess.effects[0].give", "items.json"],
    ["a cost item that does not exist", (ev) => { ev.choices[1] = { label: "จ่าย", cost: { items: [{ item: "mat_none", qty: 1 }] }, result: { text: "จ่ายแล้ว", effects: [] } }; }, "[0].choices[1].cost.items[0].item", "items.json"],
    ["a character that does not exist", (ev) => { ev.choices[2].onSuccess.effects[1].relation = "n99_ghost"; }, "[0].choices[2].onSuccess.effects[1].relation", "npcs.json"],
    ["a monster to fight that does not exist", (ev) => { ev.choices[0].onFail.effects[0].fight = "m99_none"; }, "[0].choices[0].onFail.effects[0].fight", "monsters.json"],
    ["knowledge of a monster that does not exist", (ev) => { ev.choices[1].result.effects.push({ knowledge: "m99_none", level: 1 }); }, "[0].choices[1].result.effects[3].knowledge", "monsters.json"],
    ["a status that does not exist", (ev) => { ev.choices[1].result.effects.push({ status: "st_none", days: 1 }); }, "[0].choices[1].result.effects[3].status", "statuses.json"],
    ["a goto to an event that does not exist", (ev) => { ev.choices[1].result.effects.push({ goto: "t04_none" }); }, "[0].choices[1].result.effects[3].goto", "any events"],
    ["a place that does not exist", (ev) => { ev.when.location = "mountain"; delete ev.when.depth; }, "[0].when.location", "locations.json"],
    ["a depth the place does not have", (ev) => { ev.when.depth = 9; }, "[0].when.depth", "no depth 9"],
    ["a depth at a place without depths", (ev) => { ev.when.location = "inn"; }, "[0].when.depth", "has no depths"],
    ["a skill to unlock that does not exist", (ev) => { ev.choices[1].result.effects.push({ unlock: "skill", id: "s_none" }); }, "[0].choices[1].result.effects[3].id", "skills.json"],
    ["a monster skill to unlock", (ev) => { ev.choices[1].result.effects.push({ unlock: "skill", id: "bite_double" }); }, "[0].choices[1].result.effects[3].id", "owner player"],
    ["a recipe to unlock that does not exist", (ev) => { ev.choices[1].result.effects.push({ unlock: "recipe", id: "pill_none" }); }, "[0].choices[1].result.effects[3].id", "recipes.json"],
    ["a place to unlock that does not exist", (ev) => { ev.choices[1].result.effects.push({ unlock: "location", id: "mountain" }); }, "[0].choices[1].result.effects[3].id", "locations.json"],
    ["a pet to unlock that does not exist", (ev) => { ev.choices[1].result.effects.push({ unlock: "pet", id: "pet_dragon" }); }, "[0].choices[1].result.effects[3].id", "pets.json"],
    ["a goto to its own event", (ev) => { ev.choices[1].result.effects.push({ goto: ev.id }); }, "[0].choices[1].result.effects[3].goto", "its own event"],
    ["priority that is not true or false", (ev) => { ev.priority = 1; }, "[0].priority", ""],
  ];

  it.each(cases)("%s", (_name, edit, path, words) => {
    const ev = t04();
    edit(ev);
    const p = only([ev]);
    expect(p).toMatchObject({ file: "events/test.json", path, entry: "fx_t04_spirit_grass_cliff" });
    expect(p.message).toContain(words);
  });

  it("a goto loop, reported once at the goto that closes it", () => {
    const [, a, b] = all();
    b.choices[0].result.effects = [{ goto: "fx_every_effect" }];
    const p = only([a, b]);
    expect(p).toMatchObject({ file: "events/test.json", path: "[1].choices[0].result.effects[0].goto", entry: "fx_after_chest" });
    expect(p.message).toBe("goto loop: fx_every_effect -> fx_after_chest -> fx_every_effect");
  });

  it("a longer goto loop across two files", () => {
    const [, a, b] = all();
    const c = structuredClone(b);
    c.id = "fx_third";
    b.choices[0].result.effects = [{ goto: "fx_third" }];
    c.choices[0].result.effects = [{ goto: "fx_every_effect" }];
    const p = only([a, b], { "events/more.json": JSON.stringify([c]) });
    // Files are read in name order, so the walk starts at more.json's event.
    expect(p.message).toBe("goto loop: fx_third -> fx_every_effect -> fx_after_chest -> fx_third");
    expect(p).toMatchObject({ file: "events/test.json", entry: "fx_after_chest", path: "[1].choices[0].result.effects[0].goto" });
  });

  it("an event id used again in another file", () => {
    const p = only([t04()], { "events/more.json": JSON.stringify([t04()]) });
    expect(p).toMatchObject({ file: "events/test.json", path: "[0].id" });
    expect(p.message).toContain("duplicate event id");
  });

  it("statuses.json: a status without a mechanical effect is refused", () => {
    const statuses = JSON.parse(realData["statuses.json"] ?? "[]");
    statuses[0].effects = {};
    const p = validateData({ ...realData, "statuses.json": JSON.stringify(statuses) }).problems;
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ file: "statuses.json", path: "[0].effects", entry: "qi_turmoil" });
  });
});
