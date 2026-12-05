// ON-01 part B: the client's two transports behind one store. The store is run
// with a fake server API (every answer chosen by the test) and, further down,
// against the real server logic over a fetch that calls it directly.
import { describe, expect, it } from "vitest";
import { type GameState, MASKED_RNG, newGame } from "../src/engine";
import { createMemoryStore } from "../src/platform/saveStore";
import { type Deps, handle, type Route } from "../server/api";
import { serverGameData } from "../server/data";
import { memoryStore } from "../server/store";
import { createGameStore } from "../src/ui/store/gameStore";
import { type ActReply, createHttpApi, type NewRunReply, type OnlineApi, type SessionReply, type StoredAccount } from "../src/ui/store/online";

const data = { ...serverGameData, events: [] };

// ---------------------------------------------------------------------------
// A fake API

interface Fake extends OnlineApi {
  calls: { act: { rev: number; type: string }[]; session: number; newRun: number };
  sessionReply: SessionReply;
  newRunReply: NewRunReply;
  actReplies: ActReply[];
  token: string | null;
  prefer: boolean;
}

function fake(init: Partial<Pick<Fake, "sessionReply" | "newRunReply" | "actReplies" | "token">> = {}): Fake {
  const f: Fake = {
    calls: { act: [], session: 0, newRun: 0 },
    sessionReply: init.sessionReply ?? { ok: true, accountId: "abcdef0123456789", name: null, game: null },
    newRunReply: init.newRunReply ?? { ok: false, problem: "server" },
    actReplies: init.actReplies ?? [],
    token: init.token ?? null,
    prefer: false,
    stored: () => (f.token ? ({ accountId: "abcdef0123456789", name: null } as StoredAccount) : null),
    recoveryCode: () => f.token,
    forget: () => {
      f.token = null;
    },
    preferred: () => f.prefer,
    setPreferred: (on) => {
      f.prefer = on;
    },
    async session() {
      f.calls.session += 1;
      if (f.sessionReply.ok) f.token ??= "tok";
      return f.sessionReply;
    },
    async newRun() {
      f.calls.newRun += 1;
      return f.newRunReply;
    },
    async act(rev, action) {
      f.calls.act.push({ rev, type: action.type });
      const r = f.actReplies.shift();
      if (!r) throw new Error("no reply queued");
      return r;
    },
  };
  return f;
}

/** A life as the server would send it: whole, with the log empty. */
function wireState(seed = 5): GameState {
  const s = newGame(data, { seed, protagonist: "p_female" });
  return { ...s, log: [] };
}

