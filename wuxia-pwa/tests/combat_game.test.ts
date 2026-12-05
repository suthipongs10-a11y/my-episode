// P2-01 acceptance 6 (replay and saves), 7 (winning and losing), 9 (the
// forest) and 10 (hunt streaks), through step() like a played game.
import { describe, expect, it } from "vitest";
import {
  autoCommand,
  beginFight,
  canDo,
  fightView,
  type GameState,
  huntView,
  loadGame,
  replay,
  runFight,
  serializeGame,
  step,
  type StepEvent,
} from "../src/engine";
import { huntPool } from "../src/engine/combat/hunting";
import { createRng } from "../src/engine/rng";
import { data, fightWith, ofType, player, round, seqRng, withFoe } from "./combat_helpers";
import { fiveDays, run, singleStateOf, start } from "./engine_helpers";

const play = (s: GameState) => runFight(s, data).state;

describe("acceptance 6: replay and saves", () => {
  it("a played hunt replays from its log to an identical state", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      let s = run(start(seed), { type: "travel", to: "forest" }, { type: "hunt", depth: 1 });
      expect(s.fight).not.toBeNull();
      s = play(s);
      expect(s.fight).toBeNull();
      const r = replay(data, s.origin, s.log);
      expect(r.ok).toBe(true);
      expect(r.state).toEqual(s);
    }
  });

  it("other actions are refused while a fight is on, with a reason", () => {
    const s = run(start(), { type: "travel", to: "forest" }, { type: "hunt", depth: 1 });
    for (const a of [
      { type: "travel", to: "home" },
      { type: "hunt", depth: 1 },
      { type: "set_skill", slot: 1, skill: null },
      { type: "tester_add_coins", amount: 5 },
    ] as const) {
      expect(canDo(s, data, a)).toEqual({ ok: false, reason: { code: "in_fight" } });
    }
    expect(canDo(start(), data, { type: "fight", command: { kind: "attack" } })).toEqual({ ok: false, reason: { code: "not_in_fight" } });
  });

  it("saved mid-fight and loaded, it plays on exactly as if never saved", () => {
    let s = run(start(9), { type: "travel", to: "forest" }, { type: "hunt", depth: 1 });
    s = run(s, { type: "fight", command: { kind: "guard" } });
    const loaded = loadGame(serializeGame(s));
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.state).toEqual(s);
    expect(play(loaded.state)).toEqual(play(s));
  });

  it("a phase 1 save (version 1) loads through the migration", () => {
    const s = fiveDays();
    const { skills: _a, loadout: _b, belt: _c, fights: _d, knowledge: _e, defeatedOn: _f, outing: _g, fight: _h, ...v1 } = singleStateOf(s);
    const r = loadGame(JSON.stringify({ game: "wuxia-pwa", version: 1, state: v1 }));
    expect(r).toEqual({ ok: true, state: s, fromVersion: 1 });
    expect(r.ok && r.state.loadout).toEqual(["s_basic_strike", null, null, null]);
  });
});

describe("acceptance 7: winning and losing", () => {
  it("a win: the drops by their chance, the qiReward, one more win counted, the loot is this outing's", () => {
    const s = withFoe(fightWith(player({ realm: 7 }), "m01_rat_ironfang").state, (f) => (f.hp = 1));
    // the rat is faster: its blow draws variance and crit, then the player's hit, then the drop (60%)
    const lucky = round(s, { kind: "attack" }, seqRng([], 0.1));
    expect(lucky.state.bag.mat_iron_fang).toBe(1);
    expect(lucky.state.outing).toEqual({ mat_iron_fang: 1 });
    expect(lucky.state.cultivatedQi).toBe(3);
    expect(lucky.state.defeats).toEqual({ m01_rat_ironfang: 1 });
    expect(ofType(lucky.events, "fight_ended")).toEqual([{ type: "fight_ended", outcome: "won", foe: "m01_rat_ironfang" }]);
    const unlucky = round(s, { kind: "attack" }, seqRng([0.5, 0.5, 0.5, 0.5], 0.9));
    expect(unlucky.state.bag.mat_iron_fang).toBeUndefined();
    expect(unlucky.state.cultivatedQi).toBe(3);
  });

  it("a win against an opponent with coins pays them", () => {
    const s = withFoe(fightWith(player({ realm: 7 }), "h02_rival_disciple").state, (f) => (f.hp = 1));
    const r = round(s, { kind: "attack" }, seqRng([], 0.99));
    expect(r.state.coins).toBe(20 + 60);
  });

  it("a loss: carried home, hp 1, the day over, 10% of the coins and this outing's loot gone", () => {
    let s = player({ realm: 1, coins: 55, bag: { mat_iron_fang: 2, mat_snake_gall: 1 } });
    s = { ...s, outing: { mat_iron_fang: 2 }, slot: 1 };
    const b = beginFight(s, data, { opponents: ["b01_guardian_stone"], kind: "scripted", depth: null });
    if (!b.ok) throw new Error("no fight");
    const r = runFight(b.state, data);
    const lost = r.state;
    expect(r.events.find((e) => e.type === "fight_ended")).toMatchObject({ outcome: "lost" });
    expect(lost.fight).toBeNull();
    expect(lost.location).toBe("home");
    expect(lost.hp).toBe(1);
    expect(lost.slot).toBe(6);
    expect(lost.coins).toBe(50);
    expect(lost.bag.mat_iron_fang).toBeUndefined();
    expect(lost.bag.mat_snake_gall).toBe(1);
    expect(lost.outing).toEqual({});
    expect(ofType(r.events, "carried_home")).toEqual([{ type: "carried_home", coinsLost: 5 }]);
    expect(lost.fights.b01_guardian_stone).toBe(1);
  });

  it("running away: nothing gained, nothing lost, the slot still spent", () => {
    let s = run(start(3), { type: "travel", to: "forest" }, { type: "hunt", depth: 1 });
    expect(s.slot).toBe(1);
    for (let i = 0; i < 30 && s.fight; i++) s = run(s, { type: "fight", command: { kind: "run" } });
    expect(s.fight).toBeNull();
    expect(s.slot).toBe(1);
    expect(s.cultivatedQi).toBe(0);
  });

  it("travelling banks the loot: a later loss no longer takes it", () => {
    const s = { ...player(), outing: { mat_iron_fang: 1 }, bag: { a_cloth_robe: 1, mat_iron_fang: 1 } };
    const after = run(s, { type: "travel", to: "home" }, { type: "travel", to: "forest" });
    expect(after.outing).toEqual({});
  });
});

