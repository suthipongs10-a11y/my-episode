// P2-02 part 1: the six engine adjustments decided at the P2-01 review, one
// describe block each.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type Action, canDo, combatStats, fightView, type GameState, replay, step, usedTester } from "../src/engine";
import { knowledgeLevel, winsAgainst } from "../src/engine/combat/knowledge";
import { data, fightWith, ofType, player, round, seqRng, withFoe } from "./combat_helpers";

const HAPPENS = 0.1;

/** A fight against `monster` whose next action is `plan`, past any opener. */
function facing(monster: string, setup: Parameters<typeof player>[0] = {}, plan = "attack"): GameState {
  return withFoe(fightWith(player(setup), monster).state, (f) => {
    f.plan = plan;
    f.turn = Math.max(f.turn, 1);
  });
}

const foeTurns = (events: Parameters<typeof ofType>[0]) =>
  ofType(events, "fight_turn")
    .filter((e) => e.side === "foe")
    .map((e) => e.kind);

describe("1. an opponent that gets away", () => {
  const fled = () => round(withFoe(facing("m08_deer_jadehorn"), (f) => (f.hp = 50)), { kind: "guard" }, seqRng([], HAPPENS));

  it("gives its qiReward and counts as a win, but drops nothing (a draw of 0.1 would have dropped the antler)", () => {
    const r = fled();
    expect(ofType(r.events, "fight_ended")).toEqual([{ type: "fight_ended", outcome: "foe_fled", foe: "m08_deer_jadehorn" }]);
    expect(r.state.cultivatedQi).toBe(10);
    expect(r.state.defeats).toEqual({ m08_deer_jadehorn: 1 });
    expect(r.state.fights).toEqual({ m08_deer_jadehorn: 1 });
    expect(r.state.bag.mat_jade_antler).toBeUndefined();
    expect(ofType(r.events, "item")).toEqual([]);
    expect(ofType(r.events, "coins")).toEqual([]);
  });

  it("the win counts for knowledge: level 1 after one escape, as after one win", () => {
    const r = fled();
    expect(knowledgeLevel(r.state, data, "m08_deer_jadehorn")).toBe(1);
    expect(ofType(r.events, "knowledge")).toEqual([{ type: "knowledge", monster: "m08_deer_jadehorn", level: 1 }]);
  });

  it("the win counts for unlocks: streaks and depth gates read the same win count", () => {
    let s = fled().state;
    for (let i = 0; i < 2; i++) {
      const again = withFoe(fightWith(s, "m08_deer_jadehorn").state, (f) => {
        f.hp = 50;
        f.turn = 1;
      });
      s = round(again, { kind: "guard" }, seqRng([], HAPPENS)).state;
    }
    expect(winsAgainst(s, "m08_deer_jadehorn")).toBe(3);
    // (the streak check itself also needs the deer's depth open at dawn, which a new game has not reached)
    const why = canDo({ ...s, slot: 0, location: "forest" }, data, { type: "hunt_streak", monster: "m08_deer_jadehorn" });
    expect(why.ok === false && why.reason.code).not.toBe("streak_locked");
  });

  it("a run-away that counts as a full win (the bandit) still pays in full", () => {
    const r = round(withFoe(facing("h01_bandit_forest"), (f) => (f.hp = 20)), { kind: "guard" }, seqRng([], HAPPENS));
    expect(ofType(r.events, "foe_defeated")).toEqual([{ type: "foe_defeated", foe: "h01_bandit_forest", escaped: true }]);
    expect(ofType(r.events, "coins")).toHaveLength(1);
  });
});

