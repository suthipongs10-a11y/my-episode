// ON-07b: the owner's five rulings on part 1 (2026-12-06) and part 2, the
// wanderers and the riddle lines. Engine rules first, then the server on a
// real SQLite behind the D1 shape (tests/quest_helpers.ts), then the data.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type GameState, newGame, combatStats } from "../src/engine";
import { choiceRefusal, currentCity, forgeRefusal, holdsOn, lineRefusal, NO_PROGRESS, placeRefusal } from "../src/engine/quest";
import { appearsNow, markKey, tradeRefusal, withinCaps } from "../src/engine/wanderer";
import type { Quest, QuestBook, Wanderer } from "../src/schema/quest";
import { validateQuestFiles } from "../src/schema/quest";
import { serverGameData } from "../server/data";
import { serverQuests, WANDERER_FILES } from "../server/questData";
import { answers, base, begin, births, call, makeWorld, type Player, player, put, questRow, runOf, START, type World } from "./quest_helpers";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "..");
const data = serverGameData;
const book = serverQuests;
const rules = book.rules;
const line = (id: string): Quest => book.lines.find((q) => q.id === id)!;
// ON-09: the debt collector and the fortune teller carry a daily chance from
// the world's seed; these tests pin where and when a wanderer sits, so they
// run on a book whose wanderers are there every day (on09 tests the chance).
const STEADY: QuestBook = { ...book, wanderers: book.wanderers!.map(({ dailyChance: _daily, ...w }) => w) };
const wanderer = (id: string): Wanderer => STEADY.wanderers!.find((w) => w.id === id)!;
const IRON = line("relic_sect_iron_peak"); // legend, c_iron_cliff, realm 4..7
const FORGE = line("relic_forge_fire_gauntlet"); // mid, c_iron_cliff, realm 2..5
const STEPS = line("riddle_counting_steps"); // c_jade_stream, realm 3..6
const MARSH = line("riddle_marsh_lights"); // c_emerald_marsh, realm 2..5
const FRAG = rules.fragmentItem;
const DAY = 86_400_000;
const GAUNTLET = "relic_forge_fire_gauntlet";
const MID = rules.tiers.mid;
const midMats = (times = 1): Record<string, number> => Object.fromEntries(MID.forge!.items.map((x) => [x.item, x.qty * times]));
/** Everything one mid forge takes: its fragments and its tier's materials. */
const forgeBag = (times = 1): Record<string, number> => ({ a_cloth_robe: 1, [FRAG]: 8 * times, ...midMats(times) });
const SLOT = { dawn: 0, morning: 1, noon: 2, afternoon: 3, evening: 4, night: 5 } as const;

/** A run born in `city` (the run's city is where the player is: there is no travel between cities yet). */
function born(city: string, extra: Partial<GameState> = {}): GameState {
  const s = newGame(data, { seed: 11, protagonist: "p_female", city });
  const max = combatStats({ ...s, realm: extra.realm ?? 4 }, data);
  return { ...s, realm: 4, hp: max.maxHp, cultivatedQi: 500, coins: 2000, homeLevel: 3, ...extra };
}

/** A copy of a line whose three triggers are all "arrive at the market", with a sure roll. */
function easy(q: Quest, chance = 1): Quest {
  const t = { counter: "visit", place: "market", count: 1 };
  return { ...q, chance, triggers: [{ id: "a", ...t }, { id: "b", ...t }, { id: "c", ...t }] };
}

const choose = (w: World, p: Player, quest: string, step: number, choice: number, rev: number) => call(w, "/api/quest/choose", { token: p.token, body: { quest, step, choice, rev } });

// ---------------------------------------------------------------------------
// Ruling 1: the band is judged at the start only

