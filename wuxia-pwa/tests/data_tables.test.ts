import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Pins the facts copied out of the GDD tables: how many rows, which ids, and
// the column totals. A mistyped number or id fails here, by name, before
// anything is built on top of it. Shape is checked by the Zod schemas (P0-04).
//
// These are the GDD v1 starting values. When a later work order changes one on
// purpose (balance tuning in P2-05, economy in P4-04), it updates the GDD table
// and the total here in the same commit. Never edit a total to make a failing
// run pass.

type Row = Record<string, any>;

const load = (name: string): Row[] =>
  JSON.parse(readFileSync(new URL(`../src/data/${name}.json`, import.meta.url), "utf8")) as Row[];
const ids = (rows: Row[]): string[] => rows.map((r) => r.id as string);
const sum = (rows: Row[], pick: (r: Row) => number): number =>
  Math.round(rows.reduce((total, r) => total + pick(r), 0) * 100) / 100;
const count = (rows: Row[], key: string): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const r of rows) out[r[key] as string] = (out[r[key] as string] ?? 0) + 1;
  return out;
};

const realms = load("realms");
const locations = load("locations");
const allMonsters = load("monsters");
// ON-08: the regional beasts of the four other cities, their skills, materials,
// eggs and the seven new pets are pinned by their own describe below; the GDD
// tables keep their own rows (the home forest's roster only gained its city).
const ON08_CITIES = ["c_iron_cliff", "c_amber_sand", "c_emerald_marsh", "c_dragon_heart"];
const regional = (m: Row) => (m.habitats as Row[]).some((h) => ON08_CITIES.includes(h.city as string));
const monsters = allMonsters.filter((m) => !regional(m));
const regionalMonsters = allMonsters.filter(regional);
const ON08_ITEMS = new Set([
  "mat_frost_fur", "mat_ore_heart", "mat_amber_sting", "mat_sun_shell",
  "mat_marsh_gland", "mat_glass_wing", "mat_old_bronze", "mat_night_feather",
  "egg_forest", "egg_cliff", "egg_sand", "egg_marsh", "egg_cloud",
]);
const ON08_PETS = ["pet_tiger", "pet_ram", "pet_snow_leopard", "pet_sand_fox", "pet_scorpion", "pet_marsh_toad", "pet_cloud_crane"];
/** A monster's drops as the GDD listed them: without the eggs ON-08 added to the home elites. */
const gddDrops = (m: Row) => (m.drops as Row[]).filter((d) => !ON08_ITEMS.has(d.item as string));
// ON-03: each sect's own skills and gear (world/sects.json `signature`) are
// pinned by their own describe below; the GDD tables above them are unchanged.
const sects = load("world/sects");
const SIGNATURE = new Set(
  sects.flatMap((x) => [x.signature.attack, x.signature.guard, x.signature.weapon, x.signature.robe, x.signature.token] as string[]),
);
const allSkills = load("skills");
const allItems = load("items");
const ON08_SKILLS = new Set(
  regionalMonsters.flatMap((m) => m.skills as string[]).filter((id) => !allMonsters.some((m) => !regional(m) && (m.skills as string[]).includes(id))),
);
const skills = allSkills.filter((s) => !SIGNATURE.has(s.id) && !ON08_SKILLS.has(s.id));
const items = allItems.filter((i) => !SIGNATURE.has(i.id) && !ON08_ITEMS.has(i.id));
const gameItems = allItems.filter((i) => !SIGNATURE.has(i.id));
const sectSkills = allSkills.filter((s) => SIGNATURE.has(s.id));
const sectItems = allItems.filter((i) => SIGNATURE.has(i.id));
const recipes = load("recipes");
const npcs = load("npcs");
const allPets = load("pets");
const pets = allPets.filter((p) => !ON08_PETS.includes(p.id));

const playerSkills = skills.filter((s) => s.owner === "player");
const monsterSkills = skills.filter((s) => s.owner === "monster");
const location = (id: string): Row => locations.find((l) => l.id === id) ?? {};

