// P3-01: the event engine. Every test event is under tests/ (fixtures or built
// here); the real data is used without its own events (they are played in
// tests/events_content.test.ts). Numbers of monsters and damage are never
// pinned: they are read from the data or compared with each other.
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gameData as realData } from "../src/data";
import {
  type Action,
  beginFight,
  canDo,
  createRng,
  eventView,
  type GameState,
  loadGame,
  playerView,
  replay,
  runFight,
  SAVE_VERSION,
  serializeGame,
  skillPowerFactor,
  step,
  type StepEvent,
} from "../src/engine";
import { migrateV2toV3 } from "../src/engine/save";
import { EVENTS } from "../src/engine/rules";
import type { GameData, GameEvent } from "../src/schema";
import { createMemoryStore } from "../src/platform/saveStore";
import { createGameStore } from "../src/ui/store/gameStore";
import { effectEvent, fixtureEvents, fxData, makeEvent, play, start, waiting, withEvents } from "./events_helpers";
import { singleStateOf } from "./engine_helpers";

const gameData = { ...realData, events: [] };

const ofType = <T extends StepEvent["type"]>(events: StepEvent[], type: T) =>
  events.filter((e): e is Extract<StepEvent, { type: T }> => e.type === type);

/** Seeds for many independent trials, from one generator. */
function seeds(n: number, from = 7): number[] {
  const rng = createRng(from);
  return Array.from({ length: n }, () => rng.nextUint32());
}

function chooseOn(data: GameData, s: GameState, event: string, choice: number) {
  return play(data, s, { type: "choose", event, choice });
}

// ---------------------------------------------------------------------------

describe("criterion 3: saves", () => {
  it("a version 2 save loads, migrated through versions 3 and 4 (P3-08 raised SAVE_VERSION to 5), and plays on", () => {
    expect(SAVE_VERSION).toBe(15); // P4-03 added the companion beast; P4-08 the training points; A0 split the save; ON-02 the world (city, sect id); ON-03 the sect token and stigma; ON-08 the stable; ON-07a the relic slot; ON-09 the city the player is in
    const s = play(gameData, start(gameData), { type: "travel", to: "village_square" }, { type: "work" }).state;
    const { pendingEvent, eventDays, relations, dayStatuses, unlocked, breakthroughFails, foundation, pillUses, met, ...v2 } = singleStateOf(s);
    void [pendingEvent, eventDays, relations, dayStatuses, unlocked, breakthroughFails, foundation, pillUses, met];
    const text = JSON.stringify({ game: "wuxia-pwa", version: 2, state: v2 });
    const r = loadGame(text);
    expect(r.ok && r.fromVersion).toBe(2);
    if (!r.ok) return;
    expect(r.state).toEqual(s);
    expect(r.state.pendingEvent).toBeNull();
    expect(r.state.unlocked).toEqual({ locations: [], pets: [] });
    expect(r.state.legacy.recipes).toEqual([]);
    const next = play(gameData, r.state, { type: "talk" }, { type: "travel", to: "home" }, { type: "sleep" });
    expect(next.state.day).toBe(2);
  });

  it("the migration leaves everything else alone and passes a non-object on", () => {
    expect(migrateV2toV3("x")).toBe("x");
    expect(migrateV2toV3({ day: 3 })).toEqual({
      day: 3,
      pendingEvent: null,
      eventDays: {},
      relations: {},
      dayStatuses: {},
      unlocked: { recipes: [], locations: [], pets: [] },
    });
  });
});

// ---------------------------------------------------------------------------

