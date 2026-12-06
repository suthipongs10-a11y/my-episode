// The data validator (src/schema/validate.ts), tested on an in-memory copy of
// the real data: break one thing, expect one problem naming the right file and
// JSON path.
import { describe, expect, it } from "vitest";
import { exampleEvent, problemsWith, realData, validateData } from "./fixtures_data";

const only = (problems: { file: string; path: string; message: string }[]) => {
  expect(problems, JSON.stringify(problems, null, 2)).toHaveLength(1);
  return problems[0]!;
};

describe("validateData on the real data", () => {
  it("passes, with an entry count for every required data file", () => {
    const report = validateData(realData);
    expect(report.problems).toEqual([]);
    // The image count is not pinned: it changes every time an art pack is
    // imported, and a test that fails on new art teaches people to ignore it.
    expect(Object.fromEntries(report.files.map((f) => [f.file, f.entries]))).toEqual({
      "art-manifest.json": expect.any(Number),
      "items.json": 115, // P4-01: 14 pieces of gear and two foundation pill grades; P4-02: four skill manuals; ON-03: 45 sect pieces; ON-08: 8 materials, 5 eggs; ON-07b: the relic fragment
      "locations.json": 8,
      "monsters.json": 60, // P4-02: the training dummy and the new disciple; ON-08: 36 regional beasts
      "npcs.json": 8,
      "pets.json": 10, // ON-08: seven new pets
      "realms.json": 7,
      "recipes.json": 8,
      "skills.json": 118, // ON-03: two skills for each of the 15 sects; ON-08: 41 skills of the regional beasts
      "statuses.json": 1,
      "relics.json": 28, // ON-07a
      // ON-02: the empire, five cities, fifteen sects
      "world/cities.json": 5,
      "world/empire.json": 1,
      "world/sects.json": 15,
      "world/wordfilter.json": 24, // ON-04: the words the chat refuses (Thai and Latin)
      // F02: the text pools (the place intros count every line of the four cities that have them)
      "pools/announce.json": 52, // ON-04: four lines for a rare beast hatching; ON-07c: one for a high auction sale; ON-07b: three for a relic born
      "pools/challenge.json": 52,
      "pools/names_f.json": 120,
      "pools/place_intros.json": 32,
    });
  });
});

describe("validateData: one thing broken at a time (acceptance 2)", () => {
  it("an unknown key in an entry", () => {
    const p = only(problemsWith("monsters.json", (d) => { d[0].colour = "grey"; }));
    expect(p).toMatchObject({ file: "monsters.json", path: "[0]", entry: "m01_rat_ironfang" });
    expect(p.message).toContain("colour");
  });

  it("an element outside the set", () => {
    const p = only(problemsWith("monsters.json", (d) => { d[2].element = "lava"; }));
    expect(p).toMatchObject({ file: "monsters.json", path: "[2].element", entry: "m03_boar_stonehide" });
  });

  it("a drops[].item that is not in items.json", () => {
    const p = only(problemsWith("monsters.json", (d) => { d[8].drops[1].item = "mat_dragon_scale"; }));
    expect(p).toMatchObject({ file: "monsters.json", path: "[8].drops[1].item", entry: "m09_tiger_flamestripe" });
    expect(p.message).toContain("mat_dragon_scale");
  });

  it("a monster skill that is not in skills.json", () => {
    const p = only(problemsWith("monsters.json", (d) => { d[0].skills[0] = "bite_triple"; }));
    expect(p).toMatchObject({ file: "monsters.json", path: "[0].skills[0]" });
    expect(p.message).toContain("bite_triple");
  });

  it("a player skill given to a monster", () => {
    const p = only(problemsWith("monsters.json", (d) => { d[0].skills[0] = "s_iron_palm"; }));
    expect(p).toMatchObject({ path: "[0].skills[0]" });
    expect(p.message).toContain("player skill");
  });

  it("a duplicate id in one file", () => {
    const p = only(problemsWith("items.json", (d) => { d.push(structuredClone(d[4])); }));
    expect(p).toMatchObject({ file: "items.json", path: "[115].id", entry: "a_leather_armor" }); // ON-07b: one more item
    expect(p.message).toContain("duplicate");
    expect(p.message).toContain("[4]");
  });

  it("an image folder outside the set", () => {
    const p = only(problemsWith("monsters.json", (d) => { d[0].art = "sprite/m01_rat_ironfang.webp"; }));
    expect(p).toMatchObject({ file: "monsters.json", path: "[0].art" });
    expect(p.message).toContain('"sprite"');
  });

  it("an image whose name does not start with the entry id", () => {
    const p = only(problemsWith("items.json", (d) => { d[0].art = "icon/w_iron_sword.webp"; }));
    expect(p).toMatchObject({ file: "items.json", path: "[0].art", entry: "w_wood_sword" });
    expect(p.message).toContain("w_wood_sword");
  });

  it("an image in a folder that is in the set but wrong for the kind", () => {
    const p = only(problemsWith("npcs.json", (d) => { d[0].art = "icon/n01_elder_chief.webp"; }));
    expect(p).toMatchObject({ file: "npcs.json", path: "[0].art" });
  });

  it("a name with no Thai letter", () => {
    const p = only(problemsWith("npcs.json", (d) => { d[0].name = "Village Elder"; }));
    expect(p).toMatchObject({ file: "npcs.json", path: "[0].name", entry: "n01_elder_chief" });
    expect(p.message).toContain("Thai");
  });

  it("a drop chance above 1", () => {
    const p = only(problemsWith("monsters.json", (d) => { d[0].drops[0].chance = 1.5; }));
    expect(p).toMatchObject({ file: "monsters.json", path: "[0].drops[0].chance" });
  });

  it("a depth the location does not have", () => {
    const p = only(problemsWith("monsters.json", (d) => { d[0].habitats[0].depth = 4; }));
    expect(p).toMatchObject({ file: "monsters.json", path: "[0].habitats[0].depth" });
    expect(p.message).toContain("1, 2, 3");
  });

  it("a depth on a location that has no depths", () => {
    const p = only(problemsWith("monsters.json", (d) => { d[20].habitats[0].depth = 1; }));
    expect(p).toMatchObject({ path: "[20].habitats[0].depth", entry: "h03_senior_arrogant" });
  });
});