describe("acceptance 9: the forest", () => {
  const atForest = (over: Partial<GameState> = {}): GameState => ({ ...player(), ...over });

  it("the middle opens with 4 different outer monsters beaten; the deep with 1 middle elite", () => {
    const s = atForest();
    expect(canDo(s, data, { type: "hunt", depth: 2 })).toMatchObject({ ok: false, reason: { code: "depth_locked", depth: 2 } });
    const three = atForest({ defeats: { m01_rat_ironfang: 5, m02_snake_mistgreen: 1, m03_boar_stonehide: 1 } });
    expect(canDo(three, data, { type: "hunt", depth: 2 }).ok).toBe(false);
    const four = atForest({ defeats: { ...three.defeats, m04_crow_shadow: 1 } });
    expect(canDo(four, data, { type: "hunt", depth: 2 })).toEqual({ ok: true });
    expect(canDo(four, data, { type: "hunt", depth: 3 })).toMatchObject({ ok: false, reason: { code: "depth_locked" } });
    const deep = atForest({ defeats: { ...four.defeats, e01_alpha_silverwolf: 1 } });
    expect(canDo(deep, data, { type: "hunt", depth: 3 })).toEqual({ ok: true });
    expect(huntView(s, data).depths.map((d) => d.open)).toEqual([true, false, false]);
  });

  it("the shadow crow is met only in the evening and at night", () => {
    const at = (slot: number) => huntPool(atForest({ slot }), data, 1).map((m) => m.id);
    for (const slot of [0, 1, 2, 3]) expect(at(slot)).not.toContain("m04_crow_shadow");
    for (const slot of [4, 5]) expect(at(slot)).toContain("m04_crow_shadow");
    expect(at(0)).toEqual(["m01_rat_ironfang", "m02_snake_mistgreen", "m03_boar_stonehide"]);
  });

  it("a hunt takes a slot and starts a fight with a monster of that depth and time", () => {
    const s = run(atForest(), { type: "hunt", depth: 1 });
    expect(s.slot).toBe(1);
    expect(["m01_rat_ironfang", "m02_snake_mistgreen", "m03_boar_stonehide"]).toContain(s.fight?.foe.id);
    expect(s.fight?.kind).toBe("hunt");
  });

  it("an elite beaten cannot be challenged for 3 days", () => {
    const open = { m01_rat_ironfang: 1, m02_snake_mistgreen: 1, m03_boar_stonehide: 1, m04_crow_shadow: 1 };
    const s = atForest({ realm: 7, defeats: open, day: 4 });
    expect(canDo(s, data, { type: "challenge", monster: "e01_alpha_silverwolf" })).toEqual({ ok: true });
    expect(canDo(s, data, { type: "challenge", monster: "m01_rat_ironfang" })).toMatchObject({ ok: false, reason: { code: "cannot_challenge" } });
    const fought = run(s, { type: "challenge", monster: "e01_alpha_silverwolf" });
    expect(fought.fight?.kind).toBe("challenge");
    const won = withFoe(fought, (f) => (f.hp = 1));
    const after = runFight(won, data).state;
    expect(after.defeats.e01_alpha_silverwolf).toBe(1);
    expect(after.defeatedOn.e01_alpha_silverwolf).toBe(4);
    for (const [day, days] of [[4, 3], [5, 2], [6, 1]] as const) {
      expect(canDo({ ...after, day }, data, { type: "challenge", monster: "e01_alpha_silverwolf" })).toEqual({
        ok: false,
        reason: { code: "respawning", monster: "e01_alpha_silverwolf", days },
      });
    }
    expect(canDo({ ...after, day: 7 }, data, { type: "challenge", monster: "e01_alpha_silverwolf" })).toEqual({ ok: true });
    expect(huntView({ ...after, day: 5 }, data).depths[1]?.elites.find((e) => e.monster.id === "e01_alpha_silverwolf")?.respawnDays).toBe(2);
  });
});

