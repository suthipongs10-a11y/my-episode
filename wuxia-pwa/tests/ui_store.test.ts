// The screens' store: it starts and plays a game through the engine, tells the
// player what happened, and saves. Run against an in-memory save slot.
import { describe, expect, it } from "vitest";
import { gameData as realData } from "../src/data";

// Rules tests: the real data without its story events (see tests/events_content.test.ts).
const gameData = { ...realData, events: [] };
import { loadGame, newGame, newLegacy, serializeGame } from "../src/engine";
import { createMemoryStore, type SaveStore } from "../src/platform/saveStore";
import { createGameStore } from "../src/ui/store/gameStore";

function make(saves: SaveStore = createMemoryStore(), seed = 42) {
  const store = createGameStore({ data: gameData, saves, newSeed: () => seed });
  return { store, saves };
}

async function started(protagonist: "p_male" | "p_female" = "p_female") {
  const m = make();
  await m.store.getState().boot();
  await m.store.getState().startNew(protagonist);
  return m;
}

const lines = (m: ReturnType<typeof make>) => m.store.getState().narration?.lines ?? [];

describe("start-up", () => {
  it("an empty slot gives no game and offers a new one", async () => {
    const { store } = make();
    expect(store.getState().slot.status).toBe("loading");
    await store.getState().boot();
    expect(store.getState().slot.status).toBe("empty");
    expect(store.getState().game).toBeNull();
  });

  it("a good save is loaded and continuing plays it", async () => {
    const saves = createMemoryStore();
    const state = newGame(gameData, { seed: 7, protagonist: "p_male" });
    await saves.save(serializeGame(state));
    const { store } = make(saves);
    await store.getState().boot();
    expect(store.getState().slot.status).toBe("ready");
    store.getState().continueGame();
    expect(store.getState().game).toEqual(state);
    expect(store.getState().screen).toBe("play");
  });

  it.each([
    ["not json", "{oops", "corrupt"],
    ["wrong shape", JSON.stringify({ game: "wuxia-pwa", version: 1, state: { day: "x" } }), "invalid_shape"],
    ["a newer game", JSON.stringify({ game: "wuxia-pwa", version: 99, state: {} }), "too_new"],
  ])("%s: does not hang, says so, and leaves the save where it is", async (_name, text, code) => {
    const saves = createMemoryStore();
    await saves.save(text);
    const { store } = make(saves);
    await store.getState().boot();
    expect(store.getState().slot).toEqual({ status: "unreadable", problem: code });
    expect(store.getState().game).toBeNull();
    expect(await saves.load()).toBe(text);
  });

  it("a slot that cannot even be read is reported, not thrown", async () => {
    const broken: SaveStore = {
      ...createMemoryStore(),
      load: async () => {
        throw new Error("denied");
      },
    };
    const { store } = make(broken);
    await store.getState().boot();
    expect(store.getState().slot).toEqual({ status: "unreadable", problem: "read_failed" });
  });

  it("boot twice reads once", async () => {
    let reads = 0;
    const saves = createMemoryStore();
    const counting: SaveStore = { ...saves, load: async () => (reads++, saves.load()) };
    const { store } = make(counting);
    await Promise.all([store.getState().boot(), store.getState().boot()]);
    expect(reads).toBe(1);
  });
});

describe("a new game", () => {
  it("starts at home, day 1, dawn, 20 coins, with the seed the screen gave", async () => {
    const { store } = await started("p_male");
    const g = store.getState().game;
    expect(g).not.toBeNull();
    expect(g?.location).toBe("home");
    expect(g?.day).toBe(1);
    expect(g?.slot).toBe(0);
    expect(g?.coins).toBe(20);
    expect(g?.origin).toEqual({ seed: 42, protagonist: "p_male", city: "c_jade_stream", legacy: newLegacy() }); // ON-02: a local game is born in the home city
    expect(store.getState().screen).toBe("play");
  });

  it("is written to the save slot", async () => {
    const { store, saves } = await started();
    const text = await saves.load();
    expect(text).not.toBeNull();
    const loaded = loadGame(text ?? "");
    expect(loaded.ok && loaded.state).toEqual(store.getState().game);
  });

  it("asks first when the slot holds a save, and changes nothing until told", async () => {
    const saves = createMemoryStore();
    const old = serializeGame(newGame(gameData, { seed: 1, protagonist: "p_male" }));
    await saves.save(old);
    const { store } = make(saves);
    await store.getState().boot();
    expect(await store.getState().startNew("p_female")).toBe("needs_confirm");
    expect(store.getState().game).toBeNull();
    expect(await saves.load()).toBe(old);
    expect(await store.getState().startNew("p_female", true)).toBe("started");
    expect(await saves.load()).not.toBe(old);
  });

  it("asks first when the slot holds an unreadable save, and keeps it until told", async () => {
    const saves = createMemoryStore();
    await saves.save("garbage");
    const { store } = make(saves);
    await store.getState().boot();
    expect(await store.getState().startNew("p_male")).toBe("needs_confirm");
    expect(await saves.load()).toBe("garbage");
    await store.getState().startNew("p_male", true);
    expect(await saves.load()).not.toBe("garbage");
  });

  it("does not start before the slot has been read", async () => {
    const { store } = make();
    expect(await store.getState().startNew("p_male")).toBe("not_ready");
    expect(store.getState().game).toBeNull();
  });
});

