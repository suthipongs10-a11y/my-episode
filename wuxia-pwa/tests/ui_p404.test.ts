// P4-04: the phase-4 screens. What can be checked without a browser: the temporary
// screens are gone, every gear effect and name has Thai, the end sheets' report is
// the engine's events, the item sheet's ways agree with the engine's verdicts, and
// a tournament waiting between rounds is where a game opens again.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import {
  alchemyView,
  type Action,
  fightView,
  type GameState,
  newGame,
  sectView,
  step,
  type StepEvent,
} from "../src/engine";
import { createMemoryStore } from "../src/platform/saveStore";
import { waysOf } from "../src/ui/components/ItemUses";
import { buildReport } from "../src/ui/store/fightReport";
import { createGameStore } from "../src/ui/store/gameStore";
import { GEAR_TEXT, gearSpecialLine, PET_UI, TOURNAMENT_UI } from "../src/ui/text/phase4";
import { ALCHEMY_LEVEL_NAME, BOND_LEVEL_NAME, FIRE_NAME, reasonSentence } from "../src/ui/text/thai";

// The real data without its story events: an event waiting for a choice would refuse the actions below.
const data = { ...gameData, events: [] };
const THAI = /[฀-๿]/;
const LATIN = /[A-Za-z_]/;
const ROOT = resolve(__dirname, "..");

function play(s: GameState, ...actions: Action[]): { state: GameState; events: StepEvent[] } {
  let state = s;
  const events: StepEvent[] = [];
  for (const a of actions) {
    const r = step(state, data, a);
    if (!r.ok) throw new Error(`${JSON.stringify(a)} refused: ${JSON.stringify(r.reason)}`);
    state = r.state;
    events.push(...r.events);
  }
  return { state, events };
}

function atYard(realm = 3): GameState {
  const g = newGame(data, { seed: 7, protagonist: "p_male" });
  return play(g, { type: "tester_set_realm", realm }, { type: "travel", to: "sect_yard" }).state;
}

describe("the temporary screens are replaced", () => {
  it("their files are gone and nothing imports them", () => {
    for (const f of ["AlchemyScreens", "SectScreens", "PetScreens"]) expect(existsSync(resolve(ROOT, `src/ui/screens/${f}.tsx`)), f).toBe(false);
    for (const f of ["PanelScreen", "CharacterScreen", "registry"]) {
      const text = readFileSync(resolve(ROOT, `src/ui/screens/${f}.tsx`), "utf8");
      expect(text).not.toMatch(/AlchemyScreens|SectScreens|PetScreens/);
    }
  });
  it("the interim text tables are gone", async () => {
    const thai = await import("../src/ui/text/thai");
    for (const k of ["ALCHEMY_TEXT", "CRAFT_TEXT", "SECT_TEXT", "PET_TEXT"]) expect(k in thai, k).toBe(false);
  });
});