describe("criterion 4: 30 days with events replay to the same state", () => {
  const extra: GameEvent[] = [
    makeEvent("r_square_talk", {
      repeatable: true,
      when: { location: "village_square" },
      choices: [
        {
          label: "ลองดู",
          check: { stat: "wit", dc: 5 },
          onSuccess: { text: "สำเร็จ", effects: [{ coins: 5 }] },
          onFail: { text: "พลาด", effects: [{ virtue: -1 }] },
        },
        { label: "จ่าย", cost: { coins: 5 }, result: { text: "จ่ายแล้ว", effects: [{ fame: 1 }] } },
      ] as GameEvent["choices"],
    }),
    makeEvent("r_inn_rumor", {
      repeatable: true,
      when: { location: "inn" },
      choices: [
        { label: "ตามไป", result: { text: "ตามไปดู", effects: [{ goto: "r_inn_follow" }] } },
        { label: "ฟังเฉย ๆ", result: { text: "ฟังอย่างเดียว", effects: [{ relation: "n02_innkeeper", delta: 1 }] } },
      ] as GameEvent["choices"],
    }),
    makeEvent("r_inn_follow", {
      repeatable: true,
      when: { location: "inn", flags: ["r_never"] },
      choices: [
        { label: "เสี่ยง", result: { text: "ปราณปั่นป่วน", effects: [{ status: "qi_turmoil", days: 1 }] } },
        { label: "ถอย", result: { text: "ได้ยา", effects: [{ give: "pill_heal", qty: 1 }] } },
      ] as GameEvent["choices"],
    }),
    makeEvent("r_home_story", {
      priority: true,
      when: { location: "home", dayMin: 2, flagsNot: ["r_home_story_done"] },
      choices: [
        { label: "จดจำ", result: { text: "จำไว้แล้ว", effects: [{ setFlag: "r_home_story_done" }] } },
        { label: "ลืม", result: { text: "ลืมไปแล้ว", effects: [{ setFlag: "r_home_story_done" }] } },
      ] as GameEvent["choices"],
    }),
    makeEvent("r_home_wayside", { repeatable: true, when: { location: "home" } }),
    makeEvent("r_forest", {
      repeatable: true,
      when: { location: "forest" },
      choices: [
        { label: "สู้", result: { text: "หนูโผล่มา", effects: [{ fight: "m01_rat_ironfang", count: 1 }] } },
        { label: "เลี่ยง", result: { text: "เลี่ยงไป", effects: [] } },
      ] as GameEvent["choices"],
    }),
  ];
  const data = withEvents([...fixtureEvents, ...extra]);

  /** Does `a` if it can; clears any event (first choice that can be paid, varied by `turn`) and plays out any fight. */
  function tryAct(s: GameState, a: Action, turn: number, seen: StepEvent[]): GameState {
    let state = s;
    const r = step(state, data, a);
    if (r.ok) {
      state = r.state;
      seen.push(...r.events);
    }
    for (let guard = 0; guard < 20 && (state.pendingEvent || state.fight); guard++) {
      if (state.fight) {
        const f = runFight(state, data);
        state = f.state;
        seen.push(...f.events);
        continue;
      }
      const view = eventView(state, data);
      if (!view) break;
      const options = view.choices.filter((c) => c.verdict.ok);
      const pick = options[turn % options.length] ?? options[0];
      if (!pick) break;
      const c = step(state, data, { type: "choose", event: view.id, choice: pick.index });
      if (!c.ok) break;
      state = c.state;
      seen.push(...c.events);
    }
    return state;
  }

  it("plays 30 days, sees events happen and be chosen, and the replay is identical", () => {
    let s = start(data, 3101);
    const seen: StepEvent[] = [];
    let turn = 0;
    for (let day = 0; day < 30; day++) {
      const plan: Action[] = [
        { type: "travel", to: "village_square" },
        { type: "work" },
        { type: "talk" },
        { type: "travel", to: "inn" },
        { type: "rumors" },
        { type: "travel", to: "forest" },
        { type: "explore", depth: 1 },
        { type: "travel", to: "home" },
        { type: "meditate" },
        { type: "meditate" },
        { type: "meditate" },
      ];
      for (const a of plan) s = tryAct(s, a, turn++, seen);
      if (s.location !== "home") s = tryAct(s, { type: "travel", to: "home" }, turn++, seen);
      s = tryAct(s, { type: "sleep" }, turn++, seen);
    }
    expect(s.day).toBeGreaterThanOrEqual(31);
    const vias = new Set(ofType(seen, "event_started").map((e) => e.via));
    expect([...vias].sort()).toEqual(["goto", "seek", "story", "wayside"]);
    expect(ofType(seen, "event_outcome").length).toBeGreaterThan(40);
    expect(ofType(seen, "event_check").length).toBeGreaterThan(5);
    expect(ofType(seen, "fight_started").length).toBeGreaterThan(0);

    const r = replay(data, s.origin, s.log);
    expect(r.ok).toBe(true);
    expect(JSON.stringify(r.state)).toBe(JSON.stringify(s));
  });
});

// ---------------------------------------------------------------------------

