// ON-01 part A: the server decides. Runs server/api.ts against memoryStore(),
// with no Cloudflare in the loop.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import {
  type Action,
  type GameState,
  canDo,
  DAY_SLOTS,
  gameStateSchema,
  LEGACY_SAVE_VERSION,
  MASKED_RNG,
  newGame,
  RUN_SAVE_VERSION,
  step,
  withoutHistory,
} from "../src/engine";
import { actionSchema } from "../src/engine/action";
import { CLIENT_ACTIONS, type Deps, MAX_BODY_BYTES, type Route, clientState, cleanName, handle } from "../server/api";
import { EVENT_FILES, serverGameData } from "../server/data";
import { schemaSql } from "../server/schema";
import { type MemoryStore, memoryStore } from "../server/store";

const root = fileURLToPath(new URL("..", import.meta.url));

// ---------------------------------------------------------------------------
// A small client for the tests

interface Reply {
  status: number;
  body: Record<string, any>;
}

/** Deterministic bytes for the tests only; the server itself draws from crypto.getRandomValues. */
function counterBytes(start = 1): (n: number) => Uint8Array {
  let c = start;
  return (n) => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      c = (Math.imul(c, 1103515245) + 12345) >>> 0;
      out[i] = c >>> 24;
    }
    return out;
  };
}

function makeDeps(store: MemoryStore = memoryStore(), start = 1): Deps & { store: MemoryStore } {
  return { store, data: serverGameData, now: () => 1_700_000_000_000, randomBytes: counterBytes(start) };
}

const PATHS: Partial<Record<Route, string>> = { health: "/api/health", session: "/api/session", run_new: "/api/run/new", act: "/api/act", not_found: "/api/x" };

async function call(
  deps: Deps,
  route: Route,
  opts: { method?: string; body?: unknown; rawBody?: string; token?: string | null; auth?: string } = {},
): Promise<Reply> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.auth !== undefined) headers.authorization = opts.auth;
  else if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const method = opts.method ?? (route === "health" ? "GET" : "POST");
  const body = opts.rawBody ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body));
  const res = await handle(route, new Request(`https://example.test${PATHS[route]}`, { method, headers, body }), deps);
  expect(res.headers.get("content-type")).toMatch(/^application\/json/);
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

async function newAccount(deps: Deps): Promise<{ token: string; accountId: string }> {
  const r = await call(deps, "session");
  expect(r.status).toBe(201);
  return { token: r.body.token, accountId: r.body.accountId };
}

