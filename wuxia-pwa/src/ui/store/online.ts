// The online transport (ON-01): talks to the server's /api over fetch and keeps
// the account token on this device. It holds no game rule. Every state it hands
// back came from the server, whole and checked against the engine's schema; the
// client only draws views from it and sends actions.
import { type Action, type GameState, gameStateSchema, type Protagonist, type Reason, type StepEvent } from "../../engine";

/** Why the world could not be reached or used. */
export type Problem = "unreachable" | "not_open" | "server" | "bad_token";

/** A life as the server sends it. */
export interface WireGame {
  rev: number;
  protagonist: Protagonist;
  state: GameState;
}

export type SessionReply =
  | { ok: true; accountId: string; name: string | null; game: WireGame | null }
  | { ok: false; problem: Problem };

export type NewRunReply =
  | { ok: true; name: string; game: WireGame }
  | { ok: false; problem: Problem | "bad_name" }
  /** A life already exists on this account; `game` is it. */
  | { ok: false; problem: "run_exists"; game: WireGame | null };

export type ActReply =
  | { kind: "ok"; rev: number; state: GameState; events: StepEvent[] }
  | { kind: "refused"; rev: number; reason: Reason }
  /** Another device acted first; `state` is the server's current one. */
  | { kind: "stale"; rev: number; state: GameState | null }
  | { kind: "fail"; problem: Problem };

/** What this device remembers about its account. */
export interface StoredAccount {
  accountId: string | null;
  name: string | null;
}

export interface OnlineApi {
  /** The account this device holds a token for, or null when it has none. */
  stored(): StoredAccount | null;
  /** The token itself, for the player to keep safe. null when there is none. */
  recoveryCode(): string | null;
  /** Opens (or creates) the account and returns its life. */
  session(): Promise<SessionReply>;
  newRun(protagonist: Protagonist, name: string): Promise<NewRunReply>;
  act(rev: number, action: Action): Promise<ActReply>;
  /** Drops this device's token. The account stays on the server. */
  forget(): void;
  /** The player last played online, so the next start goes straight there. */
  preferred(): boolean;
  setPreferred(on: boolean): void;
}

const TOKEN_KEY = "wuxia.online.token";
const ACCOUNT_KEY = "wuxia.online.account";
const NAME_KEY = "wuxia.online.name";
const PREFER_KEY = "wuxia.online.prefer";
/** How long one request may take before it counts as unreachable. */
const TIMEOUT_MS = 20_000;

export interface HttpApiOptions {
  fetch?: typeof fetch;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  /** A page address prefix for the API; empty means the page's own origin. */
  base?: string;
}

