// P2-01 acceptance 3: the ultimate of e01_alpha_silverwolf. It gathers when its
// hp falls below 50%, then lands three hits on its next action. The player's
// answer: guard, dodge, or interrupt with a skill whose `interrupt` is true and
// that deals at least 4% of its max hp (17 of 420; COMBAT.interruptThreshold).
import { describe, expect, it } from "vitest";
import { fightView, type GameState } from "../src/engine";
import { data, fightWith, ofType, player, round, seqRng, withFoe } from "./combat_helpers";

const WOLF = "e01_alpha_silverwolf";

/** A wolf at 209 hp (below half), its plan the plain attack. */
function atHalf(p: GameState): GameState {
  const s = fightWith(p, WOLF).state;
  return withFoe(s, (f) => {
    f.hp = 209;
    f.plan = "attack";
  });
}

/** Plays the round in which the wolf starts gathering (the player attacks), and checks it. */
function charged(p: GameState): GameState {
  const r = round(atHalf(p), { kind: "guard" });
  expect(ofType(r.events, "fight_turn").find((e) => e.side === "foe")).toMatchObject({ kind: "charge", move: "howl_pack", ultimate: true });
  expect(ofType(r.events, "fight_hit").filter((h) => h.by === "foe")).toEqual([]);
  expect(r.state.fight?.foe.charge).toMatchObject({ kind: "ultimate", move: "howl_pack", wait: 1 });
  return r.state;
}

const weak = () => player({ realm: 1 });
const strong = () => player({ realm: 7, skills: ["s_lion_roar", "s_iron_palm"] });
const middling = () => player({ realm: 4, skills: ["s_lion_roar"] });

describe("acceptance 3: howl_pack", () => {
  it("does not gather above half hp, and gathers on its first action below it, without attacking", () => {
    const s = withFoe(fightWith(weak(), WOLF).state, (f) => {
      f.hp = 211;
      f.plan = "attack";
    });
    const r = round(s, { kind: "guard" });
    expect(r.state.fight?.foe.charge).toBeNull();
    charged(weak());
  });

  it("the fight screen shows the gathering with the move's name, and which skill can interrupt", () => {
    const s = charged(strong());
    const v = fightView(s, data);
    expect(v?.foe.charging).toMatchObject({ move: "howl_pack", name: "หอนเรียกฝูง", ultimate: true, landsNext: true, interruptible: true, need: 17 });
    expect(v?.skills.filter((c) => c.interrupts).map((c) => c.skill?.id)).toEqual(["s_lion_roar"]);
  });

  it("lands three hits of x1.0 on the next action: 3 x 35 = 105 against realm 1", () => {
    const s = charged(weak());
    const r = round(s, { kind: "attack" });
    const foeHits = ofType(r.events, "fight_hit").filter((h) => h.by === "foe");
    expect(foeHits.map((h) => [h.move, h.damage])).toEqual([["howl_pack", 35], ["howl_pack", 35], ["howl_pack", 35]]);
  });

  it("the player acts first in the round it lands, even when slower", () => {
    const s = charged(weak()); // player speed 13, wolf 14
    const r = round(s, { kind: "attack" });
    expect(ofType(r.events, "fight_turn").map((e) => e.side)).toEqual(["player", "foe"]);
  });

  it("guarding takes 60% off each hit: 3 x 14", () => {
    const r = round(charged(weak()), { kind: "guard" });
    expect(ofType(r.events, "fight_hit").map((h) => h.damage)).toEqual([14, 14, 14]);
  });

  it("a successful dodge takes no hp at all (one roll covers the whole move)", () => {
    const s = charged(weak());
    const r = round(s, { kind: "dodge" }, seqRng([0.1]));
    expect(ofType(r.events, "fight_hit")).toEqual([]);
    expect(ofType(r.events, "fight_miss")).toEqual([expect.objectContaining({ by: "foe", move: "howl_pack", cause: "dodged" })]);
    expect(r.state.hp).toBe(s.hp);
  });

  it("an interrupt skill that deals 4% or more cancels it and stuns the wolf: no hits this round", () => {
    const s = charged(strong());
    const r = round(s, { kind: "skill", skill: "s_lion_roar" });
    const roar = ofType(r.events, "fight_hit")[0];
    expect(roar?.damage).toBeGreaterThanOrEqual(17);
    expect(ofType(r.events, "fight_interrupt")).toEqual([
      { type: "fight_interrupt", move: "howl_pack", success: true, damage: roar?.damage, need: 17 },
    ]);
    expect(ofType(r.events, "fight_turn").find((e) => e.side === "foe")).toMatchObject({ kind: "stunned" });
    expect(ofType(r.events, "fight_hit").filter((h) => h.by === "foe")).toEqual([]);
    expect(r.state.fight?.foe.charge).toBeNull();
    // P2-02: the round after is the player's free round, then it fights normally again
    const free = round(r.state, { kind: "guard" });
    expect(ofType(free.events, "fight_turn").find((e) => e.side === "foe")?.kind).toBe("stunned");
    const next = round(free.state, { kind: "guard" });
    expect(ofType(next.events, "fight_turn").find((e) => e.side === "foe")?.kind).not.toBe("stunned");
  });

  it("an interrupt skill below 4% does not cancel it", () => {
    const s = charged(middling()); // realm 4: 24 x 0.8 - 6 = 13 < 17
    const r = round(s, { kind: "skill", skill: "s_lion_roar" });
    expect(ofType(r.events, "fight_interrupt")).toEqual([
      { type: "fight_interrupt", move: "howl_pack", success: false, damage: 13, need: 17 },
    ]);
    expect(ofType(r.events, "fight_hit").filter((h) => h.by === "foe" && h.move === "howl_pack")).toHaveLength(3);
  });

  it("a skill without `interrupt` does not cancel it, however hard it hits", () => {
    const s = charged(strong());
    const r = round(s, { kind: "skill", skill: "s_iron_palm" });
    expect(ofType(r.events, "fight_hit")[0]?.damage).toBeGreaterThan(17);
    expect(ofType(r.events, "fight_interrupt")).toEqual([]);
    expect(ofType(r.events, "fight_hit").filter((h) => h.by === "foe" && h.move === "howl_pack")).toHaveLength(3);
  });

  it("an hp trigger fires once while hp stays below the line, and again only after hp climbed back", () => {
    const after = round(charged(weak()), { kind: "guard" }).state;
    const again = round(withFoe(after, (f) => (f.plan = "attack")), { kind: "guard" });
    expect(ofType(again.events, "fight_turn").find((e) => e.side === "foe")?.kind).toBe("attack");
    const healed = round(withFoe(after, (f) => (f.hp = 300)), { kind: "guard" }).state;
    const low = round(withFoe(healed, (f) => (f.hp = 100)), { kind: "guard" });
    expect(ofType(low.events, "fight_turn").find((e) => e.side === "foe")).toMatchObject({ kind: "charge", move: "howl_pack" });
  });
});
