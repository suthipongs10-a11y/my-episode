// P3-04: the content of src/data/events/ itself. The other event tests use
// fixtures; these read the real files: every template is there, the text fits
// its limits, flags have a place where they are set, the opening chapter can be
// played from a new game by any choice, and 60 days of random play never leave
// the player without something to do.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { type Action, canDo, createRng, DAY_SLOTS, type GameState, newGame, runFight, step } from "../src/engine";
import type { GameEvent, Outcome } from "../src/schema";

const data = gameData;
const events = data.events;
const samples = events.filter((e) => /^t\d\d_/.test(e.id));
const opening = events.filter((e) => e.id.startsWith("intro_"));
const readme = readFileSync(new URL("../docs/events/README.md", import.meta.url), "utf8");

function outcomes(ev: GameEvent): Outcome[] {
  return ev.choices.flatMap((c) => ("check" in c ? [c.onSuccess, c.onFail] : [c.result]));
}

describe("the files", () => {
  it("has the 158 samples (13 of P3-04, 27 of P3-05, 26 of P4-05, 36 of F01, 56 of F02), the opening, and a unique id each", () => {
    expect(samples).toHaveLength(158);
    expect(opening.map((e) => e.id)).toEqual([
      "intro_01_elder_first_job",
      "intro_02_scroll_under_floor",
      "intro_03_white_lady",
      "intro_04_beast_kid_forest_edge",
      "intro_05_first_step_reflection",
    ]);
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
  });

  it("has every template T01 to T13 at least once, and an id that says which", () => {
    for (let n = 1; n <= 13; n++) {
      const t = `T${String(n).padStart(2, "0")}`;
      expect(samples.filter((e) => e.template === t), t).not.toHaveLength(0);
    }
    for (const e of samples) expect(e.id.slice(0, 3), e.id).toBe(e.template.toLowerCase());
    for (const e of events) expect(e.id, e.id).toMatch(/^(t(0[1-9]|1[0-3])|intro_\d\d)_[a-z][a-z0-9_]*$/);
  });

  it("keeps every title, text, label and outcome within its length", () => {
    for (const e of events) {
      expect(e.title.length, `${e.id} title`).toBeLessThanOrEqual(30);
      expect(e.text.length, `${e.id} text`).toBeLessThanOrEqual(320);
      for (const c of e.choices) expect(c.label.length, `${e.id} label ${c.label}`).toBeLessThanOrEqual(40);
      for (const o of outcomes(e)) expect(o.text.length, `${e.id} outcome ${o.text.slice(0, 12)}`).toBeLessThanOrEqual(220);
    }
  });

  it("has no loanword or game-system word in anything a player reads", () => {
    const banned = ["ฟรี", "โชว์", "เช็ค", "เลเวล", "สกิล", "ไอเทม", "เควส", "แต้ม", "เปอร์เซ็นต์", "เคาน์เตอร์", "ฮีโร่", "ค่าพลัง", "ความสัมพันธ์", "คุณธรรม +", "เหตุการณ์"];
    for (const e of events) {
      const all = [e.title, e.text, ...e.choices.map((c) => c.label), ...outcomes(e).map((o) => o.text)].join("\n");
      for (const w of banned) expect(all.includes(w), `${e.id} uses "${w}"`).toBe(false);
    }
  });

  it("gives every event a way out that costs nothing, so no one is stuck for lack of coins", () => {
    for (const e of events) expect(e.choices.some((c) => !("cost" in c)), e.id).toBe(true);
  });

  it("gives every event at least 2 choices without a condition (P3-08), so there is always a real choice", () => {
    for (const e of events) expect(e.choices.filter((c) => c.requires === undefined).length, e.id).toBeGreaterThanOrEqual(2);
  });

  it("uses the three kinds of choice, and 3 or more choices in at least 4 samples", () => {
    const kinds = new Set(samples.flatMap((e) => e.choices.map((c) => ("check" in c ? "check" : "cost" in c ? "cost" : "result"))));
    expect([...kinds].sort()).toEqual(["check", "cost", "result"]);
    expect(samples.filter((e) => e.choices.length >= 3).length).toBeGreaterThanOrEqual(4);
  });

  it("checks all five stats and fame, and uses at least 12 of the 15 effects", () => {
    const stats = new Set(samples.flatMap((e) => e.choices.flatMap((c) => ("check" in c ? [c.check.stat] : []))));
    expect([...stats].sort()).toEqual(["body", "fame", "luck", "mind", "qi", "wit"]);
    const types = new Set(events.flatMap((e) => outcomes(e).flatMap((o) => o.effects.map((x) => Object.keys(x)[0]))));
    types.delete("delta");
    expect(types.size).toBeGreaterThanOrEqual(12);
  });

  it("raises a core stat by 1 at most 4 times, and offers at least 2 paid ways to mind", () => {
    const gains = events.flatMap((e) => outcomes(e).flatMap((o) => o.effects.filter((x) => "stat" in x && x.delta > 0)));
    expect(gains.length).toBeLessThanOrEqual(4);
    const mindWays = events.filter((e) => outcomes(e).some((o) => o.effects.some((x) => "stat" in x && x.stat === "mind" && x.delta > 0)));
    expect(mindWays.length).toBeGreaterThanOrEqual(2);
  });

  it("lets at least 7 samples happen from the first realm to the third, and covers 5 places and 5 characters", () => {
    const early = samples.filter((e) => (e.when.realmMin ?? 1) <= 1 && (e.when.realmMax ?? 99) >= 3);
    expect(early.length).toBeGreaterThanOrEqual(7);
    expect(new Set(samples.map((e) => e.when.location)).size).toBeGreaterThanOrEqual(5);
    expect(new Set(samples.map((e) => e.npc).filter(Boolean)).size).toBeGreaterThanOrEqual(5);
  });
});