describe("2. snatch_item takes one pill, not the slot", () => {
  const setup = { bag: { pill_heal: 2, pill_qi: 1 }, belt: ["pill_heal", "pill_qi"] };

  it("one pill from a slot chosen among those with pills; repeated steals add up in one entry", () => {
    // pick draw 0.1 -> first slot (pill_heal)
    const r1 = round(facing("m06_ape_cliff", setup, "snatch_item"), { kind: "guard" }, seqRng([], HAPPENS));
    expect(ofType(r1.events, "fight_stolen")).toEqual([{ type: "fight_stolen", item: "pill_heal", qty: 1 }]);
    expect(r1.state.bag.pill_heal).toBe(1);
    expect(r1.state.fight?.stolen).toEqual([{ item: "pill_heal", qty: 1 }]);
    expect(fightView(r1.state, data)?.belt[0]).toMatchObject({ qty: 1, stolen: true, verdict: { ok: true } });

    const again = withFoe(r1.state, (f) => {
      f.plan = "snatch_item";
      f.ready = {};
    });
    const r2 = round(again, { kind: "guard" }, seqRng([], HAPPENS));
    expect(r2.state.fight?.stolen).toEqual([{ item: "pill_heal", qty: 2 }]);
    expect(r2.state.bag.pill_heal).toBeUndefined();
    expect(canDo(r2.state, data, { type: "fight", command: { kind: "item", item: "pill_heal" } })).toEqual({
      ok: false,
      reason: { code: "item_stolen", item: "pill_heal" },
    });

    // a slot that is empty is never picked: the next steal can only take the qi pill
    const third = withFoe(r2.state, (f) => {
      f.plan = "snatch_item";
      f.ready = {};
    });
    const r3 = round(third, { kind: "guard" }, seqRng([], HAPPENS));
    expect(ofType(r3.events, "fight_stolen")).toEqual([{ type: "fight_stolen", item: "pill_qi", qty: 1 }]);

    const win = round(withFoe(r3.state, (f) => (f.hp = 1)), { kind: "attack" }, seqRng());
    expect(ofType(win.events, "fight_ended")[0]?.outcome).toBe("won");
    expect(win.state.bag).toMatchObject({ pill_heal: 2, pill_qi: 1 });
  });
});

describe("3. a successful interrupt costs the opponent the cancelled action and one more", () => {
  const WOLF = "e01_alpha_silverwolf";
  const strong = (wit = 5) => player({ realm: 7, stats: { wit }, skills: ["s_lion_roar"] });
  const halfWolf = (p: GameState) =>
    withFoe(fightWith(p, WOLF).state, (f) => {
      f.hp = 209;
      f.plan = "attack";
    });

  it("interrupted on the release round: that round and the next are the wolf's lost actions", () => {
    const charged = round(halfWolf(strong()), { kind: "guard" }).state;
    expect(charged.fight?.foe.charge).not.toBeNull();
    const cut = round(charged, { kind: "skill", skill: "s_lion_roar" });
    expect(ofType(cut.events, "fight_interrupt")[0]).toMatchObject({ success: true });
    expect(cut.state.fight?.foe.statuses.find((s) => s.status === "stun")).toMatchObject({ turns: 1 });
    expect(foeTurns(cut.events)).toEqual(["stunned"]);
    const free = round(cut.state, { kind: "attack" });
    expect(foeTurns(free.events)).toEqual(["stunned"]);
    expect(ofType(free.events, "fight_hit").filter((h) => h.by === "foe")).toEqual([]);
    const back = round(withFoe(free.state, (f) => (f.plan = "attack")), { kind: "guard" });
    expect(foeTurns(back.events)).toEqual(["attack"]);
  });

  it("interrupted in the round it began gathering (it acted first): its next two actions are lost", () => {
    // wit 0: speed 8 against the wolf's 14, so the wolf charges before the player roars
    const s = halfWolf(strong(0));
    const r = round(s, { kind: "skill", skill: "s_lion_roar" });
    expect(foeTurns(r.events)).toEqual(["charge"]);
    expect(ofType(r.events, "fight_interrupt")[0]).toMatchObject({ success: true });
    expect(r.state.fight?.foe.statuses.find((x) => x.status === "stun")).toMatchObject({ turns: 2 });
    const a = round(r.state, { kind: "attack" });
    const b = round(a.state, { kind: "attack" });
    const c = round(withFoe(b.state, (f) => (f.plan = "attack")), { kind: "attack" });
    expect([foeTurns(a.events), foeTurns(b.events), foeTurns(c.events)]).toEqual([["stunned"], ["stunned"], ["attack"]]);
  });

  it("a failed interrupt stuns nothing", () => {
    const weak = player({ realm: 4, skills: ["s_lion_roar"] });
    const charged = round(halfWolf(weak), { kind: "guard" }).state;
    const r = round(charged, { kind: "skill", skill: "s_lion_roar" });
    expect(ofType(r.events, "fight_interrupt")[0]).toMatchObject({ success: false });
    expect(r.state.fight?.foe.statuses ?? []).toEqual([]);
  });

  it("a player stun still costs exactly one action", () => {
    const s = withFight(facing("m01_rat_ironfang"), (f) => f.player.statuses.push({ status: "stun", turns: 1, fresh: false, perTurn: 0 }));
    const mine = (r: { events: Parameters<typeof ofType>[0] }) =>
      ofType(r.events, "fight_turn").filter((e) => e.side === "player").map((e) => e.kind);
    const r = round(s, { kind: "attack" });
    expect(mine(r)).toEqual(["stunned"]);
    expect(mine(round(r.state, { kind: "attack" }))).toEqual(["attack"]);
  });
});

