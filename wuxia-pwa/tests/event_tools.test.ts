// P3-08: tools for event writers and screens. Choices with conditions, hp and
// time as effects and costs, the people met, out-of-combat statuses in the
// fight view, and the breakthrough as a place action of the house.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import {
  canDo,
  createRng,
  DAY_SLOTS,
  eventView,
  fightView,
  loadGame,
  placeActions,
  playerView,
  RELATION,
  replay,
  SAVE_VERSION,
  skillMult,
  step,
  type GameState,
  type StepEvent,
} from "../src/engine";
import { foeNumbers, playerNumbers } from "../src/engine/combat/numbers";
import { baseDamage, critChance, elementMult, hitDamage } from "../src/engine/combat/formulas";
import { migrateV4toV5 } from "../src/engine/save";
import { COMBAT } from "../src/engine/rules";
import { eventFileSchema, eventSchema, type GameEvent } from "../src/schema";
import { effectEvent, makeEvent, play, start, waiting, withEvents } from "./events_helpers";
import { realData, validateData } from "./fixtures_data";
import { singleStateOf } from "./engine_helpers";

const ofType = <T extends StepEvent["type"]>(events: StepEvent[], type: T) =>
  events.filter((e): e is Extract<StepEvent, { type: T }> => e.type === type);

const NPC = "n03_old_apothecary";
const ITEM = "mat_iron_fang";
const FLAG = "p308_test_flag";

/** Four choices: open, needs a flag, open, needs an item. */
const flagItemEvent = makeEvent("p308_flag_item", {
  choices: [
    { label: "ทางเปิดแรก", result: { text: "ผลของทางเปิดแรก", effects: [] } },
    { label: "ทางลับของธง", requires: { flags: [FLAG] }, result: { text: "ผลลับของทางธง", effects: [{ coins: 5 }] } },
    { label: "ทางเปิดที่สอง", result: { text: "ผลของทางเปิดที่สอง", effects: [] } },
    {
      label: "ทางลับของเขี้ยว",
      requires: { hasItem: ITEM },
      cost: { items: [{ item: ITEM, qty: 1 }] },
      result: { text: "ผลลับของทางเขี้ยว", effects: [] },
    },
  ],
} as never);

/** Three choices: open, open, needs relationship level 1 with NPC (a check choice). */
const relationEvent = makeEvent("p308_relation", {
  choices: [
    { label: "ทางเปิดหนึ่ง", result: { text: "ผลของทางเปิดหนึ่ง", effects: [] } },
    { label: "ทางเปิดสอง", result: { text: "ผลของทางเปิดสอง", effects: [] } },
    {
      label: "ทางลับของมิตร",
      requires: { relationMin: { [NPC]: 1 } },
      check: { stat: "wit", dc: 5 },
      onSuccess: { text: "ผลลับสำเร็จของมิตร", effects: [] },
      onFail: { text: "ผลลับพลาดของมิตร", effects: [] },
    },
  ],
} as never);

const D = withEvents([flagItemEvent, relationEvent]);
const choose = (event: string, choice: number) => ({ type: "choose", event, choice }) as const;

// ---------------------------------------------------------------------------

