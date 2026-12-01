// P4-01: the 14 new pieces of gear (data and every special in a real fight),
// crafting, the two shops, the bestiary's uses of drops, and no content in the
// engine. Numbers are read from the data and rules.ts.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  COMBAT,
  combatStats,
  craftView,
  effectiveStats,
  fightView,
  type GameState,
  monsterCard,
  sellPrice,
  shopView,
  step,
} from "../src/engine";
import { playerActsFirst } from "../src/engine/combat/fight";
import { createRng } from "../src/engine/rng";
import type { EquipmentItem, Item } from "../src/schema";
import { data as fullData, dataWith, dummy, fightWith, ofType, player, round, seqRng, withFoe } from "./combat_helpers";
import { data, start } from "./engine_helpers";

const item = (id: string): Item => {
  const it = data.items.find((i) => i.id === id);
  if (!it) throw new Error(`no item ${id}`);
  return it;
};
const gear = (id: string) => item(id) as EquipmentItem;

// The GDD 13 table, as the work order binds it (P4-01): id, kind, bonus, element, special, where from.
const TABLE: [string, string, Record<string, number>, string | null, Record<string, unknown> | null][] = [
  ["w_fang_dagger", "weapon", { atk: 5, spd: 2 }, null, null],
  ["w_sect_sword", "weapon", { atk: 10 }, "metal", null],
  ["w_vine_staff", "weapon", { atk: 9 }, "wood", null],
  ["w_carapace_mace", "weapon", { atk: 10, spd: -1 }, "earth", null],
  ["w_flame_saber", "weapon", { atk: 10 }, "fire", null],
  ["a_mist_silk_robe", "armor", { def: 6 }, null, { dodge: 0.05 }],
  ["a_flame_fur_cloak", "armor", { def: 5 }, null, { immune: ["burn"] }],
  ["a_carapace_armor", "armor", { def: 10, spd: -2 }, null, null],
  ["acc_antidote_sachet", "accessory", {}, null, { immune: ["poison"] }],
  ["acc_calm_beads", "accessory", {}, null, { immune: ["stun"] }],
  ["acc_hawk_eye_ring", "accessory", {}, null, { seeIntent: true }],
  ["acc_thunder_bell", "accessory", {}, null, { interruptThreshold: 0.025 }],
  ["acc_spirit_gourd", "accessory", {}, null, { qiPerTurn: 3 }],
  ["acc_lucky_coin", "accessory", { luck: 2 }, null, null],
];

const CRAFTED: Record<string, [Record<string, number>, number]> = {
  w_fang_dagger: [{ mat_iron_fang: 3 }, 40],
  w_vine_staff: [{ mat_jade_antler: 2 }, 120],
  w_carapace_mace: [{ mat_black_carapace: 1, mat_beast_core_mid: 1 }, 150],
  w_flame_saber: [{ mat_flame_fur: 2, mat_beast_core_mid: 1 }, 150],
  a_mist_silk_robe: [{ mat_mist_silk: 1 }, 150],
  a_flame_fur_cloak: [{ mat_flame_fur: 2 }, 120],
  a_carapace_armor: [{ mat_black_carapace: 2 }, 200],
  acc_antidote_sachet: [{ mat_snake_gall: 2, mat_spirit_herb: 1 }, 40],
  // the work order's labour for the old charm (the GDD said 80)
  acc_wolf_fang_charm: [{ mat_alpha_fang: 1 }, 60],
};

describe("criterion 9: the 14 pieces match the GDD 13 table", () => {
  it("every value and special", () => {
    for (const [id, kind, bonus, element, special] of TABLE) {
      const g = gear(id);
      expect(g.kind, id).toBe(kind);
      expect(g.bonus, id).toEqual(bonus);
      expect(g.element ?? null, id).toBe(element);
      expect(g.special ?? null, id).toEqual(special);
    }
    expect(gear("acc_hawk_eye_ring").price).toBe(300);
    expect(gear("acc_spirit_gourd").price).toBe(200);
    expect(gear("w_sect_sword").contribution).toBe(80);
    expect(gear("acc_calm_beads").contribution).toBe(40);
  });
});

