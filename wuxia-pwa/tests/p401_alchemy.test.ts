// P4-01: learning recipes, brewing, the alchemy skill, foundation pills of
// three grades, saves and replays. Numbers are read from the data and from
// rules.ts, never written here.
import { describe, expect, it } from "vitest";
import {
  type Action,
  ALCHEMY,
  alchemyLevel,
  alchemyView,
  breakthroughView,
  findRecipe,
  type GameState,
  loadGame,
  replay,
  SAVE_VERSION,
  serializeGame,
  step,
  type StepEvent,
} from "../src/engine";
import { doBrew } from "../src/engine/alchemy";
import type { StepContext } from "../src/engine/handler";
import { migrateV5toV6 } from "../src/engine/save";
import type { GameData, Recipe } from "../src/schema";
import { seqRng } from "./combat_helpers";
import { data, run, singleStateOf, start } from "./engine_helpers";

const HEAL = "pill_heal";
const FOUNDATION = "pill_foundation";
const recipe = (id: string): Recipe => {
  const r = findRecipe(data, id);
  if (!r) throw new Error(`no recipe ${id}`);
  return r;
};
const itemsOf = (r: Recipe) => r.ingredients.flatMap((i) => ("item" in i ? [{ item: i.item, qty: i.qty }] : []));
/** The experience that gives `level` exactly. */
const xpAt = (level: number) => (level <= 1 ? 0 : (ALCHEMY.xpFor[level - 2] ?? 0));
const realmOrder = (d: GameData, stage: string) => d.realms.find((r) => r.stage === stage)?.order ?? 0;

/** A player at the apothecary with coins, knowing `recipes`, carrying `bag`. */
function atFurnace(over: Partial<GameState> = {}, recipes: string[] = [HEAL], bag: Record<string, number> = {}): GameState {
  const s = start();
  return {
    ...s,
    day: 2,
    location: "apothecary",
    coins: 1000,
    legacy: { ...s.legacy, recipes },
    bag: { ...s.bag, ...bag },
    ...over,
  };
}

/** Enough of every plain ingredient for a full furnace of `r`, plus `extra`. */
function stocked(r: Recipe, extra: Record<string, number> = {}): Record<string, number> {
  const bag: Record<string, number> = { ...extra };
  for (const { item, qty } of itemsOf(r)) bag[item] = (bag[item] ?? 0) + qty * ALCHEMY.size.full.sets;
  return bag;
}

function brewOnce(s: GameState, a: Extract<Action, { type: "brew" }>, roll: number): { state: GameState; events: StepEvent[] } {
  const draft = structuredClone(s);
  const events: StepEvent[] = [];
  const ctx: StepContext = { rng: seqRng([roll], roll), emit: (e) => events.push(e) };
  doBrew(draft, data, a, ctx);
  return { state: draft, events };
}

const expected = (r: Recipe, level: number, mind: number, fire: "low" | "mid" | "high") =>
  Math.min(ALCHEMY.max, Math.max(ALCHEMY.min, r.baseChance + level * ALCHEMY.perLevel + mind * ALCHEMY.perMind + ALCHEMY.fire[fire].percent));

// ---------------------------------------------------------------------------