describe("criterion 4: choices with conditions", () => {
  const hiddenTexts = ["ทางลับของธง", "ผลลับของทางธง", "ทางลับของเขี้ยว", "ผลลับของทางเขี้ยว", "ทางลับของมิตร", "ผลลับสำเร็จของมิตร", "ผลลับพลาดของมิตร"];

  it("unmet: the choice is not in the view, none of its text is, and choosing it is refused", () => {
    const s = waiting(start(D), flagItemEvent.id);
    const v = eventView(s, D);
    expect(v?.choices.map((c) => c.index)).toEqual([0, 2]);
    const text = JSON.stringify(v);
    for (const t of hiddenTexts) expect(text).not.toContain(t);
    // Nothing tells how many are hidden: only the shown ones, with their own indexes.
    expect(Object.keys(v ?? {}).sort()).toEqual(["art", "choices", "id", "npc", "template", "text", "title", "via"]);
    for (const i of [1, 3]) {
      expect(canDo(s, D, choose(flagItemEvent.id, i))).toEqual({
        ok: false,
        reason: { code: "choice_hidden", event: flagItemEvent.id, choice: i },
      });
    }
    const r = waiting(start(D), relationEvent.id);
    expect(eventView(r, D)?.choices.map((c) => c.index)).toEqual([0, 1]);
    expect(JSON.stringify(eventView(r, D))).not.toContain("ทางลับของมิตร");
    expect(step(r, D, choose(relationEvent.id, 2))).toMatchObject({ ok: false, reason: { code: "choice_hidden" } });
  });

  it("met (flag, item, relationship level): shown as special, with the other indexes unmoved", () => {
    const base = start(D);
    const flag = waiting({ ...base, flags: [FLAG] }, flagItemEvent.id);
    expect(eventView(flag, D)?.choices.map((c) => [c.index, c.special])).toEqual([[0, false], [1, true], [2, false]]);
    const both = waiting({ ...base, flags: [FLAG], bag: { ...base.bag, [ITEM]: 1 } }, flagItemEvent.id);
    const v = eventView(both, D);
    expect(v?.choices.map((c) => [c.index, c.label, c.special])).toEqual([
      [0, "ทางเปิดแรก", false],
      [1, "ทางลับของธง", true],
      [2, "ทางเปิดที่สอง", false],
      [3, "ทางลับของเขี้ยว", true],
    ]);
    const item = waiting({ ...base, bag: { ...base.bag, [ITEM]: 1 } }, flagItemEvent.id);
    expect(eventView(item, D)?.choices.map((c) => c.index)).toEqual([0, 2, 3]);
    // Index 2 is still choice 2, whatever is hidden before it.
    const r2 = play(D, item, choose(flagItemEvent.id, 2));
    expect(ofType(r2.events, "event_outcome")[0]?.text).toBe("ผลของทางเปิดที่สอง");
    const r3 = play(D, item, choose(flagItemEvent.id, 3));
    expect(ofType(r3.events, "event_outcome")[0]?.text).toBe("ผลลับของทางเขี้ยว");
    expect(r3.state.bag[ITEM]).toBeUndefined();

    const friend = waiting({ ...base, relations: { [NPC]: RELATION.levels.find((l) => l.level === 1)?.at as number } }, relationEvent.id);
    const fv = eventView(friend, D);
    expect(fv?.choices.map((c) => [c.index, c.kind, c.special])).toEqual([[0, "result", false], [1, "result", false], [2, "check", true]]);
    expect(play(D, friend, choose(relationEvent.id, 2)).events.some((e) => e.type === "event_check")).toBe(true);
  });

  it("the validator refuses fewer than 2 choices without requires, and an empty requires", () => {
    const one = structuredClone(flagItemEvent) as GameEvent;
    (one.choices[0] as { requires?: object }).requires = { flags: [FLAG] };
    const check = (ev: unknown) => validateData({ ...realData, "events/p308.json": JSON.stringify([ev]) }).problems;
    const p = check(one);
    expect(p).toHaveLength(1);
    expect(p[0]?.path).toBe("[0].choices");
    expect(p[0]?.message).toContain("at least 2 choices without requires");
    expect(check(flagItemEvent)).toEqual([]);
    const empty = structuredClone(flagItemEvent) as GameEvent;
    (empty.choices[1] as { requires?: object }).requires = {};
    expect(check(empty).map((x) => x.path)).toEqual(["[0].choices[1].requires"]);
    const unknown = structuredClone(flagItemEvent) as GameEvent;
    (unknown.choices[3] as { requires?: object }).requires = { hasItem: "mat_nothing_at_all" };
    expect(check(unknown).map((x) => x.path)).toEqual(["[0].choices[3].requires.hasItem"]);
  });
});

// ---------------------------------------------------------------------------

