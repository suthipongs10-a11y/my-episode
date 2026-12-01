// P2-03: what the fight screen plays and tells, checked on real fights played
// through step(). Nothing here names a damage number, an hp value or a result:
// every assertion is about how the screen follows what the engine said.
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import {
  autoCommand,
  canDo,
  type FightCommand,
  fightView,
  type FightView,
  type GameState,
  newGame,
  playerView,
  step,
  type StepEvent,
} from "../src/engine";
import { bannerModel } from "../src/ui/battle/banner";
import { deriveFlags } from "../src/ui/battle/flags";
import { FX_IDS, FX_PATH, fxForFoeHit, fxForPlayerHit } from "../src/ui/battle/fx";
import { applyEvent, shownFromView } from "../src/ui/battle/shown";
import { buildLog, compress, planBeats, type PlanEnv, TURN_BUDGET_MS, totalMs, ULTIMATE_TURN_BUDGET_MS } from "../src/ui/battle/timeline";
import { buildReport } from "../src/ui/store/fightReport";
import { emphasis, EVENT_TEXT, hitLine, missLine, plain, turnLine } from "../src/ui/text/thai";

const data = gameData;
const THAI = /[฀-๿]/;
const LATIN = /[A-Za-z]/;
const BAD = /undefined|NaN|null|\[object|_/;

interface Played {
  start: { before: GameState; after: GameState; events: StepEvent[] };
  steps: { before: GameState; after: GameState; events: StepEvent[]; command: FightCommand }[];
  end: GameState;
}

/** Starts a fight with `monster` through the tester's action and plays it with the engine's own chooser. */
function played(monster: string, opts: { realm?: number; seed?: number; skills?: string[]; maxSteps?: number } = {}): Played {
  let s = newGame(data, { seed: opts.seed ?? 11, protagonist: "p_male" });
  const apply = (a: Parameters<typeof step>[2]) => {
    const r = step(s, data, a);
    if (!r.ok) throw new Error(`refused: ${JSON.stringify(r.reason)}`);
    const before = s;
    s = r.state;
    return { before, after: r.state, events: r.events };
  };
  apply({ type: "tester_set_realm", realm: opts.realm ?? 3 });
  const skills = opts.skills ?? ["s_iron_palm", "s_lion_roar", "s_stone_skin", "s_flame_fist"];
  skills.forEach((skill, slot) => {
    apply({ type: "tester_learn_skill", skill });
    apply({ type: "set_skill", slot, skill });
  });
  const start = apply({ type: "tester_start_fight", monster });
  const steps: Played["steps"] = [];
  for (let n = 0; s.fight && n < (opts.maxSteps ?? 400); n++) {
    const view = fightView(s, data);
    if (!view) break;
    let command = autoCommand(view, data);
    if (!canDo(s, data, { type: "fight", command }).ok) command = { kind: "attack" };
    steps.push({ ...apply({ type: "fight", command }), command });
  }
  return { start, steps, end: s };
}

function envFor(state: GameState, foe: string): PlanEnv {
  const view = fightView(state, data);
  return {
    text: { data, foe: data.monsters.find((m) => m.id === foe)?.name },
    slotOf: (move) => {
      const i = view?.skills.findIndex((c) => c.skill?.id === move) ?? -1;
      return i < 0 ? null : i;
    },
    skillOf: (move) => {
      const sk = data.skills.find((x) => x.id === move);
      return sk && sk.owner === "player" ? { element: sk.element, interrupt: sk.interrupt } : null;
    },
    armed: playerView(state, data).equipment.weapon !== null,
  };
}

const FOES = ["m01_rat_ironfang", "m02_snake_mistgreen", "m05_wolf_silverfur", "e01_alpha_silverwolf", "e02_queen_mistspider", "b01_guardian_stone", "k01_ape_whitemist", "m09_tiger_flamestripe"];

describe("beats follow the events in order, within the time a turn may take", () => {
  for (const foe of FOES) {
    it(`${foe}: every command plays inside the budget, and its beats apply the events in their own order`, () => {
      const p = played(foe, { realm: 4, seed: 5 });
      expect(p.steps.length).toBeGreaterThan(0);
      for (const st of p.steps) {
        const { beats } = planBeats(st.events, envFor(st.before, foe));
        // Frozen impacts count: a plain turn is within 2.5 s, a turn with an ultimate within 3.2 s.
        const withUltimate = st.events.some((e) => e.type === "fight_turn" && e.ultimate);
        expect(totalMs(beats)).toBeLessThanOrEqual(withUltimate ? ULTIMATE_TURN_BUDGET_MS : TURN_BUDGET_MS);
        // The events the beats carry are the command's events, once each, in order (the ones that change what is drawn).
        const carried = beats.flatMap((b) => b.apply);
        const wanted = st.events.filter((e) => carried.includes(e));
        expect(carried).toEqual(wanted);
        // Every event that moves a bar, a status or the round is carried by some beat.
        for (const e of st.events) {
          if (["fight_hit", "fight_heal", "fight_tick", "fight_status", "fight_mod", "fight_qi", "fight_round", "foe_defeated"].includes(e.type)) {
            expect(carried).toContain(e);
          }
        }
        // Revealed log sentences only ever grow.
        const revealed = beats.map((b) => b.revealed);
        expect([...revealed].sort((a, b) => a - b)).toEqual(revealed);
      }
    });
  }

  it("an ultimate's release is the longest thing in a turn and has a shake, a picture and a red edge", () => {
    const hit = (damage: number): StepEvent => ({
      type: "fight_hit", by: "foe", target: "player", move: "howl_pack", damage, crit: false, element: "metal",
      advantage: "none", guarded: false, hp: 100, hpPercent: 50,
    });
    const events: StepEvent[] = [
      { type: "fight_round", round: 4 },
      { type: "fight_turn", side: "player", kind: "guard", move: null, item: null, ultimate: false },
      { type: "fight_turn", side: "foe", kind: "release", move: "howl_pack", item: null, ultimate: true },
      hit(10),
      hit(11),
      hit(12),
    ];
    const state = played("e01_alpha_silverwolf", { seed: 1, maxSteps: 0 }).start.after;
    const { beats } = planBeats(events, envFor(state, "e01_alpha_silverwolf"));
    const rel = beats.find((b) => b.cues.some((c) => c.kind === "fx" && c.fx === "ultimate"));
    expect(rel).toBeDefined();
    expect(rel?.cues.some((c) => c.kind === "shake" && c.power === 2)).toBe(true);
    expect(rel?.cues.some((c) => c.kind === "edge")).toBe(true);
    expect(rel?.ms ?? 0).toBeGreaterThan(Math.max(...beats.filter((b) => b !== rel).map((b) => b.ms)));
    // Three blows follow it, each a number on the player's side.
    expect(beats.filter((b) => b.cues.some((c) => c.kind === "number" && c.target === "player"))).toHaveLength(3);
    expect(totalMs(beats)).toBeLessThanOrEqual(ULTIMATE_TURN_BUDGET_MS);
  });

  it("a plain turn is much shorter than the budget; only a heavy one needs squeezing", () => {
    const beats = [{ ms: 600, apply: [], cues: [], revealed: 0 }, { ms: 3000, apply: [], cues: [], revealed: 0 }];
    const squeezed = compress(beats);
    expect(totalMs(squeezed)).toBeLessThanOrEqual(TURN_BUDGET_MS);
    expect(compress([{ ms: 300, apply: [], cues: [], revealed: 0 }])[0]?.ms).toBe(300);
  });
});

describe("the screen follows the events without working anything out", () => {
  for (const foe of FOES) {
    it(`${foe}: applying a command's events to the screen before it gives the numbers the engine ends with`, () => {
      const p = played(foe, { realm: 4, seed: 9 });
      for (const st of p.steps) {
        const before = fightView(st.before, data);
        const after = fightView(st.after, data);
        if (!before) continue;
        let shown = shownFromView(before);
        const { beats } = planBeats(st.events, envFor(st.before, foe));
        for (const b of beats) for (const e of b.apply) shown = applyEvent(shown, e, after);
        if (after) {
          expect(shown.player.hp).toBe(after.player.hp);
          expect(shown.player.castingQi).toBe(after.player.castingQi);
          expect(shown.foe.hpPercent).toBe(after.foe.hpPercent);
          expect(shown.foe.hp).toBe(after.foe.hp);
          // The round shown is the one just played; the engine's view is already at the next.
          expect(shown.round).toBeLessThanOrEqual(after.round);
          expect(shown.foe.charging?.move ?? null).toBe(after.foe.charging?.move ?? null);
          expect(shown.foe.phase).toBe(after.foe.phase);
        } else {
          // The fight ended: the screen shows it ended.
          expect(shown.foe.gone || shown.player.down || st.events.some((e) => e.type === "fight_ended")).toBe(true);
        }
      }
    });
  }

  it("a status the events add is on the screen, and one they remove is gone", () => {
    const view = fightView(played("e02_queen_mistspider", { seed: 3, maxSteps: 0 }).start.after, data) as FightView;
    let s = shownFromView(view);
    s = applyEvent(s, { type: "fight_status", target: "player", status: "poison", turns: 3, change: "added" }, view);
    expect(s.player.statuses.map((x) => x.status)).toContain("poison");
    s = applyEvent(s, { type: "fight_status", target: "player", status: "poison", turns: 0, change: "removed" }, view);
    expect(s.player.statuses).toHaveLength(0);
  });
});

describe("the log", () => {
  const ENTRIES: { foe: string; text: string }[] = [];
  for (const foe of FOES) {
    const p = played(foe, { realm: 4, seed: 21 });
    const all = [...p.start.events, ...p.steps.flatMap((s) => s.events)];
    for (const e of buildLog(all, envFor(p.start.before, foe)).entries) ENTRIES.push({ foe, text: e.text });
  }

  it("has sentences, all Thai, none with a code or an undefined in it", () => {
    expect(ENTRIES.length).toBeGreaterThan(50);
    for (const { text } of ENTRIES) {
      const t = plain(text);
      expect(t).toMatch(THAI);
      expect(t).not.toMatch(LATIN);
      expect(t).not.toMatch(BAD);
    }
  });

  it("no sentence runs past a line and a half of a 360px screen (about 70 characters)", () => {
    const long = ENTRIES.filter((e) => plain(e.text).length > 70).map((e) => plain(e.text));
    expect(long).toEqual([]);
  });

  it("a log built from the events so far is the start of the log of all of them", () => {
    const p = played("m05_wolf_silverfur", { realm: 4, seed: 4 });
    const env = envFor(p.start.before, "m05_wolf_silverfur");
    const events = [...p.start.events, ...p.steps.flatMap((s) => s.events)];
    const whole = buildLog(events, env).entries.map((e) => e.text);
    let cut = p.start.events.length;
    for (const st of p.steps) {
      cut += st.events.length;
      const part = buildLog(events.slice(0, cut), env).entries.map((e) => e.text);
      expect(whole.slice(0, part.length - 1)).toEqual(part.slice(0, -1));
    }
  });

  it("a hit, a miss and a turn each have three wordings, picked from the round and the event, never at random", () => {
    const hit = (by: "player" | "foe", move: string | null) =>
      ({ type: "fight_hit", by, target: by === "player" ? "foe" : "player", move, damage: 12, crit: false, element: "metal", advantage: "none", guarded: false, hp: 5, hpPercent: 50 }) as const;
    const ctx = { data, foe: "หมาป่าขนเงิน" };
    for (const [by, move] of [["player", null], ["player", "s_iron_palm"], ["foe", null], ["foe", "bite_tear"]] as const) {
      const lines = [0, 1, 2].map((seed) => plain(hitLine(hit(by, move), ctx, seed)));
      expect(new Set(lines).size, `${by} ${move}`).toBe(3);
      expect(hitLine(hit(by, move), ctx, 7)).toBe(hitLine(hit(by, move), ctx, 7));
    }
    const miss = (target: "foe" | "player") => ({ type: "fight_miss", by: target === "foe" ? "player" : "foe", target, move: null, cause: "dodged" }) as const;
    for (const t of ["foe", "player"] as const) expect(new Set([0, 1, 2].map((s) => missLine(miss(t), ctx, s))).size).toBe(3);
    const charge = { type: "fight_turn", side: "foe", kind: "charge", move: "howl_pack", item: null, ultimate: true } as const;
    expect(new Set([0, 1, 2].map((s) => turnLine(charge, ctx, s))).size).toBe(3);
  });

  it("the words between the marks are cut out for drawing in red", () => {
    expect(emphasis("เจ้าซัด‹ฝ่ามือ› ศัตรู")).toEqual(["เจ้าซัด", "ฝ่ามือ", " ศัตรู"]);
    expect(emphasis("ไม่มีเครื่องหมาย")).toEqual(["ไม่มีเครื่องหมาย"]);
  });

  it("the plain event table still reads Thai with the foe's name when it is given", () => {
    const e: StepEvent = { type: "fight_miss", by: "player", target: "foe", move: null, cause: "dodged" };
    const text = (EVENT_TEXT.fight_miss as (e: StepEvent, c: { data: typeof data; foe?: string }) => string)(e, { data, foe: "งูเขียวหมอก" });
    expect(text).toContain("งูเขียวหมอก");
  });
});

describe("the effect table", () => {
  it("names all 14 pictures, and each is in the art registry", () => {
    expect([...FX_IDS].sort()).toEqual(["claw", "earth", "fire", "guard", "heal", "interrupt", "metal", "poison", "roar", "slash", "strike", "ultimate", "water", "wood"]);
    for (const id of FX_IDS) {
      expect(FX_PATH[id]).toBe(`ui/fx_${id}.webp`);
      expect(Object.hasOwn(data.artManifest.files, FX_PATH[id]), FX_PATH[id]).toBe(true);
    }
  });

  it("matches the work order: a slash with a weapon, a strike without, elements by element, a roar for an unelemental interrupt, a claw for the foe", () => {
    expect(fxForPlayerHit({ plain: true, element: "none", interrupt: false, armed: true })).toBe("slash");
    expect(fxForPlayerHit({ plain: true, element: "none", interrupt: false, armed: false })).toBe("strike");
    for (const el of ["metal", "wood", "earth", "water", "fire"] as const) {
      expect(fxForPlayerHit({ plain: false, element: el, interrupt: false, armed: true })).toBe(el);
      expect(fxForFoeHit(el)).toBe(el);
    }
    expect(fxForPlayerHit({ plain: false, element: "none", interrupt: true, armed: true })).toBe("roar");
    expect(fxForPlayerHit({ plain: false, element: "none", interrupt: false, armed: true })).toBe("strike");
    expect(fxForFoeHit("none")).toBe("claw");
  });

  it("every hit of every played fight has a picture to show", () => {
    const p = played("m05_wolf_silverfur", { realm: 4, seed: 2 });
    for (const st of p.steps) {
      const { beats } = planBeats(st.events, envFor(st.before, "m05_wolf_silverfur"));
      beats.forEach((b, i) => {
        // The picture of a blow is on the stage from the frozen impact that comes right before the beat that applies it.
        if (b.apply.some((e) => e.type === "fight_hit" && e.by === "player")) expect(beats[i - 1]?.cues.some((c) => c.kind === "fx")).toBe(true);
      });
    }
  });
});

describe("the warning band", () => {
  const sampleCard = (id: string, interrupts: boolean, ok: boolean) => ({
    slot: 0,
    skill: id === "" ? null : (data.skills.find((s) => s.id === id) as never),
    verdict: ok ? ({ ok: true } as const) : ({ ok: false, reason: { code: "not_enough_qi", need: 12, have: 1 } } as const),
    interrupts,
  });
  const charge = { move: "howl_pack", name: "หอนเรียกฝูง", ultimate: true, landsNext: true, interruptible: true, need: 34, copied: null };
  const card = { id: "e01_alpha_silverwolf", name: "จ่าฝูงหมาป่าเงิน", art: "", tier: "elite", level: 2, ultimates: [{ id: "howl_pack", name: "หอนเรียกฝูง", trigger: { type: "hpBelow", value: 0.5 }, hits: 3, mult: 1, note: null }] } as never;

  it("names the move, the hits when they are known, and the three answers when an interrupt can be paid for", () => {
    const m = bannerModel(charge, [sampleCard("s_lion_roar", true, true)] as never, card);
    expect(m.title).toBe("หอนเรียกฝูง");
    expect(m.sub).toContain("ตี 3 ครั้ง");
    expect(m.sub).toContain("ขัดจังหวะ ตั้งรับ หรือหลบ");
    expect(m.ultimate).toBe(true);
  });

  it("says that only guarding or dodging is left when the player has no interrupt, or cannot pay for it, or the move cannot be stopped", () => {
    const none = bannerModel(charge, [sampleCard("s_iron_palm", false, true)] as never, card);
    const poor = bannerModel(charge, [sampleCard("s_lion_roar", true, false)] as never, card);
    const unstoppable = bannerModel({ ...charge, interruptible: false }, [sampleCard("s_lion_roar", false, true)] as never, card);
    for (const m of [none, poor, unstoppable]) expect(m.sub).toMatch(/ตั้งรับ(หรือ| หรือ)หลบ/);
    expect(none.sub).not.toBe(poor.sub);
  });

  it("does not claim a hit count the player does not know", () => {
    const bare = { ...(card as object), level: 0, ultimates: undefined } as never;
    expect(bannerModel(charge, [], bare).sub).not.toContain("ครั้ง");
  });
});

describe("what a cue asks of the screen", () => {
  it("keeps the latest of each kind, so a second hit restarts the jolt", () => {
    const f = deriveFlags([
      { id: 1, cue: { kind: "jolt", target: "foe", power: 1 } },
      { id: 4, cue: { kind: "jolt", target: "foe", power: 2 } },
      { id: 5, cue: { kind: "guardUp" } },
    ]);
    expect(f.foeJolt?.id).toBe(4);
    expect(f.foeJolt?.cue.power).toBe(2);
    expect(f.guardUp).toBe(true);
    expect(f.playerJolt).toBeNull();
  });
});

describe("the sheet at the end of a fight says what the state moved by", () => {
  for (const [foe, realm] of [["m01_rat_ironfang", 4], ["m02_snake_mistgreen", 4], ["m05_wolf_silverfur", 5], ["e01_alpha_silverwolf", 5], ["m09_tiger_flamestripe", 2]] as const) {
    it(`${foe} at realm ${realm}`, () => {
      const p = played(foe, { realm, seed: 13 });
      const events = [...p.start.events, ...p.steps.flatMap((s) => s.events)];
      const report = buildReport(events);
      expect(report, "no ending in the events").not.toBeNull();
      if (!report) return;
      const a = p.start.before;
      const b = p.end;
      // The state before the fight began is the one after the setup actions.
      const baseline = p.start.after;
      void a;
      if (report.kind === "won") {
        expect(b.cultivatedQi - baseline.cultivatedQi).toBe(report.qi);
        expect(b.coins - baseline.coins).toBe(report.coins);
        for (const [item, qty] of Object.entries(b.bag)) {
          const had = baseline.bag[item] ?? 0;
          const net = report.items.find((x) => x.item === item)?.qty ?? 0;
          const used = report.used.find((x) => x.item === item)?.qty ?? 0;
          expect(qty - had, item).toBe(net - used);
        }
      } else if (report.kind === "lost") {
        // Defeat: the sheet's coins and items are exactly what left the state.
        expect(baseline.coins - b.coins).toBe(report.coinsLost);
        for (const t of report.itemsTaken) expect((baseline.bag[t.item] ?? 0) - (b.bag[t.item] ?? 0)).toBeGreaterThanOrEqual(0);
        expect(b.location).toBe("home");
      }
    });
  }

  it("a streak's sheet matches the state", () => {
    let s = newGame(data, { seed: 3, protagonist: "p_male" });
    const run = (a: Parameters<typeof step>[2]) => {
      const r = step(s, data, a);
      if (!r.ok) throw new Error(JSON.stringify(r.reason));
      s = r.state;
      return r.events;
    };
    run({ type: "tester_set_realm", realm: 6 });
    run({ type: "travel", to: "forest" });
    // Win the same normal monster three times through the tester's fights, then streak it.
    const foe = "m01_rat_ironfang";
    for (let i = 0; i < 3; i++) {
      run({ type: "tester_start_fight", monster: foe });
      for (let n = 0; s.fight && n < 100; n++) run({ type: "fight", command: { kind: "attack" } });
    }
    const before = s;
    if (!canDo(s, data, { type: "hunt_streak", monster: foe }).ok) return;
    const events = run({ type: "hunt_streak", monster: foe });
    const report = buildReport(events);
    expect(report?.kind).toBe("streak");
    expect(report?.streak?.fought).toBeGreaterThan(0);
    expect(s.coins - before.coins).toBe(report?.coins);
    expect(s.cultivatedQi - before.cultivatedQi).toBe(report?.qi);
  });

  it("a fight with no ending has no report", () => {
    expect(buildReport([{ type: "fight_started", foe: "m01_rat_ironfang", kind: "hunt", night: false }])).toBeNull();
  });
});
