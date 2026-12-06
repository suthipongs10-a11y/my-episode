// ON-07a: relics. The table of 28, what an awakened form changes (one case per
// kind of modifier, the same skill with and without the relic), binding on the
// first awakening and the market refusing a bound relic (on the server, over
// SQLite behind the D1 shape), the sect's relics, the hidden sect's secrecy,
// the duel's shadow, the equip action and the save migration.
import { describe, expect, it } from "vitest";
import {
  awakenSkill,
  beginFight,
  combatStats,
  duelFoe,
  type GameState,
  newGame,
  newSectState,
  RUN_SAVE_VERSION,
  serializeRun,
  shadowOf,
  shownEquipment,
  skillNow,
  step,
  takeOffer,
} from "../src/engine";
import { migrateRunV13toV14 } from "../src/engine/save";
import { findPlayerSkill } from "../src/engine/combat/numbers";
import type { GameData, PlayerSkill, Relic, RelicModifierKind } from "../src/schema";
import type { StepEvent } from "../src/engine";
import { RELIC_MODIFIER_KINDS, validateData } from "../src/schema";
import { type Deps, handle } from "../server/api";
import { serverGameData } from "../server/data";
import { type D1Database, d1Store } from "../server/store";
import { gameData } from "../src/data";
import { readDataFiles } from "../scripts/sim/data";
import { RELIC_MEASURE, RELIC_PAIRS, relicTotals, simulateRelics } from "../scripts/sim/relics";
import { readFileSync } from "node:fs";

const data: GameData = serverGameData;

/** The ids the ON-07 work order lists (they are the art file names of art pack 21). */
const SECT_KEYS = [
  "jade_cloud", "clear_stream", "black_flame", "iron_peak", "silent_snow", "tiger_banner", "amber_sun", "wind_bell",
  "sand_shadow", "lotus_mist", "hundred_fang", "thousand_serpent", "azure_sword", "gilded_gate", "star_wheel",
];
const FREE_IDS = [
  "relic_dragon_sleep_saber", "relic_underworld_dagger", "relic_black_dragon_mail", "relic_storm_fang_spear",
  "relic_sacred_stone_staff", "relic_moon_shadow_bow", "relic_forge_fire_gauntlet", "relic_hundred_life_needle",
  "relic_turtle_king_hide", "relic_calm_mind_beads", "relic_nameless_mask", "relic_cloud_step_boots", "relic_qi_swallow_ring",
];
const EXPECTED_IDS = [...SECT_KEYS.map((k) => `relic_sect_${k}`), ...FREE_IDS];

const relic = (id: string): Relic => {
  const r = data.relics.find((x) => x.id === id);
  if (!r) throw new Error(`no relic ${id}`);
  return r;
};
const skill = (id: string): PlayerSkill => {
  const s = findPlayerSkill(data, id);
  if (!s) throw new Error(`no skill ${id}`);
  return s;
};

// ---------------------------------------------------------------------------
// The table

describe("the table of relics", () => {
  it("holds exactly the 28 relics of the ON-07 list, by id", () => {
    expect(data.relics).toHaveLength(28);
    expect(data.relics.map((r) => r.id).sort()).toEqual([...EXPECTED_IDS].sort());
    expect(gameData.relics).toEqual(data.relics);
  });

  it("has the ON-07 tiers: 15 of the sects (9 high, 6 legend), 13 of none (12 mid, 1 high)", () => {
    const count = (f: (r: Relic) => boolean) => data.relics.filter(f).length;
    expect(count((r) => r.sect !== undefined && r.tier === "high")).toBe(9);
    expect(count((r) => r.sect !== undefined && r.tier === "legend")).toBe(6);
    expect(count((r) => r.sect === undefined && r.tier === "mid")).toBe(12);
    expect(count((r) => r.sect === undefined && r.tier === "high")).toBe(1);
    for (const k of SECT_KEYS) expect(relic(`relic_sect_${k}`).sect).toBe(`f_${k}`);
  });

  it("every relic awakens at least one skill that exists, a player's", () => {
    for (const r of data.relics) {
      expect(r.awakens.length, r.id).toBeGreaterThan(0);
      for (const a of r.awakens) expect(findPlayerSkill(data, a.skill), `${r.id} ${a.skill}`).toBeDefined();
    }
  });

  it("the validator refuses a skill that does not exist, a form above its tier's cap, and a relic in items.json", () => {
    const files = readDataFiles();
    const relics = JSON.parse(files["relics.json"]!) as Relic[];
    const broken = structuredClone(relics);
    broken[0]!.awakens[0]!.skill = "s_no_such_skill";
    const mid = broken.findIndex((r) => r.tier === "mid" && r.awakens[0]!.form.mods.some((m) => m.kind === "power"));
    const pw = broken[mid]!.awakens[0]!.form.mods.find((m) => m.kind === "power")!;
    if (pw.kind === "power") pw.value = 0.9;
    const items = JSON.parse(files["items.json"]!) as unknown[];
    const report = validateData({ ...files, "relics.json": JSON.stringify(broken), "items.json": JSON.stringify([...items, relics[1]]) });
    const msgs = report.problems.map((p) => `${p.file} ${p.message}`);
    expect(msgs.some((m) => m.includes("s_no_such_skill"))).toBe(true);
    expect(msgs.some((m) => m.includes("above the mid cap"))).toBe(true);
    expect(msgs.some((m) => m.includes("relics belong in relics.json"))).toBe(true);
  });

  it("covers every kind of modifier somewhere in the data", () => {
    const used = new Set(data.relics.flatMap((r) => r.awakens.flatMap((a) => a.form.mods.map((m) => m.kind))));
    expect([...used].sort()).toEqual([...RELIC_MODIFIER_KINDS].sort());
  });
});

