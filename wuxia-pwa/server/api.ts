// The online API's logic (ON-01), free of Cloudflare: a Request in, a Response
// out, with the store, the data, the clock and the random source passed in.
// functions/api/*.ts only pick the route and build the dependencies.
//
// The server decides: every seed is drawn here, every action runs here
// through the engine's own step(), and the client only ever sends actions.
// What it sends back never holds the log, the RNG state or the seed.
//
// Every answer is JSON with a fixed `code`. Nothing internal (messages,
// stacks) reaches the client; unexpected errors are logged and answered 500.
import { z } from "zod";
import { actionSchema } from "../src/engine/action";
import {
  type ActionType,
  type GameState,
  type LegacyState,
  LEGACY_SAVE_VERSION,
  type Protagonist,
  PROTAGONISTS,
  RUN_SAVE_VERSION,
  drawBirthCity,
  joinGame,
  memberSectId,
  loadLegacy,
  loadRun,
  newGame,
  newLegacy,
  serializeLegacy,
  serializeRun,
  step,
  withoutHistory,
  withoutSecrets,
} from "../src/engine";
import type { ArenaPools } from "../src/engine";
import type { AnnounceLine, GameData, WordFilter } from "../src/schema";
import { board, challenge, duelGet, duelPost, inbox, leaveLadder, placeAfterSleep, profile, scoresFor, shadowRowFor } from "./arena";
import { market } from "./market";
import { questCounterPlan, questRoute } from "./quest";
import type { QuestBook } from "../src/schema/quest";
import { chatGet, chatPost, chatReport } from "./chat";
import { feed, feedForStep, feedHits } from "./feed";
import type { MemberRow, ShadowRow, Store } from "./store";

export interface Deps {
  store: Store;
  data: GameData;
  /** Milliseconds since the epoch. */
  now(): number;
  /** `n` cryptographically random bytes. */
  randomBytes(n: number): Uint8Array;
  /** ON-03: the name pools (server/data.ts serverPools when absent). */
  pools?: ArenaPools;
  /** ON-04: the announcement lines (server/data.ts serverAnnounce when absent) and the chat's word filter (serverWordFilter). */
  announce?: readonly AnnounceLine[];
  wordFilter?: WordFilter;
  /** ON-07b: the secret quests (server/questData.ts serverQuests when absent). Server-only data. */
  quests?: QuestBook;
}

export type Route =
  | "health"
  | "session"
  | "run_new"
  | "act"
  // ON-03
  | "profile"
  | "board"
  | "challenge"
  | "duel"
  | "inbox"
  // ON-07c: /api/market/*, /api/auction/*, /api/mailbox/* (server/market.ts picks the sub-route)
  | "market"
  // ON-07b: /api/quest, /api/quest/choose, /api/quest/forge (server/quest.ts picks the sub-route)
  | "quest"
  // ON-04
  | "feed"
  | "chat"
  | "chat_report"
  | "not_found";

/** The largest request body accepted, in bytes. */
export const MAX_BODY_BYTES = 16 * 1024;
/** Bytes in a session token. */
export const TOKEN_BYTES = 32;
/** A character name: 1 to 16 characters (code points) after trimming. */
export const NAME_MAX = 16;

/**
 * The actions a client may send: every action of the game, decided one by
 * one. Keyed by ActionType, so a new action fails the type check until it is
 * listed here, and the tester's actions (not in ActionType) can never be.
 */
export const CLIENT_ACTIONS: Readonly<Record<ActionType, boolean>> = {
  travel: true,
  // ON-09: a journey and a night at the inn, judged by step() like the rest (roads and prices are the data's)
  journey: true,
  inn_rest: true,
  work: true,
  meditate: true,
  sleep: true,
  buy: true,
  sell: true,
  upgrade_home: true,
  equip: true,
  unequip: true,
  hunt: true,
  challenge: true,
  hunt_streak: true,
  fight: true,
  set_skill: true,
  set_belt: true,
  buy_news: true,
  use_hunter_notes: true,
  use_item: true,
  choose: true,
  talk: true,
  rumors: true,
  explore: true,
  breakthrough: true,
  learn_recipe: true,
  brew: true,
  craft: true,
  sect_exam: true,
  sect_promote: true,
  sect_offer: true,
  sect_duty: true,
  sect_exchange: true,
  sect_train: true,
  sect_breakthrough: true,
  tournament_enter: true,
  tournament_next: true,
  // ON-03: leaving the sect; neither carries a number the client could forge
  sect_leave: true,
  sect_betray: true,
  feed_pet: true,
  train_stat: true,
  // ON-08: the stable and eggs, judged by step() like every other action (a hatch is drawn here)
  pet_follow: true,
  pet_sell: true,
  pet_release: true,
  pet_arrival: true,
  egg_incubate: true,
};