describe("realms.json", () => {
  it("has the 7 realms of chapter 1 in order", () => {
    expect(realms.map((r) => r.order)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  it("matches the GDD column totals", () => {
    expect(sum(realms, (r) => r.hp)).toBe(1950);
    expect(sum(realms, (r) => r.atk)).toBe(195);
    expect(sum(realms, (r) => r.def)).toBe(106);
    expect(sum(realms, (r) => r.qiRequired)).toBe(5750);
  });
  it("marks the two major breakthroughs and the three foundation qualities", () => {
    expect(realms.filter((r) => r.major).map((r) => r.order)).toEqual([4, 7]);
    expect(ids(realms[6]?.qualities ?? [])).toEqual(["common", "strong", "perfect"]);
  });
});

describe("locations.json", () => {
  it("has the 8 locations", () => {
    expect(ids(locations)).toEqual([
      "village_square", "home", "inn", "market", "apothecary", "sect_yard", "forest", "tomb",
    ]);
  });
  it("carries the house, forest and tomb sub-tables", () => {
    const levels: Row[] = location("home").levels ?? [];
    expect(levels.map((l) => l.price)).toEqual([0, 400, 1500]);
    expect(levels.map((l) => l.qiPerSlot)).toEqual([15, 25, 35]);
    expect(levels.map((l) => l.storage)).toEqual([20, 40, 80]);
    expect(levels.map((l) => l.herbPlots)).toEqual([0, 2, 4]);
    expect((location("forest").depths ?? []).map((d: Row) => d.depth)).toEqual([1, 2, 3]);
    expect((location("tomb").depths ?? []).map((d: Row) => d.depth)).toEqual([1, 2, 3]);
  });
});

describe("monsters.json", () => {
  it("has the 24 opponents", () => {
    // P4-02: the training dummy and the new disciple of the sect
    expect(ids(monsters)).toEqual([
      "m01_rat_ironfang", "m02_snake_mistgreen", "m03_boar_stonehide", "m04_crow_shadow",
      "m05_wolf_silverfur", "m06_ape_cliff", "m07_spider_mistweb", "m08_deer_jadehorn",
      "m09_tiger_flamestripe", "m10_centipede_blackarmor", "m11_bat_bloodwing", "m12_wraith_mist",
      "e01_alpha_silverwolf", "e02_queen_mistspider", "e03_elder_flametiger", "e04_centipede_thousand",
      "k01_ape_whitemist", "b01_guardian_stone",
      "h01_bandit_forest", "h02_rival_disciple", "h03_senior_arrogant", "h04_tomb_raider",
      "h05_training_dummy", "h06_new_disciple",
    ]);
  });
  it("matches the GDD column totals", () => {
    // hp and atk as tuned in P2-05 (GDD 7 table updated with them); def and spd untouched
    // P4-02: + the dummy (hp 200 as tuned, atk 8, def 12, spd 1) and the new disciple (260, 24, 12, 13)
    expect(sum(monsters, (m) => m.stats.hp)).toBe(8580);
    expect(sum(monsters, (m) => m.stats.atk)).toBe(732);
    expect(sum(monsters, (m) => m.stats.def)).toBe(304);
    expect(sum(monsters, (m) => m.stats.spd)).toBe(281);
  });
  it("matches the qiReward column of P2-01", () => {
    expect(sum(monsters, (m) => m.qiReward)).toBe(429); // P4-02: the new disciple gives 12, the dummy 0
  });
  it("matches the tier and element counts", () => {
    // P4-02: two more normal, scripted opponents, one of no element and one of water
    expect(count(monsters, "tier")).toEqual({ normal: 16, elite: 6, king: 1, boss: 1 });
    expect(count(monsters, "element")).toEqual({ earth: 6, metal: 4, water: 5, fire: 4, wood: 3, none: 2 });
    expect(count(monsters, "spawn")).toEqual({ wild: 16, scripted: 8 });
  });
  it("has 9 ultimates, two of them on the boss", () => {
    expect(monsters.flatMap((m) => ids(m.ultimates))).toEqual([
      "howl_pack", "web_nest_deadly", "flame_roar", "thousand_leg_storm", "mist_shroud",
      "seal_stone_collapse", "final_command", "hundred_shadow_sword", "iron_net",
    ]);
    expect(sum(monsters.flatMap((m) => m.ultimates as Row[]), (u) => u.mult ?? 0)).toBe(16.2);
    expect(sum(monsters.flatMap((m) => m.ultimates as Row[]), (u) => u.hits)).toBe(14);
  });
  it("keeps drop quantities and chances as the work order lists them", () => {
    const drops = monsters.flatMap(gddDrops);
    expect(drops).toHaveLength(26);
    expect(sum(drops, (d) => d.qty)).toBe(31);
    expect(sum(drops, (d) => d.chance)).toBe(17.05);
    const coins = monsters.filter((m) => m.coins).map((m) => [m.id, m.coins.min, m.coins.max]);
    expect(coins).toEqual([
      ["h01_bandit_forest", 10, 25], ["h02_rival_disciple", 30, 60], ["h04_tomb_raider", 80, 150],
    ]);
  });
});

describe("skills.json", () => {
  it("has the 11 player skills", () => {
    expect(ids(playerSkills)).toEqual([
      "s_basic_strike", "s_iron_palm", "s_vine_whip", "s_flame_fist", "s_rock_fall", "s_stone_skin",
      "s_flow_step", "s_lion_roar", "s_qi_needle", "s_tree_breath", "s_blazing_sun",
    ]);
    expect(sum(playerSkills, (s) => s.qiCost)).toBe(115);
    expect(sum(playerSkills, (s) => s.mult ?? 0)).toBe(11.9);
    expect(playerSkills.filter((s) => s.interrupt).map((s) => s.id)).toEqual(["s_lion_roar", "s_qi_needle"]);
  });
  it("has the 36 monster skills", () => {
    expect(ids(monsterSkills).sort()).toEqual([
      "bite_double", "bite_drain", "bite_tear", "bite_venom", "blinding_powder", "charge_ram",
      "chill_touch", "claw_flame", "coil_bind", "curl_armor", "flame_punch", "flee", "flying_dagger",
      "golden_body", "gore", "ground_stomp", "howl_rally", "iron_palm_strike", "lay_eggs", "leap_evade",
      "mimic_skill", "mist_form", "mist_palm", "peck_eyes", "roar_intimidate", "saber_slash",
      "smoke_bomb", "snatch_item", "sonic_wave", "spit_web", "stone_smash", "stone_wall",
      "strike_venom", "tail_lash", "take_pill", "throw_rock",
    ]);
  });
});

describe("ON-03: the sects' own skills and gear", () => {
  it("15 sects, each with two skills and three pieces; none on sale for coins", () => {
    expect(sects).toHaveLength(15);
    expect(SIGNATURE.size).toBe(75);
    expect(sectSkills).toHaveLength(30);
    expect(sectSkills.every((s) => s.owner === "player")).toBe(true);
    expect(count(sectItems, "kind")).toEqual({ weapon: 15, armor: 15, token: 15 });
    expect(sum(sectItems, (i) => i.price ?? 0)).toBe(0);
    expect(sum(sectSkills, (s) => s.qiCost)).toBe(328);
  });
});

describe("items.json and recipes.json", () => {
  it("has 57 items in 6 kinds", () => {
    // P4-01: 14 pieces of gear (5 weapons, 3 armours, 6 accessories) and the mid and high foundation pills
    // P4-02: four skill manuals (misc) sold at the market
    // ON-07b: the relic fragment (a material with no price)
    expect(count(items, "kind")).toEqual({ weapon: 8, armor: 6, accessory: 8, pill: 11, material: 13, misc: 11 });
    expect(new Set(ids(items)).size).toBe(57); // after the first play test: the calm-mind pill; ON-07b: the relic fragment
    // P4-01: prices of every material, pill, the spirit stone, pet food, the hawk eye ring and the spirit gourd
    expect(sum(items, (i) => i.price ?? 0)).toBe(8900); // P4-02: three manuals at 250, the lion's roar at 300
  });
  it("has the 8 recipes", () => {
    expect(ids(recipes)).toEqual([
      "pill_heal", "pill_qi", "pill_antidote", "powder_repel",
      "pill_boost", "pill_body", "pill_breakthrough", "pill_foundation",
    ]);
    expect(sum(recipes, (r) => r.minSkill)).toBe(17);
    expect(sum(recipes.flatMap((r) => r.ingredients as Row[]), (i) => i.qty)).toBe(18);
  });
});

describe("npcs.json and pets.json", () => {
  it("has the 8 characters and 3 pets", () => {
    expect(ids(npcs)).toEqual([
      "n01_elder_chief", "n02_innkeeper", "n03_old_apothecary", "n04_peddler",
      "n05_branch_master", "n07_friend_disciple", "n09_mysterious_lady", "n10_beast_kid",
    ]);
    expect(ids(pets)).toEqual(["pet_wolf", "pet_turtle", "pet_bird"]);
    // P4-03: every-n-rounds is per bond level now. P4-06 re-tuned level 1 to wolf 5, turtle 6, bird 6
    // (the GDD's 3/4/3 no longer holds; the data is the source of truth)
    expect(pets.map((p) => p.ability.levels[0]?.everyTurns)).toEqual([5, 6, 6]);
  });
});

describe("references between files", () => {
  const itemIds = new Set(ids(gameItems));
  const monsterSkillIds = new Set(ids(allSkills.filter((s) => s.owner === "monster")));
  it("every monster skill id exists in skills.json", () => {
    const missing = allMonsters.flatMap((m) => (m.skills as string[]).filter((s) => !monsterSkillIds.has(s)));
    expect(missing).toEqual([]);
  });
  it("every dropped item and every recipe ingredient exists in items.json", () => {
    const used = [
      ...allMonsters.flatMap((m) => (m.drops as Row[]).map((d) => d.item as string)),
      ...recipes.map((r) => r.product as string),
      ...recipes.flatMap((r) => (r.ingredients as Row[]).flatMap((i) => (i.anyOf ?? [i.item]) as string[])),
    ];
    expect(used.filter((id) => !itemIds.has(id))).toEqual([]);
  });
});

describe("ON-08: the regional beasts, eggs and new pets", () => {
  it("each of the four other cities has 9 beasts: 6 normal, 2 elite, 1 king, over three depths", () => {
    expect(regionalMonsters).toHaveLength(36);
    for (const city of ON08_CITIES) {
      const own = regionalMonsters.filter((m) => (m.habitats as Row[]).every((h) => h.city === city));
      expect(own, city).toHaveLength(9);
      expect(count(own, "tier"), city).toEqual({ normal: 6, elite: 2, king: 1 });
      const depths = own.flatMap((m) => (m.habitats as Row[]).map((h) => h.depth as number));
      expect([...new Set(depths)].sort(), city).toEqual([1, 2, 3]);
    }
    expect(regionalMonsters.every((m) => m.spawn === "wild")).toBe(true);
  });
  it("the home forest's wild roster is kept to the jade stream; no tomb habitat is", () => {
    for (const m of monsters.filter((x) => x.spawn === "wild")) {
      for (const h of m.habitats as Row[]) expect(h.city, `${m.id} ${h.location}`).toBe(h.location === "forest" ? "c_jade_stream" : undefined);
    }
  });
  it("8 materials and 5 eggs; 7 new pets", () => {
    const on08 = allItems.filter((i) => ON08_ITEMS.has(i.id));
    expect(count(on08, "kind")).toEqual({ material: 8, egg: 5 });
    expect(ids(allPets).slice(3)).toEqual(ON08_PETS);
    expect(count(allPets, "grade")).toEqual({ common: 4, rare: 4, superb: 1, legend: 1 });
  });
});
