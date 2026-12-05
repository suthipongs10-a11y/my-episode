// The client's side of the arena routes (ON-03): a player's card, the boards, a
// challenge, a duel turn by turn, and the inbox. It holds no rule. Every answer
// is whatever the server decided; this file only sends the request and sorts the
// reply into a small closed set the screens can write Thai for. The views are the
// server's own types, imported as types only so nothing of the server ships.
import type { ChallengeRefusal, FightCommand, Reason, StepEvent } from "../engine";
import type { BoardView, DuelView, InboxEntry, ProfileView, QuotaView } from "../../server/arena";

export type { BoardEntryView, BoardView, DuelOpponent, DuelResult, DuelView, InboxEntry, ProfileView, PublicRank, QuotaView } from "../../server/arena";

/** Why the arena could not be reached or used. */
export type ArenaProblem = "unreachable" | "not_open" | "server" | "bad_token" | "not_found" | "no_run" | "bad_request";

export type Reply<T> = ({ ok: true } & T) | { ok: false; problem: ArenaProblem };

/** The refusal codes of a challenge, as the server names them. */
export type RefusalCode = ChallengeRefusal["code"] | "duel_active" | "stale_duel";

export type ChallengeTarget = { rank: number } | { publicId: string };

export type ChallengeReply =
  | { kind: "started"; duel: DuelView; events: StepEvent[]; quota: QuotaView }
  /** A challenge the server turned down, with its own numbers (`reason`) when it gave any. */
  | { kind: "refused"; code: ChallengeRefusal["code"]; reason: ChallengeRefusal | null }
  /** A duel is already going: it is the one to play. */
  | { kind: "active"; duel: DuelView | null }
  | { kind: "stale" }
  | { kind: "fail"; problem: ArenaProblem };

export type TurnReply =
  | { kind: "ok"; duel: DuelView; events: StepEvent[] }
  /** The engine said no to the command, with its own reason. */
  | { kind: "refused"; reason: Reason }
  /** Another request moved the duel first; `duel` is where it now stands. */
  | { kind: "stale"; duel: DuelView | null }
  /** There is no duel in progress any more. */
  | { kind: "none" }
  | { kind: "fail"; problem: ArenaProblem };

export interface BoardQuery {
  /** A sect (the ladder), a city id, or "empire". Left out, the server picks the viewer's own. */
  scope?: string;
  /** The ladder's tier. */
  tier?: string;
  page?: number;
}

export interface ArenaApi {
  profile(publicId: string): Promise<Reply<{ profile: ProfileView }>>;
  board(board: string, query?: BoardQuery): Promise<Reply<{ board: BoardView }>>;
  challenge(target: ChallengeTarget): Promise<ChallengeReply>;
  /** The duel in progress, or the last one finished; null when there has been none. */
  duel(): Promise<Reply<{ duel: DuelView | null; quota: QuotaView }>>;
  turn(seq: number, command: FightCommand): Promise<TurnReply>;
  forfeit(seq: number): Promise<TurnReply>;
  inbox(after: number): Promise<Reply<{ entries: InboxEntry[] }>>;
}

export interface ArenaApiOptions {
  fetch?: typeof fetch;
  /** The account's token, read at each request; null sends none. */
  token: () => string | null;
  /** A prefix for the API; empty means the page's own origin. */
  base?: string;
}

/** How long one request may take before it counts as unreachable. */
const TIMEOUT_MS = 20_000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

interface Raw {
  status: number;
  body: Record<string, unknown>;
}