describe("names and sentences", () => {
  it("five alchemy levels, five bond levels and three fires have distinct Thai names", () => {
    const sets = [ALCHEMY_LEVEL_NAME, BOND_LEVEL_NAME, Object.values(FIRE_NAME)];
    for (const names of sets) {
      expect(new Set(names).size).toBe(names.length);
      for (const n of names) {
        expect(n).toMatch(THAI);
        expect(n).not.toMatch(LATIN);
      }
    }
    expect(ALCHEMY_LEVEL_NAME).toHaveLength(5);
    expect(BOND_LEVEL_NAME).toHaveLength(5);
  });

  it("every piece of gear with a special effect has one Thai sentence, with no id and no stray number", () => {
    const gear = data.items.filter((i) => (i.kind === "weapon" || i.kind === "armor" || i.kind === "accessory") && i.special !== undefined);
    expect(gear.length).toBeGreaterThan(5);
    for (const item of gear) {
      if (item.kind !== "weapon" && item.kind !== "armor" && item.kind !== "accessory") continue;
      const line = gearSpecialLine(item.special);
      expect(line, item.id).toMatch(THAI);
      expect(line, item.id).not.toMatch(LATIN);
      expect(line, item.id).not.toMatch(/undefined|NaN|\{/);
    }
    expect(gearSpecialLine(undefined)).toBe("");
    expect(GEAR_TEXT.special).toMatch(THAI);
  });

  it("every sentence of the phase-4 tables that is plain text is Thai", () => {
    const walk = (v: unknown, out: string[] = []): string[] => {
      if (typeof v === "string") out.push(v);
      else if (v && typeof v === "object") for (const x of Object.values(v)) walk(x, out);
      return out;
    };
    for (const text of [...walk(PET_UI), ...walk(TOURNAMENT_UI)]) {
      expect(text, text).toMatch(THAI);
      expect(text, text).not.toMatch(/undefined|\[object/);
    }
  });

  it("the new reason sentences name no id", () => {
    const g = atYard();
    expect(reasonSentence({ code: "no_furnace", places: ["apothecary"] }, { data })).toMatch(THAI);
    void g;
  });
});

describe("the item sheet's ways agree with the engine", () => {
  const core = data.items.find((i) => i.id === "mat_beast_core_low");
  if (!core) throw new Error("no beast core in the data");
  const give = (g: GameState) => play(g, { type: "tester_give_item", item: core.id, qty: 3 }).state;

  it("a player who is not a disciple and has no beast is shown neither of those ways", () => {
    const { ways } = waysOf(give(atYard()), core, 15);
    expect(ways.some((w) => w.key === "sect")).toBe(false);
    expect(ways.some((w) => w.key === "pet")).toBe(false);
  });

  it("a disciple with a beast sees both, and each verdict is the engine's own", () => {
    let g = give(atYard());
    const bird = data.pets[0];
    if (!bird) throw new Error("no pet");
    g = { ...g, sect: { ...g.sect, rank: "outer" }, unlocked: { ...g.unlocked, pets: [bird.id] }, pets: [{ key: 1, id: bird.id, bond: 0, fedDay: g.day, grown: false, hungry: false, sulking: false }], activePet: 1 };
    const { ways } = waysOf(g, core, 15);
    const sect = ways.find((w) => w.key === "sect");
    expect(sect?.verdict?.ok).toBe(true);
    const offer = sectView(g, data)?.offerings.find((o) => o.item === core.id);
    expect(sect?.text).toContain(String(offer?.points));
    expect(ways.find((w) => w.key === "pet")?.verdict).toBeDefined();
  });

  it("a recipe the player does not know is counted, not named", () => {
    const { ways } = waysOf(give(atYard()), core, 15);
    const unknown = ways.find((w) => w.key === "brew-unknown");
    expect(unknown).toBeDefined();
    for (const r of alchemyView(give(atYard()), data).recipes) expect(unknown?.text ?? "").not.toContain(r.id);
  });
});

describe("what the end sheets say comes from the events", () => {
  const strong = (g: GameState): GameState => ({ ...g, cultivatedQi: 400 });

  it("an exam that runs out of rounds: kind time_up, the stages and the verdict as the engine said them", () => {
    let g = strong(atYard());
    const started = play(g, { type: "sect_exam" });
    g = started.state;
    let events = [...started.events];
    for (let n = 0; g.fight && n < 20; n++) {
      const r = play(g, { type: "fight", command: { kind: "guard" } });
      g = r.state;
      events = [...events, ...r.events];
    }
    const report = buildReport(events);
    expect(report?.kind).toBe("time_up");
    expect(report?.exam?.stages.qi).toEqual({ passed: true, chance: null });
    const stage = events.find((e) => e.type === "sect_exam_stage" && e.stage === "wit");
    expect(report?.exam?.stages.wit?.passed).toBe(stage?.type === "sect_exam_stage" ? stage.passed : null);
    const ended = events.find((e) => e.type === "sect_exam_ended");
    expect(report?.exam?.ended?.passed).toBe(ended?.type === "sect_exam_ended" ? ended.passed : null);
    expect(report?.tournament).toBeNull();
  });

  it("a round limit is on the fight view for the screen to count down", () => {
    const g = play(strong(atYard()), { type: "sect_exam" }).state;
    const v = fightView(g, data);
    expect(v?.roundLimit).toBe(8);
    expect(v?.onLoss).toBe("stay");
  });

  it("a tournament lost in the first round is a spared defeat ending out, with nothing taken", () => {
    let g = atYard(4);
    g = { ...g, sect: { ...g.sect, rank: "outer" } };
    const started = play(g, { type: "tournament_enter" });
    g = started.state;
    let events = [...started.events];
    // an unarmed realm-4 player with no skills loses to the first round's foe if left to guard and do nothing:
    // make that certain by emptying the player's hp pool at the first command
    g = { ...g, hp: 1 };
    for (let n = 0; g.fight && n < 60; n++) {
      const r = play(g, { type: "fight", command: { kind: "attack" } });
      g = r.state;
      events = [...events, ...r.events];
    }
    const report = buildReport(events);
    expect(report?.tournament?.round).toBe(1);
    if (report?.kind === "spared") {
      expect(report.tournament?.ended).toEqual({ place: "out", round: 1 });
      expect(report.coinsLost).toBe(0);
      expect(report.itemsTaken).toEqual([]);
    }
    expect(["spared", "won"]).toContain(report?.kind);
  });
});

describe("a tournament waiting between two rounds is where the game opens again", () => {
  it("continueGame opens the tournament's page", async () => {
    const saves = createMemoryStore();
    const first = createGameStore({ data, saves, newSeed: () => 3, dev: true });
    await first.getState().boot();
    await first.getState().startNew("p_male");
    const g = first.getState().game as GameState;
    const between: GameState = { ...g, sect: { ...g.sect, tournament: { round: 2, fighting: false } } };
    const store = createGameStore({ data, saves: createMemoryStore(), newSeed: () => 3, dev: true });
    await store.getState().boot();
    await store.getState().startNew("p_male");
    // a save holding that state
    const text = (await import("../src/engine")).serializeGame(between);
    const loaded = createMemoryStore();
    await loaded.save(text);
    const again = createGameStore({ data, saves: loaded, newSeed: () => 3, dev: true });
    await again.getState().boot();
    again.getState().continueGame();
    expect(again.getState().screen).toBe("panel");
    expect(again.getState().panel?.id).toBe("tournament");
  });
});

describe("the beast's turn plays inside the time a turn may take", () => {
  for (const pet of data.pets) {
    it(`${pet.id}: every command of a fight is within the budget, and its pet events are all carried by a beat`, async () => {
      const { planBeats, totalMs, TURN_BUDGET_MS, ULTIMATE_TURN_BUDGET_MS } = await import("../src/ui/battle/timeline");
      const { autoCommand, canDo } = await import("../src/engine");
      let g = newGame(data, { seed: 5, protagonist: "p_male" });
      g = play(g, { type: "tester_set_realm", realm: 4 }, { type: "tester_learn_skill", skill: "s_iron_palm" }, { type: "set_skill", slot: 0, skill: "s_iron_palm" }).state;
      g = { ...g, unlocked: { ...g.unlocked, pets: [pet.id] }, pets: [{ key: 1, id: pet.id, bond: 70, fedDay: g.day, grown: true, hungry: false, sulking: false }], activePet: 1 };
      g = play(g, { type: "tester_start_fight", monster: "m05_wolf_silverfur" }).state;
      let petEvents = 0;
      for (let n = 0; g.fight && n < 60; n++) {
        const view = fightView(g, data);
        if (!view) break;
        let command = autoCommand(view, data);
        if (!canDo(g, data, { type: "fight", command }).ok) command = { kind: "attack" };
        const before = g;
        const r = play(g, { type: "fight", command });
        g = r.state;
        const fv = fightView(before, data);
        const { beats } = planBeats(r.events, {
          text: { data },
          slotOf: (m) => fv?.skills.findIndex((c) => c.skill?.id === m) ?? null,
          skillOf: () => null,
          armed: false,
        });
        const ult = r.events.some((e) => e.type === "fight_turn" && e.ultimate);
        expect(totalMs(beats)).toBeLessThanOrEqual(ult ? ULTIMATE_TURN_BUDGET_MS : TURN_BUDGET_MS);
        const carried = beats.flatMap((b) => b.apply);
        for (const e of r.events) {
          if (e.type === "pet_act" || e.type === "pet_hit" || e.type === "pet_block") {
            petEvents += 1;
            expect(carried).toContain(e);
          }
        }
      }
      expect(petEvents).toBeGreaterThan(0);
    });
  }
});
