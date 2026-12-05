// P2-02 acceptance 4, 5 and 6: the combat simulator of scripts/sim/. Same seed
// same result, the same fight as step() plays it, the two play policies do what
// they say and see only what the player's knowledge opens, every row of the
// work order's table is there, and a change to one number in the data moves its
// row the expected way.
import { describe, expect, it } from "vitest";
import { type FightCommand, fightView, type GameState, step, type StepEvent } from "../src/engine";
import { beginFight } from "../src/engine/combat/auto";
import { buildGameData, readDataFiles } from "../scripts/sim/data";
import { aware, judgeDefence, novice, type Policy, type Seen } from "../scripts/sim/policies";
import { orderForSummary, reportJson, reportMarkdown, summaryText } from "../scripts/sim/report";
import { expandRows, judge, judgedRate, playFight, type Row, simulateRow, standardPlayer, winRate } from "../scripts/sim/run";
import { ITEM_ROWS, MATCHUPS } from "../scripts/sim/tables";
import { data as liveData, fightWith, player, round, withFoe } from "./combat_helpers";

const data = buildGameData(readDataFiles());

const rowOf = (key: string): Row => {
  const r = expandRows(data).find((x) => x.key === key);
  if (!r) throw new Error(`no row ${key}`);
  return r;
};

describe("the data the simulator builds", () => {
  it("is the game's data, validated and parsed", () => {
    expect(data).toEqual(liveData);
  });

  it("broken data is refused with the problem named, not simulated", () => {
    const files = readDataFiles();
    const monsters = JSON.parse(files["monsters.json"] ?? "[]") as { stats: { hp: number } }[];
    const first = monsters[0];
    if (first) first.stats.hp = -5;
    expect(() => buildGameData({ ...files, "monsters.json": JSON.stringify(monsters) })).toThrow(/monsters\.json \[0\]\.stats\.hp/);
  });
});

describe("acceptance 5: the same seed gives the same result", () => {
  const row = rowOf("e01_alpha_silverwolf|R4|aware|day|-");
  const base = standardPlayer(data, row.player, { night: false, item: null, foes: [row.foe] });

  it("one fight, event for event; another seed gives another fight", () => {
    const a = playFight(data, base, row, 7, true);
    const b = playFight(data, base, row, 7, true);
    expect(a).toEqual(b);
    expect(a.events.length).toBeGreaterThan(10);
    expect(playFight(data, base, row, 8, true).events).not.toEqual(a.events);
  });

  it("a row, and the files written from it, byte for byte", () => {
    const rows = [row, rowOf("m05_wolf_silverfur|R4|aware|day|it_torch")];
    const one = rows.map((r) => simulateRow(data, r, 30));
    const two = rows.map((r) => simulateRow(data, r, 30));
    expect(two).toEqual(one);
    expect(reportMarkdown(data, two, 30)).toBe(reportMarkdown(data, one, 30));
    expect(reportJson(two, 30)).toBe(reportJson(one, 30));
    expect(reportMarkdown(data, one, 30)).not.toMatch(/\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}/);
  });

  it("is the very fight step() plays from the same state with the same commands", () => {
    // The simulator drives playRound on one draft; a player's game goes through step(). Same events, same end.
    const sim = playFight(data, base, row, 11, true);
    const begun = beginFight({ ...base, rng: 11 }, data, { opponents: [row.foe], kind: "scripted", depth: null });
    if (!begun.ok) throw new Error(begun.reason.code);
    let s: GameState = begun.state;
    const events: StepEvent[] = [...begun.events];
    const self = { weaponElement: "none" as const, qiStat: s.stats.qi };
    while (s.fight) {
      const view = fightView(s, data);
      if (!view) break;
      let r = step(s, data, { type: "fight", command: aware({ view, log: events, self }) });
      if (!r.ok) r = step(s, data, { type: "fight", command: { kind: "attack" } });
      if (!r.ok) throw new Error(r.reason.code);
      s = r.state;
      events.push(...r.events);
    }
    expect(events).toEqual(sim.events);
  });
});