function make(api: Fake | undefined) {
  const saves = createMemoryStore();
  const store = createGameStore({ data, saves, newSeed: () => 1, online: api });
  return { store, saves };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("online entry", () => {
  it("a first account with no life asks for one on the new-game screen", async () => {
    const api = fake();
    const { store } = make(api);
    await store.getState().boot();
    await store.getState().enterOnline();
    const s = store.getState();
    expect(s.mode).toBe("online");
    expect(s.online.status).toBe("need_life");
    expect(s.screen).toBe("newGame");
    expect(s.game).toBeNull();
    expect(api.prefer).toBe(true);
  });

  it("an account with a life opens straight into it", async () => {
    const state = wireState();
    const api = fake({ sessionReply: { ok: true, accountId: "abcdef0123456789", name: "หลิว", game: { rev: 4, protagonist: "p_female", state } } });
    const { store } = make(api);
    await store.getState().enterOnline();
    const s = store.getState();
    expect(s.game).toBe(state);
    expect(s.screen).toBe("play");
    expect(s.online.status).toBe("in_game");
    expect(s.account?.name).toBe("หลิว");
  });

  it.each(["not_open", "unreachable", "server", "bad_token"] as const)("%s is kept as a problem to tell, not thrown", async (problem) => {
    const api = fake({ sessionReply: { ok: false, problem } });
    const { store } = make(api);
    await store.getState().enterOnline();
    expect(store.getState().online).toEqual({ status: "unavailable", problem });
    expect(store.getState().game).toBeNull();
    expect(store.getState().mode).toBe("local");
  });

  it("a failed entry can be retried, and local play is still open", async () => {
    const api = fake({ sessionReply: { ok: false, problem: "unreachable" } });
    const { store } = make(api);
    await store.getState().boot();
    await store.getState().enterOnline();
    api.sessionReply = { ok: true, accountId: "abcdef0123456789", name: null, game: null };
    await store.getState().enterOnline();
    expect(store.getState().online.status).toBe("need_life");
    store.getState().playLocal();
    expect(store.getState().screen).toBe("newGame");
    expect(store.getState().mode).toBe("local");
  });

  it("a device that played online last goes straight back in at start-up", async () => {
    const state = wireState();
    const api = fake({ token: "tok", sessionReply: { ok: true, accountId: "abcdef0123456789", name: null, game: { rev: 1, protagonist: "p_female", state } } });
    api.prefer = true;
    const { store } = make(api);
    await store.getState().boot();
    await tick();
    expect(store.getState().game).toBe(state);
  });

  it("without an API the game is single-player only and starts as before", async () => {
    const { store } = make(undefined);
    await store.getState().boot();
    expect(store.getState().canOnline).toBe(false);
    expect(store.getState().slot.status).toBe("empty");
    await store.getState().startNew("p_male");
    expect(store.getState().mode).toBe("local");
    expect(store.getState().perform({ type: "meditate" })).toBe(true);
  });
});

describe("new online life", () => {
  it("begins with the server's state", async () => {
    const state = wireState();
    const api = fake({ newRunReply: { ok: true, name: "หลิว", game: { rev: 1, protagonist: "p_female", state } } });
    const { store } = make(api);
    await store.getState().enterOnline();
    expect(await store.getState().startOnline("p_female", "หลิว")).toBe("started");
    expect(store.getState().game).toBe(state);
    expect(store.getState().screen).toBe("play");
  });

  it.each(["bad_name", "unreachable", "not_open"] as const)("%s is returned and nothing starts", async (problem) => {
    const api = fake({ newRunReply: { ok: false, problem } });
    const { store } = make(api);
    await store.getState().enterOnline();
    expect(await store.getState().startOnline("p_female", "x")).toBe(problem);
    expect(store.getState().game).toBeNull();
  });
});

async function inGame(api: Fake) {
  const m = make(api);
  await m.store.getState().enterOnline();
  const start = wireState();
  api.newRunReply = { ok: true, name: "หลิว", game: { rev: 1, protagonist: "p_female", state: start } };
  await m.store.getState().startOnline("p_female", "หลิว");
  return { ...m, start };
}

describe("an action online", () => {
  it("is sent with the last rev, locks the screen while out, and takes the server's state as it is", async () => {
    const api = fake();
    const { store, start } = await inGame(api);
    const next = { ...wireState(6), day: 1 };
    api.actReplies.push({ kind: "ok", rev: 2, state: next, events: [] });
    expect(store.getState().perform({ type: "meditate" })).toBe(true);
    expect(store.getState().busy).toBe(true);
    // A second press while one is out is turned away and sends nothing.
    expect(store.getState().perform({ type: "meditate" })).toBe(false);
    await tick();
    expect(api.calls.act).toEqual([{ rev: 1, type: "meditate" }]);
    expect(store.getState().busy).toBe(false);
    expect(store.getState().game).toBe(next);
    expect(store.getState().game).not.toBe(start);
    api.actReplies.push({ kind: "ok", rev: 3, state: next, events: [] });
    store.getState().perform({ type: "meditate" });
    await tick();
    expect(api.calls.act[1]?.rev).toBe(2);
  });

  it("the engine's refusal is told and the life stays as it was", async () => {
    const api = fake();
    const { store, start } = await inGame(api);
    api.actReplies.push({ kind: "refused", rev: 1, reason: { code: "already_here", location: "home" } });
    store.getState().perform({ type: "travel", to: "home" });
    await tick();
    const s = store.getState();
    expect(s.game).toBe(start);
    expect(s.narration?.tone).toBe("warn");
    expect(s.busy).toBe(false);
    expect(s.netIssue).toBeNull();
  });

  it("another device acted first (409): the server's state is taken and the player is told", async () => {
    const api = fake();
    const { store } = await inGame(api);
    const theirs = wireState(9);
    api.actReplies.push({ kind: "stale", rev: 7, state: theirs });
    store.getState().perform({ type: "meditate" });
    await tick();
    const s = store.getState();
    expect(s.game).toBe(theirs);
    expect(s.narration?.tone).toBe("warn");
    expect(s.narration?.lines[0]).toContain("อุปกรณ์");
    // The next action goes out with the rev the server named.
    api.actReplies.push({ kind: "ok", rev: 8, state: theirs, events: [] });
    store.getState().perform({ type: "meditate" });
    await tick();
    expect(api.calls.act.at(-1)?.rev).toBe(7);
  });

  it("the network failing keeps the action, sends nothing again by itself, and retries only when asked", async () => {
    const api = fake();
    const { store, start } = await inGame(api);
    api.actReplies.push({ kind: "fail", problem: "unreachable" });
    store.getState().perform({ type: "meditate" });
    await tick();
    let s = store.getState();
    expect(s.netIssue).toEqual({ kind: "network", action: { type: "meditate" } });
    expect(s.game).toBe(start);
    expect(s.busy).toBe(false);
    // Locked until the player answers.
    expect(s.perform({ type: "work" })).toBe(false);
    await tick();
    expect(api.calls.act).toHaveLength(1);
    const next = wireState(11);
    api.actReplies.push({ kind: "ok", rev: 2, state: next, events: [] });
    store.getState().retryAction();
    await tick();
    s = store.getState();
    expect(api.calls.act).toEqual([
      { rev: 1, type: "meditate" },
      { rev: 1, type: "meditate" },
    ]);
    expect(s.netIssue).toBeNull();
    expect(s.game).toBe(next);
  });

  it("an unreachable server can be let go of, and an unknown token ends the visit", async () => {
    const api = fake();
    const { store } = await inGame(api);
    api.actReplies.push({ kind: "fail", problem: "server" });
    store.getState().perform({ type: "meditate" });
    await tick();
    expect(store.getState().netIssue?.kind).toBe("server");
    store.getState().dismissIssue();
    expect(store.getState().netIssue).toBeNull();
    api.actReplies.push({ kind: "fail", problem: "bad_token" });
    store.getState().perform({ type: "meditate" });
    await tick();
    expect(store.getState().netIssue?.kind).toBe("auth");
    store.getState().retryAction();
    expect(api.calls.act).toHaveLength(2);
  });

  it("the tester's actions never leave the device", async () => {
    const api = fake();
    const m = await inGame(api);
    expect(m.store.getState().perform({ type: "tester_next_day" } as never)).toBe(false);
    expect(api.calls.act).toHaveLength(0);
  });

  it("an answer that comes after leaving the world is dropped", async () => {
    const api = fake();
    const { store, start } = await inGame(api);
    api.actReplies.push({ kind: "ok", rev: 2, state: wireState(3), events: [] });
    store.getState().perform({ type: "meditate" });
    store.getState().leaveOnline();
    await tick();
    expect(store.getState().game).toBeNull();
    expect(store.getState().screen).toBe("title");
    expect(start).toBeDefined();
  });
});

describe("the two lives stay apart", () => {
  it("going online from a local game keeps the local game for later, and leaving returns to it", async () => {
    const api = fake();
    const m = make(api);
    await m.store.getState().boot();
    await m.store.getState().startNew("p_male");
    m.store.getState().perform({ type: "meditate" });
    const local = m.store.getState().game;
    await m.store.getState().enterOnline();
    expect(m.store.getState().mode).toBe("online");
    expect(m.store.getState().slot).toEqual({ status: "ready", state: local });
    m.store.getState().leaveOnline();
    expect(m.store.getState().screen).toBe("title");
    m.store.getState().continueGame();
    expect(m.store.getState().game).toEqual(local);
    expect(m.store.getState().mode).toBe("local");
  });
});

// ---------------------------------------------------------------------------
// The real server logic behind a fetch

function serverFetch(deps: Deps, opts: { down?: () => boolean } = {}): typeof fetch {
  const routes: Record<string, Route> = { "/api/session": "session", "/api/run/new": "run_new", "/api/act": "act", "/api/health": "health" };
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (opts.down?.()) throw new TypeError("network down");
    const url = new URL(String(input), "https://example.test");
    return handle(routes[url.pathname] ?? "not_found", new Request(url, init), deps);
  }) as typeof fetch;
}

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

