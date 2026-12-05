// ON-03 sections 1 and 5 on the server: a client may leave or betray its sect
// through /api/act, and can neither forge a stigma nor give itself a token.
// On the memory store and on a real SQLite through the D1-shaped adapter.
import { describe, expect, it } from "vitest";
import { combatStats, type GameState, newGame, RUN_SAVE_VERSION, runFight, serializeRun, step } from "../src/engine";
import { CLIENT_ACTIONS, type Deps, handle, type Route } from "../server/api";
import { serverGameData } from "../server/data";
import { type D1Database, type D1PreparedStatement, d1Store, memoryStore, type Store } from "../server/store";

const data = serverGameData;
const world = data.world;
const law = world.empire.law;
const yard = data.locations.find((l) => l.sect !== undefined)!;
const OUTER = world.sects.filter((s) => s.standing === "outer");
const NINE = world.sects.filter((s) => s.standing === "nine");

function counterBytes(start: number): Deps["randomBytes"] {
  let c = start >>> 0;
  return (n) => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      c = (Math.imul(c, 1103515245) + 12345) >>> 0;
      out[i] = c >>> 24;
    }
    return out;
  };
}

const PATHS: Partial<Record<Route, string>> = { health: "/api/health", session: "/api/session", run_new: "/api/run/new", act: "/api/act", not_found: "/api/x" };