describe("criterion 5: the 15 effects", () => {
  const run = (effects: unknown[], prepare: (s: GameState) => GameState = (s) => s) => {
    const ev = effectEvent("fx_one", effects);
    const data = withEvents([ev, ...fixtureEvents]);
    const before = waiting(prepare(start(data)), ev.id);
    return { before, ...chooseOn(data, before, ev.id, 0) };
  };

  it("give adds items and says so", () => {
    const r = run([{ give: "pill_heal", qty: 2 }]);
    expect(r.state.bag.pill_heal).toBe(2);
    expect(ofType(r.events, "item")).toEqual([{ type: "item", item: "pill_heal", delta: 2, total: 2 }]);
  });

  it("give with a full bag leaves the item behind and says so, as a fight drop would", () => {
    const r = run([{ give: "pill_heal", qty: 2 }], (s) => {
      const cap = playerViewCapacity(s);
      const ids = gameData.items.map((i) => i.id).filter((id) => id !== "pill_heal" && id !== "a_cloth_robe");
      const bag: Record<string, number> = { a_cloth_robe: 1 };
      for (const id of ids.slice(0, cap - 1)) bag[id] = 1;
      return { ...s, bag };
    });
    expect(r.state.bag).toEqual(r.before.bag);
    expect(ofType(r.events, "loot_lost")).toEqual([{ type: "loot_lost", item: "pill_heal", qty: 2 }]);
  });

  it("take takes what there is, never below 0, never a worn piece, and does not fail", () => {
    const r = run([{ take: "mat_iron_fang", qty: 3 }], (s) => ({ ...s, bag: { ...s.bag, mat_iron_fang: 1 } }));
    expect(r.state.bag.mat_iron_fang).toBeUndefined();
    expect(ofType(r.events, "item")).toEqual([{ type: "item", item: "mat_iron_fang", delta: -1, total: 0 }]);
    const none = run([{ take: "mat_iron_fang", qty: 3 }]);
    expect(none.state.bag).toEqual(none.before.bag);
    const worn = run([{ take: "a_cloth_robe", qty: 1 }]);
    expect(worn.state.bag.a_cloth_robe).toBe(1);
    expect(worn.state.equipment.armor).toBe("a_cloth_robe");
  });

  it("virtue goes up and down within -100..100, and may be negative", () => {
    const r = run([{ virtue: -5 }]);
    expect(r.state.virtue).toBe(-5);
    expect(ofType(r.events, "virtue")).toEqual([{ type: "virtue", delta: -5, total: -5 }]);
    const low = run([{ virtue: -5 }], (s) => ({ ...s, virtue: -98 }));
    expect(low.state.virtue).toBe(-100);
    expect(ofType(low.events, "virtue")[0]?.delta).toBe(-2);
  });

  it("coins: plus, and minus never below 0", () => {
    const r = run([{ coins: 15 }]);
    expect(r.state.coins).toBe(r.before.coins + 15);
    expect(ofType(r.events, "coins")).toEqual([{ type: "coins", delta: 15, total: r.before.coins + 15 }]);
    const poor = run([{ coins: -10 }], (s) => ({ ...s, coins: 3 }));
    expect(poor.state.coins).toBe(0);
    expect(ofType(poor.events, "coins")).toEqual([{ type: "coins", delta: -3, total: 0 }]);
  });

  it("qi is cultivated qi: plus, and minus never below 0", () => {
    const r = run([{ qi: 10 }]);
    expect(r.state.cultivatedQi).toBe(10);
    expect(r.state.stats.qi).toBe(r.before.stats.qi);
    expect(ofType(r.events, "cultivated_qi")).toEqual([{ type: "cultivated_qi", delta: 10, total: 10 }]);
    const low = run([{ qi: -10 }], (s) => ({ ...s, cultivatedQi: 4 }));
    expect(low.state.cultivatedQi).toBe(0);
    expect(ofType(low.events, "cultivated_qi")[0]?.delta).toBe(-4);
  });

  it("stat changes a core stat; one going down keeps hp and casting qi within their new maximums", () => {
    const r = run([{ stat: "wit", delta: 1 }]);
    expect(r.state.stats.wit).toBe(r.before.stats.wit + 1);
    expect(ofType(r.events, "stat")).toEqual([{ type: "stat", stat: "wit", delta: 1, total: r.before.stats.wit + 1 }]);
    const down = run([{ stat: "qi", delta: -99 }, { stat: "body", delta: -2 }]);
    expect(down.state.stats.qi).toBe(0);
    expect(down.state.castingQi).toBe(0);
    const max = playerView(down.state, fxData).combat;
    expect(down.state.hp).toBeLessThanOrEqual(max.maxHp);
  });

  it("fame may go negative", () => {
    const r = run([{ fame: -3 }]);
    expect(r.state.fame).toBe(-3);
    expect(ofType(r.events, "fame")).toEqual([{ type: "fame", delta: -3, total: -3 }]);
  });

  it("relation adds up per character", () => {
    const r = run([{ relation: "n01_elder_chief", delta: 4 }, { relation: "n01_elder_chief", delta: -1 }]);
    expect(r.state.relations).toEqual({ n01_elder_chief: 3 });
    expect(ofType(r.events, "relation").map((e) => e.total)).toEqual([4, 3]);
  });

  it("setFlag and clearFlag keep the flags sorted and unique", () => {
    const r = run([{ setFlag: "zz_flag" }, { setFlag: "aa_flag" }, { setFlag: "aa_flag" }, { clearFlag: "zz_flag" }]);
    expect(r.state.flags).toEqual(["aa_flag"]);
    expect(ofType(r.events, "flag")).toHaveLength(4);
  });

  it("unlock: a skill joins the learned skills; recipe, place and pet are kept; again does nothing and does not fail", () => {
    const effects = [
      { unlock: "skill", id: "s_iron_palm" },
      { unlock: "recipe", id: "pill_heal" },
      { unlock: "location", id: "tomb" },
      { unlock: "pet", id: "pet_wolf" },
    ];
    const r = run(effects);
    expect(r.state.skills).toContain("s_iron_palm");
    expect(r.state.unlocked).toEqual({ locations: ["tomb"], pets: ["pet_wolf"] });
    expect(r.state.legacy.recipes).toEqual(["pill_heal"]);
    expect(ofType(r.events, "skill_learned")).toHaveLength(1);
    expect(ofType(r.events, "unlocked").map((e) => e.kind)).toEqual(["recipe", "location", "pet"]);
    const again = run(effects, () => r.state);
    expect(again.state.skills).toEqual(r.state.skills);
    expect(again.state.unlocked).toEqual(r.state.unlocked);
    expect(again.state.legacy.recipes).toEqual(r.state.legacy.recipes);
    expect(ofType(again.events, "unlocked")).toEqual([]);
    expect(ofType(again.events, "skill_learned")).toEqual([]);
  });

  it("knowledge raises the level and never lowers a higher one", () => {
    const r = run([{ knowledge: "m01_rat_ironfang", level: 2 }]);
    expect(r.state.legacy.knowledge.m01_rat_ironfang).toBe(2);
    expect(ofType(r.events, "knowledge").map((e) => e.level)).toEqual([1, 2]);
    const high = run([{ knowledge: "m01_rat_ironfang", level: 1 }], (s) => ({ ...s, legacy: { ...s.legacy, knowledge: { m01_rat_ironfang: 3 } } }));
    expect(high.state.legacy.knowledge.m01_rat_ironfang).toBe(3);
    expect(ofType(high.events, "knowledge")).toEqual([]);
  });

  it("status puts an out-of-combat status on for some days", () => {
    const r = run([{ status: "qi_turmoil", days: 2 }]);
    expect(r.state.dayStatuses).toEqual({ qi_turmoil: 2 });
    expect(ofType(r.events, "status_added")).toEqual([{ type: "status_added", status: "qi_turmoil", days: 2 }]);
  });

  it("fight: every fight of the outcome is one fight, after the other effects and the end of the event", () => {
    const r = run([{ coins: 5 }, { fight: "m01_rat_ironfang", count: 1 }, { fight: "m02_snake_mistgreen", count: 1 }]);
    expect(r.state.pendingEvent).toBeNull();
    expect(r.state.fight?.foe.id).toBe("m01_rat_ironfang");
    expect(r.state.fight?.queue).toEqual(["m02_snake_mistgreen"]);
    const order = r.events.map((e) => e.type);
    expect(order.indexOf("coins")).toBeLessThan(order.indexOf("event_ended"));
    expect(order.indexOf("event_ended")).toBeLessThan(order.indexOf("fight_started"));
  });

  it("goto: the next event waits at once, is recorded as happened, and its conditions are not checked", () => {
    const s = waiting(start(fxData), "fx_every_effect");
    const r = chooseOn(fxData, { ...s, bag: { ...s.bag, mat_iron_fang: 1 } }, "fx_every_effect", 0);
    expect(r.state.pendingEvent).toEqual({ id: "fx_after_chest", via: "goto", depth: null });
    expect(r.state.eventDays.fx_after_chest).toBe(r.state.day);
    expect(ofType(r.events, "event_started")).toEqual([{ type: "event_started", event: "fx_after_chest", via: "goto" }]);
    // The fixture's one outcome with all the other 14 kinds: each reported.
    const kinds = new Set(r.events.map((e) => e.type));
    for (const k of ["item", "virtue", "coins", "cultivated_qi", "stat", "fame", "relation", "flag", "skill_learned", "unlocked", "knowledge", "status_added"]) {
      expect(kinds.has(k as StepEvent["type"]), k).toBe(true);
    }
  });

  it("the outcome's text and the choice are reported", () => {
    const r = run([{ coins: 1 }]);
    expect(ofType(r.events, "event_outcome")).toEqual([
      { type: "event_outcome", event: "fx_one", choice: 0, success: null, text: "ผลของการทดสอบ" },
    ]);
    expect(ofType(r.events, "event_ended")).toEqual([{ type: "event_ended", event: "fx_one" }]);
  });
});

