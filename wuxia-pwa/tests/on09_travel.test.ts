// ON-09: travel between the cities. The save (v14 -> v15), the road table, a
// journey in the engine and through /api/act, what stays the home city's
// (members, chat, boards) and what follows the city the player stands in
// (the forest's beasts, eggs, quest steps), the money loop over every road,
// the refusals, and the wanderers that are in a city only on some days.
// Every number is read from the data, never written here.
import { describe, expect, it } from "vitest";
import { combatStats, type GameState, journeyOptions, loadRun, newGame, RUN_SAVE_VERSION, serializeRun, step, type StepEvent } from "../src/engine";
import { huntPool } from "../src/engine/combat/hunting";
import { routeBetween } from "../src/engine/journey";
import { placeRefusal, stepPlace } from "../src/engine/quest";
import { eggFinds } from "../src/engine/pet";
import { migrateRunV14toV15 } from "../src/engine/save";
import { inCityToday } from "../src/engine/wanderer";
import type { GameData } from "../src/schema";
import type { Quest, QuestBook, Wanderer } from "../src/schema/quest";
import { travelIssues } from "../src/schema/world";
import { handle } from "../server/api";
import { serverQuests } from "../server/questData";
import { data as eventless } from "./engine_helpers";
import { call, makeWorld, type Player, player, put, runOf, type World } from "./quest_helpers";

const data: GameData = eventless;
const travel = data.world.empire.travel;
const CITIES = data.world.cities.map((c) => c.id);
const SQUARE = travel.from;
const INN = travel.inn.place;
const SLOT = { dawn: 0, morning: 1, noon: 2, afternoon: 3, evening: 4, night: 5 } as const;

/** A run born in `city`, at realm 4, standing at the village square with coins to spare. */
function born(city: string, extra: Partial<GameState> = {}): GameState {
  const s = newGame(data, { seed: 9, protagonist: "p_female", city });
  const max = combatStats({ ...s, realm: 4 }, data);
  return { ...s, realm: 4, hp: max.maxHp, coins: 5000, homeLevel: 3, location: SQUARE, ...extra };
}

function act(state: GameState, action: Parameters<typeof step>[2]): { state: GameState; events: StepEvent[] } {
  const r = step(state, data, action);
  if (!r.ok) expect.fail(`${JSON.stringify(action)} refused: ${JSON.stringify(r.reason)}`);
  return { state: r.state, events: r.events };
}

const refusal = (state: GameState, action: Parameters<typeof step>[2]) => {
  const r = step(state, data, action);
  return r.ok ? null : r.reason;
};

/** Two different cities with their road. */
const ROADS = CITIES.flatMap((a) => CITIES.filter((b) => b !== a).map((b) => [a, b] as const));

// ---------------------------------------------------------------------------
// Criterion 1: the save

describe("ON-09 save v15 (criterion 1)", () => {
  it("a version 14 run loads as 15 with the player in their home city", () => {
    expect(RUN_SAVE_VERSION).toBe(15);
    const s = born("c_amber_sand");
    const text = JSON.parse(serializeRun(s));
    const v14 = text.state as Record<string, unknown>;
    delete v14.cityNow;
    expect(migrateRunV14toV15(structuredClone(v14))).toMatchObject({ city: "c_amber_sand", cityNow: "c_amber_sand" });
    text.version = 14;
    const loaded = loadRun(JSON.stringify(text));
    expect(loaded.ok && loaded.fromVersion).toBe(14);
    if (!loaded.ok) return;
    expect(loaded.run.cityNow).toBe(loaded.run.city);
    expect(loaded.run.cityNow).toBe("c_amber_sand");
  });

  it("a new game starts in its home city", () => {
    for (const c of CITIES) expect(newGame(data, { seed: 1, protagonist: "p_male", city: c }).cityNow).toBe(c);
  });
});

// ---------------------------------------------------------------------------
// Criterion 2: the road table