function realDeps(): Deps {
  let c = 1;
  return {
    store: memoryStore(),
    data: serverGameData,
    now: () => 1_700_000_000_000,
    randomBytes: (n) => Uint8Array.from({ length: n }, () => (c = (Math.imul(c, 1103515245) + 12345) >>> 0) >>> 24),
  };
}

describe("against the server's own logic", () => {
  it("plays a day, survives a reload, and a second device acting first gets the stale path", async () => {
    const deps = realDeps();
    const storage = memoryStorage();
    const apiA = createHttpApi({ fetch: serverFetch(deps), storage });
    const a = createGameStore({ data: serverGameData, saves: createMemoryStore(), newSeed: () => 1, online: apiA });
    await a.getState().boot();
    await a.getState().enterOnline();
    expect(a.getState().online.status).toBe("need_life");
    expect(await a.getState().startOnline("p_female", "หลิวเยว่")).toBe("started");
    const first = a.getState().game as GameState;
    expect(first.rng).toEqual(MASKED_RNG);
    expect(a.getState().recoveryCode()).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // A few actions; each one is answered by the server's step().
    for (const action of [{ type: "meditate" }, { type: "work" }, { type: "sleep" }] as const) {
      a.getState().perform(action);
      await tick();
      await new Promise((r) => setTimeout(r, 10));
      expect(a.getState().netIssue).toBeNull();
    }
    const played = a.getState().game as GameState;
    expect(played.day).toBeGreaterThan(first.day);
    expect(played.log).toEqual([]);
    expect(a.getState().daySheet).not.toBeNull();

    // A reload: a new store on the same storage finds the same life.
    const apiB = createHttpApi({ fetch: serverFetch(deps), storage });
    const b = createGameStore({ data: serverGameData, saves: createMemoryStore(), newSeed: () => 1, online: apiB });
    apiB.setPreferred(true);
    await b.getState().boot();
    await new Promise((r) => setTimeout(r, 30));
    expect(b.getState().game).toEqual(played);

    // The first page acts after the second one did: it is behind.
    const apiC = createHttpApi({ fetch: serverFetch(deps), storage });
    const c = createGameStore({ data: serverGameData, saves: createMemoryStore(), newSeed: () => 1, online: apiC });
    apiC.setPreferred(true);
    await c.getState().boot();
    await new Promise((r) => setTimeout(r, 30));
    c.getState().perform({ type: "meditate" });
    await new Promise((r) => setTimeout(r, 30));
    a.getState().perform({ type: "meditate" });
    await new Promise((r) => setTimeout(r, 30));
    expect(a.getState().narration?.tone).toBe("warn");
    expect(a.getState().narration?.lines[0]).toContain("อุปกรณ์");
    expect(a.getState().game).toEqual(c.getState().game);
  });

  it("a server that is down: the entry says so, and a retry works once it is back", async () => {
    const deps = realDeps();
    let down = true;
    const api = createHttpApi({ fetch: serverFetch(deps, { down: () => down }), storage: memoryStorage() });
    const s = createGameStore({ data: serverGameData, saves: createMemoryStore(), newSeed: () => 1, online: api });
    await s.getState().enterOnline();
    expect(s.getState().online).toEqual({ status: "unavailable", problem: "unreachable" });
    down = false;
    await s.getState().enterOnline();
    expect(s.getState().online.status).toBe("need_life");
  });

  it("a host with no database answers 503 not_configured: the world is not open yet", async () => {
    const f = (async () => new Response(JSON.stringify({ ok: false, code: "not_configured" }), { status: 503, headers: { "content-type": "application/json" } })) as typeof fetch;
    const api = createHttpApi({ fetch: f, storage: memoryStorage() });
    expect(await api.session()).toEqual({ ok: false, problem: "not_open" });
  });

  it("a page that is not the API (HTML) is a server problem, not a crash", async () => {
    const f = (async () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } })) as typeof fetch;
    const api = createHttpApi({ fetch: f, storage: memoryStorage() });
    expect(await api.session()).toEqual({ ok: false, problem: "server" });
    expect((await api.act(1, { type: "meditate" })).kind).toBe("fail");
  });
});
