// ON-04 part 2 on the server: the realm's chat, in three channels.
//
//   GET  /api/chat?channel=&after=   the newest lines of a channel above `after`, oldest first
//   POST /api/chat { channel, text } one line; refused with a reason or written
//   POST /api/chat/report { id, reason }
//                                    reports a line; one report per account and line,
//                                    and a line reported by enough accounts is hidden from all
//
// channel is "empire", "city" (the player's birth city) or "sect" (the player's
// sect). The server keys a channel by what the player is, never by what the
// client names, so nobody can read or write a channel that is not theirs.
// What a client gets holds no account id: a line's author is a public id
// (null before their first night), and a disciple of a sect with sealed lips
// speaks under an alias in every channel.
//
// The rules a line passes before it is written, each with its own refusal:
//   too_new    the life has not reached the channel's minimum game day (data)
//   empty      nothing left once repeated spaces are cut
//   too_long   more than chat.maxChars characters
//   link       a link or an address (world/wordfilter.json `fragments`)
//   filtered   a word of world/wordfilter.json (nothing is starred out: it is refused)
//   rate       chat.rate.max lines from this account in chat.rate.windowSeconds
//   no_sect    the sect channel of a player with no sect
import { z } from "zod";
import { memberSectId } from "../src/engine";
import type { ChatChannel, WordFilter } from "../src/schema";
import { CHAT_CHANNELS } from "../src/schema";
import { authed, type Deps, fail, json, readJson } from "./api";
import { serverWordFilter } from "./data";
import { whoIs } from "./feed";

const chatOf = (deps: Deps) => deps.data.world.empire.chat;
const filterOf = (deps: Deps): WordFilter => deps.wordFilter ?? serverWordFilter;

// ---------------------------------------------------------------------------
// The text

/** Control characters, and invisible format characters (zero width, bidi marks). */
const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;

/** The line as it will be written: invisible characters out, every run of spaces one space, trimmed. */
export function cleanText(raw: string): string {
  return raw.replace(INVISIBLE, (c) => (c === "\n" || c === "\t" ? " " : "")).replace(/\s+/gu, " ").trim();
}

/** Letters that stand for others in a disguised word, read as the letters they imitate. */
const LEET: Readonly<Record<string, string>> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s" };

/** A run of one letter shortened to one: "fuuuck" and "fuck" read alike. */
const squash = (s: string): string => s.replace(/(.)\1+/gu, "$1");

/** The Latin words of a text, lower case, a spelled-out word ("f u c k") joined. */
function latinWords(text: string): string[] {
  const read = Array.from(text.toLowerCase(), (c) => LEET[c] ?? c).join("");
  const tokens = read.split(/[^a-z]+/u).filter((t) => t !== "");
  const out: string[] = [];
  let spelled = "";
  const flush = () => {
    if (spelled.length > 1) out.push(spelled);
    spelled = "";
  };
  for (const t of tokens) {
    out.push(t);
    if (t.length === 1) spelled += t;
    else flush();
  }
  flush();
  return out;
}

/** Why a (cleaned) line is refused by the word filter, or null. */
export function filterVerdict(text: string, filter: WordFilter): "link" | "filtered" | null {
  const flat = text.toLowerCase().replace(/\s+/gu, "");
  if (filter.fragments.some((f) => flat.includes(f.toLowerCase().replace(/\s+/gu, "")))) return "link";
  if (filter.thai.some((w) => flat.includes(w.replace(/\s+/gu, "")))) return "filtered";
  const banned = new Set(filter.latin.map(squash));
  if (latinWords(text).some((w) => banned.has(squash(w)))) return "filtered";
  return null;
}

// ---------------------------------------------------------------------------
// Channels

/** The channel keys a player may read, by the name the client gives them. A channel they do not belong to is missing. */
async function channelsOf(deps: Deps, loaded: Awaited<ReturnType<typeof authed>>): Promise<Partial<Record<ChatChannel, string>>> {
  const state = loaded.run?.state;
  if (!state) return { empire: "empire" };
  const sect = state.sect.rank === "none" ? null : memberSectId(state, deps.data);
  return { empire: "empire", city: `city:${state.city}`, ...(sect !== null ? { sect: `sect:${sect}` } : {}) };
}

const channelName = z.enum(CHAT_CHANNELS);

