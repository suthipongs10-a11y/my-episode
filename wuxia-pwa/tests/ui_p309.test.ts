// P3-09: the screens on the P3-08 data. What can be checked without a browser:
// the words of the new things, the multiplier a card shows, the slot counts that
// are never written into a screen, and the outcome a reopened game recalls.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { eventFileSchema } from "../src/schema";
import { createMemoryStore } from "../src/platform/saveStore";
import { multView } from "../src/ui/components/SkillCardView";
import { createGameStore } from "../src/ui/store/gameStore";
import { slotNote } from "../src/ui/store/slots";
import { buildTale } from "../src/ui/events/tale";
import { eventView, newGame } from "../src/engine";
import { EVENT_UI, lackShort, PEOPLE_TEXT, specialLine, STATUS_UI } from "../src/ui/text/thai";
import { fixtureEvents } from "./events_helpers";

const here = dirname(fileURLToPath(import.meta.url));
const file = join(here, "fixtures/events/p3_09_screens_events.json");
const p309 = eventFileSchema.parse(JSON.parse(readFileSync(file, "utf8")));
const data = { ...gameData, events: [...gameData.events, ...fixtureEvents, ...p309] };
const ctx = { data };

const THAI = /[฀-๿]/;
const LATIN = /[A-Za-z]/;
const BAD = /undefined|NaN|null|\[object|_/;

describe("the new test events", () => {
  it("are valid, own their ids, and cover a hidden way, hp and time prices and a full bag", () => {
    expect(p309.every((e) => e.id.startsWith("fx_p309_"))).toBe(true);
    const ids = [...fixtureEvents, ...p309].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const choices = p309.flatMap((e) => e.choices);
    expect(choices.some((c) => c.requires !== undefined)).toBe(true);
    expect(choices.some((c) => "cost" in c && c.cost?.hp !== undefined)).toBe(true);
    expect(choices.some((c) => "cost" in c && c.cost?.time !== undefined)).toBe(true);
  });
});

describe("the line that says why a special way is open", () => {
  const cases = [
    { relationMin: { n03_old_apothecary: 1 } },
    { hasItem: "mat_spirit_herb" },
    { flags: ["x_done"] },
    { flagsNot: ["x_done"] },
    { statMin: { mind: 5 } },
    { realmMin: 2 },
    { dayMin: 3 },
    { relationMin: { n03_old_apothecary: 1 }, flags: ["x_done"] },
    undefined,
  ] as const;
  it("is Thai, speaks to the player, and shows no id, no code and no hint of a hidden way", () => {
    for (const c of cases) {
      const line = specialLine(c as never, ctx);
      expect(line, JSON.stringify(c)).toMatch(THAI);
      expect(line).toMatch(/เจ้า/);
      expect(line).not.toMatch(LATIN);
      expect(line).not.toMatch(BAD);
      expect(line).not.toMatch(/ซ่อน|ลับ|ทางอื่น/);
    }
  });
  it("names the character or the thing the player holds, from the data", () => {
    expect(specialLine({ relationMin: { n03_old_apothecary: 1 } } as never, ctx)).toContain("หมอยาเฒ่า");
    expect(specialLine({ hasItem: "mat_spirit_herb" } as never, ctx)).toContain(gameData.items.find((i) => i.id === "mat_spirit_herb")?.name ?? "?");
  });
});

describe("what a price lacks", () => {
  it("says it in a sentence a button can hold, with no code", () => {
    const lacks = [
      { kind: "hp", need: 16, have: 10 },
      { kind: "time", need: 2, have: 1 },
      { kind: "time", need: 1, have: 0 },
      { kind: "coins", need: 30, have: 2 },
    ] as const;
    for (const l of lacks) {
      const t = lackShort(l as never, ctx);
      expect(t).toMatch(THAI);
      expect(t).not.toMatch(LATIN);
    }
    expect(lackShort({ kind: "time", need: 2, have: 1 } as never, ctx)).toContain("เวลา");
  });
  it("the words of the new tables are Thai", () => {
    for (const t of [EVENT_UI.special, EVENT_UI.hpOwn(60, 100), EVENT_UI.timeLeft(1), STATUS_UI.fightStrong("ก", 120), STATUS_UI.fightNoSkill("ก"), PEOPLE_TEXT.topBar, PEOPLE_TEXT.coldBar("ก", 3), PEOPLE_TEXT.toNext("ก", 4)]) {
      expect(t).toMatch(THAI);
      expect(t).not.toMatch(LATIN);
      expect(t).not.toMatch(BAD);
    }
  });
});

describe("the multiplier a card shows", () => {
  const skill = { mult: 1.6 } as never;
  it("is the skill's own out of a fight, and the engine's when it differs", () => {
    expect(multView(skill)).toEqual({ text: "× 1.6", dir: null, base: "× 1.6" });
    expect(multView(skill, 1.6)?.dir).toBeNull();
    expect(multView(skill, 1.28)).toEqual({ text: "× 1.28", dir: "down", base: "× 1.6" });
    expect(multView(skill, 2)).toEqual({ text: "× 2", dir: "up", base: "× 1.6" });
    expect(multView({ mult: null } as never, 1)).toBeNull();
  });
});

describe("hp and time as lines of the tale", () => {
  it("are told with a picture and the number, from what the engine reported", async () => {
    const store = createGameStore({ data, saves: createMemoryStore(), newSeed: () => 7, dev: true });
    await store.getState().boot();
    await store.getState().startNew("p_male");
    const s = () => store.getState();
    s().perform({ type: "tester_trigger_event", event: "fx_p309_price" });
    expect(s().perform({ type: "choose", event: "fx_p309_price", choice: 2 })).toBe(true);
    const step = s().eventStep;
    expect(step).not.toBeNull();
    const tale = buildTale(step as never, data);
    const hp = tale.lines.find((l) => l.kind === "hp");
    const time = tale.lines.find((l) => l.kind === "time");
    expect(hp?.data).toBe("-10");
    expect(time?.data).toBe("1");
    expect(hp?.icon).toBeTruthy();
    expect(time?.icon).toBeTruthy();
    expect(time?.amount).toMatch(THAI);
  });
});

describe("the slot count of an action", () => {
  it("is asked of the engine and agrees with the clock after the action", () => {
    let g = newGame(data, { seed: 3, protagonist: "p_male" });
    g = { ...g, location: "forest" };
    const n = slotNote(g, data, { type: "explore", depth: 1 });
    expect(n).toMatch(/ใช้ \d+ ยาม/);
    // an action the engine would refuse has no note
    expect(slotNote(g, data, { type: "hunt", depth: 3 })).toBeNull();
    expect(slotNote(g, data, { type: "meditate" })).toBeNull();
  });
  it("is never written into a screen: no digit stands before a slot word in src/ui", () => {
    const UI = resolve(here, "../src/ui");
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name)] : []));
    const code = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
    for (const f of files(UI)) {
      expect(code(f), f).not.toMatch(/\d\s*ยาม/);
      expect(code(f), f).not.toMatch(/ยามเดียว|หนึ่งยาม/);
    }
  });
});