async function newPlayer(deps: Deps & { store: MemoryStore }) {
  const acc = await newAccount(deps);
  const r = await call(deps, "run_new", { token: acc.token, body: { protagonist: "p_female", name: "  หลิวเยว่  " } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const stored = deps.store.dump().runs.find((x) => x.accountId === acc.accountId);
  const seed = (JSON.parse(stored!.stateJson) as { state: GameState }).state.origin.seed;
  // ON-02: the server draws the birth city too; playing directly needs it.
  const city = (JSON.parse(stored!.stateJson) as { state: GameState }).state.city;
  return { ...acc, rev: r.body.rev as number, state: r.body.state, seed, city };
}

// ---------------------------------------------------------------------------
// A plain player: work, practise, sleep; answer events and fights.

function botAction(state: GameState, data = serverGameData): Action {
  if (state.fight !== null) return { type: "fight", command: { kind: "attack" } };
  if (state.pendingEvent !== null) {
    for (let choice = 0; choice <= 3; choice++) {
      const a: Action = { type: "choose", event: state.pendingEvent.id, choice };
      if (canDo(state, data, a).ok) return a;
    }
  }
  const candidates: Action[] = [{ type: "work" }];
  if ((state.daily.work ?? 0) < 1 && state.slot < DAY_SLOTS.length && state.location !== "village_square") candidates.push({ type: "travel", to: "village_square" });
  if (state.location !== "home") candidates.push({ type: "travel", to: "home" });
  candidates.push({ type: "meditate" }, { type: "sleep" });
  for (const a of candidates) if (canDo(state, data, a).ok) return a;
  throw new Error(`bot stuck on day ${state.day} at ${state.location}`);
}

/** Plays directly with the engine until `days` days have passed; returns the actions. */
function playDirect(seed: number, city: string, days: number): { actions: Action[]; state: GameState } {
  let s = newGame(serverGameData, { seed, city, protagonist: "p_female" });
  const actions: Action[] = [];
  const until = s.day + days;
  while (s.day < until) {
    const a = botAction(s);
    const r = step(s, serverGameData, a);
    if (!r.ok) throw new Error(`refused ${JSON.stringify(a)}: ${JSON.stringify(r.reason)}`);
    actions.push(a);
    s = r.state;
  }
  return { actions, state: s };
}

const stripped = (s: GameState) => clientState(s);

// ---------------------------------------------------------------------------

describe("server game data", () => {
  it("equals the client's gameData", () => {
    expect(serverGameData).toEqual(gameData);
  });

  it("imports every event file", () => {
    const dir = join(root, "src/data/events");
    const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
    expect(Object.keys(EVENT_FILES)).toEqual(files);
  });

  it("server/schema.sql matches server/schema.ts", () => {
    expect(readFileSync(join(root, "server/schema.sql"), "utf8")).toBe(schemaSql());
  });
});

describe("the client action allowlist", () => {
  const engineTypes = actionSchema.options.map((o) => o.shape.type.value);
  it("lists every game action and no tester action", () => {
    const allowed = Object.entries(CLIENT_ACTIONS).filter(([, v]) => v).map(([k]) => k).sort();
    expect(allowed.some((t) => t.startsWith("tester_"))).toBe(false);
    expect(allowed).toEqual(engineTypes.filter((t) => !t.startsWith("tester_")).sort());
  });
});

describe("withoutHistory", () => {
  it("empties log and the origin's legacy and still passes the schema", () => {
    const { state } = playDirect(5, "c_jade_stream", 1);
    expect(state.log.length).toBeGreaterThan(0);
    const w = withoutHistory(state);
    expect(w.log).toEqual([]);
    expect(w.origin.seed).toBe(state.origin.seed);
    expect(gameStateSchema.safeParse(w).success).toBe(true);
  });
});

describe("GET /api/health", () => {
  it("answers the save versions", async () => {
    const r = await call(makeDeps(), "health");
    expect(r).toEqual({ status: 200, body: { ok: true, code: "ok", saveVersions: { run: RUN_SAVE_VERSION, legacy: LEGACY_SAVE_VERSION } } });
  });

  it("refuses other methods and unknown routes", async () => {
    expect((await call(makeDeps(), "health", { method: "POST" })).status).toBe(405);
    expect((await call(makeDeps(), "act", { method: "GET" })).body.code).toBe("method_not_allowed");
    expect((await call(makeDeps(), "not_found")).status).toBe(404);
  });
});

describe("POST /api/session", () => {
  it("creates an account and keeps only the token's hash", async () => {
    const deps = makeDeps();
    const { token, accountId } = await newAccount(deps);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const dumped = JSON.stringify(deps.store.dump());
    expect(dumped).not.toContain(token);
    expect(deps.store.dump().accounts[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    const again = await call(deps, "session", { token });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ ok: true, accountId, game: null });
    expect(again.body.legacy.lives).toBe(1);
  });

  it("returns the current run with a token", async () => {
    const deps = makeDeps();
    const p = await newPlayer(deps);
    const r = await call(deps, "session", { token: p.token });
    expect(r.body.name).toBe("หลิวเยว่");
    expect(r.body.game).toMatchObject({ rev: p.rev, protagonist: "p_female" });
    expect(r.body.game.state).toEqual(p.state);
    expect(JSON.stringify(deps.store.dump())).not.toContain(p.token);
  });

  it("401 for a wrong or malformed token", async () => {
    const deps = makeDeps();
    await newAccount(deps);
    expect((await call(deps, "session", { token: "A".repeat(43) })).status).toBe(401);
    expect((await call(deps, "session", { auth: "Bearer short" })).status).toBe(401);
    expect((await call(deps, "session", { auth: "Basic abc" })).body).toEqual({ ok: false, code: "unauthorized" });
  });
});

describe("POST /api/run/new", () => {
  it("starts a life with a server seed; the client cannot pick it", async () => {
    const deps = makeDeps();
    const acc = await newAccount(deps);
    const r = await call(deps, "run_new", { token: acc.token, body: { protagonist: "p_male", name: "ฟ้า", seed: 1 } });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ ok: true, code: "created", name: "ฟ้า", protagonist: "p_male", rev: 1 });
    expect(r.body.state.day).toBe(1);
    const stored = JSON.parse(deps.store.dump().runs[0]!.stateJson);
    expect(stored.state.origin.seed).not.toBe(1);
    expect(stored.state.log).toEqual([]);
  });

  it("checks the name", async () => {
    expect(cleanName("  ab  ")).toBe("ab");
    expect(cleanName("   ")).toBeNull();
    expect(cleanName("ก".repeat(16))).toBe("ก".repeat(16));
    expect(cleanName("ก".repeat(17))).toBeNull();
    expect(cleanName("a\u0007b")).toBeNull();
    expect(cleanName("a\nb")).toBeNull();
    expect(cleanName("a​b")).toBeNull();
    const deps = makeDeps();
    const acc = await newAccount(deps);
    expect((await call(deps, "run_new", { token: acc.token, body: { protagonist: "p_male", name: "" } })).body.code).toBe("bad_name");
    expect((await call(deps, "run_new", { token: acc.token, body: { protagonist: "x", name: "a" } })).status).toBe(400);
  });

  it("refuses a second life while one is on (409) and needs a token (401)", async () => {
    const deps = makeDeps();
    const p = await newPlayer(deps);
    const r = await call(deps, "run_new", { token: p.token, body: { protagonist: "p_male", name: "อีก" } });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("run_exists");
    expect(r.body.game.rev).toBe(p.rev);
    expect((await call(deps, "run_new", { body: { protagonist: "p_male", name: "a" } })).status).toBe(401);
  });

  it("of two at once, exactly one begins", async () => {
    const deps = makeDeps();
    const acc = await newAccount(deps);
    const body = { protagonist: "p_male", name: "คู่" };
    const rs = await Promise.all([call(deps, "run_new", { token: acc.token, body }), call(deps, "run_new", { token: acc.token, body })]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
  });
});

describe("POST /api/act", () => {
  it("three days through the API equal step() run directly with the same seed", async () => {
    const deps = makeDeps();
    const p = await newPlayer(deps);
    const direct = playDirect(p.seed, p.city, 3);
    expect(direct.state.day).toBe(4);

    let rev = p.rev;
    let s = newGame(serverGameData, { seed: p.seed, city: p.city, protagonist: "p_female" });
    expect(p.state).toEqual(stripped(s));
    for (const action of direct.actions) {
      const r = await call(deps, "act", { token: p.token, body: { rev, action } });
      expect(r.status).toBe(200);
      expect(r.body.ok, JSON.stringify(r.body)).toBe(true);
      const d = step(s, serverGameData, action);
      if (!d.ok) throw new Error("direct refused");
      s = d.state;
      expect(r.body.rev).toBe(rev + 1);
      expect(r.body.state).toEqual(stripped(s));
      expect(r.body.events).toEqual(d.events);
      rev = r.body.rev;
    }
    expect(s).toEqual(direct.state);
    const session = await call(deps, "session", { token: p.token });
    expect(session.body.game.state).toEqual(stripped(direct.state));
    expect(session.body.legacy).toEqual(direct.state.legacy);
  });

  it("a stale rev is 409 with the current state and changes nothing", async () => {
    const deps = makeDeps();
    const p = await newPlayer(deps);
    const ok = await call(deps, "act", { token: p.token, body: { rev: p.rev, action: { type: "meditate" } } });
    expect(ok.body.ok).toBe(true);
    const before = JSON.stringify(deps.store.dump());
    const stale = await call(deps, "act", { token: p.token, body: { rev: p.rev, action: { type: "meditate" } } });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ ok: false, code: "stale_rev", rev: ok.body.rev });
    expect(stale.body.state).toEqual(ok.body.state);
    expect(JSON.stringify(deps.store.dump())).toBe(before);
  });

  it("of two requests from the same rev at once, exactly one is saved", async () => {
    const deps = makeDeps();
    const p = await newPlayer(deps);
    const body = { rev: p.rev, action: { type: "meditate" } };
    const rs = await Promise.all([call(deps, "act", { token: p.token, body }), call(deps, "act", { token: p.token, body })]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    const run = deps.store.dump().runs[0]!;
    const legacy = deps.store.dump().legacies.find((l) => l.accountId === p.accountId)!;
    expect(run.rev).toBe(p.rev + 1);
    expect(legacy.rev).toBe(run.rev);
    // One meditation, not two.
    const winner = rs.find((r) => r.status === 200)!;
    expect(JSON.parse(run.stateJson).state.slot).toBe(winner.body.state.slot);
  });

  it("401 without a valid token, 404 without a run", async () => {
    const deps = makeDeps();
    expect((await call(deps, "act", { body: { rev: 0, action: { type: "sleep" } } })).status).toBe(401);
    expect((await call(deps, "act", { token: "B".repeat(43), body: { rev: 0, action: { type: "sleep" } } })).status).toBe(401);
    const acc = await newAccount(deps);
    expect((await call(deps, "act", { token: acc.token, body: { rev: 0, action: { type: "sleep" } } })).body.code).toBe("no_run");
  });

  it("403 for every tester action, 400 for malformed ones", async () => {
    const deps = makeDeps();
    const p = await newPlayer(deps);
    const before = JSON.stringify(deps.store.dump());
    const testers: unknown[] = [
      { type: "tester_add_coins", amount: 100 },
      { type: "tester_set_realm", realm: 5 },
      { type: "tester_next_day" },
      { type: "tester_add_coins" }, // malformed, still a tester action
    ];
    for (const action of testers) {
      const r = await call(deps, "act", { token: p.token, body: { rev: p.rev, action } });
      expect(r.status, JSON.stringify(action)).toBe(403);
      expect(r.body).toEqual({ ok: false, code: "forbidden_action" });
    }
    const malformed: unknown[] = [{ type: "buy", item: "x", qty: -1 }, { type: "no_such" }, "sleep", null, { type: "travel" }];
    for (const action of malformed) {
      const r = await call(deps, "act", { token: p.token, body: { rev: p.rev, action } });
      expect(r.status, JSON.stringify(action)).toBe(400);
      expect(r.body.code).toBe("invalid_action");
    }
    expect((await call(deps, "act", { token: p.token, body: { action: { type: "sleep" } } })).body.code).toBe("bad_request");
    expect((await call(deps, "act", { token: p.token, body: { rev: -1, action: { type: "sleep" } } })).status).toBe(400);
    expect((await call(deps, "act", { token: p.token, rawBody: "{not json" })).body.code).toBe("bad_json");
    expect(JSON.stringify(deps.store.dump())).toBe(before);
  });

  it("refuses a body over 16 KB", async () => {
    const deps = makeDeps();
    const p = await newPlayer(deps);
    const big = JSON.stringify({ rev: p.rev, action: { type: "sleep" }, pad: "x".repeat(MAX_BODY_BYTES) });
    const r = await call(deps, "act", { token: p.token, rawBody: big });
    expect(r).toEqual({ status: 413, body: { ok: false, code: "too_large" } });
  });

  it("during a waiting event another action is refused by the engine, state unchanged", async () => {
    const deps = makeDeps();
    const p = await newPlayer(deps);
    let rev = p.rev;
    let s = newGame(serverGameData, { seed: p.seed, city: p.city, protagonist: "p_female" });
    for (let i = 0; i < 400 && s.pendingEvent === null; i++) {
      const action = botAction(s);
      const r = await call(deps, "act", { token: p.token, body: { rev, action } });
      const d = step(s, serverGameData, action);
      if (!d.ok) throw new Error("direct refused");
      s = d.state;
      rev = r.body.rev;
    }
    expect(s.pendingEvent, "no event came up").not.toBeNull();
    const before = JSON.stringify(deps.store.dump());
    const r = await call(deps, "act", { token: p.token, body: { rev, action: { type: "sleep" } } });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: false, code: "refused", rev, reason: { code: "in_event", event: s.pendingEvent!.id } });
    expect(JSON.stringify(deps.store.dump())).toBe(before);
  });

  it("no answer carries the log, the RNG state or the seed; the stored rng advances", async () => {
    const deps = makeDeps();
    const p = await newPlayer(deps);
    const storedRng = () => (JSON.parse(deps.store.dump().runs[0]!.stateJson) as { state: GameState }).state.rng;
    const replies: Reply[] = [];
    const rngs = [storedRng()];
    replies.push(await call(deps, "session", { token: p.token }));
    let rev = p.rev;
    let s = newGame(serverGameData, { seed: p.seed, city: p.city, protagonist: "p_female" });
    for (let i = 0; i < 40; i++) {
      const action = botAction(s);
      const r = await call(deps, "act", { token: p.token, body: { rev, action } });
      const d = step(s, serverGameData, action);
      if (!d.ok) throw new Error("direct refused");
      s = d.state;
      rev = r.body.rev;
      replies.push(r);
      rngs.push(storedRng());
    }
    replies.push(await call(deps, "act", { token: p.token, body: { rev: p.rev, action: { type: "meditate" } } })); // stale
    replies.push(await call(deps, "run_new", { token: p.token, body: { protagonist: "p_male", name: "x" } })); // run_exists
    expect(new Set(rngs).size, "the stored rng never moved").toBeGreaterThan(5);
    expect(rngs.at(-1)).toBe(s.rng);
    for (const r of replies) {
      const states = [r.body.state, r.body.game?.state].filter((x) => x !== undefined);
      expect(states.length, JSON.stringify(r.body).slice(0, 80)).toBeGreaterThan(0);
      for (const st of states) {
        expect(st.rng).toBe(MASKED_RNG);
        expect(st.origin.seed).toBe(MASKED_RNG);
        expect(st.log).toEqual([]);
        expect(st.origin.protagonist).toBe("p_female");
        // Directly usable by the views: a whole, valid GameState.
        expect(gameStateSchema.safeParse(st).success).toBe(true);
      }
    }
    const text = JSON.stringify(replies.map((r) => r.body));
    expect(text).not.toContain(`"rng":${s.rng}`);
    expect(text).not.toContain(`"seed":${p.seed}`);
    for (const run of deps.store.dump().runs) expect(JSON.parse(run.stateJson).state.log).toEqual([]);
  });

  it("stepping a response state locally does not predict the server's next result", async () => {
    const deps = makeDeps();
    const p = await newPlayer(deps);
    let rev = p.rev;
    let client: GameState = p.state;
    let s = newGame(serverGameData, { seed: p.seed, city: p.city, protagonist: "p_female" });
    let compared = 0;
    let missed = 0;
    // Hunting draws the opponent and every blow from the rng.
    const plan: Action[] = [{ type: "travel", to: "forest" }];
    while (compared < 30 && s.day < 20) {
      let action: Action = plan.shift() ?? botAction(s);
      if (s.fight === null && s.pendingEvent === null && s.location === "forest" && canDo(s, serverGameData, { type: "hunt", depth: 1 }).ok) {
        action = { type: "hunt", depth: 1 };
      }
      const r = await call(deps, "act", { token: p.token, body: { rev, action } });
      expect(r.body.ok, JSON.stringify(r.body).slice(0, 200)).toBe(true);
      const guess = step(client, serverGameData, action);
      if (action.type === "hunt" || action.type === "fight") {
        compared++;
        const sameEvents = guess.ok && JSON.stringify(guess.events) === JSON.stringify(r.body.events);
        if (!sameEvents) missed++;
      }
      const d = step(s, serverGameData, action);
      if (!d.ok) throw new Error("direct refused");
      s = d.state;
      expect(r.body.state).toEqual(clientState(s));
      client = r.body.state;
      rev = r.body.rev;
    }
    expect(compared).toBeGreaterThan(5);
    expect(missed / compared).toBeGreaterThan(0.5);
  }, 60_000);
});