describe("criterion 4: brewing", () => {
  it("the chance is base + level x 5 + mind x 1 + the fire, for every recipe, level, mind and fire; the view shows the chance rolled", () => {
    for (const r of data.recipes) {
      for (let level = 1; level <= 5; level++) {
        for (const mind of [1, 5, 9]) {
          const s = atFurnace({ alchemyXp: xpAt(level), stats: { ...start().stats, mind } }, [r.id]);
          expect(alchemyLevel(s.alchemyXp)).toBe(level);
          const view = alchemyView(s, data).recipes.find((x) => x.id === r.id);
          for (const fire of ["low", "mid", "high"] as const) {
            for (const o of view?.options.filter((x) => x.fire === fire) ?? []) {
              expect(o.chance, `${r.id} level ${level} mind ${mind} ${fire}`).toBe(expected(r, level, mind, fire));
              // the roll uses the same number: a draw of chance - 1 succeeds, one of chance fails
              const a = { type: "brew", recipe: r.id, fire, size: o.size, choice: o.choice } as const;
              const hit = brewOnce(s, a, (o.chance - 1) / 100 + 0.001).events.find((e) => e.type === "brew_rolled");
              const miss = brewOnce(s, a, o.chance / 100 + 0.001).events.find((e) => e.type === "brew_rolled");
              expect(hit).toMatchObject({ chance: o.chance, success: true });
              expect(miss).toMatchObject({ chance: o.chance, success: false });
            }
          }
        }
      }
    }
  });

  it("is held at 5% and 95%", () => {
    const low: Recipe = { ...recipe(HEAL), id: "pill_qi", product: "pill_qi", baseChance: 0 };
    const d: GameData = { ...data, recipes: data.recipes.map((r) => (r.id === "pill_qi" ? low : r)) };
    const weak = atFurnace({ stats: { ...start().stats, mind: 0 } }, ["pill_qi"]);
    expect(alchemyView(weak, d).recipes.find((x) => x.id === "pill_qi")?.options.find((o) => o.fire === "high")?.chance).toBe(ALCHEMY.min);
    const strong = atFurnace({ alchemyXp: xpAt(5), stats: { ...start().stats, mind: 10 } });
    expect(alchemyView(strong, data).recipes.find((x) => x.id === HEAL)?.options.find((o) => o.fire === "low")?.chance).toBe(ALCHEMY.max);
  });

  it("2,000 brews at each of three chances succeed within 3 points of it", () => {
    const r = recipe(HEAL);
    const base = atFurnace({}, [HEAL], stocked(r));
    for (const fire of ["low", "mid", "high"] as const) {
      const chance = expected(r, 1, base.stats.mind, fire);
      let wins = 0;
      for (let i = 1; i <= 2000; i++) {
        const res = step({ ...base, rng: i * 7919 }, data, { type: "brew", recipe: HEAL, fire, size: "small", choice: null });
        if (!res.ok) throw new Error(JSON.stringify(res.reason));
        if (res.events.some((e) => e.type === "brew_rolled" && e.success)) wins += 1;
      }
      expect(Math.abs((wins / 2000) * 100 - chance), `${fire}: ${wins / 20}% against ${chance}%`).toBeLessThanOrEqual(3);
    }
  });

  it("a success gives the right number of pills for all six fires and sizes; a failure loses every ingredient and gives nothing", () => {
    const r = recipe(HEAL);
    const s = atFurnace({}, [HEAL], stocked(r));
    for (const size of ["small", "full"] as const) {
      for (const fire of ["low", "mid", "high"] as const) {
        const a = { type: "brew", recipe: HEAL, fire, size, choice: null } as const;
        const won = brewOnce(s, a, 0).state;
        const pills = ALCHEMY.size[size].pills + ALCHEMY.fire[fire].extra;
        expect(won.bag[HEAL] ?? 0, `${fire} ${size}`).toBe(pills);
        const lost = brewOnce(s, a, 0.999).state;
        expect(lost.bag[HEAL]).toBeUndefined();
        for (const { item, qty } of itemsOf(r)) {
          expect((s.bag[item] ?? 0) - (lost.bag[item] ?? 0)).toBe(qty * ALCHEMY.size[size].sets);
          expect((s.bag[item] ?? 0) - (won.bag[item] ?? 0)).toBe(qty * ALCHEMY.size[size].sets);
        }
        expect(lost.alchemyXp).toBe(0);
      }
    }
  });

  it("takes one slot, success or failure, through step()", () => {
    const s = atFurnace({}, [HEAL], stocked(recipe(HEAL)));
    const outcomes = new Set<boolean>();
    for (let seed = 1; outcomes.size < 2 && seed < 200; seed++) {
      const r = step({ ...s, rng: seed }, data, { type: "brew", recipe: HEAL, fire: "high", size: "small", choice: null });
      if (!r.ok) throw new Error("refused");
      expect(r.state.slot).toBe(s.slot + ALCHEMY.slots);
      const rolled = r.events.find((e) => e.type === "brew_rolled");
      if (rolled?.type === "brew_rolled") outcomes.add(rolled.success);
    }
    expect(outcomes.size).toBe(2);
  });
});