const ENGINE_ACTION_TYPES: ReadonlySet<string> = new Set(actionSchema.options.map((o) => o.shape.type.value));

/**
 * The state as the client receives it: a whole GameState (every view works on
 * it, origin.protagonist included) with no log, and the RNG state and the seed
 * masked (withoutSecrets), so it cannot predict the next result.
 */
export type ClientState = GameState;

export function clientState(state: GameState): ClientState {
  return withoutSecrets(state);
}

export interface ClientGame {
  rev: number;
  protagonist: Protagonist;
  /** ON-02: the birth city (world/cities.json id); the same as `state.city`. */
  city: string;
  state: ClientState;
}

// ---------------------------------------------------------------------------
// Answers

export class Answer extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(String(body.code));
  }
}

export function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export const fail = (status: number, code: string, extra: Record<string, unknown> = {}): Answer =>
  new Answer(status, { ok: false, code, ...extra });

// ---------------------------------------------------------------------------
// Helpers

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** SHA-256 of the token text, hex. Only this is ever stored. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return toHex(new Uint8Array(digest));
}

/** A token is TOKEN_BYTES bytes, base64url without padding: 43 characters. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** The bearer token of the request: null when there is no Authorization header; 401 when it is malformed. */
function bearerOf(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (header === null) return null;
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!m || !TOKEN_PATTERN.test(m[1] ?? "")) throw fail(401, "unauthorized");
  return m[1] ?? null;
}

export async function readJson(request: Request): Promise<unknown> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > MAX_BODY_BYTES) throw fail(413, "too_large");
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BODY_BYTES) throw fail(413, "too_large");
  if (bytes.byteLength === 0) return {};
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw fail(400, "bad_json");
  }
}

/** A trimmed character name, or null when it is empty, too long or holds control or invisible format characters. */
export function cleanName(raw: string): string | null {
  const name = raw.trim();
  const length = Array.from(name).length;
  if (length < 1 || length > NAME_MAX) return null;
  if (/\p{C}/u.test(name)) return null;
  return name;
}

export interface Loaded {
  accountId: string;
  name: string | null;
  legacy: { state: LegacyState; rev: number };
  run: { state: GameState; rev: number } | null;
}

/** The account of the request's token with its game; 401 without a valid token. */
export async function authed(request: Request, deps: Deps): Promise<Loaded> {
  const token = bearerOf(request);
  if (token === null) throw fail(401, "unauthorized");
  const account = await deps.store.accountByTokenHash(await hashToken(token));
  if (!account) throw fail(401, "unauthorized");
  return loadAccount(account.id, account.name, deps);
}

/** ON-03: the account of the request's token when there is one; null without an Authorization header. */
export async function optionalAuth(request: Request, deps: Deps): Promise<Loaded | null> {
  if (request.headers.get("authorization") === null) return null;
  return authed(request, deps);
}

/**
 * ON-02: where a game stands in the world, as world_members keeps it: its
 * birth city, and the sect it is a disciple of (null before it joins one).
 */
export function memberOf(state: GameState, data: Deps["data"]): MemberRow {
  return { city: state.city, sect: state.sect.rank === "none" ? null : memberSectId(state, data) };
}

export async function loadAccount(accountId: string, name: string | null, deps: Deps): Promise<Loaded> {
  const stored = await deps.store.loadGame(accountId);
  if (!stored.legacy) throw new Error(`account ${accountId} has no legacy row`);
  const legacy = loadLegacy(stored.legacy.stateJson);
  if (!legacy.ok) throw new Error(`stored legacy of ${accountId} does not load: ${legacy.error.code}`);
  let run: Loaded["run"] = null;
  if (stored.run) {
    const r = loadRun(stored.run.stateJson);
    if (!r.ok) throw new Error(`stored run of ${accountId} does not load: ${r.error.code}`);
    run = { state: joinGame(r.run, legacy.legacy), rev: stored.run.rev };
    // ON-02: a life that began before the world has no row in it yet. Its run
    // was moved to the home city by the save migration; it gets that row now,
    // the first time it is loaded, and keeps it from then on.
    if (!stored.member) await deps.store.ensureMember(accountId, memberOf(run.state, deps.data), deps.now());
  }
  return { accountId, name, legacy: { state: legacy.legacy, rev: stored.legacy.rev }, run };
}

function gameOf(run: { state: GameState; rev: number }): ClientGame {
  return { rev: run.rev, protagonist: run.state.origin.protagonist, city: run.state.city, state: clientState(run.state) };
}