async function call(deps: Deps, route: Route, opts: { body?: unknown; token?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const res = await handle(
    route,
    new Request(`https://example.test${PATHS[route]}`, {
      method: route === "health" ? "GET" : "POST",
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }),
    deps,
  );
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

/** A disciple of `sect` who passed its exam (the engine gave the token), with points and both sect skills. */
function disciple(sect: string): GameState {
  const p = world.sects.find((s) => s.id === sect)!;
  for (let seed = 11; seed < 40; seed++) {
    const s = newGame(data, { seed, protagonist: "p_male", city: p.city });
    Object.assign(s, {
      day: 3,
      location: yard.id,
      realm: 7,
      cultivatedQi: yard.sect!.exam.qi.cultivatedQi,
      coins: 500,
      stats: { body: 9, qi: 9, mind: 9, wit: 9, luck: 9 },
      skills: ["s_basic_strike", "s_iron_palm", "s_flame_fist", "s_qi_needle"],
      loadout: ["s_iron_palm", "s_flame_fist", "s_qi_needle", null],
    });
    const max = combatStats(s, data);
    const started = step({ ...s, hp: max.maxHp, castingQi: max.maxCastingQi }, data, { type: "sect_exam", sect });
    if (!started.ok) continue;
    const done = runFight(started.state, data, undefined, 400).state;
    if (done.sect.rank === "none") continue;
    return {
      ...done,
      location: yard.id,
      contribution: 80,
      pendingEvent: null,
      sect: { ...done.sect, earned: 80 },
      skills: [...done.skills, p.signature.attack, p.signature.guard],
      loadout: [p.signature.attack, p.signature.guard, null, null],
    };
  }
  throw new Error(`no seed passes ${sect}`);
}

/** A new account whose stored life is `state`; its token and rev. */
async function accountWith(deps: Deps & { store: Store }, state: GameState): Promise<{ token: string; rev: number; accountId: string }> {
  const s = await call(deps, "session");
  const token = s.body.token as string;
  const accountId = s.body.accountId as string;
  const made = await call(deps, "run_new", { token, body: { protagonist: "p_male", name: "ศิษย์" } });
  expect(made.status).toBe(201);
  const loaded = await deps.store.loadGame(accountId);
  const rev = (loaded.run?.rev ?? 0) + 1;
  const ok = await deps.store.saveStep(accountId, {
    run: { version: RUN_SAVE_VERSION, stateJson: serializeRun(state) },
    legacy: loaded.legacy!,
    expectedRev: loaded.run!.rev,
    rev,
    now: 0,
    member: { city: state.city, sect: state.sect.id },
  });
  expect(ok).toBe(true);
  return { token, rev, accountId };
}

const act = (deps: Deps, token: string, rev: number, action: unknown) => call(deps, "act", { token, body: { rev, action } });

function suite(name: string, makeStore: () => Promise<Store | null>) {
  describe(name, () => {
    const deps = async (): Promise<(Deps & { store: Store }) | null> => {
      const store = await makeStore();
      return store ? { store, data, now: () => 1_700_000_000_000, randomBytes: counterBytes(7) } : null;
    };

    it("both departures are client actions", () => {
      expect(CLIENT_ACTIONS.sect_leave).toBe(true);
      expect(CLIENT_ACTIONS.sect_betray).toBe(true);
    });

    it("a client leaves its sect openly: rank, points and token gone, the world row loses the sect, no stigma", async () => {
      const d = await deps();
      if (!d) return;
      const p = OUTER[0]!;
      const acc = await accountWith(d, disciple(p.id));
      const r = await act(d, acc.token, acc.rev, { type: "sect_leave" });
      expect(r.body.ok, JSON.stringify(r.body)).toBe(true);
      const st = r.body.state;
      expect(st.sect).toMatchObject({ rank: "none", id: null, sealed: [p.signature.attack, p.signature.guard], rejoinDay: st.day + law.leave.waitDays });
      expect(st.equipment.sectToken).toBeNull();
      expect(st.contribution).toBe(0);
      expect(st.stigma).toBe(0);
      expect((await d.store.loadGame(acc.accountId)).member?.sect ?? null).toBeNull();
    });

    it("a client betrays: the stigma is the law's, whatever the request carries; the nine then refuse it", async () => {
      const d = await deps();
      if (!d) return;
      const p = OUTER[0]!;
      const before = disciple(p.id);
      const acc = await accountWith(d, before);
      const r = await act(d, acc.token, acc.rev, { type: "sect_betray", stigma: -99, fame: 1000, sectToken: "token_x" });
      expect(r.body.ok, JSON.stringify(r.body)).toBe(true);
      expect(r.body.state.stigma).toBe(law.betray.stigma);
      expect(r.body.state.fame).toBe(before.fame - law.betray.fame);
      expect(r.body.state.equipment.sectToken).toBeNull();
      const nine = NINE.find((n) => n.city === p.city) ?? NINE[0]!;
      const exam = await act(d, acc.token, r.body.rev, { type: "sect_exam", sect: nine.id });
      if (nine.city === p.city) expect(exam.body).toMatchObject({ ok: false, code: "refused", reason: { code: "stigma_refused", sect: nine.id } });
      // the stored run holds exactly what the step made
      const stored = await d.store.loadGame(acc.accountId);
      expect(JSON.parse(stored.run!.stateJson).state.stigma).toBe(law.betray.stigma);
    });

    it("no client request gives a token or clears a stigma: not by equip, exchange, buy, nor a made-up action", async () => {
      const d = await deps();
      if (!d) return;
      const p = OUTER[0]!;
      const traitor = step(disciple(p.id), data, { type: "sect_betray" });
      if (!traitor.ok) throw new Error("betray refused");
      const acc = await accountWith(d, { ...traitor.state, bag: { ...traitor.state.bag } });
      const token = p.signature.token;
      let rev = acc.rev;
      for (const action of [
        { type: "equip", item: token },
        { type: "sect_exchange", offer: token },
        { type: "buy", item: token, qty: 1 },
      ]) {
        const r = await act(d, acc.token, rev, action);
        expect(r.body.ok, JSON.stringify(action)).toBe(false);
        rev = r.body.rev ?? rev;
      }
      for (const action of [{ type: "unequip", slot: "sectToken" }, { type: "set_stigma", value: 0 }, { type: "tester_give_item", item: token, qty: 1 }]) {
        const r = await act(d, acc.token, rev, action);
        expect([400, 403], JSON.stringify(action)).toContain(r.status);
      }
      const stored = JSON.parse((await d.store.loadGame(acc.accountId)).run!.stateJson).state;
      expect(stored.stigma).toBe(law.betray.stigma);
      expect(stored.equipment.sectToken).toBeNull();
      expect(stored.bag[token]).toBeUndefined();
    });

    it("leaving is refused away from the yard and for someone in no sect", async () => {
      const d = await deps();
      if (!d) return;
      const acc = await accountWith(d, { ...disciple(OUTER[0]!.id), location: "home" });
      const r = await act(d, acc.token, acc.rev, { type: "sect_leave" });
      expect(r.body).toMatchObject({ ok: false, code: "refused", reason: { code: "wrong_location" } });
    });
  });
}

// ---------------------------------------------------------------------------
// A real SQLite behind the D1 shape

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
  const statement = (sql: string, values: unknown[] = []): D1PreparedStatement => ({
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
        const out = [];
        for (const s of statements) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

suite("ON-03 on the memory store", async () => memoryStore());
suite("ON-03 on SQLite (D1)", async () => {
  const db = await sqlite();
  if (!db) return null;
  const store = d1Store(d1Of(db));
  await store.ensureSchema(true);
  return store;
});