describe("what a player reads (P3-06)", () => {
  const drafts = (JSON.parse(readFileSync(new URL("../src/data/events/p3_05_drafts.json", import.meta.url), "utf8")) as GameEvent[]).map((e) => e.id);

  it("never says 'first time' in an event that can come again", () => {
    for (const e of events.filter((x) => x.repeatable)) {
      const all = [e.title, e.text, ...e.choices.map((c) => c.label), ...outcomes(e).map((o) => o.text)].join("\n");
      expect(all.includes("ครั้งแรก"), `${e.id} is repeatable and says ครั้งแรก`).toBe(false);
    }
  });

  it("writes no digit in a label or an outcome: amounts are said in words", () => {
    for (const e of events) {
      for (const c of e.choices) expect(/[0-9๐-๙]/.test(c.label), `${e.id} label ${c.label}`).toBe(false);
      for (const o of outcomes(e)) expect(/[0-9๐-๙]/.test(o.text), `${e.id} outcome ${o.text.slice(0, 12)}`).toBe(false);
    }
  });

  it("keeps the 27 drafts to the tighter limits of P3-05: text 250, outcome 200, label 40, title 30", () => {
    expect(drafts).toHaveLength(27);
    for (const e of events.filter((x) => drafts.includes(x.id))) {
      expect(e.title.length, `${e.id} title`).toBeLessThanOrEqual(30);
      expect(e.text.length, `${e.id} text`).toBeLessThanOrEqual(250);
      for (const c of e.choices) expect(c.label.length, `${e.id} label`).toBeLessThanOrEqual(40);
      for (const o of outcomes(e)) expect(o.text.length, `${e.id} outcome`).toBeLessThanOrEqual(200);
    }
  });

  it("uses the skill names of skills.json, not shortened ones", () => {
    const wrong = [/ฝ่ามือเหล็ก(?!กล้า)/, /แส้เถา(?!วัลย์)/, /หมัดเพลิง(?!ผลาญ)/];
    for (const e of events) {
      const all = [e.title, e.text, ...e.choices.map((c) => c.label), ...outcomes(e).map((o) => o.text)].join("\n");
      for (const re of wrong) expect(re.test(all), `${e.id} has a shortened skill name ${re}`).toBe(false);
    }
  });

  it("can always pay a time price at some hour the event can happen (an evening event cannot cost two slots)", () => {
    for (const e of events) {
      const first = e.when.slots.includes("any") ? 0 : Math.min(...e.when.slots.map((s) => DAY_SLOTS.indexOf(s as (typeof DAY_SLOTS)[number])));
      for (const c of e.choices) {
        if (!("cost" in c) || c.cost.time === undefined) continue;
        expect(DAY_SLOTS.length - first, `${e.id}: "${c.label}" costs ${c.cost.time} slots`).toBeGreaterThanOrEqual(c.cost.time);
      }
    }
  });
});