describe("acceptance 10: hunt streaks", () => {
  const strong = (wins: number) => ({ ...player({ realm: 5, bag: { pill_heal: 2 }, belt: ["pill_heal"] }), defeats: { m01_rat_ironfang: wins } });

  it("opens at 3 wins of a normal monster that roams here now; never for an elite", () => {
    expect(canDo(strong(2), data, { type: "hunt_streak", monster: "m01_rat_ironfang" })).toEqual({
      ok: false,
      reason: { code: "streak_locked", monster: "m01_rat_ironfang", wins: 2, need: 3 },
    });
    expect(canDo(strong(3), data, { type: "hunt_streak", monster: "m01_rat_ironfang" })).toEqual({ ok: true });
    expect(canDo(strong(3), data, { type: "hunt_streak", monster: "e01_alpha_silverwolf" }).ok).toBe(false);
    expect(huntView(strong(3), data).streaks.map((x) => x.monster.id)).toEqual(["m01_rat_ironfang"]);
  });

  it("one slot, 3 to 5 fights, and a summary that matches what changed", () => {
    for (const seed of [11, 12, 13, 14, 15, 16]) {
      const s = { ...strong(3), rng: seed };
      const r = step(s, data, { type: "hunt_streak", monster: "m01_rat_ironfang" });
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      expect(r.state.slot).toBe(s.slot + 1);
      expect(r.state.fight).toBeNull();
      const sum = ofType(r.events, "streak_summary")[0];
      expect(sum?.planned).toBeGreaterThanOrEqual(3);
      expect(sum?.planned).toBeLessThanOrEqual(5);
      expect(sum?.fought).toBe(sum?.planned);
      expect(sum?.hpLost).toBe(s.hp - r.state.hp);
      expect(r.state.defeats.m01_rat_ironfang).toBe(3 + (sum?.won ?? 0));
      const gained: Record<string, number> = {};
      for (const e of ofType(r.events, "item")) gained[e.item] = (gained[e.item] ?? 0) + e.delta;
      for (const [item, delta] of Object.entries(gained)) expect((r.state.bag[item] ?? 0) - (s.bag[item] ?? 0)).toBe(delta);
      expect(ofType(r.events, "fight_started")).toHaveLength(sum?.fought ?? -1);
    }
  });

  it("gives exactly what fighting the same fights by hand with the same chooser gives, from the same seed", () => {
    for (const seed of [21, 22, 23, 24]) {
      const s = { ...strong(3), rng: seed };
      const auto = step(s, data, { type: "hunt_streak", monster: "m01_rat_ironfang" });
      if (!auto.ok) throw new Error("refused");
      // by hand: draw the number of fights as the streak does, then fight them one by one
      const rng = createRng(s.rng);
      const n = rng.int(3, 5);
      let m: GameState = { ...s, rng: rng.state };
      const events: StepEvent[] = [];
      for (let i = 0; i < n && m.location === "forest"; i++) {
        const b = beginFight(m, data, { opponents: ["m01_rat_ironfang"], kind: "streak", depth: 1 });
        if (!b.ok) throw new Error("no fight");
        const r = runFight(b.state, data, autoCommand);
        events.push(...b.events, ...r.events);
        m = r.state;
      }
      expect(m.hp).toBe(auto.state.hp);
      expect(m.castingQi).toBe(auto.state.castingQi);
      expect(m.bag).toEqual(auto.state.bag);
      expect(m.defeats).toEqual(auto.state.defeats);
      expect(m.cultivatedQi).toBe(auto.state.cultivatedQi);
      expect(m.rng).toBe(auto.state.rng);
      const fightOnly = (es: StepEvent[]) => es.filter((e) => e.type.startsWith("fight_") || e.type === "item");
      expect(fightOnly(events)).toEqual(fightOnly(auto.events));
    }
  });

  it("losing in the middle of a streak is a loss by the usual rules", () => {
    const weak = { ...player({ realm: 1 }), defeats: { m09_tiger_flamestripe: 3, ...{ m01_rat_ironfang: 1, m02_snake_mistgreen: 1, m03_boar_stonehide: 1, m04_crow_shadow: 1, e01_alpha_silverwolf: 1 } } };
    const r = step(weak, data, { type: "hunt_streak", monster: "m09_tiger_flamestripe" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(ofType(r.events, "streak_summary")[0]).toMatchObject({ lost: true, fought: 1, won: 0 });
    expect(r.state.location).toBe("home");
    expect(r.state.hp).toBe(1);
    expect(r.state.slot).toBe(6);
  });

  it("fightView is what the chooser reads", () => {
    const s = run(player({ realm: 5 }), { type: "hunt", depth: 1 });
    const v = fightView(s, data);
    expect(v).not.toBeNull();
    if (v) expect(autoCommand(v, data)).toEqual({ kind: "attack" });
  });
});
