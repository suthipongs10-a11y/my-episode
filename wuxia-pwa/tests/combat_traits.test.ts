// P2-01 acceptance 4: every row of the work order's trait table, and every
// monster skill that does more than multiply damage. A monster's next move is
// forced by setting its planned pick; a generator stuck at 0.1 makes every
// chance above 10% happen (and the player's mind-5 resistance of 10% fail).
import { describe, expect, it } from "vitest";
import { canDo, fightView, type GameState } from "../src/engine";
import { foeNumbers } from "../src/engine/combat/numbers";
import { data, fightWith, ofType, type PlayerSetup, player, round, seqRng, withFight, withFoe } from "./combat_helpers";

const HAPPENS = 0.1;

/** A fight against `monster` whose next action is `plan`; the player guards. */
function foeUses(monster: string, plan: string, setup: PlayerSetup = {}, edit?: (s: GameState) => GameState, fallback = HAPPENS) {
  let s = withFoe(fightWith(player(setup), monster).state, (f) => {
    f.plan = plan;
    f.turn = Math.max(f.turn, 1); // past any opener
  });
  if (edit) s = edit(s);
  return round(s, { kind: "guard" }, seqRng([], fallback));
}

const pStatus = (s: GameState, status: string) => s.fight?.player.statuses.find((x) => x.status === status);
const fStatus = (s: GameState, status: string) => s.fight?.foe.statuses.find((x) => x.status === status);
const pMod = (s: GameState, stat: string) => s.fight?.player.mods.find((m) => m.stat === stat);
const fMod = (s: GameState, stat: string) => s.fight?.foe.mods.find((m) => m.stat === stat);
const foeHits = (r: { events: Parameters<typeof ofType>[0] }) => ofType(r.events, "fight_hit").filter((h) => h.by === "foe");