describe("ruling 1: the band is judged when a line starts, not after", () => {
  it("engine: past the band a line cannot start, but one begun goes on", () => {
    const s1 = FORGE.steps[0]!;
    const past = base({ realm: 6, location: s1.place, slot: SLOT.dawn });
    expect(lineRefusal(past, data, FORGE)?.code).toBe("out_of_band");
    expect(choiceRefusal(past, data, FORGE, s1, 0)).toBeNull();
    // Inside the band, both hold.
    expect(lineRefusal(base({ realm: 3 }), data, FORGE)).toBeNull();
  });

  it("server: a player past the band never starts the line; one who broke through mid-line finishes it", async () => {
    const w = await makeWorld({ rules, lines: [easy(FORGE)] });
    if (!w) return;
    // Start: past the band, the trigger counts for nothing.
    const past = await player(w, base({ realm: 6, location: "home" }));
    const r = await call(w, "/api/act", { token: past.token, body: { rev: (await runOf(w, past)).rev, action: { type: "travel", to: "market" } } });
    expect(r.status).toBe(200);
    expect(questRow(w, past, FORGE.id)).toBeUndefined();
    // Mid-line: begun inside the band, then broke through to 6. Steps 1..3 to the good ending.
    const p = await player(w, base({ realm: 3, location: "market", slot: SLOT.dawn }));
    begin(w, p, FORGE.id, 1);
    await put(w, p, { ...(await runOf(w, p)).state, realm: 6 });
    let rev = (await runOf(w, p)).rev;
    const a = await choose(w, p, FORGE.id, 1, 0, rev);
    expect(a.body.code, a.text).toBe("chosen");
    rev = await put(w, p, { ...(await runOf(w, p)).state, location: "forest", slot: SLOT.afternoon });
    const b = await choose(w, p, FORGE.id, 2, 0, rev);
    expect(b.body.code, b.text).toBe("chosen");
    rev = await put(w, p, { ...(await runOf(w, p)).state, location: "market", slot: SLOT.night });
    const c = await choose(w, p, FORGE.id, 3, 0, rev);
    expect(c.body.code, c.text).toBe("chosen");
    expect(c.body.ending.kind).toBe("good");
    expect(questRow(w, p, FORGE.id)).toMatchObject({ status: "done", ending: "good" });
  });
});

// ---------------------------------------------------------------------------
// Ruling 3: fragments are never sold

describe("ruling 3: relic fragments are unsellable", () => {
  it("the stall (central market), the auction house and the shop all refuse them", async () => {
    const w = await makeWorld();
    if (!w) return;
    const p = await player(w, base({ location: "market", bag: { a_cloth_robe: 1, [FRAG]: 5 } }));
    const before = await runOf(w, p);
    const stall = await call(w, "/api/market/list", { token: p.token, body: { rev: before.rev, offer: { kind: "item", item: FRAG, qty: 1 }, unitPrice: 50 } });
    expect(stall.status).toBe(409);
    expect(stall.body.code).toBe("untradable");
    const lot = await call(w, "/api/auction/deposit", { token: p.token, body: { rev: before.rev, offer: { kind: "item", item: FRAG, qty: 1 }, opening: 50 } });
    expect(lot.status).toBe(409);
    expect(lot.body.code).toBe("untradable");
    const shop = await call(w, "/api/act", { token: p.token, body: { rev: before.rev, action: { type: "sell", item: FRAG, qty: 1 } } });
    expect(shop.body.ok).toBe(false);
    const after = await runOf(w, p);
    expect(after.rev).toBe(before.rev);
    expect(after.state.bag[FRAG]).toBe(5);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM listings").get()).toEqual({ n: 0 });
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM lots").get()).toEqual({ n: 0 });
  });
});

// ---------------------------------------------------------------------------
// Ruling 4: forging costs coins and materials and counts against the world quota