function playerViewCapacity(s: GameState): number {
  return gameData.locations.find((l) => l.id === "home")?.levels?.find((l) => l.level === s.homeLevel)?.storage ?? 0;
}

// ---------------------------------------------------------------------------

describe("criterion 6: the three kinds of choice", () => {
  const payable = (s: GameState): GameState => ({
    ...s,
    coins: 20,
    bag: { ...s.bag, mat_iron_fang: 1 },
    cultivatedQi: 5,
  });

  it("a cost that can be paid is chosen and taken", () => {
    const s = waiting(payable(start(fxData)), "fx_every_effect");
    expect(eventView(s, fxData)?.choices[2]?.verdict).toEqual({ ok: true });
    const r = chooseOn(fxData, s, "fx_every_effect", 2);
    expect(r.state.coins).toBe(10);
    expect(r.state.bag.mat_iron_fang).toBeUndefined();
    expect(r.state.cultivatedQi).toBe(0);
    expect(r.state.castingQi).toBe(s.castingQi - 3);
    expect(ofType(r.events, "casting_qi")).toEqual([{ type: "casting_qi", delta: -3, total: s.castingQi - 3 }]);
  });

  it("a cost that cannot be paid is refused with the reason, the view says so, and nothing changes", () => {
    const s = waiting({ ...start(fxData), coins: 4, castingQi: 1 }, "fx_every_effect");
    const r = step(s, fxData, { type: "choose", event: "fx_every_effect", choice: 2 });
    expect(r.ok).toBe(false);
    expect(r.state).toBe(s);
    if (r.ok) return;
    expect(r.reason).toEqual({
      code: "cannot_pay",
      lacking: [
        { kind: "coins", need: 10, have: 4 },
        { kind: "item", item: "mat_iron_fang", need: 1, have: 0 },
        { kind: "qi", need: 5, have: 0 },
        { kind: "qiCost", need: 3, have: 1 },
      ],
    });
    expect(eventView(s, fxData)?.choices[2]?.verdict).toEqual({ ok: false, reason: r.reason });
  });

  const checkEvent = (dc: number, stat: "wit" | "fame" | "luck" = "wit") =>
    makeEvent("chk", {
      choices: [
        {
          label: "เช็ค",
          check: { stat, dc },
          onSuccess: { text: "สำเร็จแล้ว", effects: [] },
          onFail: { text: "ล้มเหลวแล้ว", effects: [] },
        },
        { label: "ไม่เช็ค", result: { text: "ไม่ทำ", effects: [] } },
      ] as GameEvent["choices"],
    });

  it.each([
    [7, 30],
    [5, 50],
    [2, 80],
  ])("wit 5 against dc %i: the view shows %i%%, and 2,000 rolls land within 3 points of it", (dc, chance) => {
    const data = withEvents([checkEvent(dc)]);
    const base = waiting(start(data), "chk");
    expect(eventView(base, data)?.choices[0]?.check).toEqual({ stat: "wit", value: 5, chance });
    let wins = 0;
    for (const seed of seeds(2000, dc)) {
      const r = chooseOn(data, { ...base, rng: seed }, "chk", 0);
      const check = ofType(r.events, "event_check")[0];
      expect(check?.chance).toBe(chance);
      if (check?.success) wins += 1;
    }
    expect(Math.abs((wins / 2000) * 100 - chance)).toBeLessThanOrEqual(3);
  });

  it("extremes are held at 5% and 95%; fame counts 2 a point; luck above 5 adds 1 a point", () => {
    const view = (dc: number, s: Partial<GameState>, stat: "wit" | "fame" | "luck" = "wit") => {
      const data = withEvents([checkEvent(dc, stat)]);
      return eventView(waiting({ ...start(data), ...s }, "chk"), data)?.choices[0]?.check?.chance;
    };
    const base = start(gameData).stats;
    expect(view(1, { stats: { ...base, wit: 50 } })).toBe(95);
    expect(view(100, {})).toBe(5);
    expect(view(5, { fame: 0 }, "fame")).toBe(40);
    expect(view(5, { stats: { ...base, luck: 8 } })).toBe(53);
    expect(view(5, { stats: { ...base, luck: 8 } }, "luck")).toBe(80);
  });
});