describe("criterion 5: hp", () => {
  const maxHp = (s: GameState) => playerView(s, gameData).combat.maxHp;

  it("an hp effect never goes below 1 nor above the maximum, and step() reports the change", () => {
    const down = effectEvent("p308_hp_down", [{ hp: -100000 }]);
    const up = effectEvent("p308_hp_up", [{ hp: 100000 }]);
    const d = withEvents([down, up]);
    const s = start(d);
    const a = play(d, waiting(s, down.id), choose(down.id, 0));
    expect(a.state.hp).toBe(1);
    expect(ofType(a.events, "hp")).toEqual([{ type: "hp", delta: 1 - s.hp, total: 1, max: maxHp(s) }]);
    const b = play(d, waiting(a.state, up.id), choose(up.id, 0));
    expect(b.state.hp).toBe(maxHp(s));
    expect(ofType(b.events, "hp")).toEqual([{ type: "hp", delta: maxHp(s) - 1, total: maxHp(s), max: maxHp(s) }]);
    // At 1 a loss changes nothing, at the maximum a gain changes nothing: no line.
    expect(ofType(play(d, waiting(a.state, down.id), choose(down.id, 0)).events, "hp")).toEqual([]);
    expect(ofType(play(d, waiting(s, up.id), choose(up.id, 0)).events, "hp")).toEqual([]);
  });

  it("an hp cost cannot be paid unless 1 hp is left, is shown with what is short, and reports the change", () => {
    const ev = makeEvent("p308_hp_cost", {
      choices: [
        { label: "เสียเลือดสิบ", cost: { hp: 10 }, result: { text: "เจ้าเสียเลือด", effects: [] } },
        { label: "ไม่เสีย", result: { text: "ไม่มีอะไร", effects: [] } },
      ],
    } as never);
    const d = withEvents([ev]);
    const at = (hp: number) => waiting({ ...start(d), hp }, ev.id);
    expect(eventView(at(10), d)?.choices[0]?.cost).toEqual([{ kind: "hp", amount: 10 }]);
    expect(canDo(at(10), d, choose(ev.id, 0))).toEqual({
      ok: false,
      reason: { code: "cannot_pay", lacking: [{ kind: "hp", need: 11, have: 10 }] },
    });
    expect(eventView(at(10), d)?.choices[0]?.verdict.ok).toBe(false);
    const r = play(d, at(11), choose(ev.id, 0));
    expect(r.state.hp).toBe(1);
    expect(ofType(r.events, "hp")).toEqual([{ type: "hp", delta: -10, total: 1, max: maxHp(r.state) }]);
  });
});

// ---------------------------------------------------------------------------

