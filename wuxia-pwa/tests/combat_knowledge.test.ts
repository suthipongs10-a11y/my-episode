// P2-01 acceptance 8 (bestiary knowledge and what leaves the engine) and 11
// (the six gear effects, with test-only items that are not in items.json).
import { describe, expect, it } from "vitest";
import { bestiaryView, canDo, fightView, type GameState, knowledgeLevel, type LegacyState, newsView, step } from "../src/engine";
import type { Item } from "../src/schema";
import { data, dataWith, dummy, fightWith, ofType, player, round, seqRng, withFoe } from "./combat_helpers";
import { run } from "./engine_helpers";

const RAT = "m01_rat_ironfang";
const WOLF = "e01_alpha_silverwolf";
const rat = data.monsters.find((m) => m.id === RAT);

/** A0: knowledge counts the legacy's fights, wins and bought levels. */
const withLegacy = (s: GameState, over: Partial<LegacyState>): GameState => ({ ...s, legacy: { ...s.legacy, ...over } });

describe("acceptance 8: knowledge levels", () => {
  const lvl = (over: Partial<LegacyState>, id = RAT) => knowledgeLevel(withLegacy(player(), over), data, id);

  it("unknown until met; a normal monster climbs by wins: 1, 3, 10", () => {
    expect(lvl({})).toBeNull();
    expect(lvl({ fights: { [RAT]: 1 } })).toBe(0);
    expect(lvl({ fights: { [RAT]: 1 }, defeats: { [RAT]: 1 } })).toBe(1);
    expect(lvl({ fights: { [RAT]: 3 }, defeats: { [RAT]: 2 } })).toBe(1);
    expect(lvl({ fights: { [RAT]: 3 }, defeats: { [RAT]: 3 } })).toBe(2);
    expect(lvl({ fights: { [RAT]: 10 }, defeats: { [RAT]: 9 } })).toBe(2);
    expect(lvl({ fights: { [RAT]: 10 }, defeats: { [RAT]: 10 } })).toBe(3);
  });

  it("an elite or stronger climbs by fights, won or lost: 1, 2, 4", () => {
    expect(lvl({ fights: { [WOLF]: 1 } }, WOLF)).toBe(1);
    expect(lvl({ fights: { [WOLF]: 2 } }, WOLF)).toBe(2);
    expect(lvl({ fights: { [WOLF]: 3 } }, WOLF)).toBe(2);
    expect(lvl({ fights: { [WOLF]: 4 } }, WOLF)).toBe(3);
  });

  it("a first meeting is level 0, and a fight's end reports each level gained", () => {
    const f = fightWith(player({ realm: 7 }), RAT);
    expect(ofType(f.events, "knowledge")).toEqual([{ type: "knowledge", monster: RAT, level: 0 }]);
    expect(knowledgeLevel(f.state, data, RAT)).toBe(0);
    const won = round(withFoe(f.state, (x) => (x.hp = 1)), { kind: "attack" }, seqRng());
    expect(ofType(won.events, "knowledge")).toEqual([{ type: "knowledge", monster: RAT, level: 1 }]);
  });

  it("news at the inn: level 1 then 2, at the listed prices, only for open depths, never skipping a level", () => {
    const s: GameState = { ...player({ coins: 200 }), location: "inn" };
    expect(canDo(s, data, { type: "buy_news", monster: RAT, level: 2 })).toEqual({
      ok: false,
      reason: { code: "knowledge_needed", monster: RAT, need: 1 },
    });
    expect(canDo(s, data, { type: "buy_news", monster: WOLF, level: 1 })).toEqual({ ok: false, reason: { code: "news_unavailable", monster: WOLF } });
    const one = run(s, { type: "buy_news", monster: RAT, level: 1 });
    expect(one.coins).toBe(190);
    expect(knowledgeLevel(one, data, RAT)).toBe(1);
    const two = run(one, { type: "buy_news", monster: RAT, level: 2 });
    expect(two.coins).toBe(160);
    expect(knowledgeLevel(two, data, RAT)).toBe(2);
    expect(canDo(two, data, { type: "buy_news", monster: RAT, level: 2 })).toMatchObject({ ok: false, reason: { code: "already_known" } });
    const mid = { ...s, defeats: { m01_rat_ironfang: 1, m02_snake_mistgreen: 1, m03_boar_stonehide: 1, m04_crow_shadow: 1 } };
    expect(newsView(mid, data).find((o) => o.monster.id === WOLF)).toMatchObject({ level: 1, price: 30 });
    const wolf1 = run(mid, { type: "buy_news", monster: WOLF, level: 1 });
    expect(newsView(wolf1, data).find((o) => o.monster.id === WOLF)).toMatchObject({ level: 2, price: 80 });
    expect(canDo({ ...s, location: "market" }, data, { type: "buy_news", monster: RAT, level: 1 })).toMatchObject({ ok: false, reason: { code: "wrong_location" } });
  });

  it("hunter's notes: level 3 of an opponent already fought, one note used", () => {
    const s = { ...player({ bag: { it_hunter_notes: 1 } }) };
    expect(canDo(s, data, { type: "use_hunter_notes", monster: RAT })).toEqual({ ok: false, reason: { code: "not_met", monster: RAT } });
    const met = withLegacy(s, { fights: { [RAT]: 1 } });
    const r = step(met, data, { type: "use_hunter_notes", monster: RAT });
    expect(r.ok && knowledgeLevel(r.state, data, RAT)).toBe(3);
    expect(r.ok && r.state.bag.it_hunter_notes).toBeUndefined();
    expect(canDo({ ...met, bag: {} }, data, { type: "use_hunter_notes", monster: RAT })).toMatchObject({ ok: false, reason: { code: "not_enough_items" } });
  });

  it("the bestiary lists what is known and what the next level needs", () => {
    const s = withLegacy(player(), { fights: { [RAT]: 2 }, defeats: { [RAT]: 2 } });
    const e = bestiaryView(s, data);
    expect(e.map((x) => x.card.id)).toEqual([RAT]);
    expect(e[0]).toMatchObject({ wins: 2, fights: 2, next: { level: 2, by: "wins", need: 3, have: 2 }, news: { level: 2, price: 30 } });
    expect(e[0]?.card).toMatchObject({ level: 1, element: "earth", hp: 40 });
    expect(e[0]?.card.skills).toBeUndefined();
  });

  it("at level 0 nothing the player does not know leaves the engine: no element, hp, skill or weakness", () => {
    if (!rat) throw new Error("no rat");
    const s = fightWith(player(), RAT).state;
    const view = fightView(s, data);
    const foeText = JSON.stringify(view?.foe);
    const allText = JSON.stringify([view, bestiaryView(s, data)]);
    for (const secret of [rat.element, ...rat.skills, rat.hiddenWeakness, ...rat.traits, ...rat.drops.map((d) => d.item)]) {
      expect(allText).not.toContain(secret);
    }
    expect(foeText).not.toMatch(/"hp":\s*\d/);
    expect(foeText).not.toMatch(/"maxHp":\s*\d/);
    expect(foeText).not.toContain(String(rat.stats.hp));
    expect(view?.foe.hpPercent).toBe(100);
    // and its hp in the round's events stays hidden too
    const r = round(s, { kind: "attack" });
    for (const h of ofType(r.events, "fight_hit")) if (h.target === "foe") expect(h.hp).toBeNull();
    // level 3 shows it all
    const known = fightView(withLegacy(s, { knowledge: { [RAT]: 3 } }), data);
    expect(known?.foe.card).toMatchObject({ element: "earth", hp: 40, hiddenWeakness: rat.hiddenWeakness });
    expect(known?.foe.hp).toBe(40);
  });
});