// ---------------------------------------------------------------------------

describe("criterion 7: the T04 example, all three choices", () => {
  const t04 = "fx_t04_spirit_grass_cliff";
  const atCliff = (seed: number): GameState => waiting({ ...start(fxData, seed), realm: 3, location: "forest" }, t04, 2);

  it("choice 1 fails, two silver wolves attack in one fight, and the game goes on after it", () => {
    const s = seeds(50).map(atCliff).find((x) => {
      const r = step(x, fxData, { type: "choose", event: t04, choice: 0 });
      return r.ok && r.state.fight !== null;
    });
    expect(s).toBeDefined();
    if (!s) return;
    const r = chooseOn(fxData, s, t04, 0);
    expect(ofType(r.events, "event_check")[0]?.success).toBe(false);
    expect(r.state.fight?.foe.id).toBe("m05_wolf_silverfur");
    expect(r.state.fight?.queue).toEqual(["m05_wolf_silverfur"]);
    expect(r.state.fight?.depth).toBe(2);
    const after = runFight(r.state, fxData);
    expect(after.finished).toBe(true);
    // Won: still in the forest, walk on. Lost: carried home with the day over, sleep.
    const next: Action = after.state.location === "home" ? { type: "sleep" } : { type: "travel", to: "village_square" };
    expect(step(after.state, fxData, next).ok).toBe(true);
  });

  it("choice 2: virtue -5, the flag is set, scraps gained", () => {
    const r = chooseOn(fxData, atCliff(1), t04, 1);
    expect(r.state.virtue).toBe(-5);
    expect(r.state.flags).toContain("rival_remembers_you");
    expect(r.state.bag.mat_beast_core_low).toBe(1);
  });

  it("choice 3 succeeds and the relationship rises", () => {
    const s = seeds(50)
      .map((seed) => ({ ...atCliff(seed), fame: 3 }))
      .find((x) => {
        const r = step(x, fxData, { type: "choose", event: t04, choice: 2 });
        return r.ok && ofType(r.events, "event_check")[0]?.success === true;
      });
    expect(s).toBeDefined();
    if (!s) return;
    const r = chooseOn(fxData, s, t04, 2);
    expect(r.state.relations.n07_friend_disciple).toBe(5);
    expect(r.state.flags).toContain("t04_spirit_grass_done");
  });
});

// ---------------------------------------------------------------------------