describe("criterion 6: time", () => {
  /** A wayside event that could happen at home in any slot, to show none comes of event time. */
  const wayside = makeEvent("p308_wayside", { repeatable: true, when: { weight: 1000 } });
  const timeFx = (n: number) => effectEvent(`p308_time_${n}`, [{ time: n }]);

  it("moves on by the slots, stops at the end of the day, and never starts a new one", () => {
    const two = timeFx(2);
    const nine = timeFx(9);
    const d = withEvents([two, nine, wayside]);
    const s = start(d);
    const a = play(d, waiting(s, two.id), choose(two.id, 0));
    expect(a.state.slot).toBe(2);
    expect(ofType(a.events, "time_spent")).toEqual([{ type: "time_spent", slots: 2, day: s.day, slot: DAY_SLOTS[2] }]);

    // Late in the day, with a daily count and a status that a new day would touch.
    const late: GameState = { ...s, slot: DAY_SLOTS.length - 1, daily: { work: 1 }, dayStatuses: { qi_turmoil: 1 } };
    const b = play(d, waiting(late, nine.id), choose(nine.id, 0));
    expect(b.state.slot).toBe(DAY_SLOTS.length);
    expect(b.state.day).toBe(s.day);
    expect(b.state.daily).toEqual({ work: 1 });
    expect(b.state.dayStatuses).toEqual({ qi_turmoil: 1 });
    expect(b.state.hp).toBe(late.hp);
    expect(ofType(b.events, "time_spent")).toEqual([{ type: "time_spent", slots: 1, day: s.day, slot: null }]);
    expect(b.events.map((e) => e.type)).not.toContain("new_day");
    expect(b.events.map((e) => e.type)).not.toContain("status_ended");
    // Once the day is over it moves nothing and says nothing.
    expect(ofType(play(d, waiting(b.state, two.id), choose(two.id, 0)).events, "time_spent")).toEqual([]);
  });

  it("no wayside event comes of it, whatever the seed", () => {
    const three = timeFx(3);
    const d = withEvents([three, wayside]);
    for (let seed = 1; seed <= 60; seed++) {
      const r = play(d, waiting(start(d, seed), three.id), choose(three.id, 0));
      expect(r.events.filter((e) => e.type === "event_started"), `seed ${seed}`).toEqual([]);
      expect(r.state.daily).toEqual({});
    }
  });

  it("a time cost cannot be paid without enough slots left today", () => {
    const ev = makeEvent("p308_time_cost", {
      choices: [
        { label: "ใช้เวลาสองยาม", cost: { time: 2, coins: 1 }, result: { text: "เวลาผ่านไป", effects: [] } },
        { label: "ไม่ใช้เวลา", result: { text: "ไม่มีอะไร", effects: [] } },
      ],
    } as never);
    const d = withEvents([ev]);
    const at = (slot: number) => waiting({ ...start(d), slot }, ev.id);
    const last = DAY_SLOTS.length - 1;
    expect(eventView(at(0), d)?.choices[0]?.cost).toEqual([{ kind: "coins", amount: 1 }, { kind: "time", amount: 2 }]);
    expect(canDo(at(last), d, choose(ev.id, 0))).toEqual({
      ok: false,
      reason: { code: "cannot_pay", lacking: [{ kind: "time", need: 2, have: 1 }] },
    });
    expect(canDo(at(DAY_SLOTS.length), d, choose(ev.id, 0))).toMatchObject({ ok: false, reason: { lacking: [{ kind: "time", have: 0 }] } });
    const r = play(d, at(last - 1), choose(ev.id, 0));
    expect(r.state.slot).toBe(DAY_SLOTS.length);
    expect(ofType(r.events, "time_spent")).toEqual([{ type: "time_spent", slots: 2, day: r.state.day, slot: null }]);
    expect(r.events.map((e) => e.type)).not.toContain("time_passed");
  });
});

// ---------------------------------------------------------------------------

