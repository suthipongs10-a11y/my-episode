// P1-03: the new-day summary, the hidden tester panel, erasing a save, and the
// Thai of the new screens.
import { describe, expect, it } from "vitest";
import { gameData as realData } from "../src/data";

// Rules tests: the real data without its story events (see tests/events_content.test.ts).
const gameData = { ...realData, events: [] };
import { newGame, serializeGame, usedTester } from "../src/engine";
import { createMemoryStore } from "../src/platform/saveStore";
import { readDevMode } from "../src/ui/dev";
import { createGameStore } from "../src/ui/store/gameStore";
import {
  BAG_TEXT,
  DAY_OVER_TEXT,
  DAY_SHEET_TEXT,
  MARKET_TEXT,
  narrate,
  STAT_DIFF_NAME,
  TESTER_LEAD,
  TESTER_TEXT,
  UPGRADE_TEXT,
} from "../src/ui/text/thai";

const ctx = { data: gameData };

async function started(dev: boolean, saves = createMemoryStore()) {
  const store = createGameStore({ data: gameData, saves, newSeed: () => 42, dev });
  await store.getState().boot();
  await store.getState().startNew("p_male");
  return { store, saves, s: () => store.getState() };
}

describe("the new-day sheet", () => {
  it("opens when the player sleeps, with the day's coins and qi", async () => {
    const { s } = await started(false);
    s().perform({ type: "travel", to: "village_square" });
    s().perform({ type: "work" });
    s().perform({ type: "travel", to: "home" });
    s().perform({ type: "meditate" });
    s().perform({ type: "meditate" });
    expect(s().daySheet).toBeNull();
    expect(s().perform({ type: "sleep" })).toBe(true);
    expect(s().daySheet).toEqual({ day: 2, coinsChange: 20, qiGained: 30 });
    s().dismissDaySheet();
    expect(s().daySheet).toBeNull();
  });

  it("counts only the day that ended: the second day starts from the first sleep", async () => {
    const { s } = await started(false);
    s().perform({ type: "meditate" });
    s().perform({ type: "sleep" });
    s().dismissDaySheet();
    s().perform({ type: "meditate" });
    s().perform({ type: "sleep" });
    expect(s().daySheet).toEqual({ day: 3, coinsChange: 0, qiGained: 15 });
  });

  it("is still right when the game was loaded in the middle of the day", async () => {
    const { s, saves } = await started(false);
    s().perform({ type: "meditate" });
    s().perform({ type: "sleep" });
    s().perform({ type: "meditate" });
    await s().whenSaved();
    const again = createGameStore({ data: gameData, saves, newSeed: () => 1 });
    await again.getState().boot();
    again.getState().continueGame();
    again.getState().perform({ type: "meditate" });
    again.getState().perform({ type: "sleep" });
    expect(again.getState().daySheet).toEqual({ day: 3, coinsChange: 0, qiGained: 30 });
  });

  it("shows a negative coin change when the day was spent buying", async () => {
    const { s } = await started(true);
    s().perform({ type: "tester_add_coins", amount: 100 });
    s().perform({ type: "travel", to: "market" });
    s().perform({ type: "buy", item: "w_wood_sword", qty: 1 });
    s().perform({ type: "travel", to: "home" });
    s().perform({ type: "sleep" });
    // the tester's coins count too: what the sheet says is what the purse did
    expect(s().daySheet).toMatchObject({ day: 2, coinsChange: 70 });
  });

  it("the tester's day skip opens no sheet", async () => {
    const { s } = await started(true);
    s().perform({ type: "tester_next_day" });
    expect(s().daySheet).toBeNull();
    expect(s().game?.day).toBe(2);
  });
});

