// P2-06: what the fight and hunting screens asked of the engine. Nothing here
// changes a rule; these check the new view fields and the one new event.
// Monster numbers are read from the data, never pinned.
import { describe, expect, it } from "vitest";
import { fightView, type GameState, huntView, KNOWLEDGE, monsterCard, newsView, STREAK, step } from "../src/engine";
import { FOREST } from "../src/engine/rules";
import { data, fightWith, ofType, player, round, seqRng, withFight, withFoe } from "./combat_helpers";

const APE = "k01_ape_whitemist";

/** Beats `id` in one round: its hp set to 1, the player attacks. */
function beat(s: GameState, id: string, rng = seqRng()) {
  const f = withFight(fightWith(s, id).state, (x) => {
    x.foe.hp = 1;
    x.queue = [];
  });
  const r = round(f, { kind: "attack" }, rng);
  expect(ofType(r.events, "fight_ended")).toEqual([{ type: "fight_ended", outcome: "won", foe: id }]);
  return r;
}

describe("1. the mimic: what it copied", () => {
  const skill = (id: string) => {
    const s = data.skills.find((x) => x.id === id);
    if (!s || s.owner !== "player") throw new Error(id);
    return s;
  };

  /** Round 1 the player uses `used` (the ape attacks); round 2 the ape gathers its mimic (the player guards). */
  function copyAfter(used: string, level: number) {
    let s = player({ realm: 7, skills: ["s_iron_palm", "s_stone_skin"] });
    s = { ...s, legacy: { ...s.legacy, knowledge: level > 0 ? { [APE]: level } : {} } };
    s = withFoe(fightWith(s, APE).state, (f) => {
      f.plan = "attack";
      f.turn = Math.max(f.turn, 1);
    });
    s = round(s, { kind: "skill", skill: used }).state;
    expect(s.fight?.lastSkill).toBe(used);
    s = withFoe(s, (f) => (f.plan = "mimic_skill"));
    const charged = round(s, { kind: "guard" });
    expect(ofType(charged.events, "fight_turn").find((e) => e.side === "foe")).toMatchObject({ kind: "charge", move: "mimic_skill" });
    return charged.state;
  }

  for (const level of [0, 3]) {
    it(`an attacking skill: id, name and element, and it is used next turn (knowledge ${level})`, () => {
      const s = copyAfter("s_iron_palm", level);
      expect(fightView(s, data)?.foe.level).toBe(level);
      const palm = skill("s_iron_palm");
      expect(fightView(s, data)?.foe.charging?.copied).toEqual({
        kind: "skill",
        skill: palm.id,
        name: palm.name,
        element: palm.element,
      });
      const next = round(s, { kind: "guard" });
      expect(ofType(next.events, "fight_turn").find((e) => e.side === "foe")).toMatchObject({ kind: "release" });
      expect(ofType(next.events, "fight_hit").filter((h) => h.by === "foe")).toEqual([
        expect.objectContaining({ move: palm.id, element: palm.element }),
      ]);
    });

    it(`a skill that does not attack: "wasted", and the next turn is lost (knowledge ${level})`, () => {
      const s = copyAfter("s_stone_skin", level);
      expect(fightView(s, data)?.foe.charging?.copied).toEqual({ kind: "wasted" });
      const next = round(s, { kind: "guard" });
      expect(ofType(next.events, "fight_turn").find((e) => e.side === "foe")).toMatchObject({ kind: "wasted" });
      expect(ofType(next.events, "fight_hit").filter((h) => h.by === "foe")).toEqual([]);
    });

    it(`a charge that is not a mimic gives null (knowledge ${level})`, () => {
      const ape = data.monsters.find((m) => m.id === APE);
      const trigger = ape?.ultimates[0]?.trigger;
      if (!ape || trigger?.type !== "hpBelow") throw new Error("the ape's ultimate changed");
      let s = player({ realm: 7 });
      s = { ...s, legacy: { ...s.legacy, knowledge: level > 0 ? { [APE]: level } : {} } };
      s = withFoe(fightWith(s, APE).state, (f) => {
        f.plan = "attack";
        f.turn = Math.max(f.turn, 1);
        f.hp = Math.floor(ape.stats.hp * trigger.value) - 1;
      });
      const r = round(s, { kind: "guard" });
      const charging = fightView(r.state, data)?.foe.charging;
      expect(charging).toMatchObject({ ultimate: true, copied: null });
    });
  }

  it("a monster skill with a windup that is not a mimic gives null", () => {
    const windup = data.skills.find((x) => x.owner === "monster" && x.windup && !x.mimic);
    const holder = windup && data.monsters.find((m) => m.skills.includes(windup.id));
    if (!windup || !holder) throw new Error("no windup skill in the data");
    const s = withFoe(fightWith(player({ realm: 7 }), holder.id).state, (f) => {
      f.charge = { kind: "skill", move: windup.id, wait: 1, copied: null };
    });
    expect(fightView(s, data)?.foe.charging?.copied).toBeNull();
  });
});