// ---------------------------------------------------------------------------
// Fights

const STATS = { body: 8, qi: 8, mind: 8, wit: 8, luck: 8 };

/** A run at realm 6 in the forest, knowing `skills` (slotted), wearing `wear` when given, a disciple of `sect` when given. */
function fighter(skills: string[], wear: string | null, sect: string | null = null): GameState {
  const s = newGame(data, { seed: 5, protagonist: "p_male" });
  s.realm = 6;
  s.stats = { ...STATS };
  s.skills = [...new Set(["s_basic_strike", ...skills])];
  s.loadout = [0, 1, 2, 3].map((i) => skills[i] ?? null);
  if (sect !== null) s.sect = { ...newSectState(), id: sect, rank: "inner" };
  if (wear !== null) {
    s.bag = { ...s.bag, [wear]: 1 };
    s.equipment = { ...s.equipment, relic: wear };
  }
  const max = combatStats(s, data);
  s.hp = max.maxHp;
  s.castingQi = max.maxCastingQi;
  return s;
}

/** The run in a fight against `foe` (a slow, sturdy opponent), after one use of `skillId`. */
function useOnce(s: GameState, skillId: string, foe = "m10_centipede_blackarmor", seed = 7): { state: GameState; events: StepEvent[] } {
  const st = beginAgainst(s, foe, seed);
  const r = step(st, data, { type: "fight", command: { kind: "skill", skill: skillId } });
  if (!r.ok) throw new Error(JSON.stringify(r.reason));
  return { state: r.state, events: r.events };
}

/** A fight begun as the arena begins one: the engine's own beginFight, against `foe`. */
function beginAgainst(s: GameState, foe: string, seed: number): GameState {
  const b = beginFight({ ...s, rng: seed }, data, { opponents: [foe], kind: "scripted", depth: null, roundLimit: 30, onLoss: "stay" });
  if (!b.ok) throw new Error(JSON.stringify(b.reason));
  return b.state;
}

const playerHits = (ev: StepEvent[]) => ev.filter((e): e is Extract<StepEvent, { type: "fight_hit" }> => e.type === "fight_hit" && e.by === "player");