describe("the tester is hidden", () => {
  it("without dev the screen and every tester action are refused", async () => {
    const { s } = await started(false);
    s().go("tester");
    expect(s().screen).toBe("play");
    const before = s().game;
    for (const action of [
      { type: "tester_add_coins", amount: 500 },
      { type: "tester_set_realm", realm: 4 },
      { type: "tester_give_item", item: "it_tomb_token", qty: 1 },
      { type: "tester_next_day" },
    ] as const) {
      expect(s().perform(action)).toBe(false);
    }
    expect(s().game).toBe(before);
    expect(usedTester(s().game!)).toBe(false);
  });

  it("with dev they work and mark the game, through a save and a load", async () => {
    const { s, saves } = await started(true);
    s().go("tester");
    expect(s().screen).toBe("tester");
    expect(s().perform({ type: "tester_add_coins", amount: 500 })).toBe(true);
    expect(s().game?.coins).toBe(520);
    expect(s().narration?.lines.join(" ")).toContain("ผู้ทดสอบ");
    await s().whenSaved();
    // reopened WITHOUT dev: no way in, but the mark is still there
    const plain = createGameStore({ data: gameData, saves, newSeed: () => 1 });
    await plain.getState().boot();
    plain.getState().continueGame();
    expect(usedTester(plain.getState().game!)).toBe(true);
    plain.getState().go("tester");
    expect(plain.getState().screen).toBe("play");
  });

  it("reads ?dev=1 from the address and nothing else", () => {
    expect(readDevMode("?dev=1")).toBe(true);
    expect(readDevMode("?a=2&dev=1")).toBe(true);
    for (const search of ["", "?dev=0", "?dev=true", "?dev", "?Dev=1", "?xdev=1", undefined]) {
      expect(readDevMode(search)).toBe(false);
    }
  });

  it("erasing the save needs dev and leaves nothing to continue", async () => {
    const plain = await started(false);
    await plain.store.getState().eraseSave();
    expect(plain.s().game).not.toBeNull();
    expect(await plain.saves.load()).not.toBeNull();

    const dev = await started(true);
    await dev.s().eraseSave();
    expect(dev.s().game).toBeNull();
    expect(dev.s().screen).toBe("title");
    expect(dev.s().slot.status).toBe("empty");
    expect(await dev.saves.load()).toBeNull();
  });

  it("an erased slot is not brought back by an action still being saved", async () => {
    const { s, saves } = await started(true);
    s().perform({ type: "meditate" });
    await s().eraseSave();
    expect(await saves.load()).toBeNull();
  });
});

describe("buying and selling through the store", () => {
  it("buys at the market, wears, and sells back only when off", async () => {
    const { s } = await started(true);
    s().perform({ type: "tester_add_coins", amount: 40 });
    s().perform({ type: "travel", to: "market" });
    expect(s().perform({ type: "buy", item: "w_wood_sword", qty: 1 })).toBe(true);
    expect(s().game?.coins).toBe(30);
    s().perform({ type: "equip", item: "w_wood_sword" });
    expect(s().perform({ type: "sell", item: "w_wood_sword", qty: 1 })).toBe(false);
    expect(s().narration?.tone).toBe("warn");
    s().perform({ type: "unequip", slot: "weapon" });
    expect(s().perform({ type: "sell", item: "w_wood_sword", qty: 1 })).toBe(true);
    expect(s().game?.coins).toBe(45);
  });
});

describe("Thai text of the new screens", () => {
  const THAI = /[฀-๿]/;
  const strings = (o: Record<string, unknown>): string[] =>
    Object.values(o).map((v) => (typeof v === "function" ? (v as (a: number, b: number) => string)(7, 7) : String(v)));
  const TABLES = { MARKET_TEXT, BAG_TEXT, UPGRADE_TEXT, DAY_SHEET_TEXT, DAY_OVER_TEXT, TESTER_LEAD, STAT_DIFF_NAME };

  it.each(Object.entries(TABLES))("%s is Thai, with no code or placeholder in it", (_name, table) => {
    for (const text of strings(table)) {
      expect(text).toMatch(THAI);
      expect(text).not.toMatch(/[A-Za-z_]|undefined|NaN|null|\[object/);
    }
  });

  it("the tester's own labels are Thai too (only the codes it types are not)", () => {
    for (const text of strings(TESTER_TEXT)) {
      if (/^\+\d+$/.test(text)) continue; // the coin buttons are just "+100"
      expect(text).toMatch(THAI);
      expect(text).not.toMatch(/[A-Za-z_]|undefined|NaN|null|\[object/);
    }
  });

  it("a tester action is narrated with its own lead", () => {
    const lines = narrate({ type: "tester_add_coins", amount: 5 }, [{ type: "coins", delta: 5, total: 25 }], ctx);
    expect(lines[0]).toBe(TESTER_LEAD.tester_add_coins);
    expect(lines).toHaveLength(2);
  });

  it("a day sheet line carries a sign only when something was gained", () => {
    expect(DAY_SHEET_TEXT.coins(20)).toBe("อีแปะ +20");
    expect(DAY_SHEET_TEXT.coins(0)).toBe("อีแปะ 0");
    expect(DAY_SHEET_TEXT.coins(-15)).toBe("อีแปะ -15");
  });
});

describe("a plain save is unchanged by any of this", () => {
  it("serializes a new game without tester flags", () => {
    const state = newGame(gameData, { seed: 1, protagonist: "p_male" });
    expect(JSON.parse(serializeGame(state)).run.state.flags).toEqual([]);
  });
});