describe("2. how far a locked depth is", () => {
  const depths = data.locations.find((l) => l.id === FOREST)?.depths ?? [];
  const middle = depths.find((d) => d.depth === 2);
  const need = middle?.unlock?.defeat?.distinct ?? 0;
  const outer = data.monsters.filter(
    (m) => m.tier === "normal" && m.habitats.some((h) => h.location === FOREST && h.depth === 1),
  );
  const middleEntry = (s: GameState) => huntView(s, data).depths.find((d) => d.depth === 2);

  it("reads its need from the data", () => {
    expect(need).toBeGreaterThan(0);
    expect(outer.length).toBeGreaterThanOrEqual(need);
  });

  it("0 of need in a new game, 1 after a new kind, still 1 after the same kind again, open and empty when done", () => {
    let s = player({ realm: 7 });
    expect(huntView(s, data).depths.find((d) => d.depth === 1)?.progress).toEqual([]);
    expect(middleEntry(s)?.open).toBe(false);
    expect(middleEntry(s)?.progress).toEqual([{ kind: "defeat", defeat: middle?.unlock?.defeat, have: 0, need }]);
    const first = outer[0];
    if (!first) throw new Error("no outer monster");
    s = beat(s, first.id).state;
    expect(middleEntry(s)?.progress).toMatchObject([{ kind: "defeat", have: 1, need }]);
    s = beat(s, first.id).state;
    expect(middleEntry(s)?.progress).toMatchObject([{ kind: "defeat", have: 1, need }]);
    for (const m of outer.slice(1, need)) s = beat(s, m.id).state;
    expect(middleEntry(s)?.open).toBe(true);
    expect(middleEntry(s)?.progress).toEqual([]);
  });

  it("the deep depth names its own condition", () => {
    const deep = depths.find((d) => d.depth === 3)?.unlock?.defeat;
    const entry = huntView(player(), data).depths.find((d) => d.depth === 3);
    expect(entry?.progress).toEqual([{ kind: "defeat", defeat: deep, have: 0, need: deep?.distinct ?? deep?.count }]);
  });
});

describe("3. streaks, earned or not", () => {
  const rat = "m01_rat_ironfang";
  const other = "m02_snake_mistgreen";

  it("one win: listed with wins and need, locked; enough wins: ok; never beaten: not listed", () => {
    let s = player({ realm: 7 });
    expect(huntView(s, data).streaks).toEqual([]);
    s = beat(s, rat).state;
    const entry = huntView(s, data).streaks.find((x) => x.monster.id === rat);
    expect(entry).toMatchObject({
      wins: 1,
      need: STREAK.minWins,
      verdict: { ok: false, reason: { code: "streak_locked", monster: rat, wins: 1, need: STREAK.minWins } },
    });
    expect(huntView(s, data).streaks.map((x) => x.monster.id)).not.toContain(other);
    for (let i = 1; i < STREAK.minWins; i++) s = beat(s, rat).state;
    expect(huntView(s, data).streaks.find((x) => x.monster.id === rat)).toMatchObject({
      wins: STREAK.minWins,
      verdict: { ok: true },
    });
  });
});

describe("4 and 5. loot at risk, and what a loss takes", () => {
  /** Two kinds of loot from two wins; every drop roll succeeds. */
  function withLoot(): GameState {
    let s = player({ realm: 7 });
    const droppers = data.monsters.filter(
      (m) => m.tier === "normal" && m.drops.length > 0 && m.habitats.some((h) => h.location === FOREST && h.depth === 1),
    );
    const seen = new Set<string>();
    for (const m of droppers) {
      if (m.drops.every((d) => seen.has(d.item))) continue;
      s = beat(s, m.id, seqRng([], 0.01)).state;
      for (const d of m.drops) seen.add(d.item);
      if (seen.size >= 2) break;
    }
    expect(Object.keys(s.outing).length).toBeGreaterThanOrEqual(2);
    return s;
  }

  /** The player at 1 hp, guarding against a plain attack that cannot miss. */
  function lose(s: GameState) {
    const f = withFoe(fightWith({ ...s, hp: 1 }, "m01_rat_ironfang").state, (x) => {
      x.plan = "attack";
      x.turn = Math.max(x.turn, 1);
    });
    const r = round(f, { kind: "guard" }, seqRng([], 0.99));
    expect(ofType(r.events, "fight_ended")).toMatchObject([{ outcome: "lost" }]);
    return { before: f, r };
  }

  it("at risk: empty before the hunt, the loot after a win, empty after leaving with the loot still carried", () => {
    const fresh = player({ realm: 7 });
    expect(huntView(fresh, data).atRisk).toEqual([]);
    const s = withLoot();
    const risk = huntView(s, data).atRisk;
    expect(risk).toEqual(Object.entries(s.outing).map(([item, qty]) => ({ item, qty })));
    const left = step(s, data, { type: "travel", to: "home" });
    if (!left.ok) throw new Error(left.reason.code);
    expect(huntView(left.state, data).atRisk).toEqual([]);
    for (const x of risk) expect(left.state.bag[x.item]).toBe(s.bag[x.item]);
  });

  it("a loss with two kinds of loot: one outing_lost, listing exactly what left the bag, before carried_home", () => {
    const { before, r } = lose(withLoot());
    const lost = ofType(r.events, "outing_lost");
    expect(lost).toHaveLength(1);
    const gone = Object.keys(before.bag).flatMap((item) => {
      const d = (before.bag[item] ?? 0) - (r.state.bag[item] ?? 0);
      return d > 0 ? [{ item, qty: d }] : [];
    });
    expect(gone.length).toBe(2);
    expect([...(lost[0]?.items ?? [])].sort((a, b) => a.item.localeCompare(b.item))).toEqual(
      gone.sort((a, b) => a.item.localeCompare(b.item)),
    );
    const types = r.events.map((e) => e.type);
    expect(types.indexOf("outing_lost")).toBe(types.indexOf("carried_home") - 1);
  });

  it("a loss with nothing to take: outing_lost with an empty list", () => {
    const { r } = lose(player({ realm: 7 }));
    expect(ofType(r.events, "outing_lost")).toEqual([{ type: "outing_lost", items: [] }]);
  });

  it("a win and a run: no outing_lost", () => {
    const won = beat(player({ realm: 7 }), "m01_rat_ironfang", seqRng([], 0.01));
    expect(ofType(won.events, "outing_lost")).toEqual([]);
    const s = withLoot();
    const ran = round(fightWith(s, "m01_rat_ironfang").state, { kind: "run" }, seqRng([], 0.01));
    expect(ofType(ran.events, "fight_ended")).toMatchObject([{ outcome: "fled" }]);
    expect(ofType(ran.events, "outing_lost")).toEqual([]);
  });
});