describe("ruling 4: the smith takes coins and materials and counts against the world quota", () => {
  it("engine: short of coins, short of materials, a full quota (an old account's share too)", () => {
    const s = base({ location: "market", bag: forgeBag() });
    const young = { count: { total: 0, old: 0 }, young: true };
    expect(forgeRefusal(s, data, rules, GAUNTLET, young)).toBeNull();
    expect(forgeRefusal({ ...s, coins: MID.forge!.coins - 1 }, data, rules, GAUNTLET, young)?.code).toBe("not_enough_coins");
    expect(forgeRefusal({ ...s, bag: { [FRAG]: 8 } }, data, rules, GAUNTLET, young)?.code).toBe("not_enough_items");
    expect(forgeRefusal(s, data, rules, GAUNTLET, { count: { total: MID.quota, old: 0 }, young: true })?.code).toBe("quota_full");
    expect(forgeRefusal(s, data, rules, GAUNTLET, { count: { total: 10, old: 10 }, young: false })?.code).toBe("quota_full");
    // A legend relic is never forged; nor is a tier without forge costs.
    expect(forgeRefusal(s, data, rules, "relic_sect_iron_peak", young)?.code).toBe("not_forgeable");
  });

  it("a forge takes fragments, coins and materials in the same batch as the relic's birth; a replay is stale_rev", async () => {
    const w = await makeWorld();
    if (!w) return;
    const p = await player(w, base({ location: "market", bag: forgeBag() }));
    const { rev, state } = await runOf(w, p);
    const a = await call(w, "/api/quest/forge", { token: p.token, body: { relic: GAUNTLET, rev } });
    expect(a.body.code, a.text).toBe("forged");
    const again = await call(w, "/api/quest/forge", { token: p.token, body: { relic: GAUNTLET, rev } });
    expect(again.body.code).toBe("stale_rev");
    const s = (await runOf(w, p)).state;
    expect(s.coins).toBe(state.coins - MID.forge!.coins);
    expect(s.bag[FRAG] ?? 0).toBe(0);
    for (const x of MID.forge!.items) expect(s.bag[x.item] ?? 0).toBe(0);
    expect(s.bag[GAUNTLET]).toBe(1);
    expect(births(w, GAUNTLET)).toHaveLength(1);
  });

  it("50 accounts forge the same relic at once: the quota is never passed, the refused keep everything (quota_full)", async () => {
    const w = await makeWorld();
    if (!w) return;
    const players: Player[] = [];
    for (let i = 0; i < 50; i++) {
      w.clock.now = i % 2 === 0 ? START - 40 * DAY : START;
      players.push(await player(w, base({ location: "market", bag: forgeBag() })));
    }
    w.clock.now = START;
    const before = await Promise.all(players.map((p) => runOf(w, p)));
    w.gate.want = 50;
    const all = await Promise.all(players.map((p, i) => call(w, "/api/quest/forge", { token: p.token, body: { relic: GAUNTLET, rev: before[i]!.rev } })));
    const codes = all.map((r) => r.body.code as string);
    expect(codes.filter((c) => c === "forged")).toHaveLength(MID.quota);
    expect(codes.every((c) => c === "forged" || c === "quota_full" || c === "busy"), codes.join()).toBe(true);
    const born = births(w, GAUNTLET);
    expect(born).toHaveLength(MID.quota);
    expect(born.filter((b) => b.young === 0).length).toBeLessThanOrEqual(MID.quota - Math.ceil(MID.quota * rules.quota.youngShare));
    for (let i = 0; i < players.length; i++) {
      const now = await runOf(w, players[i]!);
      if (codes[i] === "forged") {
        expect(now.state.bag[GAUNTLET]).toBe(1);
        expect(now.state.coins).toBe(before[i]!.state.coins - MID.forge!.coins);
      } else {
        // Refused: nothing taken, the run did not move.
        expect(now.rev).toBe(before[i]!.rev);
        expect(now.state.coins).toBe(before[i]!.state.coins);
        expect(now.state.bag).toEqual(before[i]!.state.bag);
      }
    }
    console.log("ON-07b ruling 4: 50 forges at once:", JSON.stringify(Object.fromEntries([...new Set(codes)].map((c) => [c, codes.filter((x) => x === c).length]))));
    // The quota the smith filled is the one a quest's good ending reads: it gives fragments now.
    const q = await player(w, base({ realm: 3, location: "market", slot: SLOT.night }));
    begin(w, q, FORGE.id, 3);
    const end = await choose(w, q, FORGE.id, 3, 0, (await runOf(w, q)).rev);
    expect(end.body.ending.kind).toBe("good_full");
    expect(births(w, GAUNTLET)).toHaveLength(MID.quota);
  });

  it("50 copies of one forge at once from one account: forged once, paid once", async () => {
    const w = await makeWorld();
    if (!w) return;
    const p = await player(w, base({ location: "market", bag: forgeBag(3) }));
    const { rev, state } = await runOf(w, p);
    w.gate.want = 50;
    const all = await Promise.all(Array.from({ length: 50 }, () => call(w, "/api/quest/forge", { token: p.token, body: { relic: GAUNTLET, rev } })));
    const codes = all.map((r) => r.body.code);
    expect(codes.filter((c) => c === "forged")).toHaveLength(1);
    expect(codes.filter((c) => c === "stale_rev")).toHaveLength(49);
    const s = (await runOf(w, p)).state;
    expect(s.bag[GAUNTLET]).toBe(1);
    expect(s.coins).toBe(state.coins - MID.forge!.coins);
    expect(s.bag[FRAG]).toBe(16);
  });
});

// ---------------------------------------------------------------------------
// Ruling 5: a step happens in the city its line names