describe("validateData: other references", () => {
  it("a recipe whose product is not a pill, or whose id differs from it", () => {
    expect(only(problemsWith("recipes.json", (d) => { d[0].product = "mat_iron_fang"; d[0].id = "mat_iron_fang"; })))
      .toMatchObject({ file: "recipes.json", path: "[0].product" });
    expect(only(problemsWith("recipes.json", (d) => { d[0].id = "pill_heal_2"; })).message).toContain("id");
  });

  it("an anyOf ingredient that is not in items.json", () => {
    const p = only(problemsWith("recipes.json", (d) => { d[7].ingredients[1].anyOf[1] = "mat_moon_dew"; }));
    expect(p).toMatchObject({ path: "[7].ingredients[1].anyOf[1]" });
  });

  it("hasItem in a condition that is not in items.json", () => {
    expect(only(problemsWith("realms.json", (d) => { d[3].requires.hasItem = "it_lost_scroll"; })))
      .toMatchObject({ file: "realms.json", path: "[3].requires.hasItem", entry: "order 4" });
    expect(only(problemsWith("locations.json", (d) => { d[7].unlock.hasItem = "it_gate_key"; })))
      .toMatchObject({ file: "locations.json", path: "[7].unlock.hasItem" });
  });

  it("a character at a location that does not exist", () => {
    expect(only(problemsWith("npcs.json", (d) => { d[0].location = "village"; })))
      .toMatchObject({ file: "npcs.json", path: "[0].location" });
  });

  it("a realm out of order", () => {
    expect(only(problemsWith("realms.json", (d) => { d[1].order = 3; })))
      .toMatchObject({ file: "realms.json", path: "[1].order" });
  });

  it("a monster skill entry with an unknown key", () => {
    // P2-01 gave monster skills their combat fields (mult is one now), so the unknown key is another.
    const p = only(problemsWith("skills.json", (d) => { d[11].colour = "red"; }));
    expect(p).toMatchObject({ file: "skills.json", path: "[11]", entry: "bite_double" });
  });

  it("does not report a broken entry's id as missing everywhere else", () => {
    // mat_iron_fang is broken, but it is still there: recipes and drops that use it are fine.
    const p = only(problemsWith("items.json", (d) => { d[16].name = ""; }));
    expect(p).toMatchObject({ file: "items.json", path: "[16].name" });
  });
});