describe("criterion 8: how events happen", () => {
  it("a story event happens as soon as its conditions hold, before any random draw", () => {
    const story = makeEvent("st_first", { priority: true, when: { location: "village_square", flagsNot: ["st_done"] } });
    const random = makeEvent("st_random", { repeatable: true, when: { location: "village_square" } });
    const data = withEvents([random, story]);
    const s = start(data);
    const r = step(s, data, { type: "travel", to: "village_square" });
    expect(r.ok && r.state.pendingEvent).toEqual({ id: "st_first", via: "story", depth: null });
    // Nothing was drawn: the generator is where it was.
    expect(r.ok && r.state.rng).toBe(s.rng);
  });

  it("several story events at once happen one at a time, in data order", () => {
    const a = makeEvent("st_a", { priority: true, when: { location: "village_square" } });
    const b = makeEvent("st_b", { priority: true, when: { location: "village_square" } });
    const data = withEvents([a, b]);
    const first = play(data, start(data), { type: "travel", to: "village_square" }).state;
    expect(first.pendingEvent?.id).toBe("st_a");
    const second = chooseOn(data, first, "st_a", 0).state;
    expect(second.pendingEvent?.id).toBe("st_b");
    expect(chooseOn(data, second, "st_b", 0).state.pendingEvent).toBeNull();
  });

  it("a wayside event follows about 25% of actions that use time, over 2,000 tries", () => {
    const data = withEvents([makeEvent("w_any", { repeatable: true })]);
    let hits = 0;
    for (const seed of seeds(2000, 11)) {
      const r = step(start(data, seed), data, { type: "meditate" });
      if (r.ok && r.state.pendingEvent?.via === "wayside") hits += 1;
    }
    expect(hits / 2000).toBeGreaterThan(0.22);
    expect(hits / 2000).toBeLessThan(0.28);
  });

  it("at most 2 wayside events a day", () => {
    // several events: a repeatable one rests EVENTS.repeatableDays, so one alone could come once a day at most
    const data = withEvents(["w_a", "w_b", "w_c", "w_d"].map((id) => makeEvent(id, { repeatable: true })));
    let reachedTwo = 0;
    for (const seed of seeds(200, 12)) {
      let s = start(data, seed);
      for (let i = 0; i < 6; i++) {
        const r = step(s, data, { type: "meditate" });
        if (!r.ok) break;
        s = r.state;
        if (s.pendingEvent) s = chooseOn(data, s, s.pendingEvent.id, 0).state;
      }
      const count = s.daily.wayside_events ?? 0;
      expect(count).toBeLessThanOrEqual(2);
      if (count === 2) reachedTwo += 1;
      expect(play(data, s, { type: "sleep" }).state.daily).toEqual({});
    }
    expect(reachedTwo).toBeGreaterThan(0);
  });

  it("no wayside event after sleep, during a fight, or on top of a waiting one", () => {
    const data = withEvents([makeEvent("w_any", { repeatable: true })]);
    for (const seed of seeds(100, 13)) {
      const s = start(data, seed);
      const slept = step(s, data, { type: "sleep" });
      expect(slept.ok && slept.state.pendingEvent).toBeNull();
    }
    // A hunt uses time but starts a fight: no event during it.
    const woods = withEvents([makeEvent("w_forest", { repeatable: true, when: { location: "forest" } })]);
    for (const seed of seeds(100, 17)) {
      const r = step({ ...start(woods, seed), location: "forest" }, woods, { type: "hunt", depth: 1 });
      expect(r.ok && r.state.fight !== null && r.state.pendingEvent === null).toBe(true);
    }
    // A waiting event is never replaced by another.
    const held = waiting(start(data), "w_any");
    expect(step(held, data, { type: "meditate" }).ok).toBe(false);
  });

  it("events whose conditions do not hold are never drawn", () => {
    const at = { location: "village_square" } as const;
    const bad = [
      makeEvent("bad_place", { when: { location: "inn" } }),
      makeEvent("bad_slot", { when: { ...at, slots: ["night"] } }),
      makeEvent("bad_realm", { when: { ...at, realmMin: 3 } }),
      makeEvent("bad_flag", { when: { ...at, flags: ["never_set"] } }),
      makeEvent("bad_flag_not", { when: { ...at, flagsNot: ["used_tester_panel"] } }),
      makeEvent("bad_item", { when: { ...at, hasItem: "pill_heal" } }),
      makeEvent("bad_stat", { when: { ...at, statMin: { wit: 9 } } }),
      makeEvent("bad_day", { when: { ...at, dayMin: 5 } }),
    ];
    const good = makeEvent("good", { repeatable: true, when: at });
    const data = withEvents([...bad, good]);
    const base = { ...start(data), location: "village_square", flags: ["used_tester_panel"] };
    const drawn = new Set<string>();
    for (const seed of seeds(500, 14)) {
      const r = play(data, { ...base, rng: seed }, { type: "talk" });
      drawn.add(r.state.pendingEvent?.id ?? "none");
    }
    expect([...drawn]).toEqual(["good"]);
  });

  it("an event of one forest depth is never found at another", () => {
    const deep = makeEvent("deep_only", { when: { location: "forest", depth: 2 } });
    const data = withEvents([deep]);
    const s = { ...start(data), location: "forest" };
    for (const seed of seeds(200, 15)) {
      const r = play(data, { ...s, rng: seed }, { type: "explore", depth: 1 });
      expect(r.state.pendingEvent).toBeNull();
      expect(ofType(r.events, "event_none")).toEqual([{ type: "event_none", action: "explore" }]);
    }
  });

  it("weights 3 to 1 are drawn about 3 to 1", () => {
    const heavy = makeEvent("heavy", { repeatable: true, when: { location: "village_square", weight: 3 } });
    const light = makeEvent("light", { repeatable: true, when: { location: "village_square", weight: 1 } });
    const data = withEvents([heavy, light]);
    const base = { ...start(data), location: "village_square" };
    let h = 0;
    let l = 0;
    for (const seed of seeds(2000, 16)) {
      const id = play(data, { ...base, rng: seed }, { type: "talk" }).state.pendingEvent?.id;
      if (id === "heavy") h += 1;
      if (id === "light") l += 1;
    }
    expect(h + l).toBe(2000);
    expect(h / l).toBeGreaterThan(2.6);
    expect(h / l).toBeLessThan(3.4);
  });

  it("looking and finding nothing gives the consolation; explore needs an open depth", () => {
    const r = play(gameData, start(gameData), { type: "travel", to: "village_square" }, { type: "talk" });
    expect(ofType(r.events, "event_none")).toEqual([{ type: "event_none", action: "talk" }]);
    expect(r.state.cultivatedQi).toBeGreaterThan(0);
    const forest = play(gameData, start(gameData), { type: "travel", to: "forest" }).state;
    const locked = step(forest, gameData, { type: "explore", depth: 2 });
    expect(!locked.ok && locked.reason.code).toBe("depth_locked");
  });
});

// ---------------------------------------------------------------------------

describe("criterion 9: not again within 10 days", () => {
  const once = makeEvent("once", { when: { location: "village_square" } });
  const again = makeEvent("again", { repeatable: true, when: { location: "inn" } });
  const data = withEvents([once, again]);
  const on = (day: number, location: string, action: Action) =>
    play(data, { ...start(data), day, location, eventDays: { once: 5, again: 5 } }, action).state.pendingEvent?.id ?? null;

  it("an event of day 5 does not happen again until day 15; a repeatable one rests EVENTS.repeatableDays", () => {
    for (let day = 6; day <= 14; day++) expect(on(day, "village_square", { type: "talk" }), `day ${day}`).toBeNull();
    expect(on(15, "village_square", { type: "talk" })).toBe("once");
    for (let day = 6; day < 5 + EVENTS.repeatableDays; day++) expect(on(day, "inn", { type: "rumors" }), `day ${day}`).toBeNull();
    expect(on(5 + EVENTS.repeatableDays, "inn", { type: "rumors" })).toBe("again");
  });

  it("an event with its own restDays rests exactly that long, repeatable or not", () => {
    const slow = makeEvent("slow", { repeatable: true, restDays: 20, when: { location: "inn" } } as never);
    const quick = makeEvent("quick", { restDays: 2, when: { location: "village_square" } } as never);
    const d = withEvents([slow, quick]);
    const at = (day: number, location: string, action: Action) =>
      play(d, { ...start(d), day, location, eventDays: { slow: 5, quick: 5 } }, action).state.pendingEvent?.id ?? null;
    expect(at(24, "inn", { type: "rumors" })).toBeNull();
    expect(at(25, "inn", { type: "rumors" })).toBe("slow");
    expect(at(6, "village_square", { type: "talk" })).toBeNull();
    expect(at(7, "village_square", { type: "talk" })).toBe("quick");
  });
});