function defaultStorage(): HttpApiOptions["storage"] {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** The fetch-based transport. Storage that cannot be used just means the token lives for this visit only. */
export function createHttpApi(options: HttpApiOptions = {}): OnlineApi {
  const doFetch = options.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const base = options.base ?? "";
  const memory = new Map<string, string>();

  const read = (key: string): string | null => {
    try {
      const v = storage?.getItem(key) ?? null;
      if (v !== null) return v;
    } catch {
      // fall through to memory
    }
    return memory.get(key) ?? null;
  };
  const write = (key: string, value: string | null) => {
    if (value === null) memory.delete(key);
    else memory.set(key, value);
    try {
      if (value === null) storage?.removeItem(key);
      else storage?.setItem(key, value);
    } catch {
      // blocked storage: memory still holds it
    }
  };

  interface Raw {
    status: number;
    body: Record<string, unknown>;
  }

  /** One request. Throws "unreachable" when nothing came back, "server" when what came back is not JSON. */
  const call = async (path: string, init: { method: string; body?: unknown; auth?: boolean }): Promise<Raw> => {
    const headers: Record<string, string> = {};
    if (init.body !== undefined) headers["content-type"] = "application/json";
    const token = init.auth === false ? null : read(TOKEN_KEY);
    if (token) headers.authorization = `Bearer ${token}`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method: init.method,
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: ctl.signal,
        cache: "no-store",
      });
    } catch {
      throw "unreachable" as const;
    } finally {
      clearTimeout(timer);
    }
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      // A page that is not the API (a host with no functions) answers with HTML.
      throw "server" as const;
    }
    if (!isObject(body)) throw "server" as const;
    return { status: res.status, body };
  };

  /** The problem a failed answer means, or null when the status is not a plain failure. */
  const problemOf = (raw: Raw): Problem => {
    if (raw.status === 503 && raw.body.code === "not_configured") return "not_open";
    if (raw.status === 401) return "bad_token";
    return "server";
  };

  const asProblem = (e: unknown): Problem => (e === "unreachable" ? "unreachable" : "server");

  const stateOf = (v: unknown): GameState | null => {
    const parsed = gameStateSchema.safeParse(v);
    return parsed.success ? (parsed.data as GameState) : null;
  };

  const gameOf = (v: unknown): WireGame | null => {
    if (!isObject(v) || typeof v.rev !== "number" || typeof v.protagonist !== "string") return null;
    const state = stateOf(v.state);
    return state ? { rev: v.rev, protagonist: v.protagonist as Protagonist, state } : null;
  };

  return {
    stored() {
      const token = read(TOKEN_KEY);
      return token ? { accountId: read(ACCOUNT_KEY), name: read(NAME_KEY) } : null;
    },
    recoveryCode: () => read(TOKEN_KEY),
    forget() {
      write(TOKEN_KEY, null);
      write(ACCOUNT_KEY, null);
      write(NAME_KEY, null);
      write(PREFER_KEY, null);
    },
    preferred: () => read(PREFER_KEY) === "1",
    setPreferred: (on) => write(PREFER_KEY, on ? "1" : null),

    async session() {
      try {
        const raw = await call("/api/session", { method: "POST" });
        if (raw.status !== 200 && raw.status !== 201) return { ok: false, problem: problemOf(raw) };
        const accountId = raw.body.accountId;
        if (typeof accountId !== "string") return { ok: false, problem: "server" };
        if (typeof raw.body.token === "string") write(TOKEN_KEY, raw.body.token);
        write(ACCOUNT_KEY, accountId);
        const name = typeof raw.body.name === "string" ? raw.body.name : null;
        write(NAME_KEY, name);
        const game = raw.body.game === null || raw.body.game === undefined ? null : gameOf(raw.body.game);
        if (raw.body.game && !game) return { ok: false, problem: "server" };
        return { ok: true, accountId, name, game };
      } catch (e) {
        return { ok: false, problem: asProblem(e) };
      }
    },

    async newRun(protagonist, name) {
      try {
        const raw = await call("/api/run/new", { method: "POST", body: { protagonist, name } });
        if (raw.status === 201) {
          const game = gameOf(raw.body);
          if (!game || typeof raw.body.name !== "string") return { ok: false, problem: "server" };
          write(NAME_KEY, raw.body.name);
          return { ok: true, name: raw.body.name, game };
        }
        if (raw.status === 409 && raw.body.code === "run_exists") return { ok: false, problem: "run_exists", game: gameOf(raw.body.game) };
        if (raw.status === 400 && raw.body.code === "bad_name") return { ok: false, problem: "bad_name" };
        return { ok: false, problem: problemOf(raw) };
      } catch (e) {
        return { ok: false, problem: asProblem(e) };
      }
    },

    async act(rev, action) {
      try {
        const raw = await call("/api/act", { method: "POST", body: { rev, action } });
        const newRev = raw.body.rev;
        if (raw.status === 200 && raw.body.ok === true) {
          const state = stateOf(raw.body.state);
          if (!state || typeof newRev !== "number" || !Array.isArray(raw.body.events)) return { kind: "fail", problem: "server" };
          return { kind: "ok", rev: newRev, state, events: raw.body.events as StepEvent[] };
        }
        if (raw.status === 200 && raw.body.code === "refused" && isObject(raw.body.reason) && typeof newRev === "number") {
          return { kind: "refused", rev: newRev, reason: raw.body.reason as unknown as Reason };
        }
        if (raw.status === 409 && raw.body.code === "stale_rev" && typeof newRev === "number") {
          return { kind: "stale", rev: newRev, state: stateOf(raw.body.state) };
        }
        return { kind: "fail", problem: problemOf(raw) };
      } catch (e) {
        return { kind: "fail", problem: asProblem(e) };
      }
    },
  };
}
