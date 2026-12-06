// The client's side of the announcements and the chat (ON-04). It holds no
// rule: the server decides what is announced, who may speak and what is
// refused, and this file sends the request and sorts the reply into a small
// closed set the screens can write Thai for. The views are the server's own
// types, imported as types only so nothing of the server ships.
import type { ChatEntry } from "../../server/chat";
import type { FeedEntry } from "../../server/feed";
import type { ChatChannel } from "../schema";
import type { ArenaProblem } from "./arenaApi";

export type { ChatEntry, FeedEntry };

/** Why a line was not written: the codes the server gives (server/chat.ts). */
export type ChatRefusal = "too_new" | "empty" | "too_long" | "link" | "filtered" | "rate" | "no_sect";

/** The server's own numbers of a refusal, when it gave any. */
export interface RefusalNumbers {
  code: ChatRefusal;
  minDay?: number;
  day?: number;
  max?: number;
  windowSeconds?: number;
}

export type ListReply<T> = { ok: true; entries: T[] } | { ok: false; problem: ArenaProblem };

export type PostReply =
  | { kind: "sent" }
  /** The server turned the line down, with its own numbers when it gave any. */
  | { kind: "refused"; code: ChatRefusal; reason: RefusalNumbers | null }
  | { kind: "fail"; problem: ArenaProblem };

export type ReportReply = { kind: "reported"; counted: boolean; hidden: boolean } | { kind: "fail"; problem: ArenaProblem };

export type FeedScopeQuery = "all" | "empire" | "city";

export interface FeedApi {
  feed(q?: { after?: number; before?: number; scope?: FeedScopeQuery }): Promise<ListReply<FeedEntry>>;
  chat(channel: ChatChannel, after?: number): Promise<ListReply<ChatEntry>>;
  say(channel: ChatChannel, text: string): Promise<PostReply>;
  report(id: number, reason: string): Promise<ReportReply>;
}

export interface FeedApiOptions {
  fetch?: typeof fetch;
  /** The account's token, read at each request; null sends none. */
  token: () => string | null;
  /** A prefix for the API; empty means the page's own origin. */
  base?: string;
}

/** How long one request may take before it counts as unreachable. */
const TIMEOUT_MS = 20_000;

const REFUSALS: readonly string[] = ["too_new", "empty", "too_long", "link", "filtered", "rate", "no_sect"];
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

interface Raw {
  status: number;
  body: Record<string, unknown>;
}

export function createFeedApi(options: FeedApiOptions): FeedApi {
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

  const list = async <T>(path: string): Promise<ListReply<T>> => {
    try {
      const raw = await call(path, "GET");
      if (raw.status !== 200 || !Array.isArray(raw.body.entries)) return { ok: false, problem: problemOf(raw) };
      return { ok: true, entries: raw.body.entries as T[] };
    } catch (e) {
      return { ok: false, problem: asProblem(e) };
    }
  };

  return {
    feed(q = {}) {
      const p = new URLSearchParams();
      if (q.after !== undefined && q.after > 0) p.set("after", String(q.after));
      if (q.before !== undefined && q.before > 0) p.set("before", String(q.before));
      if (q.scope !== undefined && q.scope !== "all") p.set("scope", q.scope);
      const s = p.toString();
      return list<FeedEntry>(`/api/feed${s === "" ? "" : `?${s}`}`);
    },

    chat(channel, after = 0) {
      return list<ChatEntry>(`/api/chat?channel=${channel}${after > 0 ? `&after=${after}` : ""}`);
    },

    async say(channel, text) {
      try {
        const raw = await call("/api/chat", "POST", { channel, text });
        if (raw.status === 201) return { kind: "sent" };
        const code = raw.body.code;
        if (typeof code === "string" && REFUSALS.includes(code)) {
          return { kind: "refused", code: code as ChatRefusal, reason: isObject(raw.body.reason) ? (raw.body.reason as unknown as RefusalNumbers) : null };
        }
        return { kind: "fail", problem: problemOf(raw) };
      } catch (e) {
        return { kind: "fail", problem: asProblem(e) };
      }
    },

    async report(id, reason) {
      try {
        const raw = await call("/api/chat/report", "POST", { id, reason });
        if (raw.status === 200 && raw.body.code === "reported") return { kind: "reported", counted: raw.body.counted === true, hidden: raw.body.hidden === true };
        return { kind: "fail", problem: problemOf(raw) };
      } catch (e) {
        return { kind: "fail", problem: asProblem(e) };
      }
    },
  };
}