// ---------------------------------------------------------------------------

describe("criterion 10: a waiting event", () => {
  const s = waiting({ ...start(fxData), bag: { a_cloth_robe: 1, mat_iron_fang: 1 } }, "fx_every_effect");

  it("refuses every other action with the reason, tester's included", () => {
    for (const a of [
      { type: "travel", to: "village_square" },
      { type: "meditate" },
      { type: "sleep" },
      { type: "tester_add_coins", amount: 5 },
    ] as Action[]) {
      const r = step(s, fxData, a);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toEqual({ code: "in_event", event: "fx_every_effect" });
    }
    expect(canDo(s, fxData, { type: "choose", event: "other", choice: 0 })).toEqual({
      ok: false,
      reason: { code: "wrong_event", event: "other", pending: "fx_every_effect" },
    });
    expect(canDo(s, fxData, { type: "choose", event: "fx_every_effect", choice: 3 }).ok).toBe(true);
    const none = step(start(fxData), fxData, { type: "choose", event: "fx_every_effect", choice: 0 });
    expect(!none.ok && none.reason).toEqual({ code: "no_event" });
    const after = waiting(start(fxData), "fx_after_chest");
    expect(canDo(after, fxData, { type: "choose", event: "fx_after_chest", choice: 3 })).toEqual({
      ok: false,
      reason: { code: "unknown_choice", event: "fx_after_chest", choice: 3 },
    });
  });

  it("comes back after a save and a load", () => {
    const loaded = loadGame(serializeGame(s));
    expect(loaded.ok && loaded.state.pendingEvent).toEqual(s.pendingEvent);
    expect(loaded.ok && eventView(loaded.state, fxData)).toEqual(eventView(s, fxData));
  });

  it("goto leads straight on to the next event", () => {
    const r = chooseOn(fxData, s, "fx_every_effect", 0);
    expect(eventView(r.state, fxData)?.id).toBe("fx_after_chest");
  });

  it("a waiting id the data does not have holds nothing and is dropped by the next action", () => {
    const stale = waiting(start(gameData), "gone_event");
    expect(eventView(stale, gameData)).toBeNull();
    const r = play(gameData, stale, { type: "meditate" });
    expect(r.state.pendingEvent).toBeNull();
  });

  it("the tester can call any event by id; the game is marked", () => {
    const r = play(fxData, start(fxData), { type: "tester_trigger_event", event: "fx_t04_spirit_grass_cliff" });
    expect(r.state.pendingEvent).toEqual({ id: "fx_t04_spirit_grass_cliff", via: "tester", depth: 2 });
    expect(r.state.flags).toContain("used_tester_panel");
    const bad = step(start(fxData), fxData, { type: "tester_trigger_event", event: "nope" });
    expect(!bad.ok && bad.reason).toEqual({ code: "unknown_event", event: "nope" });
  });

  it("the tester sets and clears flags and sets relationships, never clearing its own mark", () => {
    const r = play(
      fxData,
      start(fxData),
      { type: "tester_set_flag", flag: "zz_story" },
      { type: "tester_set_flag", flag: "aa_story" },
      { type: "tester_clear_flag", flag: "zz_story" },
      { type: "tester_set_relation", npc: "n02_innkeeper", value: -7 },
    );
    expect(r.state.flags).toEqual(["aa_story", "used_tester_panel"]);
    expect(r.state.relations).toEqual({ n02_innkeeper: -7 });
    expect(step(r.state, fxData, { type: "tester_clear_flag", flag: "used_tester_panel" }).ok).toBe(false);
    const bad = step(r.state, fxData, { type: "tester_set_relation", npc: "n99_x", value: 1 });
    expect(!bad.ok && bad.reason).toEqual({ code: "unknown_npc", npc: "n99_x" });
  });
});

// ---------------------------------------------------------------------------

describe("criterion 11: the player does not see a result before choosing", () => {
  const texts = (evs: readonly GameEvent[]) =>
    evs.flatMap((ev) => ev.choices.flatMap((c) => ("check" in c ? [c.onSuccess.text, c.onFail.text] : [c.result.text])));

  it("no view holds the text or the effects of any outcome", () => {
    const all = texts(fixtureEvents);
    expect(all.length).toBeGreaterThan(8);
    for (const ev of fixtureEvents) {
      const view = eventView(waiting(start(fxData), ev.id), fxData);
      expect(view?.id).toBe(ev.id);
      const json = JSON.stringify(view);
      for (const t of all) expect(json.includes(t), `${ev.id} shows "${t}"`).toBe(false);
      for (const key of ["effects", "onSuccess", "onFail", "result", "goto", "give", "fight"]) {
        expect(json.includes(`"${key}":`), `${ev.id} has "${key}"`).toBe(false);
      }
    }
  });
});

// ---------------------------------------------------------------------------