describe("criterion 3: saves and replays", () => {
  it("a log with a conditional choice, an hp cost and a time cost replays to the same state, byte for byte", () => {
    const gate = makeEvent("p308_gate", {
      priority: true,
      repeatable: true,
      when: { slots: ["any"], flagsNot: ["p308_done"] },
      choices: [
        {
          label: "ทางลับด้วยเลือด",
          requires: { flags: [FLAG] },
          cost: { hp: 5 },
          result: { text: "เจ้าเสียเลือดเพื่อทางลับ", effects: [{ setFlag: "p308_done" }, { time: 1 }] },
        },
        { label: "ใช้เวลาไปก่อน", cost: { time: 1 }, result: { text: "เวลาผ่านไปยามหนึ่ง", effects: [{ setFlag: FLAG }, { hp: -3 }] } },
        { label: "ไม่ทำอะไร", result: { text: "ไม่มีอะไร", effects: [] } },
      ],
    } as never);
    const d = withEvents([gate]);
    let s = start(d);
    // The story event pops at home after the first action; take the timed way, then the hidden way it opens.
    s = play(d, s, { type: "meditate" }).state;
    expect(s.pendingEvent?.id).toBe(gate.id);
    expect(eventView(s, d)?.choices.map((c) => c.index)).toEqual([1, 2]);
    s = play(d, s, choose(gate.id, 1)).state;
    expect(s.pendingEvent?.id).toBe(gate.id);
    expect(eventView(s, d)?.choices.map((c) => [c.index, c.special])).toEqual([[0, true], [1, false], [2, false]]);
    s = play(d, s, choose(gate.id, 0), { type: "meditate" }).state;
    expect(s.flags).toContain("p308_done");
    const r = replay(d, s.origin, s.log);
    expect(r.ok).toBe(true);
    expect(JSON.stringify(r.state)).toBe(JSON.stringify(s));
  });

  it("the version is 5; a version 4 save counts everyone with a relationship as met, loads and plays on", () => {
    expect(SAVE_VERSION).toBe(15); // P4-03 added the companion beast; P4-08 the training points; A0 split the save; ON-02 the world (city, sect id); ON-03 the sect token and stigma; ON-08 the stable; ON-07a the relic slot; ON-09 the city the player is in
    const s = start(gameData);
    const { met, ...v4 } = singleStateOf(s);
    void met;
    const text = JSON.stringify({ game: "wuxia-pwa", version: 4, state: { ...v4, relations: { n02_innkeeper: 35, n01_elder_chief: 0, n10_beast_kid: -30 } } });
    const r = loadGame(text);
    expect(r.ok && r.fromVersion).toBe(4);
    if (!r.ok) return;
    expect(r.state.met).toEqual(["n01_elder_chief", "n02_innkeeper", "n10_beast_kid"]);
    expect(playerView(r.state, gameData).relations.map((x) => [x.id, x.value])).toEqual([
      ["n01_elder_chief", 0],
      ["n02_innkeeper", 35],
      ["n10_beast_kid", -30],
    ]);
    expect(step(r.state, gameData, { type: "meditate" }).ok).toBe(true);
    // Every older version still loads, through every step.
    for (const version of [1, 2, 3]) {
      const old = loadGame(JSON.stringify({ game: "wuxia-pwa", version, state: v4 }));
      expect(old.ok, `version ${version}`).toBe(true);
    }
    expect(migrateV4toV5(3)).toBe(3);
    expect(migrateV4toV5({ relations: "x" })).toEqual({ relations: "x", met: [] });
  });
});

// ---------------------------------------------------------------------------

describe("criterion 7: people met", () => {
  it("an event naming a character puts them in the people list at 0, before any change", () => {
    const ev = makeEvent("p308_meet", { npc: "n04_peddler" } as never);
    const d = withEvents([ev]);
    const s = start(d);
    expect(playerView(s, d).relations).toEqual([]);
    const r = play(d, s, { type: "tester_trigger_event", event: ev.id });
    expect(r.state.met).toEqual(["n04_peddler"]);
    expect(r.state.relations).toEqual({});
    const entry = playerView(r.state, d).relations[0];
    expect(entry).toMatchObject({ id: "n04_peddler", value: 0, level: 0 });
    // Met at 0 stays in the list after the event is over.
    const after = play(d, r.state, choose(ev.id, 1)).state;
    expect(playerView(after, d).relations.map((x) => x.id)).toEqual(["n04_peddler"]);
    // A change of relationship meets too, and the list keeps npcs.json order.
    const t = play(d, after, { type: "tester_set_relation", npc: "n01_elder_chief", value: 0 }).state;
    expect(t.met).toEqual(["n01_elder_chief", "n04_peddler"]);
    expect(playerView(t, d).relations.map((x) => x.id)).toEqual(["n01_elder_chief", "n04_peddler"]);
  });

  it("gives where the current level starts and where the next begins, at every level, negative and top included", () => {
    const levels = [...RELATION.levels.map((l) => l.level), 0].sort((a, b) => a - b);
    const lowest = levels[0] as number;
    const top = levels.at(-1) as number;
    const s = start(gameData);
    const entryAt = (value: number) => playerView({ ...s, relations: { [NPC]: value }, met: [NPC] }, gameData).relations[0];
    for (let value = RELATION.min; value <= RELATION.max; value++) {
      const e = entryAt(value);
      if (!e) throw new Error("no entry");
      // `from` is the lowest value of the level: one below it is the level below (or the floor).
      expect(entryAt(e.from)?.level, `value ${value}`).toBe(e.level);
      if (e.level === lowest) expect(e.from).toBe(RELATION.min);
      else expect(entryAt(e.from - 1)?.level, `value ${value}`).toBe(e.level - 1);
      expect(e.from).toBeLessThanOrEqual(value);
      if (e.level === top) expect(e.next).toBeNull();
      else {
        expect(e.next?.level).toBe(e.level + 1);
        expect(entryAt(e.next?.at as number)?.level).toBe(e.level + 1);
        expect(entryAt((e.next?.at as number) - 1)?.level).toBe(e.level);
        expect(value).toBeLessThan(e.next?.at as number);
      }
    }
  });
});