// ---------------------------------------------------------------------------

const gear = (id: string, kind: "weapon" | "armor" | "accessory", extra: Record<string, unknown>): Item =>
  ({ id, kind, name: "ของทดสอบ", bonus: { hp: 1 }, desc: "ทดสอบ", art: `icon/${id}.webp`, ...extra }) as Item;

const TEST_ITEMS: Item[] = [
  gear("w_test_fire", "weapon", { element: "fire" }),
  gear("a_test_ward", "armor", { special: { immune: ["poison"] } }),
  gear("acc_test_feather", "accessory", { special: { dodge: 0.2 } }),
  gear("acc_test_eye", "accessory", { special: { seeIntent: true } }),
  gear("acc_test_bell", "accessory", { special: { interruptThreshold: 0.02 } }),
  gear("acc_test_lotus", "accessory", { special: { qiPerTurn: 5 } }),
];
const gd = dataWith([dummy({ element: "metal" })], TEST_ITEMS);

describe("acceptance 11: gear effects (test-only items)", () => {
  it("the special field is in the item schema and the test items parse", async () => {
    const { itemSchema } = await import("../src/schema");
    for (const it of TEST_ITEMS) expect(itemSchema.safeParse(it).success, it.id).toBe(true);
    expect(itemSchema.safeParse(gear("acc_bad", "accessory", { special: {} })).success).toBe(false);
  });

  it("weapon element: the attack command strikes with it", () => {
    const s = fightWith(player({ equipment: { weapon: "w_test_fire" } }, gd), "x_dummy", seqRng(), gd).state;
    const hit = ofType(round(s, { kind: "attack" }, seqRng(), gd).events, "fight_hit")[0];
    expect(hit).toMatchObject({ by: "player", element: "fire", advantage: "strong", damage: 7 }); // 5 x 1.3 = 6.5
  });

  it("immunity: the named status never lands", () => {
    const s = withFoe(fightWith(player({ equipment: { armor: "a_test_ward" } }, gd), "m02_snake_mistgreen", seqRng(), gd).state, (f) => (f.plan = "strike_venom"));
    const r = round(s, { kind: "guard" }, seqRng([], 0.5), gd);
    expect(ofType(r.events, "fight_status")).toEqual([expect.objectContaining({ status: "poison", change: "immune" })]);
    expect(r.state.fight?.player.statuses).toEqual([]);
  });

  it("dodge: points added always, without the dodge command", () => {
    const s = fightWith(player({ equipment: { accessory: "acc_test_feather" } }, gd), "x_dummy", seqRng(), gd).state;
    // player hits first (variance, crit), then the dummy's blow meets a 20% dodge: 0.15 dodges it
    const r = round(s, { kind: "attack" }, seqRng([0.5, 0.5, 0.15]), gd);
    expect(ofType(r.events, "fight_miss")).toEqual([expect.objectContaining({ by: "foe", cause: "dodged" })]);
    const bare = fightWith(player({}, gd), "x_dummy", seqRng(), gd).state;
    expect(ofType(round(bare, { kind: "attack" }, seqRng([0.5, 0.5, 0.15]), gd).events, "fight_miss")).toEqual([]);
  });

  it("intent: the player sees the next move; without it only a gathering move", () => {
    const at = (acc: string | null) =>
      withFoe(fightWith(player(acc ? { equipment: { accessory: acc } } : {}, gd), "m09_tiger_flamestripe", seqRng(), gd).state, (f) => (f.plan = "claw_flame"));
    expect(fightView(at(null), gd)?.foe.intent).toBeNull();
    expect(fightView(at("acc_test_eye"), gd)?.foe.intent).toEqual({ kind: "skill", skill: "claw_flame", name: "ตะปบเพลิง" });
    const r = round(at("acc_test_eye"), { kind: "guard" }, seqRng(), gd);
    expect(ofType(r.events, "fight_turn").find((e) => e.side === "foe")).toMatchObject({ kind: "skill", move: "claw_flame" });
  });

  it("interrupt threshold: 2% instead of 8% lets a weaker interrupt work", () => {
    const setup = { realm: 4, skills: ["s_lion_roar"], equipment: { accessory: "acc_test_bell" } };
    let s = withFoe(fightWith(player(setup, gd), "e01_alpha_silverwolf", seqRng(), gd).state, (f) => {
      f.hp = 209;
      f.plan = "attack";
    });
    s = round(s, { kind: "guard" }, seqRng(), gd).state;
    expect(fightView(s, gd)?.foe.charging?.need).toBe(9);
    const r = round(s, { kind: "skill", skill: "s_lion_roar" }, seqRng(), gd);
    expect(ofType(r.events, "fight_interrupt")[0]).toMatchObject({ success: true, damage: 13, need: 9 });
  });

  it("qi per turn: casting qi comes back at the end of every round", () => {
    const s = fightWith(player({ skills: ["s_iron_palm"], equipment: { accessory: "acc_test_lotus" } }, gd), "x_dummy", seqRng(), gd).state;
    const r = round(s, { kind: "skill", skill: "s_iron_palm" }, seqRng(), gd);
    expect(r.state.castingQi).toBe(50 - 8 + 5);
    expect(ofType(r.events, "fight_qi").map((e) => e.delta)).toEqual([-8, 5]);
  });
});