describe("7. an ultimate says whether it can be interrupted", () => {
  const elite = data.monsters.find((m) => m.tier !== "normal" && m.ultimates.length > 0);

  it("at the level that reveals ultimates it matches the data; below it there are no ultimates", () => {
    if (!elite) throw new Error("no opponent with an ultimate");
    const card = monsterCard(data, elite, KNOWLEDGE.reveal.moves);
    expect(card.ultimates?.map((u) => ({ id: u.id, interruptible: u.interruptible }))).toEqual(
      elite.ultimates.map((u) => ({ id: u.id, interruptible: u.interruptible })),
    );
    expect(monsterCard(data, elite, KNOWLEDGE.reveal.moves - 1).ultimates).toBeUndefined();
  });
});

describe("8 and 9. news: the depth, and what the next level needs instead", () => {
  const forest = data.locations.find((l) => l.id === FOREST)?.depths ?? [];
  const livesAt = (depth: number) =>
    data.monsters.filter((m) => m.habitats.some((h) => h.location === FOREST && h.depth === depth));
  /** Every depth open: each outer normal and one middle elite beaten once (wins only, never fought). */
  const opened = (): GameState => {
    const s = player({ realm: 7 });
    const defeats: Record<string, number> = {};
    for (const m of livesAt(1).filter((x) => x.tier === "normal")) defeats[m.id] = 1;
    const elite = livesAt(2).find((x) => x.tier === "elite");
    if (elite) defeats[elite.id] = 1;
    return { ...s, defeats };
  };

  for (const [name, make] of [["a new game", () => player()], ["every depth open", opened]] as const) {
    it(`every offer's depth is open and is the shallowest one its habitat names (${name})`, () => {
      const s = make();
      const view = huntView(s, data);
      const open = view.depths.filter((d) => d.open).map((d) => d.depth);
      const offers = newsView(s, data);
      expect(offers.length).toBeGreaterThan(0);
      for (const o of offers) {
        // P4-02: the inn also sells news of the tournament's opponents that live in no
        // open depth; they have no depth and are named after the sect's place.
        if (o.depth === null) {
          const sect = data.locations.find((l) => l.sect !== undefined);
          expect(sect?.sect?.tournament.rounds).toContain(o.monster.id);
          expect(o.depthName).toBe(sect?.name);
          continue;
        }
        const m = data.monsters.find((x) => x.id === o.monster.id);
        const lives = open.filter((d) =>
          m?.habitats.some((h) => h.location === FOREST && (h.depth === undefined || h.depth === d)),
        );
        expect(open).toContain(o.depth);
        expect(o.depth).toBe(Math.min(...lives));
        expect(o.depthName).toBe(view.depths.find((d) => d.depth === o.depth)?.name);
        expect(o.depthName).toBe(forest.find((d) => d.depth === o.depth)?.name);
      }
    });
  }

  it("never met: a normal monster by wins, an elite by fights, have 0, need from the rules", () => {
    const s = opened();
    expect(huntView(s, data).depths.every((d) => d.open)).toBe(true);
    const unseen = newsView(s, data).filter((o) => o.monster.level === 0 && !Object.hasOwn(s.defeats, o.monster.id));
    const normal = unseen.find((o) => o.monster.tier === "normal");
    const elite = unseen.find((o) => o.monster.tier !== "normal");
    expect(normal && elite).toBeTruthy();
    expect(normal?.next).toEqual({ level: 1, by: "wins", need: KNOWLEDGE.winsFor[0], have: 0 });
    expect(elite?.next).toEqual({ level: 1, by: "fights", need: KNOWLEDGE.fightsFor[0], have: 0 });
  });
});
