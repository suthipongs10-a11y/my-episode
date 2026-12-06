// P1-01 acceptance 6, 7 and 8, and the rules of each action.
import { describe, expect, it } from "vitest";
import {
  type Action,
  bagCapacity,
  canDo,
  combatStats,
  evaluateCondition,
  type GameState,
  placeActions,
  type Reason,
  step,
  travelOptions,
  unmetParts,
} from "../src/engine";
import { data, run, start } from "./engine_helpers";

/** The action must be refused with `code`, leave the state untouched, and not throw. */
function refused(state: GameState, action: Action, code: Reason["code"]): Reason {
  const before = structuredClone(state);
  const r = step(state, data, action);
  expect(r.ok, JSON.stringify(action)).toBe(false);
  if (r.ok) throw new Error("unreachable");
  expect(r.reason.code).toBe(code);
  expect(r.state).toBe(state);
  expect(state).toEqual(before);
  expect(canDo(state, data, action)).toEqual({ ok: false, reason: r.reason });
  return r.reason;
}

const at = (state: GameState, location: string): GameState => ({ ...state, location });
const withCoins = (state: GameState, coins: number): GameState => ({ ...state, coins });

describe("acceptance 6: places unlock by their conditions", () => {
  const status = (s: GameState, id: string) => travelOptions(s, data).find((o) => o.location.id === id)?.status;

  it("the apothecary is closed on day 1 and open on day 2", () => {
    const s = start();
    const r = refused(s, { type: "travel", to: "apothecary" }, "location_locked");
    expect(r).toEqual({ code: "location_locked", location: "apothecary", unmet: { dayMin: 2 } });
    expect(status(s, "apothecary")).toEqual({ ok: false, reason: r });

    const day2 = { ...s, day: 2 };
    expect(status(day2, "apothecary")).toEqual({ ok: true });
    expect(run(day2, { type: "travel", to: "apothecary" }).location).toBe("apothecary");
  });

  it("the sect yard needs realm 3", () => {
    const s = start();
    expect(refused({ ...s, realm: 2 }, { type: "travel", to: "sect_yard" }, "location_locked")).toMatchObject({
      unmet: { realmMin: 3 },
    });
    expect(status({ ...s, realm: 3 }, "sect_yard")).toEqual({ ok: true });
  });

  it("the tomb needs both realm 4 and the tomb token", () => {
    const s = start();
    const token = (st: GameState): GameState => ({ ...st, bag: { ...st.bag, it_tomb_token: 1 } });
    expect(refused(s, { type: "travel", to: "tomb" }, "location_locked")).toMatchObject({
      unmet: { realmMin: 4, hasItem: "it_tomb_token" },
    });
    expect(refused({ ...s, realm: 4 }, { type: "travel", to: "tomb" }, "location_locked")).toMatchObject({
      unmet: { hasItem: "it_tomb_token" },
    });
    expect(refused(token(s), { type: "travel", to: "tomb" }, "location_locked")).toMatchObject({
      unmet: { realmMin: 4 },
    });
    expect(status(token({ ...s, realm: 4 }), "tomb")).toEqual({ ok: true });
  });

  it("every other place is open from the start, and travel takes no time", () => {
    const s = start();
    const open = travelOptions(s, data).filter((o) => o.status.ok).map((o) => o.location.id);
    expect(open).toEqual(["village_square", "inn", "market", "forest"]);
    expect(refused(s, { type: "travel", to: "home" }, "already_here")).toEqual({ code: "already_here", location: "home" });
    refused(s, { type: "travel", to: "moon_palace" }, "unknown_location");
    const moved = run(s, { type: "travel", to: "forest" });
    expect(moved.slot).toBe(0);
  });

  it("one can still walk after the day is over", () => {
    const s = { ...start(), slot: 6 };
    expect(run(s, { type: "travel", to: "market" }).location).toBe("market");
  });
});