describe("playing", () => {
  it("walk to the square and work once: coins 40, morning, a Thai message, then refused with a reason", async () => {
    const m = await started();
    const { store } = m;
    expect(store.getState().perform({ type: "travel", to: "village_square" })).toBe(true);
    expect(store.getState().perform({ type: "work" })).toBe(true);
    const g = store.getState().game;
    expect(g?.coins).toBe(40);
    expect(g?.slot).toBe(1);
    expect(lines(m).join("")).toMatch(/[฀-๿]/);
    expect(lines(m).length).toBeLessThanOrEqual(3);
    expect(store.getState().narration?.tone).toBe("ok");

    expect(store.getState().perform({ type: "work" })).toBe(false);
    expect(store.getState().narration?.tone).toBe("warn");
    expect(lines(m)).toHaveLength(1);
    expect(store.getState().game).toBe(g);
  });

  it("meditate at home adds 15 cultivated qi, and sleeping makes day 2 at dawn", async () => {
    const m = await started();
    const { store } = m;
    store.getState().perform({ type: "meditate" });
    expect(store.getState().game?.cultivatedQi).toBe(15);
    store.getState().perform({ type: "sleep" });
    expect(store.getState().game?.day).toBe(2);
    expect(store.getState().game?.slot).toBe(0);
  });

  it("saves after every success and not after a refusal", async () => {
    const writes: string[] = [];
    const mem = createMemoryStore();
    const saves: SaveStore = { ...mem, save: async (t) => (writes.push(t), mem.save(t)) };
    const { store } = make(saves);
    await store.getState().boot();
    await store.getState().startNew("p_female");
    expect(writes).toHaveLength(1);
    store.getState().perform({ type: "meditate" });
    store.getState().perform({ type: "work" }); // wrong place: refused
    store.getState().perform({ type: "sleep" });
    await store.getState().whenSaved();
    expect(writes).toHaveLength(3);
    const last = loadGame(writes[2] ?? "");
    expect(last.ok && last.state.day).toBe(2);
  });

  it("the slot always ends holding the last state, whatever order the writes finish in", async () => {
    const mem = createMemoryStore();
    let n = 0;
    const slow: SaveStore = {
      ...mem,
      save: async (t) => {
        // early writes are slower than later ones
        await new Promise((r) => setTimeout(r, Math.max(0, 15 - 5 * n++)));
        await mem.save(t);
      },
    };
    const { store } = make(slow);
    await store.getState().boot();
    await store.getState().startNew("p_male");
    store.getState().perform({ type: "meditate" });
    store.getState().perform({ type: "sleep" });
    await store.getState().whenSaved();
    const loaded = loadGame((await mem.load()) ?? "");
    expect(loaded.ok && loaded.state).toEqual(store.getState().game);
  });

  it("a save that fails is remembered, does not stop the game, and clears when a later save works", async () => {
    const mem = createMemoryStore();
    let fail = false;
    const flaky: SaveStore = {
      ...mem,
      save: async (t) => {
        if (fail) throw new Error("disk full");
        await mem.save(t);
      },
    };
    const { store } = make(flaky);
    await store.getState().boot();
    await store.getState().startNew("p_male");
    fail = true;
    expect(store.getState().perform({ type: "meditate" })).toBe(true);
    await store.getState().whenSaved();
    expect(store.getState().saveFailed).toBe(true);
    expect(store.getState().game?.cultivatedQi).toBe(15);
    fail = false;
    store.getState().perform({ type: "sleep" });
    await store.getState().whenSaved();
    expect(store.getState().saveFailed).toBe(false);
  });

  it("refuse() shows a reason without touching the game", async () => {
    const m = await started();
    const before = m.store.getState().game;
    m.store.getState().refuse({ code: "not_open_yet", phase: 3 });
    expect(m.store.getState().game).toBe(before);
    expect(m.store.getState().narration?.tone).toBe("warn");
  });

  it("does nothing without a game", () => {
    const { store } = make();
    expect(store.getState().perform({ type: "sleep" })).toBe(false);
  });

  it("a panel opens its own screen and says which", async () => {
    const m = await started();
    m.store.getState().openPanel({ id: "trade", title: "ซื้อขายของ" });
    expect(m.store.getState().screen).toBe("panel");
    expect(m.store.getState().panel).toEqual({ id: "trade", title: "ซื้อขายของ" });
  });
});

describe("close and reopen", () => {
  it("a second store reading the same slot continues with the same game", async () => {
    const m = await started();
    m.store.getState().perform({ type: "travel", to: "village_square" });
    m.store.getState().perform({ type: "work" });
    await m.store.getState().whenSaved();
    const again = make(m.saves);
    await again.store.getState().boot();
    again.store.getState().continueGame();
    expect(again.store.getState().game).toEqual(m.store.getState().game);
  });
});