describe("ruling 5: a step happens in its line's city, wherever the player was born", () => {
  it("no step of any line says any city; the validator refuses one that does", () => {
    for (const q of book.lines) for (const s of q.steps) expect(s.city, `${q.id} step ${s.n}`).not.toBe("any");
    const input: Record<string, string> = {};
    for (const f of filesUnder(join(ROOT, "src/data"))) if (f.endsWith(".json")) input[f.slice(join(ROOT, "src/data").length + 1)] = readFileSync(f, "utf8");
    const name = "quests/lines/relic_forge_fire_gauntlet.json";
    const q = JSON.parse(input[name]!);
    q.steps[0].city = "any";
    expect(validateQuestFiles({ ...input, [name]: JSON.stringify(q) }).problems.map((p) => p.message).join()).toContain("never \"any\"");
  });

  it("engine: the player's current city is judged, not a default; the sample lines name theirs", () => {
    expect(new Set(FORGE.steps.map((s) => s.city))).toEqual(new Set(["c_iron_cliff"]));
    const s1 = FORGE.steps[0]!;
    const there = born("c_iron_cliff", { realm: 3, location: s1.place, slot: SLOT.dawn });
    const elsewhere = born("c_jade_stream", { realm: 3, location: s1.place, slot: SLOT.dawn });
    expect(currentCity(elsewhere)).toBe("c_jade_stream");
    expect(choiceRefusal(there, data, FORGE, s1, 0)).toBeNull();
    expect(choiceRefusal(elsewhere, data, FORGE, s1, 0)).toEqual({ code: "wrong_city", need: "c_iron_cliff" });
  });

  it("server: a player in another city is refused wrong_city and nothing moves; the view names the city to go to", async () => {
    const w = await makeWorld();
    if (!w) return;
    const s1 = IRON.steps[0]!;
    const p = await player(w, born("c_jade_stream", { location: s1.place, slot: SLOT.morning }));
    begin(w, p, IRON.id, 1);
    const before = await runOf(w, p);
    const r = await choose(w, p, IRON.id, 1, 0, before.rev);
    expect(r.body.code).toBe("wrong_city");
    expect((await runOf(w, p)).rev).toBe(before.rev);
    expect(questRow(w, p, IRON.id)).toMatchObject({ status: "active", step: 1 });
    const seen = await call(w, "/api/quest", { token: p.token });
    expect(seen.body.quests[0].step.city).toBe("c_iron_cliff");
  });
});

// ---------------------------------------------------------------------------
// b2: riddle lines

