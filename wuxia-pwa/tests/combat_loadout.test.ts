// P2-01 task 2: the loadout, the belt and the tester's skill action. Free,
// anywhere, outside a fight; logged and replayed like every action.
import { describe, expect, it } from "vitest";
import { canDo, loadoutView, replay, usedTester } from "../src/engine";
import { problemsWith } from "./fixtures_data";
import { data, start } from "./engine_helpers";
import { run } from "./engine_helpers";

describe("the loadout, the belt and learning skills", () => {
  it("a new game knows s_basic_strike only, set in the first slot, with an empty belt", () => {
    const s = start();
    expect(s.skills).toEqual(["s_basic_strike"]);
    expect(s.loadout).toEqual(["s_basic_strike", null, null, null]);
    expect(s.belt).toEqual([null, null, null, null]);
  });

  it("the tester teaches a skill (marking the game); it can then be set, and moves rather than repeats", () => {
    let s = run(start(), { type: "tester_learn_skill", skill: "s_iron_palm" });
    expect(s.skills).toEqual(["s_basic_strike", "s_iron_palm"]);
    expect(usedTester(s)).toBe(true);
    expect(canDo(s, data, { type: "tester_learn_skill", skill: "s_iron_palm" })).toMatchObject({ ok: false, reason: { code: "skill_already_learned" } });
    expect(canDo(s, data, { type: "tester_learn_skill", skill: "bite_double" })).toMatchObject({ ok: false, reason: { code: "unknown_skill" } });
    expect(canDo(s, data, { type: "set_skill", slot: 1, skill: "s_qi_needle" })).toMatchObject({ ok: false, reason: { code: "skill_not_learned" } });
    s = run(s, { type: "set_skill", slot: 2, skill: "s_iron_palm" }, { type: "set_skill", slot: 0, skill: "s_iron_palm" });
    expect(s.loadout).toEqual(["s_iron_palm", null, null, null]);
    s = run(s, { type: "set_skill", slot: 3, skill: "s_basic_strike" }, { type: "set_skill", slot: 0, skill: null });
    expect(s.loadout).toEqual([null, null, null, "s_basic_strike"]);
    expect(s.slot).toBe(0);
    expect(loadoutView(s, data).learned.map((l) => [l.skill.id, l.slot])).toEqual([["s_basic_strike", 3], ["s_iron_palm", null]]);
    expect(replay(data, s.origin, s.log)).toEqual({ ok: true, state: s });
  });

  it("only healing, qi and cure pills that are carried go on the belt", () => {
    const s = run(start(), { type: "tester_give_item", item: "pill_heal", qty: 2 }, { type: "tester_give_item", item: "pill_boost", qty: 1 });
    expect(canDo(s, data, { type: "set_belt", slot: 0, item: "pill_boost" })).toMatchObject({ ok: false, reason: { code: "not_belt_item" } });
    expect(canDo(s, data, { type: "set_belt", slot: 0, item: "pill_qi" })).toMatchObject({ ok: false, reason: { code: "not_enough_items" } });
    const b = run(s, { type: "set_belt", slot: 1, item: "pill_heal" });
    expect(b.belt).toEqual([null, "pill_heal", null, null]);
    expect(loadoutView(b, data).belt[1]).toMatchObject({ qty: 2, stolen: false });
    expect(loadoutView(b, data).beltable.map((x) => x.item.id)).toEqual(["pill_heal"]);
  });
});

describe("validator: P2-01 references", () => {
  it("an opener or a weight that is not one of the monster's skills, and a pack item that does not exist", () => {
    const p = problemsWith("monsters.json", (d) => {
      d[20].behavior.opener = "gore";
      d[0].behavior = { weights: { attack: 1, gore: 2 }, pack: { count: 2, blockedByItem: "it_lantern" } };
    });
    expect(p.map((x) => x.path).sort()).toEqual(["[0].behavior.pack.blockedByItem", "[0].behavior.weights.gore", "[20].behavior.opener"]);
  });

  it("a monster without qiReward, and a monster skill without its combat fields", () => {
    expect(problemsWith("monsters.json", (d) => { delete d[0].qiReward; }).map((x) => x.path)).toEqual(["[0].qiReward"]);
    expect(problemsWith("skills.json", (d) => { delete d[11].effects; }).map((x) => x.path)).toEqual(["[11].effects"]);
  });
});