describe("validateData: the set of files", () => {
  it("a .json file without a schema is an error", () => {
    const report = validateData({ ...realData, "stray.json": "[]" });
    expect(report.ok).toBe(false);
    expect(only(report.problems)).toMatchObject({ file: "stray.json", path: "" });
  });

  it("a missing data file is an error", () => {
    const copy = { ...realData };
    delete copy["pets.json"];
    expect(only(validateData(copy).problems)).toMatchObject({ file: "pets.json", message: "required data file is missing" });
  });

  it("a file that is not JSON, or not an array", () => {
    expect(only(validateData({ ...realData, "npcs.json": "[{" }).problems).message).toContain("not valid JSON");
    expect(only(validateData({ ...realData, "npcs.json": "{}" }).problems).message).toContain("array");
  });

  it("reports every problem in one run, not only the first", () => {
    const problems = problemsWith("monsters.json", (d) => {
      d[0].element = "lava";
      d[5].drops[0].chance = 2;
      d[21].skills.push("nope");
    });
    expect(problems.map((p) => p.path)).toEqual(["[0].element", "[5].drops[0].chance", "[21].skills[2]"]);
  });

  it("passes with no event files, and with an empty one", () => {
    expect(validateData(realData).files.some((f) => f.file.startsWith("events/"))).toBe(false);
    expect(validateData({ ...realData, "events/empty.json": "[]" }).ok).toBe(true);
  });
});

describe("validateData: event references (acceptance 4)", () => {
  const withEvents = (events: object[], more: Record<string, string> = {}) =>
    validateData({ ...realData, "events/test.json": JSON.stringify(events), ...more });

  it("accepts the work-order example, whose references all exist", () => {
    expect(withEvents([exampleEvent()]).problems).toEqual([]);
  });

  it("catches a give of an item that does not exist", () => {
    const ev = exampleEvent();
    ev.choices[0].onSuccess.effects[0].give = "mat_ten_year_herb";
    expect(only(withEvents([ev]).problems)).toMatchObject({
      file: "events/test.json",
      path: "[0].choices[0].onSuccess.effects[0].give",
      entry: "t04_spirit_grass_cliff",
    });
  });

  it("catches a goto to an event that does not exist, and accepts one that does", () => {
    const ev = exampleEvent();
    ev.choices[1].result.effects.push({ goto: "t04_aftermath" });
    expect(only(withEvents([ev]).problems)).toMatchObject({
      path: "[0].choices[1].result.effects[3].goto",
    });
    const next = { ...exampleEvent(), id: "t04_aftermath" };
    expect(withEvents([ev], { "events/more.json": JSON.stringify([next]) }).problems).toEqual([]);
  });

  it("catches a goto to itself", () => {
    const ev = exampleEvent();
    ev.choices[1].result.effects.push({ goto: ev.id });
    expect(only(withEvents([ev]).problems).message).toContain("its own event");
  });

  it("checks fight, knowledge, relation, take, unlock, cost items and the when clause", () => {
    const ev = exampleEvent();
    ev.when.depth = 5;
    ev.choices[0].onFail.effects = [{ knowledge: "m99_dragon", level: 1 }, { fight: "m98_ghost", count: 1 }];
    ev.choices[1] = {
      label: "จ่ายค่าผ่านทาง",
      cost: { coins: 20, items: [{ item: "mat_nothing", qty: 1 }] },
      result: {
        text: "ทดสอบ",
        effects: [
          { take: "it_nothing", qty: 1 },
          { relation: "n06_missing", delta: 1 },
          { unlock: "skill", id: "bite_double" },
          { unlock: "pet", id: "pet_wolf" },
        ],
      },
    };
    expect(withEvents([ev]).problems.map((p) => p.path)).toEqual([
      "[0].when.depth",
      "[0].choices[0].onFail.effects[0].knowledge",
      "[0].choices[0].onFail.effects[1].fight",
      "[0].choices[1].cost.items[0].item",
      "[0].choices[1].result.effects[0].take",
      "[0].choices[1].result.effects[1].relation",
      "[0].choices[1].result.effects[2].id",
    ]);
  });

  it("catches an event id used in two files", () => {
    const report = withEvents([exampleEvent()], { "events/more.json": JSON.stringify([exampleEvent()]) });
    expect(only(report.problems)).toMatchObject({ file: "events/test.json", path: "[0].id" });
  });
});