export function seedFrom(deps: Deps): number {
  const b = deps.randomBytes(4);
  return ((b[0] ?? 0) | ((b[1] ?? 0) << 8) | ((b[2] ?? 0) << 16) | ((b[3] ?? 0) << 24)) >>> 0;
}

// ---------------------------------------------------------------------------
// Routes

async function health(deps: Deps): Promise<Response> {
  await deps.store.ensureSchema(true);
  return json(200, { ok: true, code: "ok", saveVersions: { run: RUN_SAVE_VERSION, legacy: LEGACY_SAVE_VERSION } });
}

/**
 * POST /api/session. No token: a new account, `{ accountId, token }` (201).
 * A token: that account with its legacy and current run (200).
 */
async function session(request: Request, deps: Deps): Promise<Response> {
  const token = bearerOf(request);
  if (token !== null) {
    const loaded = await authed(request, deps);
    return json(200, {
      ok: true,
      code: "ok",
      accountId: loaded.accountId,
      name: loaded.name,
      legacy: loaded.legacy.state,
      game: loaded.run ? gameOf(loaded.run) : null,
    });
  }
  const newToken = toBase64Url(deps.randomBytes(TOKEN_BYTES));
  const accountId = toHex(deps.randomBytes(16));
  const legacy = newLegacy();
  await deps.store.createAccount({
    id: accountId,
    tokenHash: await hashToken(newToken),
    createdAt: deps.now(),
    legacy: { version: LEGACY_SAVE_VERSION, stateJson: serializeLegacy(legacy) },
  });
  return json(201, { ok: true, code: "created", accountId, token: newToken, name: null, legacy, game: null });
}

const runNewBody = z.object({ protagonist: z.enum(PROTAGONISTS), name: z.string().max(256) });

/** POST /api/run/new `{ protagonist, name }`: a new life with a seed the server draws. */
async function runNew(request: Request, deps: Deps): Promise<Response> {
  const loaded = await authed(request, deps);
  const body = runNewBody.safeParse(await readJson(request));
  if (!body.success) throw fail(400, "bad_request");
  const name = cleanName(body.data.name);
  if (name === null) throw fail(400, "bad_name");
  if (loaded.run) throw fail(409, "run_exists", { game: gameOf(loaded.run) });

  // ON-01 has no way for a life to end, so a run row is never removed and an
  // account without one has never begun a life: newGame on its (first) legacy.
  // Once phase 6B can end a life, a new one here comes from startNewRun.
  //
  // ON-02: the birth city is drawn here too, weighted toward the cities with
  // fewer players, from random bytes drawn after the seed. The client cannot
  // name it (the body's other keys are dropped) and never sees the draw.
  const seed = seedFrom(deps);
  const city = drawBirthCity(deps.data, await deps.store.cityCounts(), seedFrom(deps));
  const state = withoutHistory(newGame(deps.data, { seed, protagonist: body.data.protagonist, city, legacy: loaded.legacy.state }));
  const rev = loaded.legacy.rev + 1;
  const saved = await deps.store.createRun(loaded.accountId, {
    name,
    run: { version: RUN_SAVE_VERSION, stateJson: serializeRun(state) },
    legacy: { version: LEGACY_SAVE_VERSION, stateJson: serializeLegacy(state.legacy) },
    expectedRev: loaded.legacy.rev,
    rev,
    now: deps.now(),
    member: { city, sect: null },
  });
  if (!saved) {
    const now = await loadAccount(loaded.accountId, loaded.name, deps);
    throw fail(409, "run_exists", { game: now.run ? gameOf(now.run) : null });
  }
  return json(201, { ok: true, code: "created", name, ...gameOf({ state, rev }) });
}

const actBody = z.object({ rev: z.int().nonnegative(), action: z.unknown() });