function withFight(s: GameState, edit: (f: NonNullable<GameState["fight"]>) => void): GameState {
  const c = structuredClone(s);
  if (c.fight) edit(c.fight);
  return c;
}

describe("4. the silver wolf's trait says what the pack does", () => {
  it("monsters.json carries the decided sentence", () => {
    const raw = JSON.parse(readFileSync(new URL("../src/data/monsters.json", import.meta.url), "utf8")) as {
      id: string;
      traits: string[];
    }[];
    expect(raw.find((m) => m.id === "m05_wolf_silverfur")?.traits).toEqual(["มาเป็นคู่ ตัวที่สองเข้าสู้ต่อทันทีเมื่อตัวแรกล้ม"]);
  });

  it("and that is what happens: the second steps in at full hp the moment the first falls", () => {
    const s = withFoe(facing("m05_wolf_silverfur"), (f) => (f.hp = 1));
    const r = round(s, { kind: "attack" });
    expect(ofType(r.events, "foe_entered")).toEqual([{ type: "foe_entered", foe: "m05_wolf_silverfur" }]);
    expect(r.state.fight?.foe.hp).toBe(120);
  });
});

describe("5. taking a pill outside a fight", () => {
  const hurt = (s: GameState, hp: number, qi?: number) => ({ ...s, hp, castingQi: qi ?? s.castingQi, fight: null });
  const base = () => hurt(player({ bag: { pill_heal: 2, pill_qi: 1, pill_antidote: 1, pill_boost: 1 } }), 40);

  it("heals from the bag, capped at max hp, anywhere, without using time", () => {
    const s = { ...base(), location: "home" };
    const r = step(s, data, { type: "use_item", item: "pill_heal" });
    if (!r.ok) throw new Error(r.reason.code);
    expect(r.state.hp).toBe(combatStats(s, data).maxHp);
    expect(r.state.bag.pill_heal).toBe(1);
    expect(r.state.slot).toBe(s.slot);
    expect(ofType(r.events, "item_used")).toEqual([
      { type: "item_used", item: "pill_heal", hpGained: 60, qiGained: 0, hp: 100, castingQi: s.castingQi },
    ]);
    expect(ofType(r.events, "time_passed")).toEqual([]);
  });

  it("restores casting qi", () => {
    const s = hurt(base(), 100, 5);
    const r = step(s, data, { type: "use_item", item: "pill_qi" });
    if (!r.ok) throw new Error(r.reason.code);
    expect(r.state.castingQi).toBe(45);
  });

  it("works after the day is over", () => {
    const s = { ...base(), slot: 6 };
    expect(canDo(s, data, { type: "use_item", item: "pill_heal" })).toEqual({ ok: true });
  });

  it("refuses during a fight: in a fight pills come off the belt", () => {
    const s = fightWith(base(), "m01_rat_ironfang").state;
    expect(canDo(s, data, { type: "use_item", item: "pill_heal" })).toEqual({ ok: false, reason: { code: "in_fight" } });
  });

  it("refuses what is not a healing, qi or cure pill, what is not carried, and what would do nothing", () => {
    const s = base();
    const why = (a: Action, st = s) => {
      const v = canDo(st, data, a);
      return v.ok ? null : v.reason;
    };
    // P3-02 made the training pills (cultivate, statUp) usable here; the breakthrough pills still are not.
    expect(why({ type: "use_item", item: "pill_breakthrough" })).toEqual({ code: "cannot_use_item", item: "pill_breakthrough" });
    expect(why({ type: "use_item", item: "pill_foundation" })).toEqual({ code: "cannot_use_item", item: "pill_foundation" });
    expect(why({ type: "use_item", item: "w_wood_sword" })).toEqual({ code: "cannot_use_item", item: "w_wood_sword" });
    expect(why({ type: "use_item", item: "it_nothing" })).toEqual({ code: "unknown_item", item: "it_nothing" });
    expect(why({ type: "use_item", item: "pill_heal" }, { ...s, bag: { a_cloth_robe: 1 } })).toMatchObject({ code: "not_enough_items" });
    expect(why({ type: "use_item", item: "pill_heal" }, hurt(s, 100))).toEqual({ code: "no_effect", item: "pill_heal" });
    // poison and burn only exist in a fight, so outside one a cure has nothing to clear
    expect(why({ type: "use_item", item: "pill_antidote" })).toEqual({ code: "no_effect", item: "pill_antidote" });
  });
});