describe("b2: riddle lines", () => {
  it("the samples are riddles in one named city each, every step with a verse", () => {
    for (const q of [STEPS, MARSH]) {
      expect(q.kind).toBe("riddle");
      expect(new Set(q.steps.map((s) => s.city)).size).toBe(1);
      for (const s of q.steps) expect(s.riddle).toBeTruthy();
    }
  });

  it("engine: away from the answer every mismatch is the same nothing_here", () => {
    const s1 = MARSH.steps[0]!; // inn, c_emerald_marsh, evening or night
    const at = born("c_emerald_marsh", { location: s1.place, slot: SLOT.evening, realm: 3 });
    expect(placeRefusal(at, MARSH, s1)).toBeNull();
    for (const off of [{ location: "market" }, { slot: SLOT.dawn }, { cityNow: "c_iron_cliff" }]) {
      expect(placeRefusal({ ...at, ...off }, MARSH, s1)).toEqual({ code: "nothing_here" });
      expect(choiceRefusal({ ...at, ...off }, data, MARSH, s1, 0)).toEqual({ code: "nothing_here" });
    }
  });

  it("server: a riddle begins through /api/act and shows only its verse until the player stands at the answer", async () => {
    const w = await makeWorld({ rules, lines: [easy(STEPS)] });
    if (!w) return;
    const p = await player(w, born("c_jade_stream", { realm: 3, location: "home", slot: SLOT.dawn }));
    await call(w, "/api/act", { token: p.token, body: { rev: (await runOf(w, p)).rev, action: { type: "travel", to: "market" } } });
    expect(questRow(w, p, STEPS.id)).toMatchObject({ status: "active", step: 1 });
    const s1 = STEPS.steps[0]!; // market, morning..afternoon
    // At the market, but at dawn: the verse only.
    const away = await call(w, "/api/quest", { token: p.token });
    const v = away.body.quests[0].step;
    expect(v).toMatchObject({ n: 1, text: s1.riddle, riddle: s1.riddle, found: false, place: null, city: null, time: null, choices: [] });
    expect(away.text).not.toContain(s1.text);
    // At the answer: the scene and the choices, still never the answer itself.
    await put(w, p, { ...(await runOf(w, p)).state, slot: SLOT.noon });
    const there = await call(w, "/api/quest", { token: p.token });
    const t = there.body.quests[0].step;
    expect(t).toMatchObject({ found: true, text: s1.text, place: null, city: null, time: null });
    expect(t.choices).toHaveLength(s1.choices.length);
  });

  it("server: a choice away from the answer is nothing_here, the same body for every mismatch, and nothing moves", async () => {
    const w = await makeWorld();
    if (!w) return;
    const s1 = MARSH.steps[0]!;
    const ok = born("c_emerald_marsh", { realm: 3, location: s1.place, slot: SLOT.evening });
    const p = await player(w, ok);
    begin(w, p, MARSH.id, 1);
    const rowBefore = questRow(w, p, MARSH.id);
    const bodies: string[] = [];
    for (const off of [{ location: "market" }, { slot: SLOT.dawn }]) {
      const rev = await put(w, p, { ...ok, ...off });
      const r = await choose(w, p, MARSH.id, 1, 0, rev);
      expect(r.status).toBe(409);
      bodies.push(r.text);
      expect((await runOf(w, p)).rev).toBe(rev);
      expect(questRow(w, p, MARSH.id)).toEqual(rowBefore);
    }
    // Born elsewhere: same answer.
    const q = await player(w, born("c_jade_stream", { realm: 3, location: s1.place, slot: SLOT.evening }));
    begin(w, q, MARSH.id, 1);
    bodies.push((await choose(w, q, MARSH.id, 1, 0, (await runOf(w, q)).rev)).text);
    expect(new Set(bodies).size).toBe(1);
    expect(JSON.parse(bodies[0]!)).toEqual({ ok: false, code: "nothing_here" });
    // At the answer it goes; the next step comes back as its verse only.
    const rev = await put(w, p, ok);
    const r = await choose(w, p, MARSH.id, 1, 0, rev);
    expect(r.body.code, r.text).toBe("chosen");
    expect(r.body.quest.step).toMatchObject({ n: 2, place: null, city: null, time: null });
  });

  it("server: the good ending gives the egg (an item reward); the consolation its item", async () => {
    const w = await makeWorld();
    if (!w) return;
    const s4 = MARSH.steps[3]!; // forest at dawn
    const p = await player(w, born("c_emerald_marsh", { realm: 3, location: s4.place, slot: SLOT.dawn }));
    begin(w, p, MARSH.id, 4);
    const r = await choose(w, p, MARSH.id, 4, 0, (await runOf(w, p)).rev);
    expect(r.body.ending.kind).toBe("good");
    expect((await runOf(w, p)).state.bag.egg_marsh).toBe(1);
    const c = await player(w, born("c_emerald_marsh", { realm: 3, location: s4.place, slot: SLOT.dawn }));
    begin(w, c, MARSH.id, 4);
    const rc = await choose(w, c, MARSH.id, 4, 2, (await runOf(w, c)).rev);
    expect(rc.body.ending.kind).toBe("consolation");
    expect((await runOf(w, c)).state.bag.pill_antidote).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// b2: wanderers

const LOST = wanderer("wanderer_lost_goods");
const CRONE = wanderer("wanderer_lantern_crone");
const DEBT = wanderer("wanderer_debt_collector");

describe("b2: wanderers (engine)", () => {
  it("appears by place, city, slot and the account's counter condition", () => {
    const st = base({ location: "market", slot: SLOT.evening });
    // The crone: only after a fight lost today.
    expect(appearsNow(CRONE, st, 1, new Map())).toBe(-1);
    const lost = new Map([[markKey(CRONE.id, 2), { n: 1, last: st.day, days: [st.day] }]]);
    expect(appearsNow(CRONE, st, 1, lost)).toBe(2);
    expect(appearsNow(CRONE, { ...st, day: st.day + 1 }, 1, lost)).toBe(-1);
    expect(appearsNow(CRONE, { ...st, location: "forest" }, 1, lost)).toBe(-1);
    // The debt collector: no condition, any city.
    expect(appearsNow(DEBT, st, 1, new Map())).toBe(1);
    expect(appearsNow(DEBT, born("c_amber_sand", { location: "market", slot: SLOT.evening }), 1, new Map())).toBe(1);
    expect(appearsNow(DEBT, { ...st, slot: SLOT.noon }, 1, new Map())).toBe(-1);
    // A city-bound appearance: the lost-goods man's tomb is c_amber_sand's.
    const tomb = { n: 2, last: 5, days: [4, 5] };
    const marks = new Map([[markKey(LOST.id, 2), tomb]]);
    expect(appearsNow(LOST, born("c_amber_sand", { location: "tomb", slot: SLOT.night, day: 5 }), 1, marks)).toBe(2);
    expect(appearsNow(LOST, born("c_iron_cliff", { location: "tomb", slot: SLOT.night, day: 5 }), 1, marks)).toBe(-1);
    expect(holdsOn(NO_PROGRESS, { count: 1 }, 1)).toBe(false);
  });

  it("a chance is drawn from the account's seed and the day: the same answer all day", () => {
    const w: Wanderer = { ...DEBT, appears: [{ ...DEBT.appears[1]!, chance: 0.5 }] };
    const st = base({ location: "market", slot: SLOT.evening });
    let shown = 0;
    for (let seed = 0; seed < 400; seed++) {
      const a = appearsNow(w, st, seed, new Map());
      expect(appearsNow(w, { ...st, slot: SLOT.dawn }, seed, new Map())).toBe(a);
      if (a >= 0) shown++;
    }
    expect(shown).toBeGreaterThan(140);
    expect(shown).toBeLessThan(260);
  });

  it("a trade over the caps is refused whatever the data says; one taken is refused again", () => {
    const t = LOST.trades.find((x) => x.id === "t2")!; // fame 3 -> 120 coins
    const s = base({ fame: 10 });
    expect(withinCaps(data, rules, t)).toBe(true);
    expect(tradeRefusal(s, data, rules, t, false)).toBeNull();
    expect(tradeRefusal(s, data, rules, t, true)?.code).toBe("already_traded");
    const greedy = { ...t, gain: [{ coins: rules.wanderer.coinCap + 1 }] };
    expect(tradeRefusal(s, data, rules, greedy, false)?.code).toBe("over_cap");
    expect(tradeRefusal(s, data, rules, { ...t, gain: [{ qi: rules.wanderer.qiCap + 1 }] }, false)?.code).toBe("over_cap");
    expect(tradeRefusal(s, data, rules, { ...t, gain: [{ give: "pill_foundation", qty: 1 }] }, false)?.code).toBe("over_cap");
    expect(tradeRefusal(s, data, rules, { ...t, gain: [{ give: GAUNTLET, qty: 1 }] }, false)?.code).toBe("over_cap");
  });
});

describe("b2: wanderers on SQLite (D1)", () => {
  /** Walks from the market and back `n` times (travel is free): each arrival is a `visit` of the market. */
  async function lapsOfMarket(w: World, p: Player, n: number) {
    for (let i = 0; i < n; i++) {
      for (const to of ["inn", "market"]) {
        const r = await call(w, "/api/act", { token: p.token, body: { rev: (await runOf(w, p)).rev, action: { type: "travel", to } } });
        expect(r.body.ok, r.text).toBe(true);
        await calm(w, p);
      }
    }
  }
  /** An arrival can open a town event, which holds every later act: the test's god hand closes it. */
  async function calm(w: World, p: Player) {
    const st = (await runOf(w, p)).state;
    if (st.pendingEvent) await put(w, p, { ...st, pendingEvent: null });
  }

  it("appearance is decided on the server from the counters /api/act keeps; the answer never says what calls them", async () => {
    const w = await makeWorld(STEADY);
    if (!w) return;
    const p = await player(w, base({ location: "market", slot: SLOT.evening }));
    const ids = async () => (await call(w, "/api/quest/wanderer", { token: p.token })).body.wanderers.map((x: { id: string }) => x.id).sort();
    // No condition: the debt collector and the fortune teller sit at the market in the evening.
    expect(await ids()).toEqual(["wanderer_debt_collector", "wanderer_fortune_teller"]);
    // Three arrivals at the market today call the lost-goods man.
    await lapsOfMarket(w, p, 2);
    expect(await ids()).not.toContain(LOST.id);
    await lapsOfMarket(w, p, 1);
    expect(await ids()).toContain(LOST.id);
    // The next day he is gone (the condition counts one day).
    await put(w, p, { ...(await runOf(w, p)).state, day: (await runOf(w, p)).state.day + 1 });
    expect(await ids()).not.toContain(LOST.id);
    // In the forest the beast child (no condition); at home, nobody.
    await put(w, p, { ...(await runOf(w, p)).state, location: "forest" });
    expect(await ids()).toEqual(["wanderer_beast_child"]);
    await put(w, p, { ...(await runOf(w, p)).state, location: "home" });
    expect(await ids()).toEqual([]);
    const shown = answers.join("\n");
    expect(shown).not.toMatch(/"appears"|"when"|"counter"|"chance"/);
  });

  it("a trade: the cost taken and the gain given at once, once per account; a replay is stale_rev; elsewhere nobody_here", async () => {
    const w = await makeWorld(STEADY);
    if (!w) return;
    const p = await player(w, base({ location: "market", slot: SLOT.evening, bag: { a_cloth_robe: 1 } }));
    const start = await runOf(w, p);
    const t = await call(w, "/api/quest/trade", { token: p.token, body: { wanderer: DEBT.id, offer: "t1", rev: start.rev } });
    expect(t.body.code, t.text).toBe("traded");
    expect(t.body.state.coins).toBe(start.state.coins - 60);
    expect(t.body.line).toBe(DEBT.trades[0]!.line);
    const replay = await call(w, "/api/quest/trade", { token: p.token, body: { wanderer: DEBT.id, offer: "t1", rev: start.rev } });
    expect(replay.body.code).toBe("stale_rev");
    const again = await call(w, "/api/quest/trade", { token: p.token, body: { wanderer: DEBT.id, offer: "t1", rev: t.body.rev } });
    expect(again.body.code).toBe("already_traded");
    const view = (await call(w, "/api/quest/wanderer", { token: p.token })).body.wanderers.find((x: { id: string }) => x.id === DEBT.id);
    expect(view.trades.find((x: { id: string }) => x.id === "t1").taken).toBe(true);
    // An item for an item, in one batch.
    const rev = await put(w, p, { ...(await runOf(w, p)).state });
    const pill = await call(w, "/api/quest/trade", { token: p.token, body: { wanderer: DEBT.id, offer: "t4", rev } });
    expect(pill.body.code, pill.text).toBe("traded");
    expect((await runOf(w, p)).state.bag.pill_qi).toBe(1);
    // A wanderer not here (or not at all) and an offer that does not exist.
    const r2 = (await runOf(w, p)).rev;
    expect((await call(w, "/api/quest/trade", { token: p.token, body: { wanderer: CRONE.id, offer: "t1", rev: r2 } })).body.code).toBe("nobody_here");
    expect((await call(w, "/api/quest/trade", { token: p.token, body: { wanderer: "wanderer_nobody", offer: "t1", rev: r2 } })).body.code).toBe("nobody_here");
    expect((await call(w, "/api/quest/trade", { token: p.token, body: { wanderer: DEBT.id, offer: "t9", rev: r2 } })).body.code).toBe("no_such_offer");
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM wanderer_trades").get()).toEqual({ n: 2 });
  });

  it("short of what is wanted: refused, nothing moves", async () => {
    const w = await makeWorld(STEADY);
    if (!w) return;
    const p = await player(w, base({ location: "market", slot: SLOT.evening, coins: 59 }));
    const { rev } = await runOf(w, p);
    const r = await call(w, "/api/quest/trade", { token: p.token, body: { wanderer: DEBT.id, offer: "t1", rev } });
    expect(r.body.code).toBe("not_enough_coins");
    expect((await runOf(w, p)).rev).toBe(rev);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM wanderer_trades").get()).toEqual({ n: 0 });
  });

  it("two trades at once (criterion 7): the same offer twice, then two offers at once from one rev; nothing doubled, nothing lost", async () => {
    const w = await makeWorld(STEADY);
    if (!w) return;
    const p = await player(w, base({ location: "market", slot: SLOT.evening, fame: 10 }));
    const begin1 = await runOf(w, p);
    w.gate.want = 2;
    const same = await Promise.all([0, 1].map(() => call(w, "/api/quest/trade", { token: p.token, body: { wanderer: DEBT.id, offer: "t4", rev: begin1.rev } })));
    expect(same.map((r) => r.body.code).sort()).toEqual(["stale_rev", "traded"]);
    let s = (await runOf(w, p)).state;
    expect(s.bag.pill_qi).toBe(1);
    expect(s.hp).toBe(begin1.state.hp - 15);
    // Two different offers from the same rev: one goes, the other is told to look again.
    const begin2 = await runOf(w, p);
    w.gate.want = 2;
    const two = await Promise.all(["t1", "t3"].map((offer) => call(w, "/api/quest/trade", { token: p.token, body: { wanderer: DEBT.id, offer, rev: begin2.rev } })));
    expect(two.map((r) => r.body.code).sort()).toEqual(["stale_rev", "traded"]);
    s = (await runOf(w, p)).state;
    const done = two.find((r) => r.body.code === "traded")!.body.offer;
    if (done === "t1") expect([s.coins, s.fame]).toEqual([begin2.state.coins - 60, begin2.state.fame]);
    else expect([s.coins, s.fame]).toEqual([begin2.state.coins, begin2.state.fame - 1]);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM wanderer_trades").get()).toEqual({ n: 2 });
  });

  it("a wanderer's data over the caps is refused by the server too (no coins minted past the cap)", async () => {
    const greedy: Wanderer = { ...DEBT, trades: [{ ...DEBT.trades[0]!, gain: [{ coins: 5000 }] }] };
    const quests: QuestBook = { ...book, wanderers: [greedy] };
    const w = await makeWorld(quests);
    if (!w) return;
    const p = await player(w, base({ location: "market", slot: SLOT.evening }));
    const { rev, state } = await runOf(w, p);
    const r = await call(w, "/api/quest/trade", { token: p.token, body: { wanderer: DEBT.id, offer: "t1", rev } });
    expect(r.body.code).toBe("over_cap");
    expect((await runOf(w, p)).state.coins).toBe(state.coins);
  });

  it("rows written per action (criterion 11): a wanderer trade, a step that moves a wanderer's counter, a forge", async () => {
    const w = await makeWorld(STEADY);
    if (!w) return;
    const measured: Record<string, number> = {};
    const rows = async (what: string, f: () => Promise<unknown>) => {
      const start = w.writes();
      await f();
      measured[what] = w.writes() - start;
    };
    const p = await player(w, base({ location: "market", slot: SLOT.evening, bag: { a_cloth_robe: 1, ...forgeBag() } }));
    await call(w, "/api/quest/wanderer", { token: p.token }); // draws the seed (one row, once per account)
    await rows("wanderer trade", async () => call(w, "/api/quest/trade", { token: p.token, body: { wanderer: DEBT.id, offer: "t1", rev: (await runOf(w, p)).rev } }));
    // A full bag: the pill goes to the mailbox.
    const st = (await runOf(w, p)).state;
    const cap = data.locations.find((l) => l.id === "home")!.levels!.find((l) => l.level === 1)!.storage;
    const full: Record<string, number> = { ...st.bag };
    for (const it of data.items.filter((i) => i.kind === "material")) if (Object.keys(full).length < cap) full[it.id] = 1;
    const fullRev = await put(w, p, { ...st, homeLevel: 1, bag: full });
    await rows("wanderer trade, an item mailed", async () => {
      const rev = fullRev;
      const r = await call(w, "/api/quest/trade", { token: p.token, body: { wanderer: DEBT.id, offer: "t4", rev } });
      expect(r.body.mailed).toEqual([{ item: "pill_qi", qty: 1 }]);
    });
    await put(w, p, base({ location: "market", slot: SLOT.evening, bag: forgeBag() }));
    const go = (to: string) => async () => call(w, "/api/act", { token: p.token, body: { rev: (await runOf(w, p)).rev, action: { type: "travel", to } } });
    await rows("step, no counter moved", go("inn"));
    await calm(w, p);
    await rows("step + a wanderer counter (new row)", go("market"));
    await calm(w, p);
    await go("inn")();
    await calm(w, p);
    await rows("step + a wanderer counter (update)", go("market"));
    await calm(w, p);
    await rows("forge (mid, with coins and materials)", async () => call(w, "/api/quest/forge", { token: p.token, body: { relic: GAUNTLET, rev: (await runOf(w, p)).rev } }));
    console.log("ON-07b b2 D1 rows written per action:", JSON.stringify(measured));
    expect(measured["wanderer trade"]).toBe(3);
    expect(measured["wanderer trade, an item mailed"]).toBe(4);
    // run + legacy, then + one wanderer_marks row (the market arrival counts for the lost-goods man)
    expect(measured["step, no counter moved"]).toBe(2);
    expect(measured["step + a wanderer counter (new row)"]).toBe(3);
    expect(measured["step + a wanderer counter (update)"]).toBe(3);
    expect(w.db.prepare("SELECT ver FROM wanderer_marks WHERE mark = ?").get(`${LOST.id}#1`)).toEqual({ ver: 2 });
    expect(measured["forge (mid, with coins and materials)"]).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// The data

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((e) => {
    const full = join(dir, e);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

describe("b2: the data", () => {
  it("server/questData.ts lists every wanderer file, and the six are what the files hold", () => {
    const names = readdirSync(join(ROOT, "src/data/quests/wanderers")).sort();
    expect(names).toHaveLength(6);
    expect(Object.keys(WANDERER_FILES).sort()).toEqual(names);
    for (const n of names) expect(WANDERER_FILES[n]).toEqual(JSON.parse(readFileSync(join(ROOT, "src/data/quests/wanderers", n), "utf8")));
  });

  it("every trade is within the caps, and the validator catches one that is not", () => {
    for (const w of book.wanderers!) for (const t of w.trades) expect(withinCaps(data, rules, t), `${w.id} ${t.id}`).toBe(true);
    const input: Record<string, string> = {};
    for (const f of filesUnder(join(ROOT, "src/data"))) if (f.endsWith(".json")) input[f.slice(join(ROOT, "src/data").length + 1)] = readFileSync(f, "utf8");
    const name = "quests/wanderers/wanderer_lost_goods.json";
    const broken = (change: (w: any) => void) => {
      const w = JSON.parse(input[name]!);
      change(w);
      return validateQuestFiles({ ...input, [name]: JSON.stringify(w) }).problems.map((p) => p.message).join(" | ");
    };
    expect(broken((w) => (w.trades[1].gain = [{ coins: 999 }]))).toContain("over the cap");
    expect(broken((w) => (w.trades[0].gain = [{ give: GAUNTLET, qty: 1 }]))).toContain("never gives a relic");
    expect(broken((w) => (w.appears[0].when.counter = "no_such_counter"))).toContain("unknown counter");
    expect(broken((w) => (w.trades[1].cost = []))).not.toBe("");
  });

  it("no model names in the quest data or the quest code", () => {
    const files = [
      ...filesUnder(join(ROOT, "src/data/quests")),
      join(ROOT, "server/quest.ts"),
      join(ROOT, "server/questData.ts"),
      join(ROOT, "src/engine/quest.ts"),
      join(ROOT, "src/engine/wanderer.ts"),
      join(ROOT, "src/schema/quest.ts"),
    ];
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(/\b(Opus|Sonnet|Haiku|Fable|Claude|GPT|Gemini)\b/);
  });
});