/** POST /api/act `{ rev, action }`: one action through the engine's step(). */
async function act(request: Request, deps: Deps): Promise<Response> {
  const loaded = await authed(request, deps);
  const body = actBody.safeParse(await readJson(request));
  if (!body.success) throw fail(400, "bad_request");

  const raw = body.data.action;
  const type = typeof raw === "object" && raw !== null && "type" in raw ? (raw as { type: unknown }).type : undefined;
  if (typeof type === "string" && ENGINE_ACTION_TYPES.has(type) && CLIENT_ACTIONS[type as ActionType] !== true) {
    throw fail(403, "forbidden_action");
  }
  const parsed = actionSchema.safeParse(raw);
  if (!parsed.success) throw fail(400, "invalid_action");

  const run = loaded.run;
  if (!run) throw fail(404, "no_run");
  if (body.data.rev !== run.rev) throw fail(409, "stale_rev", { rev: run.rev, state: clientState(run.state) });

  const result = step(run.state, deps.data, parsed.data);
  if (!result.ok) return json(200, { ok: false, code: "refused", reason: result.reason, rev: run.rev });

  const next = withoutHistory(result.state);
  const rev = run.rev + 1;
  // ON-02: joining a sect (or anything else that changes it) moves the world row with the step.
  const before = memberOf(run.state, deps.data);
  const after = memberOf(next, deps.data);
  // ON-03: sleeping leaves a shadow; the step's results may earn scores. Both
  // are written with the step, so a step that is not saved writes neither.
  const sleeping = parsed.data.type === "sleep";
  const sectMoved = after.sect !== before.sect;
  const oldShadow: ShadowRow | null = sleeping || sectMoved ? await deps.store.loadShadow(loaded.accountId) : null;
  const shadow = sleeping ? shadowRowFor(loaded.accountId, next, loaded.name ?? "", deps) : undefined;
  const scores = scoresFor(run.state, next, parsed.data, result.events, deps, after.sect);
  // ON-04: what the step announces to the realm, written with it.
  const feedBatch = await feedForStep(deps, loaded.accountId, loaded.name ?? "", next.city, feedHits(deps, run.state, next, result.events, before.sect, after.sect));
  // ON-07b: the secret quests' counters this step moves, written with it (a
  // step that is not saved counts nothing). Counting is not money: a failure
  // to read is logged and the step goes on uncounted.
  let questBatch: Awaited<ReturnType<typeof questCounterPlan>> = [];
  try {
    questBatch = await questCounterPlan(deps, loaded.accountId, run.rev, run.state, next, parsed.data, result.events);
  } catch (err) {
    console.error("quest counters failed", err);
  }
  const saved = await deps.store.saveStep(loaded.accountId, {
    run: { version: RUN_SAVE_VERSION, stateJson: serializeRun(next) },
    legacy: { version: LEGACY_SAVE_VERSION, stateJson: serializeLegacy(next.legacy) },
    expectedRev: run.rev,
    rev,
    now: deps.now(),
    ...(sectMoved ? { member: after } : {}),
    ...(shadow ? { shadow } : {}),
    ...(scores.length > 0 ? { scores } : {}),
    ...(feedBatch ? { feed: feedBatch } : {}),
    ...(questBatch.length > 0 ? { quest: questBatch } : {}),
  });
  if (!saved) {
    // Another request from the same rev was saved first.
    const now = await loadAccount(loaded.accountId, loaded.name, deps);
    throw fail(409, "stale_rev", now.run ? { rev: now.run.rev, state: clientState(now.run.state) } : {});
  }
  // ON-03: the ladders follow: a disciple who slept stands on their sect's
  // ladder; one who left their sect loses their place at once.
  if (sectMoved && !sleeping) await leaveLadder(deps, loaded.accountId, oldShadow);
  if (shadow) await placeAfterSleep(deps, loaded.accountId, oldShadow, shadow);
  return json(200, { ok: true, code: "ok", rev, state: clientState(next), events: result.events });
}

const METHODS: Record<Route, readonly string[]> = {
  health: ["GET"],
  session: ["POST"],
  run_new: ["POST"],
  act: ["POST"],
  profile: ["GET"],
  board: ["GET"],
  challenge: ["POST"],
  duel: ["GET", "POST"],
  inbox: ["GET"],
  market: ["GET", "POST"],
  quest: ["GET", "POST"],
  feed: ["GET"],
  chat: ["GET", "POST"],
  chat_report: ["POST"],
  not_found: [],
};

/** Answers one API request. Never throws. */
export async function handle(route: Route, request: Request, deps: Deps): Promise<Response> {
  try {
    if (route === "not_found") throw fail(404, "not_found");
    if (!METHODS[route].includes(request.method)) throw fail(405, "method_not_allowed");
    if (route !== "health") await deps.store.ensureSchema();
    switch (route) {
      case "health":
        return await health(deps);
      case "session":
        return await session(request, deps);
      case "run_new":
        return await runNew(request, deps);
      case "act":
        return await act(request, deps);
      case "profile":
        return await profile(request, deps);
      case "board":
        return await board(request, deps);
      case "challenge":
        return await challenge(request, deps);
      case "duel":
        return await (request.method === "GET" ? duelGet(request, deps) : duelPost(request, deps));
      case "inbox":
        return await inbox(request, deps);
      case "market":
        return await market(request, deps);
      case "quest":
        return await questRoute(request, deps);
      case "feed":
        return await feed(request, deps);
      case "chat":
        return await (request.method === "GET" ? chatGet(request, deps) : chatPost(request, deps));
      case "chat_report":
        return await chatReport(request, deps);
    }
  } catch (err) {
    if (err instanceof Answer) return json(err.status, err.body);
    console.error("api error", route, err);
    return json(500, { ok: false, code: "internal" });
  }
}