describe("acceptance 4: monster skills", () => {
  it("bite_double: two hits", () => {
    expect(foeHits(foeUses("m01_rat_ironfang", "bite_double")).map((h) => h.move)).toEqual(["bite_double", "bite_double"]);
  });

  it("strike_venom and bite_venom: poison of max(5, atk x 0.4) for 3 turns", () => {
    expect(pStatus(foeUses("m02_snake_mistgreen", "strike_venom").state, "poison")).toMatchObject({ turns: 3, perTurn: 5 });
    expect(pStatus(foeUses("m10_centipede_blackarmor", "bite_venom").state, "poison")).toMatchObject({ turns: 3, perTurn: 10 });
  });

  it("poison ticks at the end of the next three rounds, then is gone", () => {
    let s = foeUses("m02_snake_mistgreen", "strike_venom").state;
    const ticks: number[] = [];
    for (let i = 0; i < 4; i++) {
      const r = round(withFoe(s, (f) => (f.plan = "attack")), { kind: "guard" });
      ticks.push(...ofType(r.events, "fight_tick").map((t) => t.damage));
      s = r.state;
    }
    expect(ticks).toEqual([5, 5, 5]);
    expect(pStatus(s, "poison")).toBeUndefined();
  });

  it("coil_bind: slowed 2 turns, speed x0.7", () => {
    const r = foeUses("m02_snake_mistgreen", "coil_bind");
    expect(pStatus(r.state, "slow")).toMatchObject({ turns: 2 });
    expect(fightView(r.state, data)?.player.spd).toBe(9); // 13 x 0.7
  });

  it("charge_ram: gathers a turn, then x1.8; +20 points to a dodge against it; no interrupt", () => {
    const r1 = foeUses("m03_boar_stonehide", "charge_ram", { realm: 7, skills: ["s_lion_roar"] });
    expect(ofType(r1.events, "fight_turn").find((e) => e.side === "foe")).toMatchObject({ kind: "charge", move: "charge_ram", ultimate: false });
    expect(foeHits(r1)).toEqual([]);
    const land = round(r1.state, { kind: "skill", skill: "s_lion_roar" });
    expect(ofType(land.events, "fight_interrupt")).toEqual([]);
    expect(foeHits(land)[0]).toMatchObject({ move: "charge_ram", damage: 1 }); // 9 x 1.8 - 34 x 0.5 < 1
    // realm 1: 9 x 1.8 - 6 x 0.5 = 13.2 -> 13
    const weak = foeUses("m03_boar_stonehide", "charge_ram").state;
    expect(foeHits(round(weak, { kind: "attack" }))[0]?.damage).toBe(13);
    // dodge chance 40% + 20%: a draw of 0.55 dodges the ram, not a plain blow
    expect(ofType(round(weak, { kind: "dodge" }, seqRng([0.55])).events, "fight_miss")).toHaveLength(1);
    const plain = withFoe(fightWith(player(), "m03_boar_stonehide").state, (f) => (f.plan = "attack"));
    expect(ofType(round(plain, { kind: "dodge" }, seqRng([0.55])).events, "fight_miss")).toHaveLength(0);
  });

  it("peck_eyes and blinding_powder: blinded 2 turns; a blinded player misses 25% more", () => {
    expect(pStatus(foeUses("m04_crow_shadow", "peck_eyes").state, "blind")).toMatchObject({ turns: 2 });
    const s = foeUses("h01_bandit_forest", "blinding_powder").state;
    expect(pStatus(s, "blind")).toMatchObject({ turns: 2 });
    const miss = round(withFoe(s, (f) => (f.plan = "attack")), { kind: "attack" }, seqRng([0.2]));
    expect(ofType(miss.events, "fight_miss")[0]).toMatchObject({ by: "player", cause: "blind" });
  });

  it("howl_rally: its own attack +20% for 3 turns, not used again while it lasts", () => {
    const r = foeUses("m05_wolf_silverfur", "howl_rally");
    expect(fMod(r.state, "atk")).toMatchObject({ value: 0.2, turns: 3 });
    const f = r.state.fight;
    expect(f && foeNumbers(f, data)?.atk).toBeCloseTo(16 * 1.2);
    const again = round(withFoe(r.state, (x) => (x.plan = "howl_rally")), { kind: "guard" });
    expect(ofType(again.events, "fight_turn").find((e) => e.side === "foe")?.kind).toBe("attack");
  });

  it("snatch_item: takes one pill of a belt slot (P2-02); the rest stay usable; it comes back when it is beaten", () => {
    const setup = { bag: { pill_heal: 3 }, belt: ["pill_heal"] };
    const r = foeUses("m06_ape_cliff", "snatch_item", setup);
    expect(ofType(r.events, "fight_stolen")).toEqual([{ type: "fight_stolen", item: "pill_heal", qty: 1 }]);
    expect(r.state.bag.pill_heal).toBe(2);
    expect(canDo(r.state, data, { type: "fight", command: { kind: "item", item: "pill_heal" } })).toEqual({ ok: true });
    const win = round(withFoe(r.state, (f) => (f.hp = 1)), { kind: "attack" }, seqRng());
    expect(ofType(win.events, "fight_ended")[0]?.outcome).toBe("won");
    expect(win.state.bag.pill_heal).toBe(3);
  });

  it("spit_web: bound 2 turns, the dodge command is refused", () => {
    const r = foeUses("m07_spider_mistweb", "spit_web");
    expect(pStatus(r.state, "bind")).toMatchObject({ turns: 2 });
    expect(canDo(r.state, data, { type: "fight", command: { kind: "dodge" } })).toEqual({ ok: false, reason: { code: "bound" } });
  });

  it("flee: below 40% hp it leaves the fight: a win for knowledge and its qi (P2-02), no drops; not while slowed", () => {
    const low = (s: GameState) => withFoe(s, (f) => (f.hp = 50));
    const r = foeUses("m08_deer_jadehorn", "attack", {}, low);
    expect(ofType(r.events, "fight_ended")).toEqual([{ type: "fight_ended", outcome: "foe_fled", foe: "m08_deer_jadehorn" }]);
    expect(r.state.defeats).toEqual({ m08_deer_jadehorn: 1 });
    expect(r.state.cultivatedQi).toBe(10);
    const slowed = foeUses("m08_deer_jadehorn", "attack", {}, (s) =>
      withFoe(low(s), (f) => f.statuses.push({ status: "slow", turns: 2, fresh: false, perTurn: 0 })),
    );
    expect(slowed.state.fight).not.toBeNull();
  });

  it("claw_flame: x1.3 and burn 2 turns; after it, its own defence -30% for 1 turn", () => {
    const r = foeUses("m09_tiger_flamestripe", "claw_flame");
    expect(pStatus(r.state, "burn")).toMatchObject({ turns: 2 });
    expect(fMod(r.state, "def")).toMatchObject({ value: -0.3, turns: 1 });
  });

  it("burn: 3% of max hp a turn", () => {
    const s = foeUses("m09_tiger_flamestripe", "claw_flame").state;
    const r = round(withFoe(s, (f) => (f.plan = "roar_intimidate")), { kind: "guard" });
    expect(ofType(r.events, "fight_tick")).toEqual([expect.objectContaining({ target: "player", status: "burn", damage: 3 })]);
  });

  it("roar_intimidate: the player's attack -20% for 2 turns", () => {
    expect(pMod(foeUses("m09_tiger_flamestripe", "roar_intimidate").state, "atk")).toMatchObject({ value: -0.2, turns: 2 });
  });

  it("curl_armor, stone_wall, golden_body: its defence +50% / +50% / +40%", () => {
    expect(fMod(foeUses("m10_centipede_blackarmor", "curl_armor").state, "def")).toMatchObject({ value: 0.5, turns: 2 });
    expect(fMod(foeUses("b01_guardian_stone", "stone_wall").state, "def")).toMatchObject({ value: 0.5, turns: 2 });
    expect(fMod(foeUses("h03_senior_arrogant", "golden_body").state, "def")).toMatchObject({ value: 0.4, turns: 3 });
  });

  it("bite_drain: heals half the damage dealt, but not while it burns", () => {
    const hurt = (s: GameState) => withFoe(s, (f) => (f.hp = 100));
    const r = foeUses("m11_bat_bloodwing", "bite_drain", {}, hurt, 0.5);
    const dealt = foeHits(r)[0]?.damage ?? 0;
    expect(ofType(r.events, "fight_heal")).toEqual([expect.objectContaining({ target: "foe", amount: Math.round(dealt / 2) })]);
    const burning = foeUses("m11_bat_bloodwing", "bite_drain", {}, (s) =>
      withFoe(hurt(s), (f) => f.statuses.push({ status: "burn", turns: 2, fresh: true, perTurn: 0 })), 0.5);
    expect(ofType(burning.events, "fight_heal")).toEqual([]);
  });

  it("sonic_wave (15%) and ground_stomp (25%): stun, and the stunned player loses the next action", () => {
    const r = foeUses("m11_bat_bloodwing", "sonic_wave");
    // the bat is faster: the player's action of this very round is lost
    expect(ofType(r.events, "fight_turn").map((e) => [e.side, e.kind])).toEqual([["foe", "skill"], ["player", "stunned"]]);
    const g = foeUses("b01_guardian_stone", "ground_stomp");
    // the guardian is slower: the player acted, and the next round plays itself with the player stunned
    expect(ofType(g.events, "fight_round").map((e) => e.round)).toEqual([1, 2]);
    expect(ofType(g.events, "fight_turn").filter((e) => e.side === "player").map((e) => e.kind)).toEqual(["guard", "stunned"]);
    const none = foeUses("m11_bat_bloodwing", "sonic_wave", {}, undefined, 0.5);
    expect(pStatus(none.state, "stun")).toBeUndefined();
  });

  it("chill_touch: the player's casting qi -8", () => {
    const r = foeUses("m12_wraith_mist", "chill_touch");
    expect(r.state.castingQi).toBe(42);
    expect(ofType(r.events, "fight_qi")).toEqual([{ type: "fight_qi", delta: -8, castingQi: 42 }]);
  });

  it("mist_form, leap_evade, smoke_bomb: its dodge +30 / +40 / +40 points", () => {
    expect(fMod(foeUses("m12_wraith_mist", "mist_form").state, "dodge")).toMatchObject({ value: 0.3, turns: 2 });
    expect(fMod(foeUses("k01_ape_whitemist", "leap_evade").state, "dodge")).toMatchObject({ value: 0.4, turns: 1 });
    expect(fMod(foeUses("h04_tomb_raider", "smoke_bomb").state, "dodge")).toMatchObject({ value: 0.4, turns: 2 });
    const s = foeUses("h04_tomb_raider", "smoke_bomb").state;
    // the raider is faster: its blow draws variance and crit first, then the player's attack draws the dodge
    const r = round(withFoe(s, (f) => (f.plan = "attack")), { kind: "attack" }, seqRng([0.5, 0.5, 0.35]));
    expect(ofType(r.events, "fight_miss")[0]).toMatchObject({ by: "player", cause: "dodged" });
  });

  it("lay_eggs: every 3 turns, poison +3 a turn per egg, up to 3 eggs", () => {
    const r = foeUses("e02_queen_mistspider", "lay_eggs");
    expect(r.state.fight?.foe.stacks).toBe(1);
    expect(pStatus(r.state, "poison")).toMatchObject({ perTurn: 14 + 3 }); // max(5, 36 x 0.4) + 3
    const soon = round(withFoe(r.state, (f) => (f.plan = "lay_eggs")), { kind: "guard" });
    expect(soon.state.fight?.foe.stacks).toBe(1); // not before 3 turns
    const later = foeUses("e02_queen_mistspider", "lay_eggs", {}, (s) =>
      withFoe(s, (f) => {
        f.stacks = 3;
      }),
    );
    expect(later.state.fight?.foe.stacks).toBe(3);
    expect(pStatus(later.state, "poison")?.perTurn).toBe(14 + 9);
  });

  it("mimic_skill: next action is the player's last skill with its multiplier and element; nothing for a skill that does not attack", () => {
    const copy = (skill: string) =>
      foeUses("k01_ape_whitemist", "mimic_skill", { realm: 7 }, (s) => withFight(s, (f) => (f.lastSkill = skill)));
    const r = copy("s_iron_palm");
    expect(ofType(r.events, "fight_turn").find((e) => e.side === "foe")).toMatchObject({ kind: "charge", move: "mimic_skill" });
    const land = round(r.state, { kind: "attack" }, seqRng());
    expect(foeHits(land)[0]).toMatchObject({ move: "s_iron_palm", element: "metal", damage: 89 }); // 66 x 1.6 - 34 x 0.5
    const empty = round(copy("s_stone_skin").state, { kind: "attack" }, seqRng());
    expect(ofType(empty.events, "fight_turn").find((e) => e.side === "foe")).toMatchObject({ kind: "wasted" });
    expect(foeHits(empty)).toEqual([]);
  });

  it("flame_punch: x1.5 and burn 3 turns", () => {
    expect(pStatus(foeUses("h02_rival_disciple", "flame_punch").state, "burn")).toMatchObject({ turns: 3 });
  });

  it("take_pill: below half hp, once a fight: a turn to prepare, then 35% hp back; an interrupt skill cancels it", () => {
    const low = (s: GameState) => withFoe(s, (f) => (f.hp = 100));
    const r = foeUses("h02_rival_disciple", "take_pill", { realm: 7, skills: ["s_lion_roar"] }, low, 0.5);
    expect(ofType(r.events, "fight_turn").find((e) => e.side === "foe")).toMatchObject({ kind: "charge", move: "take_pill" });
    const drink = round(r.state, { kind: "guard" }, seqRng());
    expect(ofType(drink.events, "fight_heal")).toEqual([expect.objectContaining({ target: "foe", amount: 81 })]);
    const stopped = round(r.state, { kind: "skill", skill: "s_lion_roar" }, seqRng());
    expect(ofType(stopped.events, "fight_interrupt")[0]).toMatchObject({ move: "take_pill", success: true, need: 0 });
    expect(ofType(stopped.events, "fight_heal")).toEqual([]);
    expect(stopped.state.fight?.foe.used).toContain("take_pill");
  });

  it("iron_palm_strike: x1.6 and the player's defence -30% for 2 turns", () => {
    expect(pMod(foeUses("h03_senior_arrogant", "iron_palm_strike").state, "def")).toMatchObject({ value: -0.3, turns: 2 });
  });
});