describe("ON-09 roads (criterion 2)", () => {
  const places = new Set(data.locations.map((l) => l.id));

  it("every two of the five cities have one road, the same both ways", () => {
    expect(CITIES).toHaveLength(5);
    expect(travelIssues(travel, CITIES, places)).toEqual([]);
    for (const [a, b] of ROADS) {
      const road = routeBetween(data, a, b);
      expect(road, `${a} -> ${b}`).toBeDefined();
      expect(routeBetween(data, b, a)).toBe(road);
    }
    expect(travel.routes).toHaveLength(10);
  });

  it("the check fails when any one road is missing", () => {
    travel.routes.forEach((_, i) => {
      const less = { ...travel, routes: travel.routes.filter((_r, j) => j !== i) };
      const issues = travelIssues(less, CITIES, places);
      expect(issues.length, `without road ${i}`).toBeGreaterThan(0);
    });
  });

  it("the check fails on a road given twice, a road to itself, and an unknown city", () => {
    const r0 = travel.routes[0]!;
    const twice = { ...travel, routes: [...travel.routes, { ...r0, between: [r0.between[1], r0.between[0]] as [string, string] }] };
    expect(travelIssues(twice, CITIES, places).length).toBeGreaterThan(0);
    const self = { ...travel, routes: [...travel.routes, { ...r0, between: [r0.between[0], r0.between[0]] as [string, string] }] };
    expect(travelIssues(self, CITIES, places).length).toBeGreaterThan(0);
    const unknown = { ...travel, routes: [...travel.routes, { ...r0, between: [r0.between[0], "c_nowhere"] as [string, string] }] };
    expect(travelIssues(unknown, CITIES, places).length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Criterion 3: a journey (engine)

describe("ON-09 journey (engine, criterion 3)", () => {
  it("every road: coins and days as the table says, at the village square of the city, home unchanged", () => {
    for (const [a, b] of ROADS) {
      const road = routeBetween(data, a, b)!;
      const s = born(a, { slot: SLOT.noon });
      const { state: t, events } = act(s, { type: "journey", to: b });
      expect(t.coins, `${a} -> ${b}`).toBe(s.coins - road.coins);
      expect(t.day).toBe(s.day + road.days);
      expect(t.slot).toBe(0);
      expect(t.location).toBe(SQUARE);
      expect(t.cityNow).toBe(b);
      expect(t.city).toBe(a);
      expect(events).toContainEqual({ type: "journeyed", from: a, to: b, days: road.days, coins: road.coins });
    }
  });

  it("the days on the road are days like any other: statuses run down as when sleeping", () => {
    const s = born("c_jade_stream");
    const far = CITIES.find((c) => (routeBetween(data, "c_jade_stream", c)?.days ?? 0) > 1)!;
    const road = routeBetween(data, "c_jade_stream", far)!;
    const status = data.statuses[0]!;
    const withStatus: GameState = { ...s, dayStatuses: { [status.id]: road.days + 2 } };
    const t = act(withStatus, { type: "journey", to: far }).state;
    expect(t.dayStatuses[status.id]).toBe(2);
    expect(t.day).toBe(s.day + road.days);
  });

  it("the road list shows every city with its days and coins, and the one here without a road", () => {
    const s = born("c_iron_cliff");
    const list = journeyOptions(s, data);
    expect(list.map((o) => o.city)).toEqual(CITIES);
    for (const o of list) {
      if (o.city === "c_iron_cliff") {
        expect(o).toMatchObject({ here: true, home: true, status: { ok: false, reason: { code: "same_city" } } });
      } else {
        const road = routeBetween(data, "c_iron_cliff", o.city)!;
        expect(o).toMatchObject({ here: false, days: road.days, coins: road.coins, status: { ok: true } });
      }
    }
  });

  it("away from home the inn is the bed, for its price, and the day begins again", () => {
    const s = act(born("c_jade_stream"), { type: "journey", to: "c_iron_cliff" }).state;
    const at = act({ ...s, slot: SLOT.night, hp: 1 }, { type: "travel", to: INN }).state;
    const { state: slept, events } = act(at, { type: "inn_rest" });
    expect(slept.coins).toBe(at.coins - travel.inn.coins);
    expect(slept.day).toBe(at.day + 1);
    expect(slept.slot).toBe(0);
    expect(slept.hp).toBe(combatStats(slept, data).maxHp);
    expect(events).toContainEqual({ type: "inn_rested", place: INN, coins: travel.inn.coins });
  });

  it("a player stranded at night with less than the inn's price still gets the bed, for all they have", () => {
    const s = act(born("c_jade_stream"), { type: "journey", to: "c_iron_cliff" }).state;
    const at = act({ ...s, slot: SLOT.night }, { type: "travel", to: INN }).state;
    const poor = { ...at, slot: 6, coins: travel.inn.coins - 1 };
    const slept = act(poor, { type: "inn_rest" }).state;
    expect(slept.coins).toBe(0);
    // Before the day is over, the price is the price.
    expect(refusal({ ...at, coins: travel.inn.coins - 1 }, { type: "inn_rest" })).toMatchObject({ code: "no_coins" });
  });

  it("a defeat away from home carries the player to the inn, not to a house that is not there", async () => {
    const { carriedTo } = await import("../src/engine/journey");
    const s = act(born("c_jade_stream"), { type: "journey", to: "c_iron_cliff" }).state;
    expect(carriedTo(s, data)).toBe(INN);
    expect(carriedTo(born("c_jade_stream"), data)).toBe("home");
  });
});

// ---------------------------------------------------------------------------
// Criterion 8: the refusals

describe("ON-09 refusals (criterion 8)", () => {
  it("no_coins: the road costs more than the purse", () => {
    const road = routeBetween(data, "c_jade_stream", "c_iron_cliff")!;
    const s = born("c_jade_stream", { coins: road.coins - 1 });
    expect(refusal(s, { type: "journey", to: "c_iron_cliff" })).toEqual({ code: "no_coins", need: road.coins, have: road.coins - 1 });
  });

  it("same_city: no road to where the player stands", () => {
    expect(refusal(born("c_jade_stream"), { type: "journey", to: "c_jade_stream" })).toEqual({ code: "same_city", city: "c_jade_stream" });
    const away = act(born("c_jade_stream"), { type: "journey", to: "c_amber_sand" }).state;
    expect(refusal(away, { type: "journey", to: "c_amber_sand" })).toEqual({ code: "same_city", city: "c_amber_sand" });
    // The way home is open.
    expect(refusal(away, { type: "journey", to: "c_jade_stream" })).toBeNull();
  });

  it("a journey starts only at the village square, and never to a city that is not in the data", () => {
    expect(refusal(born("c_jade_stream", { location: "market" }), { type: "journey", to: "c_iron_cliff" })).toMatchObject({ code: "wrong_location" });
    expect(refusal(born("c_jade_stream"), { type: "journey", to: "c_nowhere" })).toEqual({ code: "unknown_city", city: "c_nowhere" });
  });

  it("a quest step set in a yard closed to the player is met at the square; the yard stays closed", () => {
    const yard = data.locations.find((l) => l.sect !== undefined)!;
    const stepAt = { n: 1, place: yard.id, city: "c_iron_cliff", time: ["dawn", "morning", "noon", "afternoon", "evening", "night"] } as unknown as Quest["steps"][number];
    const away = act(born("c_jade_stream"), { type: "journey", to: "c_iron_cliff" }).state;
    expect(stepPlace(away, data, stepAt)).toBe(SQUARE);
    expect(placeRefusal(away, { kind: "relic" }, stepAt, data)).toBeNull();
    expect(refusal(away, { type: "travel", to: yard.id })?.code).toBe("not_your_sect");
    // A native of the city does the step in the yard itself, not at the square.
    expect(stepPlace(born("c_iron_cliff"), data, stepAt)).toBe(yard.id);
    expect(placeRefusal(born("c_iron_cliff"), { kind: "relic" }, stepAt, data)).toMatchObject({ code: "wrong_place", need: yard.id });
  });

  it("no quest step is set in the house, which no visitor can enter", () => {
    for (const q of serverQuests.lines) for (const s of q.steps) expect(`${q.id}:${s.place}`).not.toBe(`${q.id}:home`);
  });

  it("not_your_sect: another city's sect yard is closed to a player who is not its disciple", () => {
    const yard = data.locations.find((l) => l.sect !== undefined)!;
    const away = act(born("c_jade_stream"), { type: "journey", to: "c_iron_cliff" }).state;
    expect(refusal(away, { type: "travel", to: yard.id })).toEqual({ code: "not_your_sect", city: "c_iron_cliff" });
    // At home the yard is as it always was.
    expect(refusal(born("c_iron_cliff"), { type: "travel", to: yard.id })?.code).not.toBe("not_your_sect");
  });

  it("not_home_city: the house is at home only; the inn, the market, the apothecary, the forest stay open", () => {
    const away = act(born("c_jade_stream"), { type: "journey", to: "c_iron_cliff" }).state;
    expect(refusal(away, { type: "travel", to: "home" })).toEqual({ code: "not_home_city", city: "c_jade_stream" });
    for (const place of [INN, "market", "apothecary", "forest"]) {
      if (!data.locations.some((l) => l.id === place)) continue;
      expect(refusal(away, { type: "travel", to: place }), place).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// Criterion 5: the forest follows the city the player stands in

describe("ON-09 the forest and the eggs are the city's here (criterion 5)", () => {
  const forest = data.locations.find((l) => l.id === "forest")!;
  const depths = (forest.depths ?? []).map((d) => d.depth);
  const pools = (s: GameState) => depths.map((d) => huntPool(s, data, d).map((m) => m.id).sort());

  it("after a journey the beasts and eggs are those of a native of that city, not of home", () => {
    const home = "c_jade_stream";
    let differs = false;
    for (const there of CITIES.filter((c) => c !== home)) {
      const away = act(born(home), { type: "journey", to: there }).state;
      const native = born(there);
      expect(pools(away), there).toEqual(pools(native));
      expect(eggFinds(away, data)).toEqual(eggFinds(native, data));
      if (JSON.stringify(pools(away)) !== JSON.stringify(pools(born(home)))) differs = true;
    }
    // The test means something: some city's forest is not home's.
    expect(differs).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Criterion 7: the money loop

describe("ON-09 no money from the road (criterion 7)", () => {
  const shops = data.locations.filter((l) => l.shop !== undefined);

  function buyEverything(s: GameState): { state: GameState; bought: string[] } {
    let st = s;
    const bought: string[] = [];
    for (const place of shops) {
      const moved = step(st, data, { type: "travel", to: place.id });
      if (!moved.ok) continue;
      st = moved.state;
      for (const sale of place.shop!.sells) {
        const r = step(st, data, { type: "buy", item: sale.item, qty: 1 });
        if (!r.ok) continue;
        st = r.state;
        bought.push(sale.item);
      }
    }
    return { state: st, bought };
  }

  function sellEverything(s: GameState, items: readonly string[]): GameState {
    let st = s;
    for (const place of shops) {
      const moved = step(st, data, { type: "travel", to: place.id });
      if (!moved.ok) continue;
      st = moved.state;
      for (const item of items) {
        if ((st.bag[item] ?? 0) === 0) continue;
        const r = step(st, data, { type: "sell", item, qty: st.bag[item]! });
        if (r.ok) st = r.state;
      }
    }
    return st;
  }

  it("buy all a city's shops sell, travel, sell it back, come home: never more coins than at the start, on every road", () => {
    for (const [a, b] of ROADS) {
      const start = born(a, { coins: 100_000, day: 10 });
      const peak = { coins: start.coins };
      const see = (s: GameState) => {
        peak.coins = Math.max(peak.coins, s.coins);
        return s;
      };
      const { state: loaded, bought } = buyEverything(start);
      expect(bought.length, a).toBeGreaterThan(0);
      see(loaded);
      let s = act(act(loaded, { type: "travel", to: SQUARE }).state, { type: "journey", to: b }).state;
      s = see(sellEverything(see(s), bought));
      s = act(act(s, { type: "travel", to: SQUARE }).state, { type: "journey", to: a }).state;
      see(s);
      // What was not sold away is sold at home: still no gain.
      s = see(sellEverything(s, bought));
      expect(peak.coins, `${a} -> ${b}`).toBe(start.coins);
      expect(s.coins, `${a} -> ${b}`).toBeLessThan(start.coins);
    }
  });

  it("a shop's prices are the same in every city", () => {
    for (const place of shops) {
      const prices = (city: string) => {
        const st = { ...born(city), location: place.id };
        return place.shop!.sells.map((sale) => step({ ...st, coins: 1_000_000 }, data, { type: "buy", item: sale.item, qty: 1 })).map((r) => (r.ok ? 1_000_000 - r.state.coins : null));
      };
      const first = prices(CITIES[0]!);
      for (const c of CITIES) expect(prices(c), `${place.id} in ${c}`).toEqual(first);
    }
  });
});

// ---------------------------------------------------------------------------
// Criterion 9: the wanderers with a daily chance

const DAILY = (serverQuests.wanderers ?? []).filter((w) => w.dailyChance !== undefined);

describe("ON-09 wanderers on some days only (criterion 9, engine)", () => {
  it("the debt collector and the fortune teller carry a daily chance", () => {
    expect(DAILY.map((w) => w.id).sort()).toEqual(["wanderer_debt_collector", "wanderer_fortune_teller"]);
  });

  it("not every day, not never; the same answer every time it is asked", () => {
    for (const w of DAILY) {
      for (const city of CITIES) {
        const days = Array.from({ length: 60 }, (_, d) => inCityToday(12345, w.id, city, d + 1, w.dailyChance));
        expect(days.some(Boolean), `${w.id} in ${city}`).toBe(true);
        expect(days.every(Boolean), `${w.id} in ${city}`).toBe(false);
        const again = Array.from({ length: 60 }, (_, d) => inCityToday(12345, w.id, city, d + 1, w.dailyChance));
        expect(again).toEqual(days);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// The server: /api/act, home rows, a quest line played through a real journey

/** An arrival can open a town event, which holds every later act: the test's god hand closes it. */
async function calm(w: World, p: Player) {
  const st = (await runOf(w, p)).state;
  if (st.pendingEvent) await put(w, p, { ...st, pendingEvent: null });
}

async function actOn(w: World, p: Player, action: Record<string, unknown>) {
  const r = await call(w, "/api/act", { token: p.token, body: { rev: (await runOf(w, p)).rev, action } });
  expect(r.status, r.text).toBe(200);
  await calm(w, p);
  return r;
}

async function route(w: World, p: Player, kind: Parameters<typeof handle>[0], path: string, body?: unknown) {
  const headers: Record<string, string> = { "content-type": "application/json", authorization: `Bearer ${p.token}` };
  const res = await handle(kind, new Request(`https://example.test${path}`, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) }), w.deps);
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

const serverBorn = (w: World, city: string, extra: Partial<GameState> = {}): GameState => {
  const s = newGame(w.deps.data, { seed: 5, protagonist: "p_male", city });
  const realm = extra.realm ?? 4;
  const max = combatStats({ ...s, realm }, w.deps.data);
  return { ...s, realm, hp: max.maxHp, castingQi: max.maxCastingQi, cultivatedQi: 500, coins: 2000, homeLevel: 3, location: SQUARE, ...extra };
};

describe("ON-09 on the server (SQLite behind D1)", () => {
  it("a journey through /api/act: coins and days as the table says, standing at the village square there (criterion 3)", async () => {
    const w = await makeWorld();
    if (!w) return;
    const p = await player(w, serverBorn(w, "c_iron_cliff"));
    const before = (await runOf(w, p)).state;
    const road = routeBetween(w.deps.data, "c_iron_cliff", "c_jade_stream")!;
    await actOn(w, p, { type: "journey", to: "c_jade_stream" });
    const after = (await runOf(w, p)).state;
    expect(after.coins).toBe(before.coins - road.coins);
    expect(after.day).toBe(before.day + road.days);
    expect(after.location).toBe(SQUARE);
    expect(after.cityNow).toBe("c_jade_stream");
    expect(after.city).toBe("c_iron_cliff");
    // Refused on the server as in the engine.
    const again = await call(w, "/api/act", { token: p.token, body: { rev: (await runOf(w, p)).rev, action: { type: "journey", to: "c_jade_stream" } } });
    expect(again.body.reason?.code ?? again.body.code, again.text).toBe("same_city");
  });

  it("after a journey the member row, the city chat and the city boards are still home's (criterion 4)", async () => {
    const w = await makeWorld();
    if (!w) return;
    const p = await player(w, serverBorn(w, "c_iron_cliff", { day: 60 }));
    // The member row was written when the run was born: the run is put back in that city (the test's god hand).
    const memberCity = () => (w.db.prepare("SELECT city FROM world_members WHERE account_id = ?").get(p.accountId) as { city: string }).city;
    const home = memberCity();
    await put(w, p, serverBorn(w, home, { day: 60 }));
    const away = CITIES.find((c) => c !== home)!;
    await actOn(w, p, { type: "journey", to: away });
    await actOn(w, p, { type: "travel", to: "market" });
    expect((await runOf(w, p)).state.cityNow).toBe(away);
    expect(memberCity()).toBe(home);
    // The city channel is the home city's.
    const posted = await route(w, p, "chat", "/api/chat", { channel: "city", text: "ทดสอบ" });
    expect(posted.status, JSON.stringify(posted.body)).toBe(201);
    const row = w.db.prepare("SELECT channel FROM chat WHERE account_id = ?").get(p.accountId) as { channel: string };
    expect(row.channel).toBe(`city:${home}`);
    // A city board opens on the home city by default.
    const board = data.world.empire.arena.boards.find((b) => (b.scopes as readonly string[]).includes("city") && b.measure.kind !== "ladder")!;
    const seen = await route(w, p, "board", `/api/board/${board.id}`);
    expect(seen.status, JSON.stringify(seen.body)).toBe(200);
    expect(seen.body.board.where).toBe(home);
  });

  it("a quest line whose steps are in another city is played to its end by a real journey (criterion 6)", async () => {
    const FORGE: Quest = serverQuests.lines.find((q) => q.id === "relic_forge_fire_gauntlet")!;
    const t = { counter: "visit", place: "market", count: 1 };
    const easy: Quest = { ...FORGE, chance: 1, triggers: [{ id: "a", ...t }, { id: "b", ...t }, { id: "c", ...t }] };
    const w = await makeWorld({ rules: serverQuests.rules, lines: [easy] });
    if (!w) return;
    const there = FORGE.steps[0]!.city;
    const home = CITIES.find((c) => c !== there && FORGE.steps.every((s) => s.city === there))!;
    const p = await player(w, serverBorn(w, home, { realm: FORGE.band.maxRealm, slot: SLOT.dawn }));
    const choose = async (n: number) =>
      call(w, "/api/quest/choose", { token: p.token, body: { quest: FORGE.id, step: n, choice: 0, rev: (await runOf(w, p)).rev } });
    /** Spends slots at the village square (talking to the villagers) until `slot`, then walks to `place`. */
    const waitAt = async (slot: number, place: string) => {
      await actOn(w, p, { type: "travel", to: SQUARE });
      while ((await runOf(w, p)).state.slot < slot) await actOn(w, p, { type: "talk" });
      await actOn(w, p, { type: "travel", to: place });
    };

    // At home the line begins (its trigger is any market), but its first step is not here.
    await actOn(w, p, { type: "travel", to: "market" });
    const wrong = await choose(1);
    expect(wrong.body.code, wrong.text).toBe("wrong_city");

    // The road there.
    await actOn(w, p, { type: "travel", to: SQUARE });
    await actOn(w, p, { type: "journey", to: there });
    const arrived = (await runOf(w, p)).state;
    expect(arrived.cityNow).toBe(there);
    expect(arrived.city).toBe(home);

    let last: Awaited<ReturnType<typeof choose>> | null = null;
    for (const s of FORGE.steps) {
      const slot = Math.min(...s.time.map((x) => SLOT[x as keyof typeof SLOT]));
      await waitAt(slot, s.place);
      last = await choose(s.n);
      expect(last.body.code, last.text).toBe("chosen");
    }
    expect(last!.body.ending.kind).toBe("good");
    const row = w.db.prepare("SELECT status FROM quest_lines WHERE account_id = ? AND quest = ?").get(p.accountId, FORGE.id) as { status: string };
    expect(row.status).toBe("done");
  });

  it("the debt collector is at the market on some days only, the same all day (criterion 9)", async () => {
    const debt = DAILY.find((x) => x.id === "wanderer_debt_collector") as Wanderer;
    const book: QuestBook = { ...serverQuests, wanderers: [debt] };
    const w = await makeWorld(book);
    if (!w) return;
    const p = await player(w, serverBorn(w, "c_iron_cliff", { location: "market", slot: SLOT.evening }));
    const here = async () => ((await call(w, "/api/quest/wanderer", { token: p.token })).body.wanderers as { id: string }[]).some((x) => x.id === debt.id);
    const seen: boolean[] = [];
    for (let day = 1; day <= 30; day++) {
      await put(w, p, { ...(await runOf(w, p)).state, day });
      const a = await here();
      expect(await here(), `day ${day}`).toBe(a);
      seen.push(a);
    }
    expect(seen.some(Boolean)).toBe(true);
    expect(seen.every(Boolean)).toBe(false);
  });
});