describe("flags", () => {
  const setFlags = new Set(events.flatMap((e) => outcomes(e).flatMap((o) => o.effects.flatMap((x) => ("setFlag" in x ? [x.setFlag] : [])))));
  const readFlags = new Set(events.flatMap((e) => [...(e.when.flags ?? []), ...(e.when.flagsNot ?? [])]));

  it("has a place that sets every flag an event reads", () => {
    for (const f of readFlags) expect(setFlags.has(f), `${f} is read but never set`).toBe(true);
  });

  it("reads every flag it sets, or lists it in the flag registry of docs/events/README.md", () => {
    for (const f of setFlags) {
      if (!readFlags.has(f)) expect(readme.includes(`\`${f}\``), `${f} is set, never read, and not in the README`).toBe(true);
    }
  });

  it("has at least 3 pairs where one sample sets a flag and another one reads it", () => {
    const pairs = new Set<string>();
    for (const a of samples) {
      const sets = outcomes(a).flatMap((o) => o.effects.flatMap((x) => ("setFlag" in x ? [x.setFlag] : [])));
      for (const b of samples) {
        if (a === b) continue;
        for (const f of sets) if ((b.when.flags ?? []).includes(f)) pairs.add(`${a.id}>${b.id}`);
      }
    }
    expect(pairs.size).toBeGreaterThanOrEqual(3);
  });
});

