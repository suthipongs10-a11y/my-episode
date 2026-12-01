// P3-03: the event screen's record of a choice, the ledger it tells, the people
// and breakthrough words, and what the screens may not hold.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { RELATION, breakthroughView, eventView, playerView } from "../src/engine";
import { eventFileSchema } from "../src/schema";
import { createMemoryStore } from "../src/platform/saveStore";
import { bandOf } from "../src/ui/events/bands";
import { buildTale } from "../src/ui/events/tale";
import { createGameStore } from "../src/ui/store/gameStore";
import {
  BREAKTHROUGH_UI,
  CHANCE_BAND_NAME,
  EVENT_UI,
  PEOPLE_TEXT,
  relationLevelName,
  requirementLine,
  SEEK_TEXT,
  STATUS_UI,
  STAT_GIVES,
} from "../src/ui/text/thai";
import { fixtureEvents } from "./events_helpers";

const here = dirname(fileURLToPath(import.meta.url));
const setupFile = join(here, "fixtures/events/p3_03_setup_events.json");
const setupEvents = eventFileSchema.parse(JSON.parse(readFileSync(setupFile, "utf8")));
const data = { ...gameData, events: [...gameData.events, ...fixtureEvents, ...setupEvents] };

const LATIN = /[A-Za-z]/;
const THAI = /[฀-๿]/;

async function started() {
  const store = createGameStore({ data, saves: createMemoryStore(), newSeed: () => 7, dev: true });
  await store.getState().boot();
  await store.getState().startNew("p_male");
  return { store, s: () => store.getState() };
}

describe("the record of a choice", () => {
  it("the store keeps the choice for the screen to tell, and clears it when the player goes on", async () => {
    const { s } = await started();
    s().perform({ type: "tester_trigger_event", event: "fx_every_effect" });
    expect(s().eventStep).toBeNull();
    const view = eventView(s().game as never, data);
    expect(s().perform({ type: "choose", event: "fx_every_effect", choice: 0 })).toBe(true);
    const step = s().eventStep;
    expect(step?.view.id).toBe("fx_every_effect");
    expect(step?.view.choices).toHaveLength(view?.choices.length ?? -1);
    expect(step?.choice).toBe(0);
    expect(step?.events.some((e) => e.type === "event_outcome")).toBe(true);
    // The next event of the goto is already waiting; the screen shows it after "go on".
    expect(s().game?.pendingEvent?.id).toBe("fx_after_chest");
    s().finishEvent();
    expect(s().eventStep).toBeNull();
  });

  it("a choice that cannot be paid changes nothing and leaves no record", async () => {
    const { s } = await started();
    s().perform({ type: "tester_trigger_event", event: "fx_every_effect" });
    const before = s().game;
    expect(s().perform({ type: "choose", event: "fx_every_effect", choice: 2 })).toBe(false);
    expect(s().game).toBe(before);
    expect(s().eventStep).toBeNull();
  });

  it("a breakthrough is recorded with the planning view it began from, and cleared when read", async () => {
    const { s } = await started();
    s().perform({ type: "tester_set_realm", realm: 2 });
    s().perform({ type: "tester_trigger_event", event: "fx_p303_kit" });
    s().perform({ type: "choose", event: "fx_p303_kit", choice: 0 });
    s().finishEvent();
    const plan = breakthroughView(s().game as never, data);
    expect(s().perform({ type: "breakthrough", pill: null, stat: "wit" })).toBe(true);
    expect(s().breakthroughStep?.view).toEqual(plan);
    expect(s().breakthroughStep?.events.some((e) => e.type === "breakthrough_rolled")).toBe(true);
    s().finishBreakthrough();
    expect(s().breakthroughStep).toBeNull();
  });
});

describe("the ledger of an outcome", () => {
  it("lists every change the engine reported, and each equals the difference of the states", async () => {
    const { s } = await started();
    s().perform({ type: "tester_set_flag", flag: "fx_test_on" });
    s().perform({ type: "tester_trigger_event", event: "fx_every_effect" });
    s().perform({ type: "choose", event: "fx_every_effect", choice: 0 });
    const step = s().eventStep;
    if (!step) throw new Error("no step");
    const tale = buildTale(step, data);
    const by = (kind: string) => tale.lines.find((l) => l.kind === kind);
    expect(by("coins")?.data).toBe(String(step.after.coins - step.before.coins));
    expect(by("qi")?.data).toBe(String(step.after.cultivatedQi - step.before.cultivatedQi));
    expect(by("virtue")?.data).toBe(String(step.after.virtue - step.before.virtue));
    expect(by("stat:wit")?.data).toBe(String(step.after.stats.wit - step.before.stats.wit));
    expect(by("item:pill_heal")?.data).toBe(String((step.after.bag.pill_heal ?? 0) - (step.before.bag.pill_heal ?? 0)));
    expect(tale.lines.filter((l) => l.kind === "flag")).toHaveLength(2);
    expect(tale.lines.map((l) => l.kind)).toEqual(expect.arrayContaining(["skill:s_iron_palm", "unlock:recipe", "unlock:location", "unlock:pet", "status:qi_turmoil"]));
    expect(tale.nextEvent).toBe(true);
    expect(tale.outcome).toContain("ในหีบมีของสารพัด");
    // Nothing a player reads is an id or English.
    for (const l of tale.lines) expect(LATIN.test(l.label), l.label).toBe(false);
  });

  it("a flag that was already set is not told again", async () => {
    const { s } = await started();
    s().perform({ type: "tester_set_flag", flag: "fx_opened_chest" });
    s().perform({ type: "tester_trigger_event", event: "fx_every_effect" });
    s().perform({ type: "choose", event: "fx_every_effect", choice: 0 });
    const step = s().eventStep;
    if (!step) throw new Error("no step");
    expect(buildTale(step, data).lines.filter((l) => l.kind === "flag" && l.data === "set")).toHaveLength(0);
  });

  it("a check is told with the chance the engine rolled; a fight is told by name before it starts", async () => {
    const { s } = await started();
    s().perform({ type: "tester_trigger_event", event: "fx_every_effect" });
    const chance = eventView(s().game as never, data)?.choices[3]?.check?.chance;
    s().perform({ type: "choose", event: "fx_every_effect", choice: 3 });
    const step = s().eventStep;
    if (!step) throw new Error("no step");
    expect(buildTale(step, data).check?.chance).toBe(chance);
    s().finishEvent();
    s().perform({ type: "tester_trigger_event", event: "fx_every_effect" });
    s().perform({ type: "choose", event: "fx_every_effect", choice: 1 });
    const fight = s().eventStep;
    if (!fight) throw new Error("no step");
    expect(buildTale(fight, data).fightFoe).toBe("หนูเขี้ยวเหล็ก");
    expect(s().game?.fight).not.toBeNull();
  });
});