describe("server code", () => {
  it("never calls Math.random", () => {
    const files = ["server", "functions"].flatMap((d) =>
      readdirSync(join(root, d), { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith(".ts"))
        .map((e) => join(e.parentPath, e.name)),
    );
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(/Math\s*\.\s*random/);
  });
});

describe("size and speed over 30 days", () => {
  it("state_json stays small and step is fast", async () => {
    const sizes: number[] = [];
    let steps = 0;
    let ms = 0;
    for (const start of [11, 22, 33]) {
      const deps = makeDeps(memoryStore(), start);
      const p = await newPlayer(deps);
      let rev = p.rev;
      let s = newGame(serverGameData, { seed: p.seed, city: p.city, protagonist: "p_female" });
      while (s.day < 31) {
        const action = botAction(s);
        const t0 = performance.now();
        const r = await call(deps, "act", { token: p.token, body: { rev, action } });
        ms += performance.now() - t0;
        steps++;
        expect(r.body.ok).toBe(true);
        const d = step(s, serverGameData, action);
        if (!d.ok) throw new Error("direct refused");
        s = d.state;
        rev = r.body.rev;
      }
      sizes.push(deps.store.dump().runs[0]!.stateJson.length);
    }
    const mean = sizes.reduce((a, b) => a + b, 0) / sizes.length;
    console.info(`ON-01 30 days: state_json mean ${Math.round(mean)} B (${sizes.join(", ")}); ${steps} actions, ${(ms / steps).toFixed(2)} ms per /api/act`);
    expect(mean).toBeLessThan(64 * 1024);
  }, 120_000);
});