describe("docs/events/README.md", () => {
  it("states a price for every choice of every event", () => {
    for (const e of events) {
      const row = readme.split("\n").find((l) => l.includes(`\`${e.id}\``) && l.startsWith("|"));
      expect(row, `${e.id} has no row`).toBeDefined();
      const prices = (row ?? "").split("|").slice(-2)[0] ?? "";
      const parts = prices.split(/\d\)/).slice(1).map((p) => p.trim().replace(/;$/, "").trim());
      expect(parts, e.id).toHaveLength(e.choices.length);
      for (const p of parts) expect(p.length > 5 && !/^(ไม่มี|-)/.test(p), `${e.id}: "${p}"`).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Playing

const act = (s: GameState, a: Action): GameState => {
  const r = step(s, data, a);
  if (!r.ok) throw new Error(`${JSON.stringify(a)} refused: ${JSON.stringify(r.reason)} (event ${s.pendingEvent?.id})`);
  return r.state;
};
const pick = (s: GameState, id: string, choice: number): GameState => {
  expect(s.pendingEvent?.id).toBe(id);
  return act(s, { type: "choose", event: id, choice });
};
const fightOut = (s: GameState): { state: GameState; won: boolean } => {
  const done = runFight(s, data);
  const ended = done.events.filter((e) => e.type === "fight_ended").at(-1);
  return { state: done.state, won: ended?.type === "fight_ended" && (ended.outcome === "won" || ended.outcome === "foe_fled") };
};

/** The opening as a person plays it: every step an action, the four choices given. */
function playOpening(picks: [number, number, number, number], seed: number) {
  let s = newGame(data, { seed, protagonist: "p_male" });
  s = act(s, { type: "travel", to: "village_square" });
  s = pick(s, "intro_01_elder_first_job", picks[0]);
  s = act(s, { type: "work" });
  s = act(s, { type: "travel", to: "home" });
  s = pick(s, "intro_02_scroll_under_floor", picks[1]);
  s = pick(s, "intro_03_white_lady", picks[2]);
  const learned = s.skills.find((k) => k !== "s_basic_strike") ?? "";
  s = act(s, { type: "set_skill", slot: 1, skill: learned });
  for (let i = 0; i < 3; i++) s = act(s, { type: "meditate" });
  s = act(s, { type: "travel", to: "forest" });
  s = pick(s, "intro_04_beast_kid_forest_edge", picks[3]);
  let wins = 0;
  for (let i = 0; i < 2; i++) {
    s = act(s, { type: "hunt", depth: 1 });
    const out = fightOut(s);
    s = out.state;
    if (out.won) wins += 1;
    if (out.won) expect(s.pendingEvent, "no sample event can happen on day 1").toBeNull();
    else break;
  }
  if (s.location !== "home") s = act(s, { type: "travel", to: "home" });
  s = act(s, { type: "sleep" });
  return { s, wins, learned };
}

describe("the opening chapter", () => {
  const combos: [number, number, number, number][] = [];
  for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) for (let c = 0; c < 3; c++) for (let d = 0; d < 3; d++) combos.push([a, b, c, d]);

  it.each(combos)("choices %i %i %i %i: scroll, first art, 2 wins, and the first breakthrough is open on day 2", (...picks) => {
    const seeds = Array.from({ length: 12 }, (_, i) => 4242 + i);
    const tries = seeds.map((seed) => playOpening(picks, seed));
    // A hunt can be lost: the fixed chooser of the tests is not a careful player.
    const wonRate = tries.filter((t) => t.wins === 2).length / tries.length;
    expect(wonRate, "most seeds win both hunts").toBeGreaterThanOrEqual(0.5);
    const { s, learned } = tries.find((t) => t.wins === 2) ?? (tries[0] as (typeof tries)[number]);
    expect(s.bag["it_ancient_scroll"]).toBe(1);
    expect(["s_iron_palm", "s_vine_whip", "s_flame_fist"]).toContain(learned);
    expect(s.day).toBe(2);
    expect(s.cultivatedQi).toBeGreaterThanOrEqual(100);
    expect(canDo(s, data, { type: "breakthrough", pill: null, stat: "mind" }).ok).toBe(true);
  });

  it("the breakthrough works, and a story event follows it at home", () => {
    let reached = false;
    for (let seed = 1; seed <= 40 && !reached; seed++) {
      let { s } = playOpening([0, 0, 0, 1], seed);
      s = act(s, { type: "breakthrough", pill: null, stat: "mind" });
      if (s.realm === 2) {
        reached = true;
        expect(s.pendingEvent?.id).toBe("intro_05_first_step_reflection");
        s = pick(s, "intro_05_first_step_reflection", 1);
        expect(s.pendingEvent).toBeNull();
      }
    }
    expect(reached).toBe(true);
  });

  it("does not trap a player who goes out of order: the forest first, home before the work, the work twice", () => {
    let s = newGame(data, { seed: 9, protagonist: "p_female" });
    s = act(s, { type: "travel", to: "forest" });
    s = act(s, { type: "travel", to: "home" });
    s = act(s, { type: "meditate" });
    s = act(s, { type: "travel", to: "village_square" });
    s = pick(s, "intro_01_elder_first_job", 1);
    s = act(s, { type: "travel", to: "home" });
    s = pick(s, "intro_02_scroll_under_floor", 2);
    s = pick(s, "intro_03_white_lady", 1);
    expect(s.skills).toContain("s_vine_whip");
    expect(s.bag["it_ancient_scroll"]).toBe(1);
    s = act(s, { type: "travel", to: "forest" });
    s = pick(s, "intro_04_beast_kid_forest_edge", 0);
    expect(s.pendingEvent).toBeNull();
  });
});

describe("60 days of random play", () => {
  /** Every action the player could try now, those the engine allows. */
  function options(s: GameState): Action[] {
    const places = data.locations.map((l) => l.id);
    const all: Action[] = [
      ...places.map((to): Action => ({ type: "travel", to })),
      { type: "work" },
      { type: "meditate" },
      { type: "meditate" },
      { type: "sleep" },
      { type: "talk" },
      { type: "rumors" },
      ...[1, 2, 3].flatMap((depth): Action[] => [{ type: "explore", depth }, { type: "hunt", depth }]),
      ...["pill_heal"].map((item): Action => ({ type: "use_item", item })),
      { type: "breakthrough", pill: null, stat: "mind" },
      { type: "breakthrough", pill: null, stat: "body" },
      { type: "upgrade_home" },
    ];
    return all.filter((a) => canDo(s, data, a).ok);
  }

  it.each(Array.from({ length: 20 }, (_, i) => i + 1))("start value %i: always something to do, no event with no choice to make", (n) => {
    const rng = createRng(1000 + n);
    let s = newGame(data, { seed: n * 7919, protagonist: n % 2 ? "p_male" : "p_female" });
    let steps = 0;
    while (s.day <= 60 && steps < 6000) {
      steps += 1;
      if (s.fight !== null) {
        s = runFight(s, data).state;
        continue;
      }
      if (s.pendingEvent !== null) {
        const ev = data.events.find((e) => e.id === s.pendingEvent?.id);
        const open = (ev?.choices ?? []).map((_, choice): Action => ({ type: "choose", event: s.pendingEvent?.id ?? "", choice })).filter((a) => canDo(s, data, a).ok);
        expect(open.length, `${ev?.id} has no choice that can be made`).toBeGreaterThan(0);
        s = act(s, open[rng.int(0, open.length - 1)] as Action);
        continue;
      }
      const opts = options(s);
      expect(opts.length, `day ${s.day} slot ${s.slot} at ${s.location}`).toBeGreaterThan(0);
      s = act(s, opts[rng.int(0, opts.length - 1)] as Action);
    }
    expect(s.day).toBeGreaterThan(60);
  });
});