describe("conditions: every key", () => {
  const s0 = start();
  const s: GameState = {
    ...s0,
    day: 3,
    realm: 2,
    flags: ["met_elder"],
    defeats: { m01_rat_ironfang: 3, m02_snake_mistgreen: 1 },
    equipment: { ...s0.equipment, accessory: "acc_jade_pendant" },
    bag: { ...s0.bag, acc_jade_pendant: 1 },
  };
  const holds = (c: object) => evaluateCondition(c, s, data);

  it("{} always holds", () => expect(holds({})).toBe(true));
  it("dayMin, realmMin, realmMax", () => {
    expect([holds({ dayMin: 3 }), holds({ dayMin: 4 })]).toEqual([true, false]);
    expect([holds({ realmMin: 2 }), holds({ realmMin: 3 })]).toEqual([true, false]);
    expect([holds({ realmMax: 2 }), holds({ realmMax: 1 })]).toEqual([true, false]);
  });
  it("hasItem", () => {
    expect([holds({ hasItem: "acc_jade_pendant" }), holds({ hasItem: "it_torch" })]).toEqual([true, false]);
  });
  it("statMin counts equipment (the pendant gives mind +2)", () => {
    expect(holds({ statMin: { mind: 7 } })).toBe(true);
    expect(unmetParts({ statMin: { mind: 8, body: 5 } }, s, data)).toEqual({ statMin: { mind: 8 } });
  });
  it("flags and flagsNot", () => {
    expect([holds({ flags: ["met_elder"] }), holds({ flags: ["met_elder", "x"] })]).toEqual([true, false]);
    expect(unmetParts({ flags: ["met_elder", "x"] }, s, data)).toEqual({ flags: ["x"] });
    expect([holds({ flagsNot: ["x"] }), holds({ flagsNot: ["met_elder"] })]).toEqual([true, false]);
  });
  it("defeat by count and by distinct monsters of a place, depth and tier", () => {
    const forest1 = { location: "forest", depth: 1, tier: "normal" as const };
    expect(holds({ defeat: { ...forest1, count: 4 } })).toBe(true);
    expect(holds({ defeat: { ...forest1, count: 5 } })).toBe(false);
    expect(holds({ defeat: { ...forest1, distinct: 2 } })).toBe(true);
    expect(holds({ defeat: { ...forest1, distinct: 3 } })).toBe(false);
    expect(holds({ defeat: { location: "forest", tier: "elite", count: 1 } })).toBe(false);
  });
  it("the forest depth 2 unlock from locations.json", () => {
    const unlock = data.locations.find((l) => l.id === "forest")?.depths?.[1]?.unlock ?? {};
    expect(evaluateCondition(unlock, s, data)).toBe(false);
  });
});

describe("acceptance 7: actions that cannot be done", () => {
  it("working twice in one day", () => {
    const s = run(start(), { type: "travel", to: "village_square" }, { type: "work" });
    expect(refused(s, { type: "work" }, "already_done_today")).toEqual({ code: "already_done_today", limit: 1 });
  });

  it("practising after the night slot", () => {
    let s = start();
    for (let i = 0; i < 6; i++) s = run(s, { type: "meditate" });
    expect(s.slot).toBe(6);
    refused(s, { type: "meditate" }, "day_over");
    refused(run(s, { type: "travel", to: "village_square" }), { type: "work" }, "day_over");
  });

  it("buying without enough coins", () => {
    const s = at(start(), "market");
    expect(refused(s, { type: "buy", item: "w_iron_sword", qty: 1 }, "not_enough_coins")).toEqual({
      code: "not_enough_coins",
      need: 250,
      have: 20,
    });
  });

  it("buying a new kind with a full bag; more of a kind already carried is fine", () => {
    let s = withCoins(at(start(), "market"), 10_000);
    const bag: Record<string, number> = {};
    data.items.slice(0, 20).forEach((it) => (bag[it.id] = 1));
    s = { ...s, bag: { ...bag, a_cloth_robe: 1 } };
    expect(Object.keys(s.bag)).toHaveLength(20);
    // P4-01: the market sells what locations.json lists; the tomb token is no longer one of them.
    expect(refused(s, { type: "buy", item: "it_pet_food", qty: 1 }, "bag_full")).toEqual({ code: "bag_full", capacity: 20 });
    expect(run(s, { type: "buy", item: "w_wood_sword", qty: 2 }).bag.w_wood_sword).toBe(3);
  });

  it("selling the item one wears", () => {
    const s = at(start(), "market");
    // The starting robe has no price, so wear something that has one.
    const armed = run(withCoins(s, 100), { type: "buy", item: "w_wood_sword", qty: 1 }, { type: "equip", item: "w_wood_sword" });
    expect(refused(armed, { type: "sell", item: "w_wood_sword", qty: 1 }, "item_equipped")).toEqual({
      code: "item_equipped",
      item: "w_wood_sword",
      slot: "weapon",
    });
    // A second, unworn one can go.
    const two = run(armed, { type: "buy", item: "w_wood_sword", qty: 1 });
    refused(two, { type: "sell", item: "w_wood_sword", qty: 2 }, "item_equipped");
    expect(run(two, { type: "sell", item: "w_wood_sword", qty: 1 }).bag.w_wood_sword).toBe(1);
  });

  it("upgrading the house without enough coins", () => {
    expect(refused(start(), { type: "upgrade_home" }, "not_enough_coins")).toEqual({
      code: "not_enough_coins",
      need: 400,
      have: 20,
    });
  });

  it("upgrading the house at its top level", () => {
    const s = { ...withCoins(start(), 99_999), homeLevel: 3 };
    expect(refused(s, { type: "upgrade_home" }, "home_max_level")).toEqual({ code: "home_max_level", level: 3 });
  });

  it("the rest of the reasons", () => {
    const s = start();
    refused(s, { type: "work" }, "wrong_location");
    expect(refused(s, { type: "buy", item: "w_wood_sword", qty: 1 }, "wrong_location")).toEqual({
      code: "wrong_location",
      need: "market",
    });
    const m = at(s, "market");
    refused(m, { type: "buy", item: "w_jade_sword", qty: 1 }, "not_for_sale");
    refused(m, { type: "buy", item: "nothing_here", qty: 1 }, "unknown_item");
    refused(m, { type: "sell", item: "a_cloth_robe", qty: 1 }, "cannot_sell");
    refused(m, { type: "sell", item: "w_wood_sword", qty: 1 }, "not_enough_items");
    refused(m, { type: "buy", item: "w_wood_sword", qty: 0 }, "invalid_action");
    refused(m, { type: "buy", item: "w_wood_sword", qty: 1.5 }, "invalid_action");
    refused(m, { type: "dance" } as unknown as Action, "invalid_action");
    refused(s, { type: "equip", item: "pill_heal" }, "not_equipment");
    refused(s, { type: "equip", item: "w_iron_sword" }, "not_enough_items");
    refused(s, { type: "equip", item: "a_cloth_robe" }, "already_equipped");
    refused(s, { type: "unequip", slot: "weapon" }, "slot_empty");
  });
});