// ---------------------------------------------------------------------------
// Every special in a real fight

/** Rounds of guarding against `foe` forced to use `move`, seeds 1..n; the statuses the player got or was spared. */
function statusRuns(equip: Partial<GameState["equipment"]>, foe: string, move: string, realm: number) {
  const changes: string[] = [];
  for (let seed = 1; seed <= 60; seed++) {
    let s = fightWith(player({ realm, equipment: equip }), foe, createRng(seed)).state;
    for (let r = 0; r < 3 && s.fight; r++) {
      s = withFoe(s, (f) => (f.plan = move));
      const res = round(s, { kind: "guard" }, createRng(seed * 31 + r));
      for (const e of ofType(res.events, "fight_status")) if (e.target === "player") changes.push(`${e.status}:${e.change}`);
      s = res.state;
    }
  }
  return changes;
}

describe("criterion 9: every special works in a fight", () => {
  for (const [armour, foe, move, status, realm] of [
    ["acc_antidote_sachet", "m02_snake_mistgreen", "strike_venom", "poison", 1],
    ["a_flame_fur_cloak", "m09_tiger_flamestripe", "claw_flame", "burn", 5],
    ["acc_calm_beads", "m11_bat_bloodwing", "sonic_wave", "stun", 5],
  ] as const) {
    it(`${armour}: ${status} never lands; without it, it does`, () => {
      const slot = gear(armour).kind as "armor" | "accessory";
      const worn = statusRuns({ [slot]: armour }, foe, move, realm);
      expect(worn.filter((c) => c === `${status}:added`)).toEqual([]);
      expect(worn).toContain(`${status}:immune`);
      expect(statusRuns({}, foe, move, realm)).toContain(`${status}:added`);
    });
  }

  it("hawk eye ring: the next move of the opponent is seen every round", () => {
    const at = (acc: string | null) =>
      withFoe(fightWith(player(acc ? { realm: 5, equipment: { accessory: acc } } : { realm: 5 }), "m09_tiger_flamestripe").state, (f) => (f.plan = "claw_flame"));
    expect(fightView(at(null), fullData)?.foe.intent).toBeNull();
    expect(fightView(at("acc_hawk_eye_ring"), fullData)?.foe.intent).toMatchObject({ kind: "skill", skill: "claw_flame" });
    // and again in the next round
    const next = round(at("acc_hawk_eye_ring"), { kind: "guard" }).state;
    expect(fightView(next, fullData)?.foe.intent).not.toBeNull();
  });

  it("thunder bell: an interrupt needs 2.5% of the opponent's max hp instead of 4%", () => {
    const bell = gear("acc_thunder_bell").special?.interruptThreshold ?? 0;
    const wolf = fullData.monsters.find((m) => m.id === "e01_alpha_silverwolf");
    const hp = wolf?.stats.hp ?? 0;
    const run = (acc: string | null) => {
      const setup = { realm: 4, skills: ["s_lion_roar"], ...(acc ? { equipment: { accessory: acc } } : {}) };
      let s = withFoe(fightWith(player(setup), "e01_alpha_silverwolf").state, (f) => {
        f.hp = Math.floor(hp / 2) - 1;
        f.plan = "attack";
      });
      s = round(s, { kind: "guard" }).state;
      const need = fightView(s, fullData)?.foe.charging?.need;
      const r = round(s, { kind: "skill", skill: "s_lion_roar" });
      return { need, interrupt: ofType(r.events, "fight_interrupt")[0] };
    };
    const withBell = run("acc_thunder_bell");
    const without = run(null);
    expect(withBell.need).toBe(Math.ceil(bell * hp));
    expect(without.need).toBe(Math.ceil(COMBAT.interruptThreshold * hp));
    // the same blow: enough with the bell, not without it
    expect(withBell.interrupt).toMatchObject({ success: true, need: Math.ceil(bell * hp) });
    expect(without.interrupt).toMatchObject({ success: false });
    expect(withBell.interrupt?.damage).toBe(without.interrupt?.damage);
  });

  it("spirit gourd: 3 casting qi back at the end of every round", () => {
    const per = gear("acc_spirit_gourd").special?.qiPerTurn ?? 0;
    const palm = fullData.skills.find((k) => k.id === "s_iron_palm");
    const cost = palm && palm.owner === "player" ? palm.qiCost : 0;
    const s = fightWith(player({ skills: ["s_iron_palm"], equipment: { accessory: "acc_spirit_gourd" } }), "m01_rat_ironfang").state;
    const r = round(s, { kind: "skill", skill: "s_iron_palm" });
    expect(ofType(r.events, "fight_qi").map((e) => e.delta)).toEqual([-cost, per]);
    expect(r.state.castingQi).toBe(s.castingQi - cost + per);
  });

  it("mist silk robe: +5 points of dodge always, without the dodge command", () => {
    const robe = gear("a_mist_silk_robe").special?.dodge ?? 0;
    // player strikes first (variance, crit), then the foe's blow meets the robe's dodge: a draw just under it dodges
    // (a training dummy with no skills, so its one move is the plain blow; the robe is the real one)
    const draws = [0.5, 0.5, robe - 0.01];
    const gd = dataWith([dummy()]);
    const make = (armor: string) => fightWith(player({ realm: 2, equipment: { armor } }, gd), "x_dummy", seqRng(), gd).state;
    expect(ofType(round(make("a_mist_silk_robe"), { kind: "attack" }, seqRng(draws), gd).events, "fight_miss")).toEqual([
      expect.objectContaining({ by: "foe", cause: "dodged" }),
    ]);
    expect(ofType(round(make("a_cloth_robe"), { kind: "attack" }, seqRng(draws), gd).events, "fight_miss")).toEqual([]);
  });

  it("weapon elements: the attack strikes with the weapon's element, the vine staff beats an earth opponent", () => {
    for (const [weapon, foe] of [
      ["w_vine_staff", "m03_boar_stonehide"],
      ["w_flame_saber", "m04_crow_shadow"],
      ["w_carapace_mace", "m07_spider_mistweb"],
      ["w_sect_sword", "m08_deer_jadehorn"],
    ] as const) {
      const s = fightWith(player({ realm: 4, equipment: { weapon } }), foe).state;
      const hit = ofType(round(s, { kind: "attack" }).events, "fight_hit").find((h) => h.by === "player");
      expect(hit, weapon).toMatchObject({ element: gear(weapon).element, advantage: "strong" });
    }
  });

  it("speed changes who acts first: the fang dagger outruns a faster rat, the carapace armour falls behind a slower ape", () => {
    const rat = fullData.monsters.find((m) => m.id === "m01_rat_ironfang")?.stats.spd ?? 0;
    const bare = fightWith(player(), "m01_rat_ironfang").state;
    expect(combatStats(bare, fullData).spd).toBeLessThan(rat);
    expect(playerActsFirst(bare, fullData)).toBe(false);
    const dagger = fightWith(player({ equipment: { weapon: "w_fang_dagger" } }), "m01_rat_ironfang").state;
    expect(combatStats(dagger, fullData).spd).toBeGreaterThanOrEqual(rat);
    expect(playerActsFirst(dagger, fullData)).toBe(true);
    expect(ofType(round(dagger, { kind: "attack" }).events, "fight_turn")[0]?.side).toBe("player");
    expect(ofType(round(bare, { kind: "attack" }).events, "fight_turn")[0]?.side).toBe("foe");

    const ape = fullData.monsters.find((m) => m.id === "m06_ape_cliff")?.stats.spd ?? 0;
    const light = fightWith(player({ realm: 4 }), "m06_ape_cliff").state;
    const heavy = fightWith(player({ realm: 4, equipment: { armor: "a_carapace_armor" } }), "m06_ape_cliff").state;
    expect(combatStats(light, fullData).spd).toBeGreaterThanOrEqual(ape);
    expect(combatStats(heavy, fullData).spd).toBeLessThan(ape);
    expect([playerActsFirst(light, fullData), playerActsFirst(heavy, fullData)]).toEqual([true, false]);
  });

  it("lucky coin: luck +2", () => {
    const s = player({ equipment: { accessory: "acc_lucky_coin" } });
    expect(effectiveStats(s, fullData).luck - s.stats.luck).toBe(2);
  });
});