describe("criterion 5: why a brew cannot be done, each with its own code, the state unchanged", () => {
  const r = recipe(HEAL);
  const a = { type: "brew", recipe: HEAL, fire: "mid", size: "small", choice: null } as const;
  const refused = (s: GameState, act: Action = a) => {
    const res = step(s, data, act);
    expect(res.ok).toBe(false);
    expect(res.state).toBe(s);
    return res.ok ? null : res.reason;
  };

  it("not known, skill too low, ingredients short (what and how many), no furnace", () => {
    expect(refused(atFurnace({}, [], stocked(r)))).toEqual({ code: "recipe_not_learned", recipe: HEAL });
    const body = recipe("pill_body");
    expect(refused(atFurnace({}, ["pill_body"], stocked(body)), { ...a, recipe: "pill_body" })).toEqual({
      code: "alchemy_too_low",
      recipe: "pill_body",
      need: body.minSkill,
      have: 1,
    });
    const [first, second] = itemsOf(r);
    const short = atFurnace({}, [HEAL], { [first?.item ?? ""]: 1 });
    expect(refused(short, { ...a, size: "full" })).toEqual({
      code: "missing_ingredients",
      recipe: HEAL,
      lacking: [
        { item: first?.item, need: (first?.qty ?? 0) * ALCHEMY.size.full.sets, have: 1 },
        { item: second?.item, need: (second?.qty ?? 0) * ALCHEMY.size.full.sets, have: 0 },
      ],
    });
    expect(refused(atFurnace({ location: "market" }, [HEAL], stocked(r)))).toEqual({
      code: "no_furnace",
      places: data.locations.filter((l) => l.furnace).map((l) => l.id),
    });
  });

  it("the house brews from the level that has a furnace", () => {
    const furnaceLevel = data.locations.find((l) => l.levels)?.levels?.find((l) => l.furnace)?.level ?? 0;
    expect(refused(atFurnace({ location: "home" }, [HEAL], stocked(r)))?.code).toBe("no_furnace");
    expect(step(atFurnace({ location: "home", homeLevel: furnaceLevel }, [HEAL], stocked(r)), data, a).ok).toBe(true);
  });

  it("a choice is needed for an anyOf recipe, must be one of it, and a single recipe has no full furnace", () => {
    const f = recipe(FOUNDATION);
    const s = atFurnace({ alchemyXp: xpAt(f.minSkill) }, [FOUNDATION], { mat_beast_core_mid: 9, mat_whitemist_fruit: 1 });
    const fa = { type: "brew", recipe: FOUNDATION, fire: "mid", size: "small", choice: null } as const;
    expect(refused(s, fa)?.code).toBe("choice_needed");
    expect(refused(s, { ...fa, choice: "mat_iron_fang" })?.code).toBe("bad_choice");
    expect(refused(s, { ...fa, size: "full", choice: "mat_whitemist_fruit" })).toEqual({ code: "single_brew", recipe: FOUNDATION });
    expect(refused(s, { ...fa, recipe: "pill_nothing" })).toEqual({ code: "unknown_recipe", recipe: "pill_nothing" });
  });
});