/** One line as the client gets it. */
export interface ChatEntry {
  id: number;
  at: number;
  name: string;
  text: string;
  /** Opens the author's card; null before their first night. */
  publicId: string | null;
  /** The viewer wrote it. */
  you: boolean;
}

/** GET /api/chat?channel=&after= */
export async function chatGet(request: Request, deps: Deps): Promise<Response> {
  const cfg = chatOf(deps);
  const loaded = await authed(request, deps);
  const url = new URL(request.url);
  const name = channelName.safeParse(url.searchParams.get("channel") ?? "empire");
  if (!name.success) throw fail(400, "bad_request");
  const key = (await channelsOf(deps, loaded))[name.data];
  if (key === undefined) throw fail(409, "no_sect");
  const raw = Number(url.searchParams.get("after") ?? "0");
  const after = Number.isSafeInteger(raw) && raw > 0 ? raw : 0;
  const rows = await deps.store.feed.chatPage(key, after, cfg.pageSize, cfg.reports.hideAt);
  const entries: ChatEntry[] = rows.map((r) => ({ id: r.id, at: r.at, name: r.name, text: r.text, publicId: r.publicId, you: r.accountId === loaded.accountId }));
  return json(200, { ok: true, code: "ok", channel: name.data, entries, pageSize: cfg.pageSize });
}

const postBody = z.strictObject({ channel: channelName, text: z.string().max(2000) });

/** POST /api/chat { channel, text } */
export async function chatPost(request: Request, deps: Deps): Promise<Response> {
  const cfg = chatOf(deps);
  const loaded = await authed(request, deps);
  const body = postBody.safeParse(await readJson(request));
  if (!body.success) throw fail(400, "bad_request");
  const run = loaded.run;
  if (!run) throw fail(404, "no_run");
  const channel = body.data.channel;
  const key = (await channelsOf(deps, loaded))[channel];
  if (key === undefined) throw fail(409, "no_sect", { reason: { code: "no_sect" } });

  const need = cfg.minDays[channel];
  if (run.state.day < need) throw fail(403, "too_new", { reason: { code: "too_new", minDay: need, day: run.state.day } });
  const text = cleanText(body.data.text);
  if (text === "") throw fail(400, "empty", { reason: { code: "empty" } });
  if (Array.from(text).length > cfg.maxChars) throw fail(400, "too_long", { reason: { code: "too_long", max: cfg.maxChars } });
  const verdict = filterVerdict(text, filterOf(deps));
  if (verdict) throw fail(422, verdict, { reason: { code: verdict } });
  const now = deps.now();
  const recent = await deps.store.feed.chatSince(loaded.accountId, now - cfg.rate.windowSeconds * 1000);
  if (recent >= cfg.rate.max) throw fail(429, "rate", { reason: { code: "rate", max: cfg.rate.max, windowSeconds: cfg.rate.windowSeconds } });

  // The name told: the character's, or an alias for a disciple of a sect with sealed lips.
  const sect = run.state.sect.rank === "none" ? null : memberSectId(run.state, deps.data);
  const who = await whoIs(deps, loaded.accountId, loaded.name ?? "", sect);
  await deps.store.feed.addChat({ at: now, channel: key, accountId: loaded.accountId, name: who.name, text }, cfg.keep);
  return json(201, { ok: true, code: "created" });
}

const reportBody = z.strictObject({ id: z.int().positive(), reason: z.string().max(40) });

/** POST /api/chat/report { id, reason } */
export async function chatReport(request: Request, deps: Deps): Promise<Response> {
  const cfg = chatOf(deps);
  const loaded = await authed(request, deps);
  const body = reportBody.safeParse(await readJson(request));
  if (!body.success || !cfg.reports.reasons.includes(body.data.reason)) throw fail(400, "bad_request");
  const line = await deps.store.feed.chatOf(body.data.id);
  const mine = Object.values(await channelsOf(deps, loaded));
  // A line of a channel the reporter cannot read is not theirs to report, and does not exist for them.
  if (!line || !mine.includes(line.channel)) throw fail(404, "not_found");
  if (line.accountId === loaded.accountId) throw fail(409, "own_line");
  const r = await deps.store.feed.report({ reporter: loaded.accountId, chatId: line.id, reason: body.data.reason, at: deps.now() });
  return json(200, { ok: true, code: "reported", counted: r.counted, hidden: r.total >= cfg.reports.hideAt });
}