// ---------------------------------------------------------------------------

describe("criterion 8: crafting", () => {
  const atMarket = (bag: Record<string, number>, coins: number): GameState => ({ ...start(), location: "market", coins, bag: { ...start().bag, ...bag } });

  it("the 9 pieces of the work order are made from their materials and fee, at once, never failing", () => {
    expect(Object.keys(CRAFTED).sort()).toEqual(craftView(start(), data).offers.map((o) => o.item.id).sort());
    for (const [id, [materials, labor]] of Object.entries(CRAFTED)) {
      expect(gear(id).craft, id).toEqual({ materials: Object.entries(materials).map(([m, qty]) => ({ item: m, qty })), labor });
      const s = atMarket(Object.fromEntries(Object.entries(materials).map(([m, q]) => [m, q + 1])), labor + 7);
      const r = step(s, data, { type: "craft", item: id });
      if (!r.ok) throw new Error(`${id}: ${JSON.stringify(r.reason)}`);
      expect(r.state.coins).toBe(7);
      expect(r.state.bag[id]).toBe(1);
      for (const m of Object.keys(materials)) expect(r.state.bag[m]).toBe(1);
      expect(r.state.slot).toBe(s.slot);
      expect(r.events.at(-1)).toEqual({ type: "crafted", item: id, labor });
    }
  });

  it("anything short is refused with what is short, the state unchanged", () => {
    const s = atMarket({ mat_flame_fur: 1 }, 10);
    const r = step(s, data, { type: "craft", item: "w_flame_saber" });
    expect(r.ok).toBe(false);
    expect(r.state).toBe(s);
    expect(!r.ok && r.reason).toEqual({
      code: "cannot_pay",
      lacking: [
        { kind: "coins", need: 150, have: 10 },
        { kind: "item", item: "mat_flame_fur", need: 2, have: 1 },
        { kind: "item", item: "mat_beast_core_mid", need: 1, have: 0 },
      ],
    });
    const notMade = step(s, data, { type: "craft", item: "w_iron_sword" });
    expect(!notMade.ok && notMade.reason).toEqual({ code: "not_craftable", item: "w_iron_sword" });
    const away = step({ ...s, location: "home" }, data, { type: "craft", item: "w_fang_dagger" });
    expect(!away.ok && away.reason).toEqual({ code: "wrong_location", need: "market" });
  });

  it("the craft view compares with what is worn and shows what is short", () => {
    const s = atMarket({ mat_iron_fang: 3, w_wood_sword: 1 }, 500);
    const worn: GameState = { ...s, equipment: { ...s.equipment, weapon: "w_wood_sword" } };
    const dagger = craftView(worn, data).offers.find((o) => o.item.id === "w_fang_dagger");
    expect(dagger).toMatchObject({ worn: "w_wood_sword", lacking: [], verdict: { ok: true } });
    expect(dagger?.change.atk).toBe(5 - 3);
    expect(dagger?.change.spd).toBe(2);
    const cloak = craftView(worn, data).offers.find((o) => o.item.id === "a_flame_fur_cloak");
    expect(cloak?.lacking).toEqual([{ kind: "item", item: "mat_flame_fur", need: 2, have: 0 }]);
    expect(cloak?.special).toEqual({ immune: ["burn"] });
  });
});