export function createArenaApi(options: ArenaApiOptions): ArenaApi {
  const doFetch = options.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
  const base = options.base ?? "";

  /** One request. Throws "unreachable" when nothing came back and "server" when what came back is not JSON. */
  const call = async (path: string, method: "GET" | "POST", body?: unknown): Promise<Raw> => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    const token = options.token();
    if (token) headers.authorization = `Bearer ${token}`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl.signal, cache: "no-store" });
    } catch {
      throw "unreachable" as const;
    } finally {
      clearTimeout(timer);
    }
    let parsed: unknown;
    try {
      parsed = await res.json();
    } catch {
      // A host with no functions answers with a page, not JSON.
      throw "server" as const;
    }
    if (!isObject(parsed)) throw "server" as const;
    return { status: res.status, body: parsed };
  };

  const problemOf = (raw: Raw): ArenaProblem => {
    if (raw.status === 503 && raw.body.code === "not_configured") return "not_open";
    if (raw.status === 401) return "bad_token";
    if (raw.status === 404) return raw.body.code === "no_run" ? "no_run" : "not_found";
    if (raw.status === 400) return "bad_request";
    return "server";
  };
  const asProblem = (e: unknown): ArenaProblem => (e === "unreachable" ? "unreachable" : "server");
  const fail = (e: unknown): { ok: false; problem: ArenaProblem } => ({ ok: false, problem: asProblem(e) });

  const query = (q: BoardQuery): string => {
    const p = new URLSearchParams();
    if (q.scope !== undefined) p.set("scope", q.scope);
    if (q.tier !== undefined) p.set("tier", q.tier);
    if (q.page !== undefined && q.page > 0) p.set("page", String(q.page));
    const s = p.toString();
    return s === "" ? "" : `?${s}`;
  };

  const duelOf = (v: unknown): DuelView | null => (isObject(v) && typeof v.seq === "number" && isObject(v.opponent) ? (v as unknown as DuelView) : null);
  const quotaOf = (v: unknown): QuotaView | null => (isObject(v) && typeof v.used === "number" && typeof v.daily === "number" && typeof v.resetsAt === "number" ? (v as unknown as QuotaView) : null);

  const turnReply = (raw: Raw): TurnReply => {
    if (raw.status === 200 && raw.body.ok === true) {
      const duel = duelOf(raw.body.duel);
      if (!duel || !Array.isArray(raw.body.events)) return { kind: "fail", problem: "server" };
      return { kind: "ok", duel, events: raw.body.events as StepEvent[] };
    }
    if (raw.status === 200 && raw.body.code === "refused" && isObject(raw.body.reason)) return { kind: "refused", reason: raw.body.reason as unknown as Reason };
    if (raw.status === 409 && raw.body.code === "stale_duel") return { kind: "stale", duel: duelOf(raw.body.duel) };
    if (raw.status === 404 && raw.body.code === "no_duel") return { kind: "none" };
    return { kind: "fail", problem: problemOf(raw) };
  };

  return {
    async profile(publicId) {
      try {
        const raw = await call(`/api/profile/${encodeURIComponent(publicId)}`, "GET");
        if (raw.status !== 200 || !isObject(raw.body.profile)) return { ok: false, problem: problemOf(raw) };
        return { ok: true, profile: raw.body.profile as unknown as ProfileView };
      } catch (e) {
        return fail(e);
      }
    },

    async board(board, q = {}) {
      try {
        const raw = await call(`/api/board/${encodeURIComponent(board)}${query(q)}`, "GET");
        if (raw.status !== 200 || !isObject(raw.body.board) || !Array.isArray(raw.body.board.entries)) return { ok: false, problem: problemOf(raw) };
        return { ok: true, board: raw.body.board as unknown as BoardView };
      } catch (e) {
        return fail(e);
      }
    },

    async challenge(target) {
      try {
        const raw = await call("/api/challenge", "POST", target);
        if (raw.status === 201) {
          const duel = duelOf(raw.body.duel);
          const quota = quotaOf(raw.body.quota);
          if (!duel || !quota || !Array.isArray(raw.body.events)) return { kind: "fail", problem: "server" };
          return { kind: "started", duel, events: raw.body.events as StepEvent[], quota };
        }
        const code = raw.body.code;
        if (raw.status === 409 && code === "duel_active") return { kind: "active", duel: duelOf(raw.body.duel) };
        if (raw.status === 409 && code === "stale_duel") return { kind: "stale" };
        if ((raw.status === 409 || raw.status === 429) && typeof code === "string" && isObject(raw.body.reason)) {
          return { kind: "refused", code: code as ChallengeRefusal["code"], reason: raw.body.reason as unknown as ChallengeRefusal };
        }
        if (raw.status === 409 && typeof code === "string") return { kind: "refused", code: code as ChallengeRefusal["code"], reason: null };
        return { kind: "fail", problem: problemOf(raw) };
      } catch (e) {
        return { kind: "fail", problem: asProblem(e) };
      }
    },

    async duel() {
      try {
        const raw = await call("/api/duel", "GET");
        const quota = quotaOf(raw.body.quota);
        if (raw.status !== 200 || !quota) return { ok: false, problem: problemOf(raw) };
        return { ok: true, duel: raw.body.duel === null ? null : duelOf(raw.body.duel), quota };
      } catch (e) {
        return fail(e);
      }
    },

    async turn(seq, command) {
      try {
        return turnReply(await call("/api/duel", "POST", { seq, command }));
      } catch (e) {
        return { kind: "fail", problem: asProblem(e) };
      }
    },

    async forfeit(seq) {
      try {
        return turnReply(await call("/api/duel", "POST", { seq, forfeit: true }));
      } catch (e) {
        return { kind: "fail", problem: asProblem(e) };
      }
    },

    async inbox(after) {
      try {
        const raw = await call(`/api/inbox${after > 0 ? `?after=${after}` : ""}`, "GET");
        if (raw.status !== 200 || !Array.isArray(raw.body.entries)) return { ok: false, problem: problemOf(raw) };
        return { ok: true, entries: raw.body.entries as InboxEntry[] };
      } catch (e) {
        return fail(e);
      }
    },
  };
}