describe("acceptance 4: the trait table", () => {
  it("m04_crow_shadow: dodges 30%, but never the round after the player guarded", () => {
    const crow = withFoe(fightWith(player(), "m04_crow_shadow").state, (f) => (f.plan = "attack"));
    expect(ofType(round(crow, { kind: "attack" }, seqRng([], 0.2)).events, "fight_miss")[0]).toMatchObject({ by: "player", cause: "dodged" });
    const afterGuard = withFight(crow, (f) => (f.guarded = true));
    expect(ofType(round(afterGuard, { kind: "attack" }, seqRng([], 0.2)).events, "fight_hit").find((h) => h.by === "player")).toBeDefined();
    // and guarding sets that up for the next round
    expect(round(crow, { kind: "guard" }).state.fight?.guarded).toBe(true);
  });

  it("m05_wolf_silverfur: a second one steps in at full hp when the first falls, unless the player carries a torch", () => {
    const kill = (s: GameState) => round(withFoe(s, (f) => (f.hp = 1)), { kind: "attack" }, seqRng());
    const pair = kill(fightWith(player({ realm: 3 }), "m05_wolf_silverfur").state);
    expect(ofType(pair.events, "foe_entered")).toEqual([{ type: "foe_entered", foe: "m05_wolf_silverfur" }]);
    expect(pair.state.fight?.foe.hp).toBe(120);
    expect(pair.state.defeats.m05_wolf_silverfur).toBe(1);
    const torch = kill(fightWith(player({ realm: 3, bag: { it_torch: 1 } }), "m05_wolf_silverfur").state);
    expect(torch.state.fight).toBeNull();
    expect(ofType(torch.events, "fight_ended")[0]?.outcome).toBe("won");
  });

  it("m07_spider_mistweb: when it starts burning, the web on the player is gone at once", () => {
    let s = withFoe(fightWith(player({ realm: 4, skills: ["s_flame_fist"] }), "m07_spider_mistweb").state, (f) => (f.plan = "attack"));
    s = withFight(s, (f) => f.player.statuses.push({ status: "bind", turns: 2, fresh: false, perTurn: 0 }));
    const r = round(s, { kind: "skill", skill: "s_flame_fist" }, seqRng());
    expect(fStatus(r.state, "burn")).toBeDefined();
    expect(pStatus(r.state, "bind")).toBeUndefined();
  });

  it("m10_centipede_blackarmor: an ignoreDef skill ignores its defence and its curl_armor alike", () => {
    const base = withFoe(fightWith(player({ realm: 4, skills: ["s_qi_needle"] }), "m10_centipede_blackarmor").state, (f) => (f.plan = "attack"));
    const curled = withFoe(base, (f) => f.mods.push({ stat: "def", value: 0.5, turns: 2, fresh: false, source: "curl_armor" }));
    const needle = (s: GameState) => ofType(round(s, { kind: "skill", skill: "s_qi_needle" }, seqRng()).events, "fight_hit")[0]?.damage;
    expect(needle(base)).toBe(25); // 24 x 1.4 = 33.6, water against earth x0.75
    expect(needle(curled)).toBe(25);
    const attack = (s: GameState) => ofType(round(s, { kind: "attack" }, seqRng()).events, "fight_hit")[0]?.damage;
    expect(attack(base)).toBe(14); // 24 - 10
    expect(attack(curled)).toBe(9); // 24 - 15
  });

  it("m12_wraith_mist: the attack command (and any skill costing no qi) deals 50%, a skill that costs qi deals it all", () => {
    const s = withFoe(fightWith(player({ realm: 7, skills: ["s_iron_palm"] }), "m12_wraith_mist").state, (f) => (f.plan = "attack"));
    const dmg = (cmd: Parameters<typeof round>[1]) => ofType(round(s, cmd, seqRng()).events, "fight_hit").find((h) => h.by === "player")?.damage;
    expect(dmg({ kind: "attack" })).toBe(28); // (60 - 4) x 0.5
    expect(dmg({ kind: "skill", skill: "s_basic_strike" })).toBe(28);
    expect(dmg({ kind: "skill", skill: "s_iron_palm" })).toBe(92); // 96 - 4
  });

  it("e02_queen_mistspider: burning clears her eggs and the web on the player", () => {
    let s = withFoe(fightWith(player({ realm: 4, skills: ["s_flame_fist"] }), "e02_queen_mistspider").state, (f) => {
      f.plan = "attack";
      f.stacks = 2;
    });
    s = withFight(s, (f) => f.player.statuses.push({ status: "bind", turns: 2, fresh: false, perTurn: 0 }));
    const r = round(s, { kind: "skill", skill: "s_flame_fist" }, seqRng());
    expect(r.state.fight?.foe.stacks).toBe(0);
    expect(pStatus(r.state, "bind")).toBeUndefined();
  });

  it("e03_elder_flametiger: every hit burns 2 turns; a water hit clears that burn and cuts its attack 20% for 2 turns", () => {
    const s = foeUses("e03_elder_flametiger", "attack", { realm: 7, skills: ["s_qi_needle"] });
    expect(pStatus(s.state, "burn")).toMatchObject({ turns: 2 });
    const r = round(withFoe(s.state, (f) => (f.plan = "roar_intimidate")), { kind: "skill", skill: "s_qi_needle" }, seqRng());
    expect(pStatus(r.state, "burn")).toBeUndefined();
    expect(fMod(r.state, "atk")).toMatchObject({ value: -0.2, turns: 2 });
  });

  it("e04_centipede_thousand: heals 1.5% a turn; interrupted, its own poison turns on it (5% a turn, 3 turns)", () => {
    const hurt = withFoe(fightWith(player(), "e04_centipede_thousand").state, (f) => {
      f.hp = 500;
      f.plan = "curl_armor";
    });
    const r = round(hurt, { kind: "guard" });
    expect(ofType(r.events, "fight_heal")).toEqual([expect.objectContaining({ target: "foe", amount: 12 })]);
    const strong = { realm: 7, stats: { qi: 10 }, skills: ["s_qi_needle"] };
    const gathering = round(
      withFoe(fightWith(player(strong), "e04_centipede_thousand").state, (f) => {
        f.turn = 4;
        f.plan = "attack";
      }),
      { kind: "guard" },
    ).state;
    expect(gathering.fight?.foe.charge?.move).toBe("thousand_leg_storm");
    const cut = round(gathering, { kind: "skill", skill: "s_qi_needle" });
    expect(ofType(cut.events, "fight_interrupt")[0]).toMatchObject({ success: true, need: 32 });
    expect(fStatus(cut.state, "poison")).toMatchObject({ perTurn: 40, turns: 3 });
  });

  it("b01_guardian_stone: phase 2 below half (attack x1.3, defence x0.5); x1.5 damage taken the turn after its ultimate", () => {
    const s = withFoe(fightWith(player({ realm: 7 }), "b01_guardian_stone").state, (f) => {
      f.hp = 510;
      f.plan = "attack";
    });
    const r = round(s, { kind: "attack" }, seqRng());
    expect(ofType(r.events, "fight_phase")).toEqual([{ type: "fight_phase", foe: "b01_guardian_stone", phase: 2 }]);
    const f = r.state.fight;
    expect(f && foeNumbers(f, data)).toMatchObject({ atk: 65, def: 12 });

    const charging = round(withFoe(fightWith(player({ realm: 7 }), "b01_guardian_stone").state, (x) => {
      x.turn = 3;
      x.plan = "attack";
    }), { kind: "guard" }).state;
    expect(charging.fight?.foe.charge?.move).toBe("seal_stone_collapse");
    const landed = round(charging, { kind: "guard" }).state;
    expect(fMod(landed, "damageTaken")).toMatchObject({ value: 0.5 });
    const normal = ofType(round(withFoe(charging, (x) => (x.charge = null)), { kind: "attack" }, seqRng()).events, "fight_hit")[0]?.damage ?? 0;
    const exposed = ofType(round(withFoe(landed, (x) => (x.plan = "attack")), { kind: "attack" }, seqRng()).events, "fight_hit")[0]?.damage ?? 0;
    expect(exposed).toBe(Math.round(normal * 1.5));
    expect(fMod(round(landed, { kind: "guard" }).state, "damageTaken")).toBeUndefined();
  });

  it("b01_guardian_stone is steady: an interrupt cancels its ultimate and costs it that action only, no stun after", () => {
    const strong = { realm: 7, stats: { qi: 10 }, skills: ["s_qi_needle"] };
    const charging = round(withFoe(fightWith(player(strong), "b01_guardian_stone").state, (x) => {
      x.turn = 3;
      x.plan = "attack";
    }), { kind: "guard" }).state;
    expect(charging.fight?.foe.charge?.move).toBe("seal_stone_collapse");
    const cut = round(charging, { kind: "skill", skill: "s_qi_needle" });
    expect(ofType(cut.events, "fight_interrupt")[0]).toMatchObject({ success: true, need: 40 }); // 4% of 1000
    expect(ofType(cut.events, "fight_turn").find((e) => e.side === "foe")).toMatchObject({ kind: "stunned" });
    expect(cut.state.fight?.foe.charge).toBeNull();
    const next = round(cut.state, { kind: "guard" });
    expect(ofType(next.events, "fight_turn").find((e) => e.side === "foe")?.kind).not.toBe("stunned");
  });

  it("h01_bandit_forest: below 30% hp it runs, and that counts as the player's win", () => {
    const r = foeUses("h01_bandit_forest", "attack", {}, (s) => withFoe(s, (f) => (f.hp = 20)), 0.5);
    expect(ofType(r.events, "foe_defeated")).toEqual([{ type: "foe_defeated", foe: "h01_bandit_forest", escaped: true }]);
    expect(ofType(r.events, "fight_ended")[0]?.outcome).toBe("won");
    expect(r.state.defeats.h01_bandit_forest).toBe(1);
    expect(r.state.coins).toBeGreaterThan(20);
  });

  it("h03_senior_arrogant: opens with iron_palm_strike; the first time the player is below 30% hp it wastes a turn gloating", () => {
    const start = withFoe(fightWith(player(), "h03_senior_arrogant").state, (f) => (f.plan = "attack"));
    expect(ofType(round(start, { kind: "guard" }).events, "fight_turn").find((e) => e.side === "foe")).toMatchObject({ kind: "skill", move: "iron_palm_strike" });
    const low = { ...withFoe(start, (f) => (f.turn = 1)), hp: 20 };
    const taunt = round(low, { kind: "guard" });
    expect(ofType(taunt.events, "fight_turn").find((e) => e.side === "foe")?.kind).toBe("taunt");
    const twice = round(withFoe(taunt.state, (f) => (f.plan = "golden_body")), { kind: "guard" });
    expect(ofType(twice.events, "fight_turn").find((e) => e.side === "foe")?.kind).not.toBe("taunt");
  });

  it("h04_tomb_raider: the player starts bound for 1 turn", () => {
    const s = fightWith(player({ stats: { mind: 0 } }), "h04_tomb_raider").state;
    expect(pStatus(s, "bind")).toMatchObject({ turns: 1 });
    expect(canDo(s, data, { type: "fight", command: { kind: "dodge" } })).toEqual({ ok: false, reason: { code: "bound" } });
    const next = round(s, { kind: "guard" }).state;
    expect(canDo(next, data, { type: "fight", command: { kind: "dodge" } })).toEqual({ ok: true });
  });
});