// ---------------------------------------------------------------------------

describe("criterion 8: out-of-combat statuses in the fight view", () => {
  // A slow foe without dodge, so the player hits first and the step's first draws are the hit's.
  const FOE = gameData.monsters.find(
    (m) => m.tier === "normal" && !m.behavior?.dodge && m.stats.spd < playerNumbers(start(gameData), gameData).spd && !m.behavior?.pack,
  )?.id as string;
  const SKILL = "s_basic_strike";
  const fighting = (statuses: Record<string, number>) => {
    const s0 = start(gameData);
    const r = step({ ...s0, dayStatuses: statuses }, gameData, { type: "tester_start_fight", monster: FOE });
    if (!r.ok) throw new Error("no fight");
    return r.state;
  };

  it("without a status nothing is added, and the card multiplier is the qi-scaled one", () => {
    const s = fighting({});
    const v = fightView(s, gameData);
    expect(v?.outside).toBeNull();
    const card = v?.skills.find((c) => c.skill?.id === SKILL);
    const skill = gameData.skills.find((x) => x.id === SKILL);
    expect(card?.mult).toBe(skillMult(skill?.mult as number, playerNumbers(s, gameData).stats.qi));
    expect(v?.skills.find((c) => c.skill === null)?.mult).toBeNull();
  });

  it("with a status the view names it and its effect, and the card multiplier is the one the damage uses", () => {
    const status = gameData.statuses.find((x) => x.effects.skillPower !== undefined);
    if (!status) throw new Error("no status with skillPower");
    const s = fighting({ [status.id]: 2 });
    const v = fightView(s, gameData);
    expect(v?.outside).toEqual({
      statuses: [{ id: status.id, status, daysLeft: 2, skillPower: status.effects.skillPower }],
      skillPower: status.effects.skillPower,
    });
    const card = v?.skills.find((c) => c.skill?.id === SKILL);
    const skill = card?.skill;
    const plain = skillMult(skill?.mult as number, playerNumbers(s, gameData).stats.qi);
    expect(card?.mult).toBeCloseTo(plain * (status.effects.skillPower as number), 12);
    expect(v?.actsFirst).toBe(true);

    // Replay the hit's own draws and damage with the card's multiplier.
    const rng = createRng(s.rng);
    const p = playerNumbers(s, gameData);
    const fn = s.fight ? foeNumbers(s.fight, gameData) : undefined;
    if (!fn) throw new Error("no foe");
    const variance = rng.float(COMBAT.varianceMin, COMBAT.varianceMax);
    const crit = rng.chance(critChance(p.stats.mind));
    const expected = hitDamage(baseDamage(p.atk, card?.mult as number, skill?.ignoreDef ? 0 : fn.def), elementMult(skill?.element ?? "none", fn.element), { variance, crit }, [1, 1]);
    const r = step(s, gameData, { type: "fight", command: { kind: "skill", skill: SKILL } });
    expect(r.ok).toBe(true);
    const hit = r.ok ? ofType(r.events, "fight_hit").find((h) => h.by === "player") : undefined;
    expect(hit?.damage).toBe(expected);
  });
});

// ---------------------------------------------------------------------------