describe("words", () => {
  it("five relationship levels, five different Thai words", () => {
    const words = [-1, 0, 1, 2, 3].map(relationLevelName);
    expect(new Set(words).size).toBe(5);
    for (const w of words) expect(THAI.test(w) && !LATIN.test(w)).toBe(true);
    // The levels the words stand for are the engine's.
    expect(RELATION.levels.map((l) => l.level)).toEqual([-1, 1, 2, 3]);
  });

  it("the new text tables are Thai with no id or English in them", () => {
    const strings: string[] = [];
    const walk = (x: unknown) => {
      if (typeof x === "string") strings.push(x);
      else if (typeof x === "function") strings.push(String((x as (...a: never[]) => unknown)(...([3, 4, 5] as never[]))));
      else if (x && typeof x === "object") Object.values(x).forEach(walk);
    };
    for (const t of [EVENT_UI, BREAKTHROUGH_UI, PEOPLE_TEXT, STATUS_UI, SEEK_TEXT, CHANCE_BAND_NAME, STAT_GIVES]) walk(t);
    expect(strings.length).toBeGreaterThan(80);
    for (const x of strings) {
      expect(LATIN.test(x), x).toBe(false);
      expect(/undefined|NaN|\[object/.test(x), x).toBe(false);
    }
  });

  it("a requirement says what to do, in Thai, with names from the data", async () => {
    const { s } = await started();
    s().perform({ type: "tester_set_realm", realm: 3 });
    const view = breakthroughView(s().game as never, data);
    const lines = (view?.requirements ?? []).map((r) => requirementLine(r, { data }));
    expect(lines).toHaveLength(2);
    expect(lines[0]?.text).toContain("ม้วนกระดาษโบราณ");
    expect(lines[1]?.text).toContain("จิต");
    expect(lines[1]?.progress).toBe("5/8");
  });

  it("the chance bands cover every percent and name three kinds", () => {
    expect([5, 34, 35, 64, 65, 95].map(bandOf)).toEqual(["risky", "risky", "even", "even", "good", "good"]);
  });
});

describe("the tester's presets and the new events", () => {
  it("the new fixture is a valid event file and its ids do not collide with the others", () => {
    const ids = [...fixtureEvents, ...setupEvents].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(setupEvents.every((e) => e.id.startsWith("fx_p303_"))).toBe(true);
  });

  it("the relationship presets of the tester's panel straddle every level edge of the engine", () => {
    const src = readFileSync(join(here, "../src/ui/screens/TesterScreen.tsx"), "utf8");
    const presets = (/RELATION_PRESETS = \[([^\]]*)\]/.exec(src)?.[1] ?? "").split(",").map((x) => Number(x.trim()));
    for (const { at } of RELATION.levels) {
      expect(presets, `edge ${at}`).toContain(at);
      expect(presets.some((p) => (at > 0 ? p === at - 1 : p === at - 1 || p === at + 1)), `beside ${at}`).toBe(true);
    }
    expect(presets).toEqual(expect.arrayContaining([RELATION.min, RELATION.max, 0]));
  });

  it("the player view lists only characters the player has a relationship with", async () => {
    const { s } = await started();
    expect(playerView(s().game as never, data).relations).toEqual([]);
    s().perform({ type: "tester_set_relation", npc: "n02_innkeeper", value: 0 });
    expect(playerView(s().game as never, data).relations.map((r) => r.id)).toEqual(["n02_innkeeper"]);
  });
});

describe("the interim screens are gone", () => {
  const UI = resolve(here, "../src/ui");
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name)] : []));
  it("no interim text table or control is left in src/ui", () => {
    for (const f of files(UI)) {
      const text = readFileSync(f, "utf8");
      expect(text, f).not.toMatch(/BREAKTHROUGH_INTERIM_TEXT|BreakthroughControl|EVENT_SCREEN_TEXT|interim (event|breakthrough)/i);
    }
  });
});