// ---------------------------------------------------------------------------

describe("criterion 10: the two shops", () => {
  const at = (location: string, over: Partial<GameState> = {}): GameState => ({ ...start(), day: 2, location, coins: 5000, ...over });
  const shop = (id: string) => data.locations.find((l) => l.id === id)?.shop;

  it("each shop shows what its data sells, a sale with a condition only once it holds", () => {
    for (const place of ["market", "apothecary"]) {
      const open = (shop(place)?.sells ?? []).filter((x) => x.requires === undefined).map((x) => x.item);
      expect(shopView(at(place), data).buy.map((o) => o.item.id), place).toEqual(open);
    }
    expect(shopView(at("market"), data).buy.map((o) => o.item.id)).not.toContain("acc_hawk_eye_ring");
    expect(shopView(at("market", { realm: 4 }), data).buy.map((o) => o.item.id)).toContain("acc_hawk_eye_ring");
    const hidden = step(at("market"), data, { type: "buy", item: "acc_hawk_eye_ring", qty: 1 });
    expect(!hidden.ok && hidden.reason).toEqual({ code: "not_for_sale", item: "acc_hawk_eye_ring" });
    const apo = (over: Partial<GameState>) => shopView(at("apothecary", over), data).buy.map((o) => o.item.id);
    expect(apo({})).not.toContain("pill_foundation");
    expect(apo({ realm: 6 })).toContain("pill_foundation");
    expect(apo({})).not.toContain("acc_spirit_gourd");
    expect(apo({ relations: { n03_old_apothecary: 30 }, met: ["n03_old_apothecary"] })).toContain("acc_spirit_gourd");
    // nowhere else: buying at the market what the apothecary sells sends the player there
    const there = step(at("market"), data, { type: "buy", item: "pill_heal", qty: 1 });
    expect(!there.ok && there.reason).toEqual({ code: "wrong_location", need: "apothecary" });
  });

  it("the market buys everything with a price, the apothecary pills and materials; story items are bought by no one; half the price", () => {
    const bag = { w_iron_sword: 1, pill_heal: 2, mat_snake_gall: 3, it_spirit_stone: 1, it_tomb_token: 1, it_ancient_scroll: 1 };
    const market = shopView(at("market", { bag: { ...start().bag, ...bag } }), data).sell;
    const verdicts = Object.fromEntries(market.map((o) => [o.item.id, [o.price, o.verdict.ok]]));
    expect(verdicts).toMatchObject({
      w_iron_sword: [sellPrice(item("w_iron_sword")), true],
      pill_heal: [25, true],
      mat_snake_gall: [6, true],
      it_spirit_stone: [12, true],
      it_tomb_token: [null, false],
      it_ancient_scroll: [null, false],
    });
    const apo = shopView(at("apothecary", { bag: { ...start().bag, ...bag } }), data).sell;
    expect(apo.find((o) => o.item.id === "w_iron_sword")?.verdict).toEqual({ ok: false, reason: { code: "wrong_location", need: "market" } });
    expect(apo.find((o) => o.item.id === "pill_heal")?.verdict).toEqual({ ok: true });
    for (const story of ["it_ancient_scroll", "it_skill_manual", "it_tomb_token", "it_hunter_notes"]) {
      expect(item(story).story, story).toBe(true);
      const r = step(at("market", { bag: { ...start().bag, [story]: 1 } }), data, { type: "sell", item: story, qty: 1 });
      expect(!r.ok && r.reason).toEqual({ code: "cannot_sell", item: story });
    }
    for (const it of data.items) if (it.price !== undefined) expect(sellPrice(it)).toBe(Math.floor(it.price / 2));
    const sold = step(at("apothecary", { coins: 0, bag: { ...start().bag, pill_heal: 2 } }), data, { type: "sell", item: "pill_heal", qty: 2 });
    expect(sold.ok && sold.state.coins).toBe(50);
  });

  it("prices of the work order's table", () => {
    const want: Record<string, number> = {
      mat_iron_fang: 8, mat_snake_gall: 12, mat_spirit_herb: 20, mat_beast_core_low: 30, mat_beast_core_mid: 90,
      mat_jade_antler: 60, mat_flame_fur: 70, mat_mist_silk: 110, mat_black_carapace: 100, mat_alpha_fang: 120,
      mat_whitemist_fruit: 300, mat_stone_heart: 600, pill_heal: 50, pill_qi: 50, pill_antidote: 40, powder_repel: 40,
      pill_boost: 100, pill_body: 300, pill_breakthrough: 320, pill_foundation: 500, pill_foundation_mid: 1200,
      pill_foundation_high: 2500, it_spirit_stone: 25, it_pet_food: 15,
    };
    for (const [id, price] of Object.entries(want)) expect(item(id).price, id).toBe(price);
  });
});