// ---------------------------------------------------------------------------
// The policies

const WOLF = "e01_alpha_silverwolf";

/** What a player with `setup` sees, facing the alpha wolf at `level`, after it began gathering its ultimate. */
function wolfGathering(setup: Parameters<typeof player>[0], level = 2): Seen {
  let s = player(setup);
  s = { ...s, legacy: { ...s.legacy, knowledge: { [WOLF]: level } } };
  s = withFoe(fightWith(s, WOLF).state, (f) => {
    f.hp = 209;
    f.plan = "attack";
  });
  const r = round(s, { kind: "guard" });
  const view = fightView(r.state, data);
  if (!view?.foe.charging) throw new Error("not gathering");
  return { view, log: r.events, self: { weaponElement: "none", qiStat: r.state.stats.qi } };
}

const STRONG = { realm: 7, skills: ["s_lion_roar", "s_iron_palm"] };

describe("acceptance 5: the aware policy interrupts when it can and guards when it cannot", () => {
  it("interrupts with an interrupt skill expected to reach the damage the screen shows is needed", () => {
    const seen = wolfGathering(STRONG);
    expect(seen.view.foe.charging).toMatchObject({ ultimate: true, need: 17, landsNext: true });
    expect(aware(seen)).toEqual({ kind: "skill", skill: "s_lion_roar" });
  });

  it("guards when there is no qi for the interrupt", () => {
    const seen = wolfGathering(STRONG);
    const broke = { ...seen, view: structuredClone(seen.view) };
    for (const c of broke.view.skills) if (c.skill?.id === "s_lion_roar") c.verdict = { ok: false, reason: { code: "not_enough_qi", need: 12, have: 0 } };
    expect(aware(broke)).toEqual({ kind: "guard" });
  });

  it("guards when the interrupt would not be strong enough (realm 1: under the 17 needed)", () => {
    expect(aware(wolfGathering({ realm: 1, skills: ["s_lion_roar", "s_iron_palm"] }))).toEqual({ kind: "guard" });
  });

  it("guards when it has no interrupt skill at all", () => {
    expect(aware(wolfGathering({ realm: 7, skills: ["s_iron_palm"] }))).toEqual({ kind: "guard" });
  });

  it("over whole fights: every interrupt it tries succeeds, and it never lets an ultimate land unguarded", () => {
    const row = rowOf("e02_queen_mistspider|R4|aware|day|-");
    const base = standardPlayer(data, row.player, { night: false, item: null, foes: [row.foe] });
    for (let seed = 1; seed <= 40; seed++) {
      const r = playFight(data, base, row, seed, true);
      const ev = r.events;
      for (let i = 0; i < ev.length; i++) {
        const e = ev[i];
        if (e?.type === "fight_turn" && e.side === "foe" && e.kind === "release" && e.ultimate) {
          // the player's own action in that round came just before
          const mine = ev.slice(0, i).reverse().find((x): x is Extract<StepEvent, { type: "fight_turn" }> => x.type === "fight_turn" && x.side === "player");
          expect(mine?.kind === "guard" || mine?.kind === "stunned").toBe(true);
        }
        if (e?.type === "fight_interrupt") expect(e.success).toBe(true);
      }
    }
  });
});

describe("acceptance 5: the novice never guards", () => {
  it("not even against a gathered ultimate it could interrupt", () => {
    const cmd = novice(wolfGathering(STRONG));
    expect(cmd.kind).not.toBe("guard");
    expect(cmd).toEqual({ kind: "skill", skill: "s_iron_palm" });
  });

  it("the strongest skill there is qi for, else the attack command", () => {
    const seen = wolfGathering(STRONG);
    const broke = { ...seen, view: structuredClone(seen.view) };
    for (const c of broke.view.skills) if (c.skill) c.verdict = { ok: false, reason: { code: "not_enough_qi", need: 8, have: 0 } };
    expect(novice(broke)).toEqual({ kind: "attack" });
  });

  it("over every novice row: no guard and no dodge in any fight", () => {
    for (const row of expandRows(data).filter((r) => r.policy === "novice")) {
      const res = simulateRow(data, row, 25);
      expect(Object.keys(res.commands).filter((k) => k === "guard" || k === "dodge"), row.key).toEqual([]);
    }
  });
});