describe("6. the tester starts a fight with any opponent", () => {
  const home = () => {
    const s = player();
    return { ...s, location: "home" };
  };

  it("a scripted boss, from anywhere, without using time; the game is marked", () => {
    const s = home();
    const r = step(s, data, { type: "tester_start_fight", monster: "b01_guardian_stone" });
    if (!r.ok) throw new Error(r.reason.code);
    expect(r.state.fight).toMatchObject({ kind: "scripted", depth: null, foe: { id: "b01_guardian_stone", hp: 1000 } });
    expect(r.state.slot).toBe(s.slot);
    expect(usedTester(r.state)).toBe(true);
    expect(ofType(r.events, "fight_started")[0]).toMatchObject({ foe: "b01_guardian_stone", kind: "scripted" });
  });

  it("brings the pack, as a hunt would", () => {
    const r = step(home(), data, { type: "tester_start_fight", monster: "m05_wolf_silverfur" });
    if (!r.ok) throw new Error(r.reason.code);
    expect(r.state.fight?.queue).toEqual(["m05_wolf_silverfur"]);
  });

  it("refuses an unknown id, and while a fight is on", () => {
    expect(canDo(home(), data, { type: "tester_start_fight", monster: "m99_nothing" })).toEqual({
      ok: false,
      reason: { code: "unknown_monster", monster: "m99_nothing" },
    });
    const on = fightWith(home(), "m01_rat_ironfang").state;
    expect(canDo(on, data, { type: "tester_start_fight", monster: "m01_rat_ironfang" })).toEqual({ ok: false, reason: { code: "in_fight" } });
  });

  it("is logged and replays to the same fight", () => {
    const start = replay(data, { seed: 5, protagonist: "p_male" }, []);
    if (!start.ok) throw new Error("replay");
    let s = start.state;
    const actions: Action[] = [
      { type: "tester_start_fight", monster: "h03_senior_arrogant" },
      { type: "fight", command: { kind: "attack" } },
      { type: "fight", command: { kind: "guard" } },
    ];
    for (const a of actions) {
      const r = step(s, data, a);
      if (!r.ok) throw new Error(r.reason.code);
      s = r.state;
    }
    const again = replay(data, s.origin, s.log);
    expect(again.ok && again.state).toEqual(s);
  });
});