// ---------------------------------------------------------------------------

describe("criterion 11: the bestiary tells what drops make, at level 3 only", () => {
  it("level 3 lists the crafts and recipes of each drop; level 2 does not", () => {
    const rat = fullData.monsters.find((m) => m.id === "m01_rat_ironfang");
    if (!rat) throw new Error("no rat");
    expect(monsterCard(fullData, rat, 2).uses).toBeUndefined();
    const card = monsterCard(fullData, rat, 3);
    const fang = rat.drops[0]?.item ?? "";
    const crafts = fullData.items.filter((i) => "craft" in i && i.craft?.materials.some((m) => m.item === fang)).map((i) => i.id);
    const recipes = fullData.recipes.filter((r) => r.ingredients.some((g) => ("item" in g ? g.item === fang : g.anyOf.includes(fang)))).map((r) => r.id);
    expect(card.uses).toEqual([{ item: fang, craft: crafts, brew: recipes }]);
    expect(crafts).toContain("w_fang_dagger");
    expect(recipes).toContain("pill_antidote");
    // a drop with no use is left out: the tomb raider's token
    const raider = fullData.monsters.find((m) => m.id === "h04_tomb_raider");
    if (raider) expect(monsterCard(fullData, raider, 3).uses).toEqual([]);
    // the king's fruit leads to the foundation pill
    const king = fullData.monsters.find((m) => m.id === "k01_ape_whitemist");
    if (king) expect(monsterCard(fullData, king, 3).uses?.[0]?.brew).toEqual(["pill_foundation"]);
  });
});