describe("acceptance 5: the policies see only what the player's knowledge opens", () => {
  /** Records every property path a policy reads from what it is given, and whether something was there. */
  function watched(seen: Seen): { seen: Seen; paths: Map<string, boolean> } {
    const paths = new Map<string, boolean>();
    const wrap = <T>(value: T, path: string): T => {
      if (typeof value !== "object" || value === null) return value;
      return new Proxy(value as object, {
        get(target, key, receiver) {
          const p = typeof key === "symbol" ? path : `${path}.${String(key)}`;
          const got = Reflect.get(target, key, receiver) as unknown;
          paths.set(p, (paths.get(p) ?? false) || (got !== undefined && got !== null));
          return wrap(got, p);
        },
      }) as T;
    };
    return { seen: wrap(seen, "seen"), paths };
  }

  const OPEN: Record<number, string[]> = {
    0: ["id", "name", "art", "tier", "level"],
    1: ["element", "hp", "traits"],
    2: ["skills", "ultimates"],
    3: ["hiddenWeakness", "drops", "coins", "uses"], // P4-01: what the drops make
  };
  const openAt = (level: number) => [0, 1, 2, 3].filter((l) => l <= level).flatMap((l) => OPEN[l] ?? []);

  it("they are given no game data: one argument, what the player sees", () => {
    expect(aware.length).toBe(1);
    expect(novice.length).toBe(1);
  });

  it("the standard players know every opponent at level 2, the weakness kit at level 3", () => {
    for (const row of expandRows(data)) {
      const s = standardPlayer(data, row.player, { night: row.night, item: row.item, foes: [row.foe] });
      expect(s.legacy.knowledge[row.foe], row.key).toBe(row.player === "R6W" ? 3 : 2);
    }
  });

  it("at levels 0 to 3, every field of the opponent's card they read is one the level opens", () => {
    for (const [name, policy] of [["aware", aware], ["novice", novice]] as [string, Policy][]) {
      for (const level of [0, 1, 2, 3]) {
        const base = wolfGathering(STRONG, level);
        // a fight's first round too, where nothing is gathered
        const strong = player(STRONG);
        const fresh = fightWith({ ...strong, legacy: { ...strong.legacy, knowledge: { [WOLF]: level } } }, WOLF).state;
        const view = fightView(fresh, data);
        if (!view) throw new Error("no view");
        for (const seen of [base, { ...base, view, log: [] }]) {
          expect(Object.keys(seen.view.foe.card).sort()).toEqual(openAt(level).filter((k) => k in seen.view.foe.card).sort());
          const w = watched(seen);
          policy(w.seen);
          // Asking for a field the level does not open is harmless only because it is not there:
          // every card field that gave the policy something is one the level opens.
          const got = [...w.paths].filter(([p, some]) => some && p.startsWith("seen.view.foe.card.")).map(([p]) => p.split(".")[4] ?? "");
          for (const field of got) expect(openAt(level), `${name} at level ${level} got card.${field}`).toContain(field);
          // and the opponent's exact hp only from level 1
          const exact = [...w.paths].some(([p, some]) => some && (p === "seen.view.foe.hp" || p === "seen.view.foe.maxHp"));
          if (level < 1) expect(exact).toBe(false);
        }
      }
    }
  });

  it("knowing the ultimate (level 2) is what makes the aware policy keep qi for an interrupt", () => {
    // Realm 7, roar strong enough to interrupt. At 18 qi the palm (8) would leave 10, less than the roar's 12:
    // at level 2 (ultimate known) it keeps the qi and attacks; at level 1 it does not know to.
    // At 22 qi the palm leaves 14, enough, so it uses the palm either way.
    const atQi = (level: number, qi: number): FightCommand => {
      const p = player({ realm: 7, skills: ["s_iron_palm", "s_lion_roar"] });
      let s: GameState = { ...p, legacy: { ...p.legacy, knowledge: { [WOLF]: level } } };
      s = { ...fightWith(s, WOLF).state, castingQi: qi };
      const view = fightView(s, data);
      if (!view) throw new Error("no view");
      return aware({ view, log: [], self: { weaponElement: "none", qiStat: s.stats.qi } });
    };
    expect(atQi(1, 18)).toEqual({ kind: "skill", skill: "s_iron_palm" });
    expect(atQi(2, 18)).toEqual({ kind: "attack" });
    expect(atQi(2, 22)).toEqual({ kind: "skill", skill: "s_iron_palm" });
  });

  it("judges the opponent's defence from its own hits in the log only", () => {
    const seen = wolfGathering(STRONG);
    expect(judgeDefence({ ...seen, log: [] })).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Acceptance 4: every row

describe("acceptance 4: the report has every row of the work order", () => {
  const rows = expandRows(data);
  const keys = new Set(rows.map((r) => r.key));

  it("each opponent's main row and every extra row", () => {
    for (const mu of MATCHUPS) {
      for (const foe of mu.foes) {
        for (const side of [mu.main, ...mu.extra]) {
          expect(keys.has(`${foe}|${side.player}|${side.policy}|day|-`), `${foe} ${side.player} ${side.policy}`).toBe(true);
        }
      }
    }
    const foes = MATCHUPS.flatMap((m) => m.foes);
    expect(foes).toHaveLength(24); // P4-02: the training dummy and the new disciple
    for (const id of ["m05", "m06", "m07", "m08", "m09", "m10", "m11", "m12"]) expect(foes.some((f) => f.startsWith(id))).toBe(true);
  });

  it("the wolf pair, and the wolf with a torch (one wolf only)", () => {
    expect(ITEM_ROWS).toEqual({ m05_wolf_silverfur: "it_torch" });
    const pair = playFight(data, standardPlayer(data, "R4", { night: false, item: null, foes: [] }), rowOf("m05_wolf_silverfur|R4|aware|day|-"), 1, true);
    expect(pair.events.filter((e) => e.type === "foe_entered")).toHaveLength(1);
    const torchRow = rowOf("m05_wolf_silverfur|R4|aware|day|it_torch");
    const torch = playFight(data, standardPlayer(data, "R4", { night: false, item: "it_torch", foes: [] }), torchRow, 1, true);
    expect(torch.events.filter((e) => e.type === "foe_entered")).toHaveLength(0);
  });

  it("a night row for every wild opponent that roams in the evening or at night, and only those", () => {
    const night = rows.filter((r) => r.night).map((r) => r.foe);
    expect(night).toEqual([
      "m01_rat_ironfang", "m02_snake_mistgreen", "m03_boar_stonehide", "m04_crow_shadow",
      "m05_wolf_silverfur", "m06_ape_cliff", "m07_spider_mistweb",
      "m09_tiger_flamestripe", "m10_centipede_blackarmor", "m11_bat_bloodwing", "m12_wraith_mist",
      "e01_alpha_silverwolf", "e02_queen_mistspider", "e03_elder_flametiger", "e04_centipede_thousand",
    ]);
    const s = standardPlayer(data, "R1", { night: true, item: null, foes: [] });
    expect(fightWith(s, "m01_rat_ironfang").state.fight?.night).toBe(true);
  });

  it("the deer getting away is counted on its own, not as a win or a loss", () => {
    const res = simulateRow(data, rowOf("m08_deer_jadehorn|R3|aware|day|-"), 50);
    expect(res.outcomes.foe_fled).toBeGreaterThan(0);
    expect(res.outcomes.won + res.outcomes.lost + res.outcomes.foe_fled + res.outcomes.fled + res.outcomes.unfinished).toBe(50);
    expect(winRate(res)).toBe(res.outcomes.won / 50);
  });

  it("a fleeing opponent is judged on fights not lost; the won column still counts kills only", () => {
    const row = rowOf("m08_deer_jadehorn|R4|aware|day|-");
    expect(row.fleeCounts).toBe(true);
    expect(rowOf("m01_rat_ironfang|R1|aware|day|-").fleeCounts).toBe(false);
    const res = simulateRow(data, row, 50);
    expect(judgedRate(res)).toBe((res.outcomes.won + res.outcomes.foe_fled) / 50);
    expect(judgedRate(res)).toBeGreaterThan(winRate(res));
    expect(judge(res).ok).toBe(true);
  });

  it("night rows keep the target for normal opponents and are comparisons above that tier", () => {
    expect(rowOf("m01_rat_ironfang|R1|aware|night|-").target).toEqual(rowOf("m01_rat_ironfang|R1|aware|day|-").target);
    expect(rowOf("e01_alpha_silverwolf|R4|aware|day|-").target).not.toBeNull();
    expect(rowOf("e01_alpha_silverwolf|R4|aware|night|-").target).toBeNull();
  });

  it("the summary puts rows off target first, farthest first, then rows on target, then rows without one", () => {
    // The tuned data leaves no row off target, so two rows are given targets they must miss:
    // the rat is always beaten (100% against "at most 40%"), the boar always too (against "at most 60%").
    const missBy = (key: string, max: number): Row => ({ ...rowOf(key), key: `${key}|max${max}`, target: { win: { min: null, max }, rounds: null } });
    const sample = [
      missBy("m03_boar_stonehide|R2|aware|day|-", 0.6),
      rowOf("m01_rat_ironfang|R1|aware|day|-"),
      rowOf("m03_boar_stonehide|R1|aware|day|-"),
      missBy("m01_rat_ironfang|R1|aware|day|-", 0.4),
    ].map((row) => simulateRow(data, row, 20));
    const order = orderForSummary(sample).map((j) => j.r.row.key);
    expect(order).toEqual([
      "m01_rat_ironfang|R1|aware|day|-|max0.4", // +60 points
      "m03_boar_stonehide|R2|aware|day|-|max0.6", // +40 points
      "m01_rat_ironfang|R1|aware|day|-", // on target
      "m03_boar_stonehide|R1|aware|day|-", // no target
    ]);
    expect(summaryText(sample).split("\n")).toHaveLength(5);
  });
});

// ---------------------------------------------------------------------------
// Acceptance 6

describe("acceptance 6: one number changed in the data moves its row", () => {
  it("the iron-fang rat at 400 hp instead of 40: many more rounds, and R1 now loses", () => {
    const files = readDataFiles();
    const monsters = JSON.parse(files["monsters.json"] ?? "[]") as { id: string; stats: { hp: number } }[];
    const rat = monsters.find((m) => m.id === "m01_rat_ironfang");
    if (!rat) throw new Error("no rat");
    expect(rat.stats.hp).toBe(40);
    rat.stats.hp = 400;
    const tough = buildGameData({ ...files, "monsters.json": JSON.stringify(monsters) });
    const row = rowOf("m01_rat_ironfang|R1|aware|day|-");
    const before = simulateRow(data, row, 100);
    const after = simulateRow(tough, row, 100);
    expect(after.rounds.p50).toBeGreaterThan(before.rounds.p50 * 4);
    expect(winRate(after)).toBeLessThan(winRate(before));
    // other opponents' rows do not move
    const snake = rowOf("m02_snake_mistgreen|R1|aware|day|-");
    expect(simulateRow(tough, snake, 50)).toEqual(simulateRow(data, snake, 50));
  });
});