describe("criterion 12: out-of-combat statuses", () => {
  it("qi_turmoil for 1 day: skills hit softer by its multiplier, gone the next day, shown with days left", () => {
    const factor = gameData.statuses.find((s) => s.id === "qi_turmoil")?.effects.skillPower;
    expect(factor).toBeDefined();
    const plain = start(gameData);
    const sick: GameState = { ...plain, dayStatuses: { qi_turmoil: 1 } };
    expect(skillPowerFactor(sick, gameData)).toBe(factor);
    expect(skillPowerFactor(plain, gameData)).toBe(1);

    // The same fight, the same draws: only the status differs.
    let compared = 0;
    for (const seed of seeds(40, 21)) {
      const hit = (s: GameState) => {
        const f = beginFight({ ...s, rng: seed }, gameData, { opponents: ["m03_boar_stonehide"], kind: "scripted", depth: null });
        if (!f.ok) return null;
        const r = step(f.state, gameData, { type: "fight", command: { kind: "skill", skill: "s_basic_strike" } });
        return r.ok ? (ofType(r.events, "fight_hit").find((e) => e.by === "player")?.damage ?? null) : null;
      };
      const a = hit(plain);
      const b = hit(sick);
      if (a === null || b === null) continue;
      expect(b).toBeLessThan(a);
      compared += 1;
    }
    expect(compared).toBeGreaterThan(5);

    const view = playerView(sick, gameData);
    expect(view.statuses).toEqual([{ id: "qi_turmoil", status: gameData.statuses[0], daysLeft: 1 }]);
    const next = play(gameData, sick, { type: "sleep" });
    expect(next.state.dayStatuses).toEqual({});
    expect(ofType(next.events, "status_ended")).toEqual([{ type: "status_ended", status: "qi_turmoil" }]);
    expect(playerView(next.state, gameData).statuses).toEqual([]);
  });

  it("a status of 2 days loses one each day; the attack command is not weakened", () => {
    const s: GameState = { ...start(gameData), dayStatuses: { qi_turmoil: 2 } };
    const d2 = play(gameData, s, { type: "sleep" }).state;
    expect(d2.dayStatuses).toEqual({ qi_turmoil: 1 });
    const plain = start(gameData);
    for (const seed of seeds(10, 22)) {
      const hit = (st: GameState) => {
        const f = beginFight({ ...st, rng: seed }, gameData, { opponents: ["m03_boar_stonehide"], kind: "scripted", depth: null });
        if (!f.ok) return null;
        const r = step(f.state, gameData, { type: "fight", command: { kind: "attack" } });
        return r.ok ? JSON.stringify(ofType(r.events, "fight_hit")) : null;
      };
      expect(hit({ ...plain, dayStatuses: { qi_turmoil: 1 } })).toBe(hit(plain));
    }
  });

  it("the relationship shows in the character view", () => {
    const s: GameState = { ...start(gameData), relations: { n07_friend_disciple: 5 } };
    expect(playerView(s, gameData).relations.map((r) => [r.id, r.value])).toEqual([["n07_friend_disciple", 5]]);
  });
});

// ---------------------------------------------------------------------------

describe("criterion 14: no content in the engine", () => {
  const engineDir = fileURLToPath(new URL("../src/engine", import.meta.url));
  const list = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? list(join(dir, e.name)) : /\.ts$/.test(e.name) ? [join(dir, e.name)] : [],
    );
  const sources = list(engineDir).map((f) => [f, readFileSync(f, "utf8")] as const);

  it("has no Thai text, no event id and no character id", () => {
    const ids = [...fixtureEvents.map((e) => e.id), ...gameData.npcs.map((n) => n.id), "qi_turmoil"];
    for (const [file, text] of sources) {
      expect(/[ก-๙]/.test(text), `${file} has Thai text`).toBe(false);
      for (const id of ids) {
        // P3-02: the GDD names qi turmoil as what a failed breakthrough puts on,
        // so rules.ts (the one home of fixed ids) holds it as BREAKTHROUGH.failStatus.
        if (id === "qi_turmoil" && file.endsWith(`${sep}rules.ts`)) continue;
        expect(text.includes(id), `${file} names ${id}`).toBe(false);
      }
    }
  });
});

// ---------------------------------------------------------------------------

describe("criterion 15 (store side): an event chosen in the store, into a fight and out again", () => {
  it("the tester calls an event, a choice starts a fight the battle screen tells, and the game goes on", async () => {
    const store = createGameStore({ data: fxData, saves: createMemoryStore(), newSeed: () => 42, dev: true });
    await store.getState().boot();
    await store.getState().startNew("p_male");
    expect(store.getState().perform({ type: "tester_trigger_event", event: "fx_every_effect" })).toBe(true);
    expect(store.getState().narration?.lines.join(" ")).toContain("หีบของคนแปลกหน้า");
    expect(store.getState().perform({ type: "travel", to: "inn" })).toBe(false);
    expect(store.getState().perform({ type: "choose", event: "fx_every_effect", choice: 1 })).toBe(true);
    expect(store.getState().fightNo).toBe(1);
    expect(store.getState().game?.fight).not.toBeNull();
    const done = runFight(store.getState().game as GameState, fxData);
    for (const a of done.state.log.slice((store.getState().game as GameState).log.length)) store.getState().perform(a);
    expect(store.getState().game?.fight).toBeNull();
    const g = store.getState().game as GameState;
    const next: Action = g.slot >= 6 ? { type: "sleep" } : { type: "meditate" };
    if (g.location !== "home") expect(store.getState().perform({ type: "travel", to: "home" })).toBe(true);
    expect(store.getState().perform(next)).toBe(true);
  });
});