describe("an awakened form: the same skill, with and without the relic", () => {
  const kinds: Record<RelicModifierKind, true> = { power: true, status: true, retarget: true, cost: true, tempo: true, opening: true };
  it("has a case below for every kind of modifier", () => {
    expect(Object.keys(kinds).sort()).toEqual([...RELIC_MODIFIER_KINDS].sort());
  });

  it("power: hits harder (dragon-sleep saber on s_iron_palm)", () => {
    const without = useOnce(fighter(["s_iron_palm"], null), "s_iron_palm");
    const withIt = useOnce(fighter(["s_iron_palm"], "relic_dragon_sleep_saber"), "s_iron_palm");
    const a = playerHits(without.events)[0]!;
    const b = playerHits(withIt.events)[0]!;
    expect(a.crit).toBe(b.crit);
    expect(b.damage).toBeGreaterThan(a.damage);
    expect(withIt.events.some((e) => e.type === "relic_awakened")).toBe(true);
    expect(without.events.some((e) => e.type === "relic_awakened")).toBe(false);
  });

  it("status: adds a status (a relic whose status always lands)", () => {
    const saber = relic("relic_dragon_sleep_saber");
    const sure: Relic = { ...saber, awakens: [{ skill: "s_iron_palm", form: { mods: [{ kind: "status", target: "enemy", status: "blind", turns: 1 }] } }] };
    const d: GameData = { ...data, relics: data.relics.map((r) => (r.id === saber.id ? sure : r)) };
    const go = (s: GameState) => {
      const b = beginFight({ ...s, rng: 7 }, d, { opponents: ["m10_centipede_blackarmor"], kind: "scripted", depth: null, roundLimit: 30, onLoss: "stay" });
      if (!b.ok) throw new Error("no fight");
      const r = step(b.state, d, { type: "fight", command: { kind: "skill", skill: "s_iron_palm" } });
      if (!r.ok) throw new Error("refused");
      return r;
    };
    const landed = (r: ReturnType<typeof go>) => r.events.some((e) => e.type === "fight_status" && e.status === "blind" && e.target === "foe");
    // a seed where the blow lands
    expect(landed(go(fighter(["s_iron_palm"], null)))).toBe(false);
    expect(landed(go(fighter(["s_iron_palm"], saber.id)))).toBe(true);
  });

  it("retarget: the black flame's own weakening falls on the foe instead", () => {
    const id = "s_sect_black_flame_attack";
    const hasSelfDrop = (s: GameState) => (s.fight?.player.mods ?? []).some((m) => m.stat === "def" && m.value < 0);
    const foeDrop = (s: GameState) => (s.fight?.foe.mods ?? []).some((m) => m.stat === "def" && m.value < 0);
    const without = useOnce(fighter([id], null, "f_black_flame"), id).state;
    const withIt = useOnce(fighter([id], "relic_sect_black_flame", "f_black_flame"), id).state;
    expect(hasSelfDrop(without)).toBe(true);
    expect(foeDrop(without)).toBe(false);
    expect(hasSelfDrop(withIt)).toBe(false);
    expect(foeDrop(withIt)).toBe(true);
  });

  it("cost: spends less casting qi (sacred stone club on s_rock_fall)", () => {
    const a = fighter(["s_rock_fall"], null);
    const b = fighter(["s_rock_fall"], "relic_sacred_stone_staff");
    const spentA = a.castingQi - useOnce(a, "s_rock_fall").state.castingQi;
    const spentB = b.castingQi - useOnce(b, "s_rock_fall").state.castingQi;
    expect(spentA).toBe(skill("s_rock_fall").qiCost);
    expect(spentB).toBeLessThan(spentA);
    expect(skillNow(b, data, skill("s_rock_fall")).skill.qiCost).toBe(spentB);
  });

  it("tempo: its weakening lasts a turn longer, and a tempo may give an interrupt", () => {
    const turnsOn = (s: GameState) => s.fight?.foe.mods.find((m) => m.stat === "def")?.turns;
    const a = useOnce(fighter(["s_iron_palm"], null), "s_iron_palm").state;
    const b = useOnce(fighter(["s_iron_palm"], "relic_dragon_sleep_saber"), "s_iron_palm").state;
    expect(turnsOn(a)).toBeDefined();
    expect(turnsOn(b)).toBe((turnsOn(a) ?? 0) + 1);
    const azure = skill("s_sect_azure_sword_attack");
    expect(azure.interrupt).toBe(false);
    expect(awakenSkill(azure, relic("relic_sect_azure_sword").awakens[0]!.form, data.world.empire.relic).interrupt).toBe(true);
  });

  it("opening: the first awakened use of a fight hits harder than the next, once", () => {
    const id = "s_sect_jade_cloud_attack";
    const s = beginAgainst(fighter([id], "relic_sect_jade_cloud", "f_jade_cloud"), "m10_centipede_blackarmor", 7);
    const first = step(s, data, { type: "fight", command: { kind: "skill", skill: id } });
    if (!first.ok) throw new Error("refused");
    const ev1 = first.events.find((e) => e.type === "relic_awakened");
    expect(ev1).toMatchObject({ opening: true, bound: true });
    expect(first.state.fight?.relicOpened).toBe(true);
    const second = step(first.state, data, { type: "fight", command: { kind: "skill", skill: id } });
    if (!second.ok) throw new Error("refused");
    expect(second.events.find((e) => e.type === "relic_awakened")).toMatchObject({ opening: false, bound: false });
    const form = relic("relic_sect_jade_cloud").awakens[0]!.form;
    const plainMult = skill(id).mult!;
    expect(awakenSkill(skill(id), form, data.world.empire.relic, true).mult!).toBeGreaterThan(awakenSkill(skill(id), form, data.world.empire.relic).mult!);
    expect(awakenSkill(skill(id), form, data.world.empire.relic).mult!).toBeGreaterThan(plainMult);
  });

  it("a relic that awakens nothing the run uses changes nothing", () => {
    const a = useOnce(fighter(["s_flame_fist"], null), "s_flame_fist");
    const b = useOnce(fighter(["s_flame_fist"], "relic_dragon_sleep_saber"), "s_flame_fist");
    expect(playerHits(b.events)).toEqual(playerHits(a.events));
    expect(b.state.relicsBound).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The sect's relics

describe("a sect's relic awakens only for that sect's disciples", () => {
  const id = "s_sect_iron_peak_attack";
  const R = "relic_sect_iron_peak";
  it("an outsider wearing it, or a disciple who left, has the plain skill", () => {
    const disciple = fighter([id], R, "f_iron_peak");
    const outsider = fighter([id], R, "f_jade_cloud");
    const none = fighter([id], R, null);
    const left = { ...disciple, sect: { ...disciple.sect, rank: "none" as const } };
    expect(skillNow(disciple, data, skill(id)).relic?.id).toBe(R);
    for (const s of [outsider, none, left]) {
      expect(skillNow(s, data, skill(id)).relic).toBeNull();
      expect(skillNow(s, data, skill(id)).skill).toEqual(skill(id));
    }
    const a = useOnce(disciple, id);
    const b = useOnce(outsider, id);
    expect(a.events.some((e) => e.type === "relic_awakened")).toBe(true);
    expect(b.events.some((e) => e.type === "relic_awakened")).toBe(false);
    expect(b.state.relicsBound).toEqual([]);
  });

  it("a relic of no sect awakens for anyone, a disciple or not", () => {
    expect(skillNow(fighter(["s_iron_palm"], "relic_dragon_sleep_saber"), data, skill("s_iron_palm")).relic).not.toBeNull();
    expect(skillNow(fighter(["s_iron_palm"], "relic_dragon_sleep_saber", "f_jade_cloud"), data, skill("s_iron_palm")).relic).not.toBeNull();
  });

  it("the hidden sect's disciples show no relic to other players", () => {
    const hidden = data.world.sects.find((s) => s.standing === "hidden")!;
    const s = fighter([], "relic_sect_star_wheel", hidden.id);
    const shadow = shadowOf(s, data, "เงา");
    expect(shadow.equipment.relic).toBe("relic_sect_star_wheel");
    expect(shownEquipment(shadow, data).relic).toBeNull();
    const open = shadowOf(fighter([], "relic_dragon_sleep_saber", "f_jade_cloud"), data, "เงา");
    expect(shownEquipment(open, data).relic).toBe("relic_dragon_sleep_saber");
  });

  it("a shadow's relic awakens its skills in a duel, its opening once and first", () => {
    const id = "s_sect_jade_cloud_attack";
    const plain = duelFoe(shadowOf(fighter([id], null, "f_jade_cloud"), data, "ก"), data, "char/p_male.webp");
    const awake = duelFoe(shadowOf(fighter([id], "relic_sect_jade_cloud", "f_jade_cloud"), data, "ก"), data, "char/p_male.webp");
    const mult = (f: typeof plain, sid: string) => f.skills.find((s) => s.id === sid)?.mult ?? null;
    expect(mult(awake, `shadow_${id}`)!).toBeGreaterThan(mult(plain, `shadow_${id}`)!);
    const opening = awake.skills.find((s) => s.id === `shadow_open_${id}`);
    expect(opening).toMatchObject({ use: { oncePerFight: true }, priority: true });
    expect(opening!.mult!).toBeGreaterThan(mult(awake, `shadow_${id}`)!);
    expect(plain.skills.some((s) => s.id.startsWith("shadow_open_"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Wearing, binding, saving

describe("wearing a relic, binding it, saving it", () => {
  it("is worn in its own slot with the equip action, and taken off", () => {
    const s = { ...newGame(data, { seed: 1, protagonist: "p_male" }), bag: { a_cloth_robe: 1, relic_nameless_mask: 1 } };
    const on = step(s, data, { type: "equip", item: "relic_nameless_mask" });
    expect(on.ok && on.state.equipment.relic).toBe("relic_nameless_mask");
    if (!on.ok) return;
    expect(on.state.equipment.armor).toBe("a_cloth_robe");
    const off = step(on.state, data, { type: "unequip", slot: "relic" });
    expect(off.ok && off.state.equipment.relic).toBe(null);
  });

  it("binds on the first awakening, and a bound relic cannot be offered", () => {
    const s = fighter(["s_iron_palm"], "relic_dragon_sleep_saber");
    expect(s.relicsBound).toEqual([]);
    const after = useOnce(s, "s_iron_palm").state;
    expect(after.relicsBound).toEqual(["relic_dragon_sleep_saber"]);
    const atMarket = { ...after, fight: null, location: "market", equipment: { ...after.equipment, relic: null }, coins: 100 };
    const t = takeOffer(atMarket, data, { kind: "item", item: "relic_dragon_sleep_saber", qty: 1 }, 0);
    expect(t.ok === false && t.reason.code).toBe("relic_bound");
    const fresh = { ...atMarket, relicsBound: [] };
    expect(takeOffer(fresh, data, { kind: "item", item: "relic_dragon_sleep_saber", qty: 1 }, 0).ok).toBe(true);
  });

  it("a version 13 run gets an empty relic slot and no bound relic", () => {
    const s = newGame(data, { seed: 3, protagonist: "p_male" });
    const { relicsBound: _b, ...rest } = s;
    const { relic: _r, ...equipment } = s.equipment;
    const v13 = { ...rest, equipment };
    expect(migrateRunV13toV14(v13)).toEqual({ ...v13, equipment: { ...equipment, relic: null }, relicsBound: [] });
    expect(RUN_SAVE_VERSION).toBe(15); // ON-09 the city the player is in
  });
});

// ---------------------------------------------------------------------------
// The server refuses a bound relic: market and auction house

interface SqliteDb {
  exec(sql: string): void;
  prepare(sql: string): { run(...v: unknown[]): { changes: number | bigint }; get(...v: unknown[]): unknown; all(...v: unknown[]): unknown[] };
}

async function sqlite(): Promise<SqliteDb | null> {
  try {
    const mod = (await import("node:sqlite")) as unknown as { DatabaseSync: new (p: string) => SqliteDb };
    return new mod.DatabaseSync(":memory:");
  } catch {
    return null;
  }
}

function d1Of(db: SqliteDb): D1Database {
  type Stmt = { sql: string; values: unknown[] };
  const statement = (sql: string, values: unknown[] = []) => ({
    sql,
    values,
    bind: (...v: unknown[]) => statement(sql, v),
    first: async <T,>() => (db.prepare(sql).get(...values) ?? null) as T | null,
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...values).changes) } }),
    all: async <T,>() => ({ results: db.prepare(sql).all(...values) as T[] }),
  });
  return {
    prepare: (sql) => statement(sql),
    batch: async (statements) => {
      db.exec("BEGIN");
      try {
        const out = (statements as unknown as Stmt[]).map((s) => ({ meta: { changes: Number(db.prepare(s.sql).run(...s.values).changes) } }));
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  } as D1Database;
}

describe("the server refuses a bound relic (relic_bound)", () => {
  it("on the market and at the auction house; an unbound one may be listed", async () => {
    const db = await sqlite();
    if (!db) return;
    const store = d1Store(d1Of(db));
    await store.ensureSchema(true);
    let c = 3;
    const deps: Deps = {
      store,
      data,
      now: () => 1_700_000_000_000,
      randomBytes: (n) => Uint8Array.from({ length: n }, () => (c = (Math.imul(c, 1103515245) + 12345) >>> 0) >>> 24),
    };
    const call = async (route: string, path: string, body?: unknown, token?: string) => {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (token) headers.authorization = `Bearer ${token}`;
      const res = await handle(route as never, new Request(`https://example.test${path}`, { method: "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
      return { status: res.status, body: JSON.parse(await res.text()) as Record<string, any> };
    };
    const session = await call("session", "/api/session");
    const token = session.body.token as string;
    const accountId = session.body.accountId as string;
    expect((await call("run_new", "/api/run/new", { protagonist: "p_male", name: "ผู้ถือ" }, token)).status).toBe(201);

    const BOUND = "relic_dragon_sleep_saber";
    const FREE = "relic_nameless_mask";
    const s = newGame(data, { seed: 21, protagonist: "p_male" });
    const state: GameState = { ...s, location: "market", coins: 50_000, bag: { ...s.bag, [BOUND]: 1, [FREE]: 1 }, relicsBound: [BOUND] };
    const loaded = await store.loadGame(accountId);
    const ok = await store.saveStep(accountId, {
      run: { version: RUN_SAVE_VERSION, stateJson: serializeRun(state) },
      legacy: loaded.legacy!,
      expectedRev: loaded.run!.rev,
      rev: loaded.run!.rev + 1,
      now: 0,
      member: { city: state.city, sect: null },
    });
    expect(ok).toBe(true);

    const ref = data.world.empire.market.refPrices[BOUND]!;
    const listed = await call("market", "/api/market/list", { offer: { kind: "item", item: BOUND, qty: 1 }, unitPrice: ref }, token);
    expect(listed.body.code).toBe("relic_bound");
    const deposited = await call("market", "/api/auction/deposit", { offer: { kind: "item", item: BOUND, qty: 1 }, opening: ref * 2 }, token);
    expect(deposited.body.code).toBe("relic_bound");
    expect(data.world.empire.market.refusals.relic_bound).toBeTruthy();
    // the relic is still in the run
    const after = await store.loadGame(accountId);
    expect((JSON.parse(after.run!.stateJson).state as GameState).bag[BOUND]).toBe(1);
    // an unbound relic trades like any other item
    const free = await call("market", "/api/market/list", { offer: { kind: "item", item: FREE, qty: 1 }, unitPrice: data.world.empire.market.refPrices[FREE]! }, token);
    expect(free.status).toBe(201);
  });
});

// ---------------------------------------------------------------------------
// Criterion 4, as the owner ruled on 2026-12-06: measured by the symmetric
// method (the same AI in both seats), at least 2,000 duels a pair. The full
// run is `npm run sim`; its report is checked here, and a short run checks
// that the report's method still runs and still matches the data.

describe("ON-07a criterion 4: a legend relic does not carry its holder past a whole stage", () => {
  const report = JSON.parse(readFileSync(new URL("../docs/balance/sim_relic.json", import.meta.url), "utf8")) as {
    runs: number;
    bar: number;
    measure: string;
    totals: { relic: string; method: string; low: number; worn: boolean; runs: number; share: number; cost?: number | null; verdict?: string }[];
  };
  const legends = data.relics.filter((r) => r.tier === "legend").map((r) => r.id).sort();
  const sym = report.totals.filter((t) => t.method === "mirror");

  it("the report measures every legend relic and pair symmetrically, with at least 2,000 duels a pair", () => {
    expect(RELIC_MEASURE).toBe("mirror");
    expect(report.measure).toBe(RELIC_MEASURE);
    expect(report.bar).toBe(0.6);
    for (const worn of [true, false]) {
      const rows = sym.filter((t) => t.worn === worn);
      expect([...new Set(rows.map((t) => t.relic))].sort()).toEqual(legends);
      expect(rows).toHaveLength(legends.length * RELIC_PAIRS.length);
      for (const t of rows) expect(t.runs).toBeGreaterThanOrEqual(2000);
    }
  });

  it("the higher side, with no relic, wins at least 60% against every legend relic (pairs whose baseline reaches the bar)", () => {
    for (const t of sym.filter((x) => x.worn)) {
      const base = sym.find((x) => !x.worn && x.relic === t.relic && x.low === t.low);
      expect(base, `${t.relic} ${t.low}`).toBeDefined();
      if (base!.share < 0.6) {
        expect(t.verdict, `${t.relic} ${t.low}`).toBe("baseline");
        continue;
      }
      expect(t.share, `${t.relic} ${t.low}`).toBeGreaterThanOrEqual(0.6);
      expect(t.verdict).toBe("pass");
    }
  });

  it("every legend relic still matters: it costs the higher side more than 5 points in at least one pair", () => {
    for (const id of legends) {
      const costs = sym.filter((t) => t.worn && t.relic === id).map((t) => t.cost ?? 0);
      expect(Math.max(...costs), id).toBeGreaterThan(0.05);
    }
  });

  it("the report was made from the current data: a short symmetric run lands near it", () => {
    const short = relicTotals(simulateRelics(data, 60, ["mirror"]));
    expect(short).toHaveLength(sym.length);
    for (const t of short) {
      const full = sym.find((x) => x.relic === t.relic && x.low === t.low && x.worn === t.worn);
      expect(full, `${t.relic} ${t.low} ${t.worn}`).toBeDefined();
      expect(Math.abs(t.share - full!.share), `${t.relic} ${t.low} ${t.worn}`).toBeLessThan(0.15);
    }
  }, 120_000);
});