// ---------------------------------------------------------------------------

describe("criterion 13: no content in the engine", () => {
  const dir = fileURLToPath(new URL("../src/engine", import.meta.url));
  const list = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(join(d, e.name)) : /\.ts$/.test(e.name) ? [join(d, e.name)] : []));
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  const sources = list(dir).map((f) => [f, strip(readFileSync(f, "utf8"))] as const);

  it("names no item or recipe id, and writes no price, labour fee or recipe number", () => {
    const ids = [...data.items.map((i) => i.id), ...data.recipes.map((r) => r.id)];
    const numbers = new Set<number>();
    for (const i of data.items) {
      if (i.price !== undefined) numbers.add(i.price);
      if ("craft" in i && i.craft) numbers.add(i.craft.labor);
    }
    for (const r of data.recipes) if (r.learn?.coins !== undefined) numbers.add(r.learn.coins);
    // Prices that are also ordinary small numbers of the rules (a percent of 100, a round limit of 200 ...) say nothing.
    // P4-03: 25 joins them: the bond points of pet level 3 (rules.ts PET.levelAt), equal to the spirit stone's price by chance.
    const telling = [...numbers].filter((n) => n >= 25 && ![25, 30, 40, 50, 60, 70, 80, 100, 120, 150, 200, 300].includes(n));
    for (const [file, text] of sources) {
      // rules.ts held the starting robe, skill and hunter's notes before P4-01 (tests/pacing_and_content.test.ts)
      for (const id of ids) if (!(file.endsWith("rules.ts") && ["a_cloth_robe", "it_hunter_notes"].includes(id))) expect(new RegExp(`\\b${id}\\b`).test(text), `${file} names ${id}`).toBe(false);
      for (const n of telling) expect(new RegExp(`(?<![\\w.])${n}(?![\\w.])`).test(text), `${file} has ${n}`).toBe(false);
    }
  });
});