describe("acceptance 8: the house", () => {
  it("level 2 practises 25 per slot and holds 40 kinds", () => {
    const s = withCoins(start(), 450);
    expect(bagCapacity(s, data)).toBe(20);
    const up = step(s, data, { type: "upgrade_home" });
    expect(up.ok).toBe(true);
    if (!up.ok) return;
    expect(up.events).toEqual([
      { type: "coins", delta: -400, total: 50 },
      { type: "home_upgraded", level: 2 },
    ]);
    expect(up.state.homeLevel).toBe(2);
    expect(up.state.slot).toBe(0);
    expect(bagCapacity(up.state, data)).toBe(40);
    const sat = run(up.state, { type: "meditate" });
    expect(sat.cultivatedQi).toBe(25);
  });
});

describe("each action", () => {
  it("work: +20 coins and one slot, with events", () => {
    const s = run(start(), { type: "travel", to: "village_square" });
    const r = step(s, data, { type: "work" });
    expect(r.ok && r.events).toEqual([
      { type: "coins", delta: 20, total: 40 },
      { type: "time_passed", day: 1, slot: "morning" },
    ]);
  });

  it("the sixth practice of a day ends it", () => {
    let s = start();
    for (let i = 0; i < 5; i++) s = run(s, { type: "meditate" });
    const r = step(s, data, { type: "meditate" });
    expect(r.ok && r.events.at(-1)).toEqual({ type: "time_passed", day: 1, slot: null });
  });

  it("sleep: any slot, next day at dawn, hp and casting qi full, daily counters cleared", () => {
    const s = { ...start(), slot: 3, hp: 1, castingQi: 0, daily: { work: 1 } };
    const r = step(s, data, { type: "sleep" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state).toMatchObject({ day: 2, slot: 0, hp: 100, castingQi: 50, daily: {} });
    expect(r.events).toEqual([
      { type: "new_day", day: 2 },
      { type: "restored", hp: 100, castingQi: 50 },
    ]);
  });

  it("buy and sell: price, half the price rounded down, free", () => {
    const s = withCoins(at(start(), "market"), 300);
    const bought = run(s, { type: "buy", item: "w_wood_sword", qty: 3 });
    expect(bought.coins).toBe(300 - 90);
    expect(bought.bag.w_wood_sword).toBe(3);
    const sold = run(bought, { type: "sell", item: "w_wood_sword", qty: 3 });
    expect(sold.coins).toBe(210 + 45);
    expect(sold.bag).not.toHaveProperty("w_wood_sword");
    expect(sold.slot).toBe(0);
  });

  it("equip and unequip: anywhere, free, stats include the gear, the worn item stays in the bag", () => {
    const s = run(withCoins(at(start(), "market"), 500), { type: "buy", item: "a_leather_armor", qty: 1 });
    const r = step(s, data, { type: "equip", item: "a_leather_armor" });
    expect(r.ok && r.events).toEqual([{ type: "equipped", slot: "armor", item: "a_leather_armor", replaced: "a_cloth_robe" }]);
    const worn = run(s, { type: "equip", item: "a_leather_armor" }, { type: "travel", to: "home" });
    expect(combatStats(worn, data)).toEqual({ maxHp: 100, maxCastingQi: 50, atk: 10, def: 10, spd: 13 });
    expect(worn.bag).toEqual({ a_cloth_robe: 1, a_leather_armor: 1 });
    const bare = run(worn, { type: "unequip", slot: "armor" });
    expect(combatStats(bare, data).def).toBe(5);
    expect(bare.equipment.armor).toBeNull();
  });

  it("taking off a qiMax item lowers the current casting qi to the new max", () => {
    const s0 = start();
    const s: GameState = {
      ...s0,
      bag: { ...s0.bag, a_sect_robe: 1 },
      equipment: { ...s0.equipment, armor: "a_sect_robe" },
      castingQi: 60,
    };
    expect(combatStats(s, data).maxCastingQi).toBe(60);
    expect(run(s, { type: "unequip", slot: "armor" }).castingQi).toBe(50);
  });

  it("never changes its input", () => {
    const s = start();
    const frozen = structuredClone(s);
    run(s, { type: "meditate" }, { type: "travel", to: "market" });
    step(s, data, { type: "meditate" });
    expect(s).toEqual(frozen);
  });
});

describe("placeActions: what the buttons of a place show", () => {
  it("home on day 1", () => {
    const list = placeActions(start(), data);
    // P3-08: time as a number of slots, and the breakthrough as a screen of its own.
    expect(list.map((a) => [a.id, a.kind, a.slots, a.status.ok])).toEqual([
      ["meditate", "act", 1, true],
      ["sleep", "act", 0, true],
      ["storage", "panel", 0, true],
      ["upgrade_home", "act", 0, false],
      ["breakthrough", "screen", 1, true],
      // P4-01: the house's furnace (the brew screen says there is none before level 3)
      ["home_brew", "panel", 0, true],
      // P4-08: training a core stat opens its own page; a session is one slot.
      ["train_stat", "screen", 1, true],
    ]);
    expect(list[4]?.screen).toBe("breakthrough");
    expect(list[0]?.label).toBe("นั่งฝึก");
    expect(list[2]?.panel).toBe("storage");
    expect(list[3]?.status).toEqual({ ok: false, reason: { code: "not_enough_coins", need: 400, have: 20 } });
  });

  it("the village square after work, and a place whose actions open later", () => {
    const s = run(start(), { type: "travel", to: "village_square" }, { type: "work" });
    expect(placeActions(s, data).map((a) => a.status)).toEqual([
      { ok: false, reason: { code: "already_done_today", limit: 1 } },
      // talk opens in P3-01; the board stays closed.
      { ok: true },
      { ok: false, reason: { code: "not_open_yet", phase: 3 } },
      // ON-09: the road list opens as a panel.
      { ok: true },
    ]);
    const forest = placeActions(run(s, { type: "travel", to: "forest" }), data);
    // The hunt button opens the hunting screen (P2-03); explore opens its depth list (P3-01); gather is still closed.
    expect(forest.map((a) => [a.id, a.kind, a.panel])).toEqual([
      ["hunt", "panel", "hunt"],
      ["gather", "closed", null],
      ["explore", "panel", "explore"],
    ]);
  });

  it("every place lists its actions, in data order, and every act button works", () => {
    for (const loc of data.locations) {
      const s: GameState = { ...start(), day: 2, location: loc.id, coins: 99_999 };
      const list = placeActions(s, data);
      expect(list.map((a) => a.id)).toEqual(loc.actions.map((a) => a.id));
      for (const a of list) if (a.kind === "act" && a.action) expect(step(s, data, a.action).ok).toBe(a.status.ok);
    }
  });
});