describe("criterion 6: the alchemy skill", () => {
  it("rises at 4, 10, 20, 35 experience, gains the recipe's minSkill per success (twice for a full furnace), nothing on a failure, never above 5", () => {
    expect([0, 3, 4, 9, 10, 19, 20, 34, 35, 999].map(alchemyLevel)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    const r = recipe(HEAL);
    let s = atFurnace({}, [HEAL], { mat_spirit_herb: 99, mat_snake_gall: 99 });
    const levels: StepEvent[] = [];
    for (let i = 0; i < 4; i++) {
      const b = brewOnce(s, { type: "brew", recipe: HEAL, fire: "mid", size: "small", choice: null }, 0);
      s = b.state;
      levels.push(...b.events.filter((e) => e.type === "alchemy_level"));
    }
    expect(s.alchemyXp).toBe(4 * r.minSkill);
    expect(levels).toEqual([{ type: "alchemy_level", level: 2 }]);
    const full = brewOnce(s, { type: "brew", recipe: HEAL, fire: "mid", size: "full", choice: null }, 0);
    expect(full.state.alchemyXp - s.alchemyXp).toBe(r.minSkill * ALCHEMY.size.full.xpMult);
    const fail = brewOnce(s, { type: "brew", recipe: HEAL, fire: "mid", size: "full", choice: null }, 0.999);
    expect(fail.state.alchemyXp).toBe(s.alchemyXp);
    expect(fail.events.some((e) => e.type === "alchemy_xp")).toBe(false);
    const top = brewOnce({ ...s, alchemyXp: 40 }, { type: "brew", recipe: HEAL, fire: "mid", size: "small", choice: null }, 0);
    expect(top.events.find((e) => e.type === "alchemy_xp")).toMatchObject({ level: 5 });
    expect(top.events.some((e) => e.type === "alchemy_level")).toBe(false);
  });
});

describe("criterion 7: foundation pills", () => {
  const f = recipe(FOUNDATION);
  const products = f.choiceProducts ?? {};
  const options = Object.keys(products);

  it("the white mist fruit makes the mid grade, the stone heart the high grade, one pill, the strong fire no extra", () => {
    expect(options.length).toBe(2);
    for (const choice of options) {
      const s = atFurnace({ alchemyXp: xpAt(f.minSkill) }, [FOUNDATION], { mat_beast_core_mid: 3, [choice]: 1 });
      const won = brewOnce(s, { type: "brew", recipe: FOUNDATION, fire: "high", size: "small", choice }, 0);
      const product = products[choice] ?? "";
      expect(won.state.bag[product]).toBe(1);
      expect(won.state.bag[FOUNDATION]).toBeUndefined();
      expect(won.state.bag[choice]).toBeUndefined();
    }
    const grade = (id: string) => {
      const it = data.items.find((i) => i.id === id);
      return it?.kind === "pill" && it.effect.type === "foundation" ? (it.effect.grade ?? "low") : null;
    };
    expect(options.map((c) => grade(products[c] ?? ""))).toEqual(["mid", "high"]);
  });

  it("breaking through with each grade records a different quality, from realms.json", () => {
    const order = realmOrder(data, "foundation");
    const realm = data.realms.find((r) => r.order === order);
    const ready = (bag: Record<string, number>): GameState => ({
      ...start(),
      realm: order - 1,
      cultivatedQi: realm?.qiRequired ?? 0,
      bag: { ...start().bag, ...bag },
    });
    const pills = data.items.filter((i) => i.kind === "pill" && i.effect.type === "foundation").map((i) => i.id);
    const seen: string[] = [];
    for (const pill of pills) {
      for (let seed = 1; seed < 400; seed++) {
        const r = step({ ...ready({ [pill]: 1 }), rng: seed }, data, { type: "breakthrough", pill: null, stat: null });
        if (!r.ok) throw new Error(JSON.stringify(r.reason));
        if (r.state.realm !== order) continue;
        const it = data.items.find((i) => i.id === pill);
        const g = it?.kind === "pill" && it.effect.type === "foundation" ? (it.effect.grade ?? "low") : "low";
        expect(r.state.foundation).toBe(realm?.qualities?.find((q) => q.pillGrade === g)?.id);
        expect(r.state.bag[pill]).toBeUndefined();
        seen.push(r.state.foundation ?? "");
        break;
      }
    }
    expect(new Set(seen).size).toBe(3);
  });

  it("with several grades carried the player chooses; the one chosen is used, the others kept", () => {
    const order = realmOrder(data, "foundation");
    const realm = data.realms.find((r) => r.order === order);
    const [low, mid, high] = data.items.filter((i) => i.kind === "pill" && i.effect.type === "foundation").map((i) => i.id);
    const s: GameState = { ...start(), realm: order - 1, cultivatedQi: realm?.qiRequired ?? 0, bag: { ...start().bag, [low ?? ""]: 1, [high ?? ""]: 1 } };
    const none = step(s, data, { type: "breakthrough", pill: null, stat: null });
    expect(!none.ok && none.reason).toEqual({ code: "foundation_pill_needed", options: [low, high] });
    expect(!step(s, data, { type: "breakthrough", pill: null, stat: null, foundation: mid ?? "" }).ok).toBe(true);
    const view = breakthroughView(s, data);
    expect(view?.foundationChoice).toBe(high);
    expect(view?.foundationPills.map((p) => [p.item, p.have, p.quality])).toEqual(
      [low, mid, high].map((id, i) => [id, id === mid ? 0 : 1, realm?.qualities?.[i]?.id]),
    );
    expect(view?.verdict).toEqual({ ok: true });
    for (let seed = 1; seed < 400; seed++) {
      const r = step({ ...s, rng: seed }, data, { type: "breakthrough", pill: null, stat: null, foundation: low ?? "" });
      if (!r.ok || r.state.realm !== order) continue;
      expect(r.state.bag[low ?? ""]).toBeUndefined();
      expect(r.state.bag[high ?? ""]).toBe(1);
      return;
    }
    expect.fail("never succeeded");
  });
});

describe("learning recipes", () => {
  it("costs the recipe's price at the apothecary, free of time; known, not taught and locked are refused", () => {
    const s = atFurnace({ coins: 100 }, []);
    const price = recipe(HEAL).learn?.coins ?? 0;
    const r = step(s, data, { type: "learn_recipe", recipe: HEAL });
    expect(r.ok && r.state.coins).toBe(100 - price);
    expect(r.ok && r.state.legacy.recipes).toEqual([HEAL]);
    expect(r.ok && r.state.slot).toBe(s.slot);
    expect(r.ok && r.events).toEqual([
      { type: "coins", delta: -price, total: 100 - price },
      { type: "unlocked", kind: "recipe", id: HEAL },
    ]);
    const again = r.ok ? step(r.state, data, { type: "learn_recipe", recipe: HEAL }) : null;
    expect(again && !again.ok && again.reason).toEqual({ code: "recipe_known", recipe: HEAL });
    const locked = step(s, data, { type: "learn_recipe", recipe: FOUNDATION });
    expect(!locked.ok && locked.reason).toEqual({ code: "recipe_locked", recipe: FOUNDATION, unmet: recipe(FOUNDATION).learn?.requires });
    const poor = step({ ...s, coins: 0 }, data, { type: "learn_recipe", recipe: HEAL });
    expect(!poor.ok && poor.reason).toMatchObject({ code: "not_enough_coins" });
    const away = step({ ...s, location: "market" }, data, { type: "learn_recipe", recipe: HEAL });
    expect(!away.ok && away.reason).toEqual({ code: "wrong_location", need: "apothecary" });
  });

  it("the foundation recipe is given free at the apothecary's relationship level 2; one an event gave is already known", () => {
    const f = recipe(FOUNDATION);
    const npc = Object.keys(f.learn?.requires?.relationMin ?? {})[0] ?? "";
    const r = step(atFurnace({ relations: { [npc]: 30 }, met: [npc] }, []), data, { type: "learn_recipe", recipe: FOUNDATION });
    expect(r.ok && r.events).toEqual([{ type: "unlocked", kind: "recipe", id: FOUNDATION }]);
    const view = alchemyView(atFurnace({}, ["pill_antidote"]), data).recipes;
    expect(view.find((x) => x.id === "pill_antidote")?.learnVerdict).toEqual({ ok: false, reason: { code: "recipe_known", recipe: "pill_antidote" } });
  });
});

describe("criterion 3: saves and replays", () => {
  it("the version is 6; a version 5 save starts with no alchemy experience and plays on", () => {
    expect(SAVE_VERSION).toBe(15); // P4-03 added the companion beast; P4-08 the training points; A0 split the save; ON-02 the world (city, sect id); ON-03 the sect token and stigma; ON-08 the stable; ON-07a the relic slot; ON-09 the city the player is in
    const s = run(start(), { type: "travel", to: "village_square" }, { type: "work" });
    const { alchemyXp, ...v5 } = singleStateOf(s);
    void alchemyXp;
    const r = loadGame(JSON.stringify({ game: "wuxia-pwa", version: 5, state: v5 }));
    expect(r.ok && r.fromVersion).toBe(5);
    expect(r.ok && r.state).toEqual(s);
    expect(migrateV5toV6("x")).toBe("x");
    // and a version 1 save still climbs all the way
    const { alchemyXp: _a, met: _b, breakthroughFails: _c, foundation: _d, pillUses: _e, pendingEvent: _f, eventDays: _g, relations: _h, dayStatuses: _i, unlocked: _j, skills: _k, loadout: _l, belt: _m, fights: _n, knowledge: _o, defeatedOn: _p, outing: _q, fight: _r, ...v1 } = singleStateOf(s);
    const old = loadGame(JSON.stringify({ game: "wuxia-pwa", version: 1, state: v1 }));
    expect(old.ok && old.state).toEqual(s);
  });

  it("a log with brews that succeed and fail, learning, crafting, buying and selling replays to the same bytes", () => {
    let s = start(424242);
    const log: Action[] = [
      { type: "tester_add_coins", amount: 2000 },
      { type: "tester_give_item", item: "mat_spirit_herb", qty: 30 },
      { type: "tester_give_item", item: "mat_snake_gall", qty: 30 },
      { type: "tester_give_item", item: "mat_iron_fang", qty: 6 },
      { type: "tester_next_day" },
      { type: "travel", to: "apothecary" },
      { type: "learn_recipe", recipe: HEAL },
    ];
    for (const a of log) s = run(s, a);
    const all: Action[] = [...log];
    const outcomes = new Set<boolean>();
    for (let i = 0; i < 5; i++) {
      const a: Action = { type: "brew", recipe: HEAL, fire: "high", size: "small", choice: null };
      const r = step(s, data, a);
      if (!r.ok) throw new Error(JSON.stringify(r.reason));
      for (const e of r.events) if (e.type === "brew_rolled") outcomes.add(e.success);
      s = r.state;
      all.push(a);
    }
    expect(outcomes).toEqual(new Set([true, false]));
    const rest: Action[] = [
      { type: "sell", item: HEAL, qty: 1 },
      { type: "buy", item: "pill_qi", qty: 1 },
      { type: "travel", to: "market" },
      { type: "craft", item: "w_fang_dagger" },
      { type: "equip", item: "w_fang_dagger" },
      { type: "sell", item: "mat_spirit_herb", qty: 2 },
    ];
    for (const a of rest) s = run(s, a);
    all.push(...rest);
    const again = replay(data, s.origin, all);
    expect(again.ok).toBe(true);
    expect(again.ok && JSON.stringify(again.state)).toBe(JSON.stringify(s));
    const loaded = loadGame(serializeGame(s));
    expect(loaded.ok && JSON.stringify(loaded.state)).toBe(JSON.stringify(s));
  });
});