describe("criterion 9: the breakthrough is a place action of the house", () => {
  it("comes from locations.json and opens the breakthrough screen; the play screen adds no button of its own", () => {
    const home = gameData.locations.find((l) => l.id === "home");
    expect(home?.actions.map((a) => a.id)).toContain("breakthrough");
    const a = placeActions(start(gameData), gameData).find((x) => x.id === "breakthrough");
    expect(a).toMatchObject({ kind: "screen", screen: "breakthrough", action: null, panel: null, slots: 1, status: { ok: true } });
    const top = { ...start(gameData), realm: Math.max(...gameData.realms.map((r) => r.order)) };
    expect(placeActions(top, gameData).find((x) => x.id === "breakthrough")?.status).toEqual({
      ok: false,
      reason: { code: "realm_max", realm: top.realm },
    });
    const play = readFileSync(new URL("../src/ui/screens/PlayScreen.tsx", import.meta.url), "utf8");
    expect(play).not.toContain('go("breakthrough")');
    expect(play).not.toContain("breakthroughView");
  });

  it("every place action says its slots as a number, the one step() really spends", () => {
    const d = { ...gameData, events: [] };
    for (const loc of d.locations) {
      const s: GameState = { ...start(d), day: 2, location: loc.id, coins: 99_999 };
      for (const a of placeActions(s, d)) {
        expect(Number.isInteger(a.slots), a.id).toBe(true);
        if (a.kind === "act" && a.action && a.status.ok) {
          const r = step(s, d, a.action);
          expect(r.ok && r.state.slot - s.slot, a.id).toBe(a.id === "sleep" ? 0 - s.slot : a.slots);
        } else if (a.kind === "screen" && a.screen === "training") {
          // P4-08: the training page's own action, by a disciple (the sect yard trains disciples only).
          const disciple: GameState = { ...s, sect: { ...s.sect, rank: "outer" } };
          const r = step(disciple, d, { type: "train_stat", stat: "wit" });
          expect(r.ok && r.state.slot - disciple.slot, a.id).toBe(a.slots);
        } else if (a.kind === "screen") {
          const next = d.realms.find((r) => r.order === s.realm + 1);
          const ready: GameState = { ...s, cultivatedQi: next?.qiRequired ?? 0 };
          const r = step(ready, d, { type: "breakthrough", pill: null, stat: "wit" });
          expect(r.ok && r.state.slot - ready.slot, a.id).toBe(a.slots);
        } else expect(a.slots, a.id).toBe(0);
      }
    }
  });
});

// ---------------------------------------------------------------------------

describe("criterion 11: the writers' guide example passes the validator", () => {
  const readme = readFileSync(new URL("../docs/events/README.md", import.meta.url), "utf8");
  const section = readme.slice(readme.indexOf("## 5."));
  const block = /```json\n([\s\S]*?)\n```/.exec(section)?.[1];

  it("has the section and a json example in it", () => {
    expect(readme).toContain("## 5. ทางเลือกที่มีเงื่อนไข");
    expect(block).toBeDefined();
  });

  it("the example is one event that the schema and the whole validator accept, using requires, an hp and a time cost", () => {
    const ev = JSON.parse(block as string) as GameEvent;
    expect(eventSchema.safeParse(ev).success).toBe(true);
    expect(validateData({ ...realData, "events/readme_example.json": JSON.stringify([ev]) }).problems).toEqual([]);
    const text = JSON.stringify(ev);
    for (const key of ['"requires"', '"hp"', '"time"']) expect(text).toContain(key);
  });

  it("plays: its hidden ways open with the relationship and the item", () => {
    const ev = eventFileSchema.parse([JSON.parse(block as string)])[0] as GameEvent;
    const d = withEvents([ev]);
    const s = waiting(start(d), ev.id);
    expect(eventView(s, d)?.choices.map((c) => c.index)).toEqual([0, 3]);
    const friend = waiting({ ...start(d), relations: { [NPC]: 20 }, bag: { ...start(d).bag, mat_spirit_herb: 1 } }, ev.id);
    expect(eventView(friend, d)?.choices.map((c) => [c.index, c.special])).toEqual([[0, false], [1, true], [2, true], [3, false]]);
    expect(play(d, friend, choose(ev.id, 1)).state.hp).toBe(friend.hp - 15);
  });
});
