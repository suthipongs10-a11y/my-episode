// The event schema (src/schema/event.ts) on its own, without the other files.
// Events are written in Phase 3 by a smaller model; these cases are the
// mistakes the schema must refuse.
import { describe, expect, it } from "vitest";
import { EFFECT_TYPES, eventEffectSchema, eventSchema, type GameEvent } from "../src/schema";
import { exampleEvent, type Json } from "./fixtures_data";

const issues = (value: unknown) => {
  const r = eventSchema.safeParse(value);
  return r.success ? [] : r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
};
const edited = (edit: (e: Json) => void): Json => {
  const e = exampleEvent();
  edit(e);
  return e;
};

describe("event schema (acceptance 3)", () => {
  it("accepts the work-order example and fills in defaults", () => {
    const r = eventSchema.safeParse(exampleEvent());
    expect(r.success, JSON.stringify(issues(exampleEvent()))).toBe(true);
    const ev = r.data as GameEvent;
    expect(ev.repeatable).toBe(false);
    expect(ev.choices).toHaveLength(2);
  });

  it("rejects an effect with two type keys", () => {
    const found = issues(edited((e) => { e.choices[1].result.effects[1] = { virtue: -5, fame: 3 }; }));
    expect(found).toEqual([
      { path: "choices.1.result.effects.1", message: "effect has 2 type keys (virtue, fame); exactly one is allowed" },
    ]);
  });

  it("rejects an effect type that is not one of the 17", () => {
    const found = issues(edited((e) => { e.choices[1].result.effects[0] = { heal: 50 }; }));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ path: "choices.1.result.effects.0" });
    expect(found[0]?.message).toContain("no known type key");
  });

  it("rejects a choice with both check and result", () => {
    const found = issues(edited((e) => { e.choices[0].result = { text: "ทดสอบ", effects: [] }; }));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ path: "choices.0" });
    expect(found[0]?.message).toContain("cannot also have result");
  });

  it("rejects an event with a single choice, and one with five", () => {
    expect(issues(edited((e) => { e.choices.pop(); }))[0]?.path).toBe("choices");
    expect(issues(edited((e) => { e.choices.push(e.choices[1], e.choices[1], e.choices[1]); }))[0]?.path).toBe("choices");
  });

  it("rejects a template outside T01 to T13", () => {
    expect(issues(edited((e) => { e.template = "T14"; }))).toMatchObject([{ path: "template" }]);
    expect(issues(edited((e) => { e.template = "T4"; }))).toMatchObject([{ path: "template" }]);
  });
});

describe("event schema: the rest of the shape", () => {
  it("has exactly 18 effect types (P3-08 added hp and time, P4-03 petBond), each accepted in its documented shape", () => {
    const shapes = [
      { give: "mat_spirit_herb", qty: 2 },
      { virtue: -5 },
      { setFlag: "rival_remembers_you" },
      { fight: "m05_wolf_silverfur", count: 2 },
      { take: "mat_spirit_herb", qty: 1 },
      { coins: -50 },
      { qi: 120 },
      { stat: "mind", delta: 1 },
      { fame: 10 },
      { relation: "n03_old_apothecary", delta: 1 },
      { clearFlag: "rival_remembers_you" },
      { unlock: "skill", id: "s_iron_palm" },
      { knowledge: "m05_wolf_silverfur", level: 2 },
      { status: "qi_turmoil", days: 1 },
      { goto: "t04_spirit_grass_cliff" },
      { hp: -10 },
      { time: 2 },
      { petBond: -3 },
    ];
    expect(EFFECT_TYPES).toHaveLength(18);
    for (const s of shapes) expect(eventEffectSchema.safeParse(s).success, JSON.stringify(s)).toBe(true);
    expect(new Set(shapes.map((s) => Object.keys(s)[0]))).toEqual(new Set(EFFECT_TYPES));
  });

  it("checks the fields of each effect", () => {
    expect(eventEffectSchema.safeParse({ give: "mat_spirit_herb" }).success).toBe(false);
    expect(eventEffectSchema.safeParse({ give: "mat_spirit_herb", qty: 0 }).success).toBe(false);
    expect(eventEffectSchema.safeParse({ virtue: 0 }).success).toBe(false);
    expect(eventEffectSchema.safeParse({ stat: "fame", delta: 1 }).success).toBe(false);
    expect(eventEffectSchema.safeParse({ unlock: "monster", id: "m01_rat_ironfang" }).success).toBe(false);
    expect(eventEffectSchema.safeParse({ knowledge: "m01_rat_ironfang", level: 4 }).success).toBe(false);
    expect(eventEffectSchema.safeParse({ give: "mat_spirit_herb", qty: 1, note: "x" }).success).toBe(false);
  });

  it("accepts a cost choice and refuses an empty cost or a cost with a check", () => {
    const costChoice = {
      label: "ยื่นเงินให้โจร",
      cost: { coins: 30, items: [{ item: "mat_spirit_herb", qty: 1 }] },
      result: { text: "ทดสอบ" },
    };
    const ok = eventSchema.safeParse(edited((e) => { e.choices.push(costChoice); }));
    expect(ok.success).toBe(true);
    expect((ok.data as GameEvent).choices[2]).toEqual({ ...costChoice, result: { text: "ทดสอบ", effects: [] } });
    expect(issues(edited((e) => { e.choices.push({ ...costChoice, cost: {} }); }))).toMatchObject([{ path: "choices.2.cost" }]);
    expect(issues(edited((e) => { e.choices.push({ ...costChoice, check: { stat: "wit", dc: 5 } }); }))[0]?.message)
      .toContain("cannot also have cost");
  });

  it("accepts a fame check and refuses a check on a stat that does not exist", () => {
    expect(issues(edited((e) => { e.choices[0].check.stat = "fame"; }))).toEqual([]);
    expect(issues(edited((e) => { e.choices[0].check.stat = "strength"; }))).toMatchObject([{ path: "choices.0.check.stat" }]);
  });

  it("keeps fight and goto at the end of an effect list", () => {
    expect(issues(edited((e) => { e.choices[0].onFail.effects.push({ virtue: -1 }); })))
      .toMatchObject([{ path: "choices.0.onFail.effects" }]);
    expect(issues(edited((e) => { e.choices[0].onFail.effects.push({ fight: "m01_rat_ironfang", count: 1 }); }))).toEqual([]);
    expect(issues(edited((e) => { e.choices[0].onFail.effects.push({ goto: "t04_other" }); })))
      .toMatchObject([{ path: "choices.0.onFail.effects" }]);
  });

  it("accepts repeatable, and refuses unknown keys, bad slots and Thai-less text", () => {
    expect(eventSchema.safeParse({ ...exampleEvent(), repeatable: true }).data?.repeatable).toBe(true);
    expect(issues({ ...exampleEvent(), repeat: true })).toMatchObject([{ path: "" }]);
    expect(issues(edited((e) => { e.when.slots = ["any", "dawn"]; }))).toMatchObject([{ path: "when.slots" }]);
    expect(issues(edited((e) => { e.when.weight = 0; }))).toMatchObject([{ path: "when.weight" }]);
    expect(issues(edited((e) => { e.choices[1].label = "Wait"; }))).toMatchObject([{ path: "choices.1.label" }]);
    expect(issues(edited((e) => { e.art = "icon/mat_spirit_herb.webp"; }))).toMatchObject([{ path: "art" }]);
  });
});