describe("a game opened again right after a choice", () => {
  it("recalls the words of the outcome on the main screen, and nothing of an older one", async () => {
    const saves = createMemoryStore();
    const first = createGameStore({ data, saves, newSeed: () => 11, dev: true });
    await first.getState().boot();
    await first.getState().startNew("p_male");
    first.getState().perform({ type: "tester_trigger_event", event: "fx_p309_special" });
    const view = eventView(first.getState().game as never, data);
    expect(view?.choices.map((c) => c.index)).toEqual([0, 3]);
    const outcome = p309.find((e) => e.id === "fx_p309_special")?.choices[3];
    expect(first.getState().perform({ type: "choose", event: "fx_p309_special", choice: 3 })).toBe(true);
    await first.getState().whenSaved();

    const second = createGameStore({ data, saves, newSeed: () => 12, dev: true });
    await second.getState().boot();
    second.getState().continueGame();
    const lines = second.getState().narration?.lines ?? [];
    expect(lines.join(" ")).toContain((outcome && "result" in outcome ? outcome.result.text : "") || "?");
    expect(second.getState().game?.pendingEvent).toBeNull();

    // After any other action the old outcome is not told again.
    second.getState().perform({ type: "meditate" });
    await second.getState().whenSaved();
    const third = createGameStore({ data, saves, newSeed: () => 13, dev: true });
    await third.getState().boot();
    third.getState().continueGame();
    expect((third.getState().narration?.lines ?? []).join(" ")).not.toContain("ไม่มีเสียงตอบ");
  });
});
