// ON-03 parts 2 to 4 on the server: shadows, the character card, the sects'
// ladders, duels and the boards. The rules are the engine's (src/engine/
// arena.ts); this file reads and writes the store and answers the routes:
//
//   GET  /api/profile/:publicId         a player's card (public fields only)
//   GET  /api/board/:board?scope=&tier=&page=
//                                       a page of a board; the ladder board's
//                                       scope is a sect, the others' a city or "empire"
//   POST /api/challenge { rank } | { publicId }
//                                       starts a duel against a place of the
//                                       challenger's ladder, or a traitor of their sect
//   GET  /api/duel                      the current (or last) duel
//   POST /api/duel { seq, command } | { seq, forfeit: true }
//                                       one turn of it, decided here
//   GET  /api/inbox?after=              what happened while the player was away
//
// What a client gets never holds an account id, a token, a seed, an RNG
// state, a bag or coins. A challenge writes at most (turns + 4) rows: its
// duel row once at the start and once a turn, and at the end at most the
// ladder, one inbox line and one score (tests/on03_arena.test.ts counts them).
import { z } from "zod";
import { actionSchema } from "../src/engine/action";
import {
  aliasFor,
  arenaOf,
  beginDuel,
  type ChallengeRefusal,
  duelData,
  type DuelFoe,
  duelFoe,
  duelOutcome,
  duelScores,
  duelTurn,
  fightView,
  type FightView,
  fillLine,
  findBoard,
  huntBelowTier,
  findSectProfile,
  type GameState,
  type Ladder,
  ladderChallengeRefusal,
  type LadderEntry,
  newLadder,
  npcPortrait,
  npcShadow,
  placeOn,
  quotaUsed,
  rankOf,
  sameEntry,
  sealedLips,
  shownEquipment,
  sectSeen,
  serverDay,
  serverDayEnds,
  shadowOf,
  type ShadowPayload,
  shadowPortrait,
  type StepEvent,
  stepScores,
  swapRanks,
  takeOff,
  traitorTo,
  type Action,
} from "../src/engine";
import type { BoardScope, GameData, SectRank } from "../src/schema";
import { authed, type Deps, fail, json, optionalAuth, readJson, seedFrom, toBase64Url } from "./api";
import { serverPools } from "./data";
import { feedForLadderTop } from "./feed";
import { type BoardWrite, type DuelEnd, type DuelRow, type LadderRow, type NewsRow, SEALED_SCOPE, type ShadowRow } from "./store";

const poolsOf = (deps: Deps) => deps.pools ?? serverPools;

/** Bytes of a public id: 16, as base64url (22 characters). */
export const PUBLIC_ID_BYTES = 16;
const PUBLIC_ID = /^[A-Za-z0-9_-]{22}$/;
/** How many times a ladder write is tried again when another request moved the ladder first. */
const LADDER_TRIES = 6;
/** Inbox lines in one answer. */
export const INBOX_PAGE = 30;

// ---------------------------------------------------------------------------
// Types the screens read (re-exported for the client by src/platform later)

export interface PublicRank {
  board: string;
  scope: BoardScope;
  /** The sect (ladder), the city, or null for the empire. */
  where: string | null;
  /** The ladder's tier; null for the other boards. */
  tier: string | null;
  rank: number;
  /** null on the ladder (it has an order, not a score). */
  score: number | null;
}

export interface ProfileView {
  publicId: string;
  name: string;
  portrait: string;
  protagonist: ShadowPayload["protagonist"];
  realm: number;
  tier: string;
  /** null for none, or for the hidden sect to a viewer who has not met it. */
  sect: string | null;
  sectRank: SectRank;
  /** The birth city; null for the hidden sect's disciples. */
  city: string | null;
  /** Every worn slot by name (the sect token and any later slot included). */
  equipment: Record<string, string | null>;
  loadout: (string | null)[];
  pet: ShadowPayload["pet"];
  stigma: number;
  ranks: PublicRank[];
  wins: number;
  losses: number;
  updatedAt: number;
}

export interface BoardEntryView {
  rank: number;
  /** null for a disciple the server made. */
  publicId: string | null;
  name: string;
  portrait: string;
  realm: number;
  sect: string | null;
  /** null on the ladder. */
  score: number | null;
  /** The viewer's own place. */
  you: boolean;
  /** The viewer may challenge this place now (the ladder only). */
  challenge: boolean;
}

export interface QuotaView {
  used: number;
  daily: number;
  /** When the server's day ends and the count starts again (ms since the epoch). */
  resetsAt: number;
}

export interface BoardView {
  board: string;
  name: string;
  scope: BoardScope;
  where: string | null;
  tier: string | null;
  page: number;
  pageSize: number;
  entries: BoardEntryView[];
  /** The viewer on this board: their place (null when not on it) and, on the ladder, their challenges today. */
  me: { rank: number | null; score: number | null; quota: QuotaView | null } | null;
}

export interface DuelOpponent {
  name: string;
  portrait: string;
  realm: number;
  npc: boolean;
  publicId: string | null;
  /** Their place when the duel began (a ladder duel). */
  rank: number | null;
}

export interface DuelResult {
  outcome: "won" | "lost";
  forfeit: boolean;
  /** The two places changed over. */
  swapped: boolean;
  /** Won, but one of the two places had changed hands meanwhile: nothing was changed over. */
  ladderMoved: boolean;
  /** The challenger's place after the duel (a ladder duel). */
  rank: number | null;
}

export interface DuelView {
  seq: number;
  status: "active" | "done";
  mode: "ladder" | "hunt";
  opponent: DuelOpponent;
  myRank: number | null;
  /** The fight as the battle screen draws it; null once over. */
  fight: FightView | null;
  /** The opponent as the engine knows it (its numbers and skills). */
  foe: DuelFoe;
  result: DuelResult | null;
}

export interface InboxEntry {
  id: number;
  at: number;
  kind: string;
  text: string;
  by: { name: string; publicId: string | null } | null;
  rank: number | null;
}

// ---------------------------------------------------------------------------
// Shadows: written on sleeping (api.ts act)

/** The shadow row of `state` for the store; its public id is kept when one exists. */
export function shadowRowFor(accountId: string, state: GameState, name: string, deps: Deps): ShadowRow {
  const payload = shadowOf(state, deps.data, name);
  return {
    accountId,
    publicId: toBase64Url(deps.randomBytes(PUBLIC_ID_BYTES)),
    tier: payload.tier,
    city: payload.city,
    sect: payload.sect,
    payloadJson: JSON.stringify(payload),
    updatedAt: deps.now(),
  };
}

/** Where a player's scores go: their city, or nowhere a city shows (the hidden sect). */
export const scopeFor = (data: GameData, city: string, sect: string | null): string => (sealedLips(data, sect) ? SEALED_SCOPE : city);

/** The scores a step earned, for the store. */
export function scoresFor(before: GameState, after: GameState, action: Action, events: readonly StepEvent[], deps: Deps, sect: string | null): BoardWrite[] {
  const scope = scopeFor(deps.data, after.city, sect);
  return stepScores(before, after, action, events, deps.data).map((s) => ({ ...s, scope }));
}

const parsePayload = (row: { payloadJson: string }): ShadowPayload => JSON.parse(row.payloadJson) as ShadowPayload;

/** The name the world knows a shadow by: its alias in the hidden sect. */
export function publicName(payload: ShadowPayload, publicId: string, deps: Deps): string {
  return sealedLips(deps.data, payload.sect) ? aliasFor(publicId, poolsOf(deps).alias) : payload.name;
}

// ---------------------------------------------------------------------------
// Ladders

const ladderOf = (row: LadderRow): Ladder => ({
  sect: row.sect,
  tier: row.tier,
  seed: row.seed,
  nextNpc: row.nextNpc,
  entries: JSON.parse(row.entriesJson) as LadderEntry[],
});

const rowOf = (l: Ladder, ver: number): LadderRow => ({
  sect: l.sect,
  tier: l.tier,
  ver,
  seed: l.seed,
  nextNpc: l.nextNpc,
  entriesJson: JSON.stringify(l.entries),
});

/** The ladder of a sect and tier, made (with the server's seed) the first time it is asked for. */
async function ensureLadder(deps: Deps, sect: string, tier: string): Promise<{ ladder: Ladder; ver: number }> {
  for (let i = 0; i < LADDER_TRIES; i++) {
    const row = await deps.store.loadLadder(sect, tier);
    if (row) return { ladder: ladderOf(row), ver: row.ver };
    const made = newLadder(deps.data, sect, tier, seedFrom(deps));
    if (await deps.store.putLadder(rowOf(made, 1), null)) return { ladder: made, ver: 1 };
  }
  throw new Error(`ladder ${sect}/${tier} could not be made`);
}

/** Changes a ladder with `change` (null: nothing to change), trying again when another write came first. */
async function changeLadder(deps: Deps, sect: string, tier: string, change: (l: Ladder) => Ladder | null): Promise<void> {
  for (let i = 0; i < LADDER_TRIES; i++) {
    const { ladder, ver } = await ensureLadder(deps, sect, tier);
    const next = change(ladder);
    if (next === null) return;
    if (await deps.store.putLadder(rowOf(next, ver + 1), ver)) return;
  }
  throw new Error(`ladder ${sect}/${tier} kept moving`);
}

/**
 * After a sleep was saved with a new shadow: the player stands on the ladder
 * of their sect and tier, and on no other. Writes only what changed.
 */
export async function placeAfterSleep(deps: Deps, accountId: string, before: ShadowRow | null, after: ShadowRow): Promise<void> {
  const arena = arenaOf(deps.data);
  if (before?.sect && (before.sect !== after.sect || before.tier !== after.tier)) {
    await changeLadder(deps, before.sect, before.tier, (l) => takeOff(l, accountId, arena));
  }
  if (after.sect) await changeLadder(deps, after.sect, after.tier, (l) => placeOn(l, accountId));
}

/** The player left their sect: their place goes back to a made disciple at once. */
export async function leaveLadder(deps: Deps, accountId: string, shadow: ShadowRow | null): Promise<void> {
  if (!shadow?.sect) return;
  await changeLadder(deps, shadow.sect, shadow.tier, (l) => takeOff(l, accountId, arenaOf(deps.data)));
}

// ---------------------------------------------------------------------------
// Seeing the hidden sect

/** Whether `viewer` may see that someone belongs to `sect` (the hidden sect only once met). */
function sectVisible(deps: Deps, viewer: GameState | null, sect: string | null): boolean {
  if (sect === null) return true;
  const profile = findSectProfile(deps.data, sect);
  if (!profile || profile.standing !== "hidden") return true;
  return viewer !== null && sectSeen(viewer, profile);
}

// ---------------------------------------------------------------------------
// The card

function pathParam(request: Request, prefix: string): string {
  const path = new URL(request.url).pathname;
  const at = path.indexOf(prefix);
  return at < 0 ? "" : decodeURIComponent(path.slice(at + prefix.length).split("/")[0] ?? "");
}

async function defenceRecord(deps: Deps, accountId: string): Promise<{ wins: number; losses: number }> {
  const c = await deps.store.inboxCounts(accountId);
  const n = (k: string) => c[k] ?? 0;
  return { wins: n("news_kept_rank") + n("hunted_lost"), losses: n("news_lost_rank") + n("hunted_won") };
}

/** GET /api/profile/:publicId */
export async function profile(request: Request, deps: Deps): Promise<Response> {
  const publicId = pathParam(request, "/api/profile/");
  if (!PUBLIC_ID.test(publicId)) throw fail(404, "not_found");
  const row = await deps.store.shadowByPublicId(publicId);
  if (!row) throw fail(404, "not_found");
  const viewer = (await optionalAuth(request, deps))?.run?.state ?? null;
  const p = parsePayload(row);
  const data = deps.data;
  const visible = sectVisible(deps, viewer, p.sect);
  const sealed = sealedLips(data, p.sect);

  const ranks: PublicRank[] = [];
  let champion = false;
  if (p.sect !== null && visible) {
    const l = await deps.store.loadLadder(p.sect, p.tier);
    const rank = l ? rankOf(ladderOf(l).entries, row.accountId) : null;
    const ladderBoard = arenaOf(data).boards.find((b) => b.measure.kind === "ladder");
    if (rank !== null && ladderBoard) ranks.push({ board: ladderBoard.id, scope: "sect", where: p.sect, tier: p.tier, rank, score: null });
    champion = rank === 1;
  }
  for (const b of arenaOf(data).boards) {
    for (const scope of b.scopes) {
      if (scope === "sect" || (scope === "city" && sealed)) continue;
      const where = scope === "city" ? row.city : null;
      const r = await deps.store.boardRank(b.id, where, row.accountId);
      if (r) ranks.push({ board: b.id, scope, where, tier: null, rank: r.rank, score: r.score });
    }
  }
  const duel = await deps.store.loadDuel(row.accountId);
  const def = await defenceRecord(deps, row.accountId);
  // ON-07a: the hidden sect's disciples show no relic
  const equipment = shownEquipment(p, data);
  if (!visible && "sectToken" in equipment) equipment.sectToken = null;
  const view: ProfileView = {
    publicId,
    name: publicName(p, publicId, deps),
    portrait: shadowPortrait(visible ? p : { ...p, sect: null }, data, champion),
    protagonist: p.protagonist,
    realm: p.realm,
    tier: p.tier,
    sect: visible ? p.sect : null,
    sectRank: visible ? p.rank : "none",
    city: sealed ? null : p.city,
    equipment,
    loadout: [...p.loadout],
    pet: p.pet,
    stigma: p.stigma,
    ranks,
    wins: (duel?.wins ?? 0) + def.wins,
    losses: (duel?.losses ?? 0) + def.losses,
    updatedAt: row.updatedAt,
  };
  return json(200, { ok: true, code: "ok", profile: view });
}

// ---------------------------------------------------------------------------
// Boards

interface Placed {
  rank: number;
  entry: LadderEntry;
  payload: ShadowPayload;
  publicId: string | null;
  accountId: string | null;
}

/** Every place of a ladder with its shadow (made disciples from the seed; players from their rows). */
async function placesOf(deps: Deps, ladder: Ladder): Promise<Placed[]> {
  const ids = ladder.entries.flatMap((e) => ("a" in e ? [e.a] : []));
  const rows = new Map((await deps.store.shadowsOf(ids)).map((r) => [r.accountId, r]));
  return ladder.entries.map((entry, i) => {
    if ("n" in entry) {
      return { rank: i + 1, entry, payload: npcShadow(deps.data, poolsOf(deps), ladder, entry), publicId: null, accountId: null };
    }
    const row = rows.get(entry.a);
    const payload = row ? parsePayload(row) : npcShadow(deps.data, poolsOf(deps), ladder, { n: -1, p: 0 });
    return { rank: i + 1, entry, payload, publicId: row?.publicId ?? null, accountId: entry.a };
  });
}

function placeView(deps: Deps, p: Placed, viewerId: string | null, canChallenge: boolean): BoardEntryView {
  const npc = p.accountId === null;
  return {
    rank: p.rank,
    publicId: p.publicId,
    name: npc || p.publicId === null ? p.payload.name : publicName(p.payload, p.publicId, deps),
    portrait: npc ? npcPortrait(p.payload.sect ?? "", p.payload.protagonist, deps.data.artManifest) : shadowPortrait(p.payload, deps.data, p.rank === 1),
    realm: p.payload.realm,
    sect: p.payload.sect,
    score: null,
    you: viewerId !== null && p.accountId === viewerId,
    challenge: canChallenge,
  };
}

function quotaView(deps: Deps, duel: DuelRow | null): QuotaView {
  const arena = arenaOf(deps.data);
  const today = serverDay(deps.now(), arena);
  return {
    used: quotaUsed(duel ? { day: duel.quotaDay, used: duel.quotaUsed } : null, today),
    daily: arena.ladder.daily,
    resetsAt: serverDayEnds(today, arena),
  };
}

const pageOf = (raw: string | null): number => {
  const n = Number(raw ?? "0");
  return Number.isInteger(n) && n >= 0 && n <= 10_000 ? n : 0;
};

/** GET /api/board/:board?scope=&tier=&page= */
export async function board(request: Request, deps: Deps): Promise<Response> {
  const data = deps.data;
  const arena = arenaOf(data);
  const def = findBoard(data, pathParam(request, "/api/board/"));
  if (!def) throw fail(404, "not_found");
  const url = new URL(request.url);
  const viewer = await optionalAuth(request, deps);
  const viewerState = viewer?.run?.state ?? null;
  const page = pageOf(url.searchParams.get("page"));
  const size = arena.pageSize;
  let scopeParam = url.searchParams.get("scope");

  if (def.measure.kind === "ladder") {
    // The scope is a sect; the viewer's own by default.
    const myShadow = viewer ? await deps.store.loadShadow(viewer.accountId) : null;
    scopeParam ??= myShadow?.sect ?? null;
    const profile = scopeParam === null ? undefined : findSectProfile(data, scopeParam);
    if (!profile || !sectVisible(deps, viewerState, profile.id)) throw fail(404, "not_found");
    const tierParam = url.searchParams.get("tier") ?? (myShadow?.sect === profile.id ? myShadow.tier : null) ?? data.realms[0]?.stage ?? "";
    if (!data.realms.some((r) => r.stage === tierParam)) throw fail(400, "bad_request");
    const { ladder } = await ensureLadder(deps, profile.id, tierParam);
    const places = await placesOf(deps, ladder);
    const viewerId = viewer?.accountId ?? null;
    const mine = viewerId === null ? null : rankOf(ladder.entries, viewerId);
    const onIt = mine !== null && myShadow?.sect === profile.id && myShadow.tier === tierParam;
    const duel = onIt && viewerId !== null ? await deps.store.loadDuel(viewerId) : null;
    const quota = onIt ? quotaView(deps, duel) : null;
    const free = quota !== null && quota.used < quota.daily && !(duel?.status === "active" && !stale(deps, duel));
    const entries = places.slice(page * size, page * size + size).map((p) => {
      const can = free && ladderChallengeRefusal(arena, mine, p.rank, ladder.entries.length, false) === null;
      return placeView(deps, p, viewerId, can);
    });
    const view: BoardView = {
      board: def.id,
      name: def.name,
      scope: "sect",
      where: profile.id,
      tier: tierParam,
      page,
      pageSize: size,
      entries,
      me: viewer ? { rank: onIt ? mine : null, score: null, quota } : null,
    };
    return json(200, { ok: true, code: "ok", board: view });
  }

  // The other boards: "empire", or a city id (the viewer's city by default).
  let scope: BoardScope;
  let where: string | null;
  if (scopeParam === "empire" || (scopeParam === null && !def.scopes.includes("city"))) {
    scope = "empire";
    where = null;
  } else {
    scope = "city";
    where = scopeParam ?? viewerState?.city ?? null;
    if (where === null || !data.world.cities.some((c) => c.id === where)) throw fail(400, "bad_request");
  }
  if (!def.scopes.includes(scope)) throw fail(400, "bad_scope");
  const rows = await deps.store.boardPage(def.id, where, size, page * size);
  const entries: BoardEntryView[] = rows.map((r, i) => {
    const p = parsePayload(r);
    const visible = sectVisible(deps, viewerState, p.sect);
    return {
      rank: page * size + i + 1,
      publicId: r.publicId,
      name: publicName(p, r.publicId, deps),
      portrait: shadowPortrait(visible ? p : { ...p, sect: null }, data, false),
      realm: p.realm,
      sect: visible ? p.sect : null,
      score: r.score,
      you: viewer?.accountId === r.accountId,
      challenge: false,
    };
  });
  let me: BoardView["me"] = null;
  if (viewer) {
    const r = await deps.store.boardRank(def.id, where, viewer.accountId);
    me = { rank: r?.rank ?? null, score: r?.score ?? null, quota: null };
  }
  const view: BoardView = { board: def.id, name: def.name, scope, where, tier: null, page, pageSize: size, entries, me };
  return json(200, { ok: true, code: "ok", board: view });
}

// ---------------------------------------------------------------------------
// Duels

type DuelTarget = { kind: "npc"; n: number; p: number } | { kind: "player"; accountId: string; publicId: string };

/** What the duel row keeps besides its seq and counts. */
interface DuelDoc {
  mode: "ladder" | "hunt";
  sect: string;
  tier: string;
  myRank: number | null;
  targetRank: number | null;
  target: DuelTarget;
  opponent: DuelOpponent;
  /** The challenger's name as the defender's news gives it. */
  myName: string;
  myPublicId: string;
  /** The challenger's board scope (their city, or none for the hidden sect). */
  myScope: string;
  foe: DuelFoe;
  state: GameState;
  result: DuelResult | null;
}

const stale = (deps: Deps, row: DuelRow): boolean => deps.now() - row.updatedAt > arenaOf(deps.data).ladder.staleMinutes * 60_000;

function duelView(deps: Deps, row: DuelRow, doc: DuelDoc): DuelView {
  return {
    seq: row.seq,
    status: row.status,
    mode: doc.mode,
    opponent: doc.opponent,
    myRank: doc.myRank,
    fight: row.status === "active" ? fightView(doc.state, duelData(deps.data, doc.foe)) : null,
    foe: doc.foe,
    result: doc.result,
  };
}

const refused = (status: number, r: ChallengeRefusal | { code: string }): never => {
  throw fail(status, r.code, { reason: r });
};

const challengeBody = z.union([z.strictObject({ rank: z.int().positive() }), z.strictObject({ publicId: z.string().regex(PUBLIC_ID) })]);

/** POST /api/challenge { rank } | { publicId } */
export async function challenge(request: Request, deps: Deps): Promise<Response> {
  const data = deps.data;
  const arena = arenaOf(data);
  const loaded = await authed(request, deps);
  const body = challengeBody.safeParse(await readJson(request));
  if (!body.success) throw fail(400, "bad_request");
  const run = loaded.run;
  if (!run) throw fail(404, "no_run");
  const myShadow = await deps.store.loadShadow(loaded.accountId);
  const mySect = run.state.sect.rank === "none" ? null : (run.state.sect.id ?? null);
  // A disciple stands on a ladder from their first night in the sect.
  if (!myShadow || mySect === null || myShadow.sect !== mySect) refused(409, { code: "not_on_ladder" });
  const me = myShadow as ShadowRow;
  const myPayload = parsePayload(me);

  const now = deps.now();
  const today = serverDay(now, arena);
  const old = await deps.store.loadDuel(loaded.accountId);
  if (old?.status === "active" && !stale(deps, old)) {
    throw fail(409, "duel_active", { duel: duelView(deps, old, JSON.parse(old.duelJson) as DuelDoc) });
  }
  const used = quotaUsed(old ? { day: old.quotaDay, used: old.quotaUsed } : null, today);
  if (used >= arena.ladder.daily) {
    refused(429, { code: "quota", used, daily: arena.ladder.daily, resetsAt: serverDayEnds(today, arena) });
  }

  const { ladder } = await ensureLadder(deps, me.sect as string, me.tier);
  const myRank = rankOf(ladder.entries, loaded.accountId);
  let mode: DuelDoc["mode"] = "ladder";
  let targetRank: number | null = null;
  let target: DuelTarget;
  let payload: ShadowPayload;
  let opponent: DuelOpponent;

  const byRank = async (rank: number): Promise<void> => {
    const entry = ladder.entries[rank - 1];
    let traitor = false;
    let row: ShadowRow | null = null;
    if (entry && "a" in entry) {
      row = await deps.store.loadShadow(entry.a);
      traitor = row !== null && traitorTo(parsePayload(row), mySect);
    }
    const r = ladderChallengeRefusal(arena, myRank, rank, ladder.entries.length, traitor);
    if (r) refused(409, r);
    targetRank = rank;
    if (entry && "n" in entry) {
      target = { kind: "npc", n: entry.n, p: entry.p };
      payload = npcShadow(data, poolsOf(deps), ladder, entry);
      opponent = {
        name: payload.name,
        portrait: npcPortrait(ladder.sect, payload.protagonist, data.artManifest),
        realm: payload.realm,
        npc: true,
        publicId: null,
        rank,
      };
    } else {
      if (!row) refused(409, { code: "no_such_rank", rank });
      const s = row as ShadowRow;
      target = { kind: "player", accountId: s.accountId, publicId: s.publicId };
      payload = parsePayload(s);
      opponent = {
        name: publicName(payload, s.publicId, deps),
        portrait: shadowPortrait(payload, data, rank === 1),
        realm: payload.realm,
        npc: false,
        publicId: s.publicId,
        rank,
      };
    }
  };

  if ("rank" in body.data) {
    await byRank(body.data.rank);
  } else {
    const row = await deps.store.shadowByPublicId(body.data.publicId);
    if (!row) throw fail(404, "not_found");
    if (row.accountId === loaded.accountId) refused(409, { code: "self" });
    const onMine = rankOf(ladder.entries, row.accountId);
    if (onMine !== null) {
      await byRank(onMine);
    } else {
      // A hunt: a traitor of the challenger's sect, wherever they stand.
      const p = parsePayload(row);
      if (!traitorTo(p, mySect)) refused(409, { code: "not_a_traitor" });
      // ON-04: only a traitor of the hunter's tier or higher may be hunted.
      if (huntBelowTier(data, me.tier, p.tier)) refused(409, { code: "below_tier" });
      mode = "hunt";
      target = { kind: "player", accountId: row.accountId, publicId: row.publicId };
      payload = p;
      opponent = { name: publicName(p, row.publicId, deps), portrait: shadowPortrait(p, data, false), realm: p.realm, npc: false, publicId: row.publicId, rank: null };
    }
  }

  const foe = duelFoe(payload!, data, opponent!.portrait);
  const begun = beginDuel(run.state, data, foe, seedFrom(deps));
  if (!begun.ok) throw new Error(`duel could not begin: ${begun.reason.code}`);
  const doc: DuelDoc = {
    mode,
    sect: me.sect as string,
    tier: me.tier,
    myRank: mode === "ladder" ? myRank : null,
    targetRank,
    target: target!,
    opponent: opponent!,
    myName: publicName(myPayload, me.publicId, deps),
    myPublicId: me.publicId,
    myScope: scopeFor(data, me.city, me.sect),
    foe,
    state: begun.state,
    result: null,
  };
  const forfeitOld = old?.status === "active";
  const row: DuelRow = {
    accountId: loaded.accountId,
    seq: (old?.seq ?? 0) + 1,
    status: "active",
    duelJson: JSON.stringify(doc),
    quotaDay: today,
    quotaUsed: used + 1,
    wins: old?.wins ?? 0,
    losses: (old?.losses ?? 0) + (forfeitOld ? 1 : 0),
    updatedAt: now,
  };
  const saved = await deps.store.saveDuel(row, old?.seq ?? 0);
  if (!saved.saved) throw fail(409, "stale_duel");
  return json(201, { ok: true, code: "created", duel: duelView(deps, row, doc), events: begun.events, quota: quotaView(deps, row) });
}

/** GET /api/duel: the current duel, or the last one. */
export async function duelGet(request: Request, deps: Deps): Promise<Response> {
  const loaded = await authed(request, deps);
  const row = await deps.store.loadDuel(loaded.accountId);
  return json(200, {
    ok: true,
    code: "ok",
    duel: row ? duelView(deps, row, JSON.parse(row.duelJson) as DuelDoc) : null,
    quota: quotaView(deps, row),
  });
}

const turnBody = z.union([
  z.strictObject({ seq: z.int().positive(), command: z.unknown() }),
  z.strictObject({ seq: z.int().positive(), forfeit: z.literal(true) }),
]);

function pickLine(deps: Deps, kind: string): string {
  const lines = poolsOf(deps).challenge.filter((l) => l.kind === kind);
  const b = deps.randomBytes(2);
  return lines.length === 0 ? "" : (lines[((b[0] ?? 0) | ((b[1] ?? 0) << 8)) % lines.length]?.text ?? "");
}

/** POST /api/duel { seq, command } | { seq, forfeit: true } */
export async function duelPost(request: Request, deps: Deps): Promise<Response> {
  const data = deps.data;
  const loaded = await authed(request, deps);
  const body = turnBody.safeParse(await readJson(request));
  if (!body.success) throw fail(400, "bad_request");
  const row = await deps.store.loadDuel(loaded.accountId);
  if (!row || row.status !== "active") throw fail(404, "no_duel");
  const doc = JSON.parse(row.duelJson) as DuelDoc;
  if (body.data.seq !== row.seq) throw fail(409, "stale_duel", { duel: duelView(deps, row, doc) });

  let events: StepEvent[] = [];
  let outcome: "won" | "lost" | null;
  const forfeit = "forfeit" in body.data;
  if ("command" in body.data) {
    const action = actionSchema.safeParse({ type: "fight", command: body.data.command });
    if (!action.success || action.data.type !== "fight") throw fail(400, "invalid_action");
    const r = duelTurn(doc.state, data, doc.foe, action.data.command);
    if (!r.ok) return json(200, { ok: false, code: "refused", reason: r.reason, seq: row.seq });
    events = r.events;
    doc.state = r.state;
    outcome = duelOutcome(events) ?? (r.state.fight === null ? "lost" : null);
  } else {
    outcome = "lost";
  }

  const next: DuelRow = { ...row, seq: row.seq + 1, updatedAt: deps.now() };
  if (outcome === null) {
    next.duelJson = JSON.stringify(doc);
    const saved = await deps.store.saveDuel(next, row.seq);
    if (!saved.saved) throw fail(409, "stale_duel");
    return json(200, { ok: true, code: "ok", duel: duelView(deps, next, doc), events });
  }

  // The end: the result, and what it writes besides the duel row.
  const won = outcome === "won";
  const end: DuelEnd = {};
  const result: DuelResult = { outcome, forfeit, swapped: false, ladderMoved: false, rank: doc.myRank };
  const t = doc.target;
  const byWords = { name: doc.myName };
  let swap: { row: LadderRow; expectedVer: number; news?: NewsRow; myNewRank: number } | null = null;
  if (doc.mode === "ladder" && won && doc.myRank !== null && doc.targetRank !== null) {
    swap = await planSwap(deps, doc, loaded.accountId);
    if (swap) {
      end.ladder = { row: swap.row, expectedVer: swap.expectedVer };
      result.swapped = true;
      result.rank = swap.myNewRank;
      // ON-04: taking the first place of a ladder is announced, with the swap.
      if (swap.myNewRank === 1) end.feed = await feedForLadderTop(deps, loaded.accountId, loaded.name ?? "", loaded.run?.state.city ?? "", doc.sect);
    } else {
      result.ladderMoved = true;
    }
  }
  if (t.kind === "player") {
    const at = deps.now();
    const news = (kind: string, text: string): NewsRow => ({
      accountId: t.accountId,
      at,
      kind,
      payloadJson: JSON.stringify({ text, by: { name: doc.myName, publicId: doc.myPublicId }, rank: doc.targetRank }),
    });
    if (doc.mode === "ladder") {
      if (won && swap) {
        end.news = news("news_lost_rank", fillLine(pickLine(deps, "news_lost_rank"), { ...byWords, rank: doc.targetRank ?? "" }));
        end.newsNeedsLadder = true;
        swap.news = end.news;
      } else if (!won) {
        end.news = news("news_kept_rank", fillLine(pickLine(deps, "news_kept_rank"), { ...byWords, rank: doc.targetRank ?? "" }));
      }
    } else {
      const words = arenaOf(data).words;
      const sectName = findSectProfile(data, doc.sect)?.name ?? "";
      end.news = news(won ? "hunted_won" : "hunted_lost", fillLine(won ? words.huntedWon : words.huntedLost, { ...byWords, sect: sectName }));
    }
    if (won) end.scores = duelScores(data).map((s) => ({ ...s, scope: doc.myScope, accountId: loaded.accountId }));
  }
  doc.result = result;
  next.status = "done";
  next.duelJson = JSON.stringify({ ...doc, state: { ...doc.state, fight: null } });
  next.wins = row.wins + (won ? 1 : 0);
  next.losses = row.losses + (won ? 0 : 1);
  const saved = await deps.store.saveDuel(next, row.seq, end);
  if (!saved.saved) throw fail(409, "stale_duel");
  if (swap && !saved.ladder) {
    // Another write moved the ladder first: change the two places over on the
    // ladder as it now stands, if both are still where the duel found them.
    const again = await retrySwap(deps, doc, loaded.accountId, swap.news);
    result.swapped = again !== null;
    result.ladderMoved = again === null;
    result.rank = again ?? doc.myRank;
    if (again === 1) {
      const late = await feedForLadderTop(deps, loaded.accountId, loaded.name ?? "", loaded.run?.state.city ?? "", doc.sect);
      if (late) await deps.store.feed.add(late);
    }
  }
  return json(200, { ok: true, code: "ok", duel: duelView(deps, next, { ...doc, result }), events });
}

/** The swap a won ladder duel makes, when both places are still where the duel found them. */
async function planSwap(
  deps: Deps,
  doc: DuelDoc,
  accountId: string,
): Promise<{ row: LadderRow; expectedVer: number; news?: NewsRow; myNewRank: number } | null> {
  const l = await deps.store.loadLadder(doc.sect, doc.tier);
  if (!l || doc.myRank === null || doc.targetRank === null) return null;
  const ladder = ladderOf(l);
  const targetEntry: LadderEntry = doc.target.kind === "npc" ? { n: doc.target.n, p: doc.target.p } : { a: doc.target.accountId };
  if (!sameEntry(ladder.entries[doc.myRank - 1], { a: accountId }) || !sameEntry(ladder.entries[doc.targetRank - 1], targetEntry)) return null;
  const entries = swapRanks(ladder.entries, doc.myRank, doc.targetRank);
  return { row: rowOf({ ...ladder, entries }, l.ver + 1), expectedVer: l.ver, myNewRank: doc.targetRank };
}

async function retrySwap(deps: Deps, doc: DuelDoc, accountId: string, news: NewsRow | undefined): Promise<number | null> {
  for (let i = 0; i < LADDER_TRIES; i++) {
    const plan = await planSwap(deps, doc, accountId);
    if (!plan) return null;
    if (await deps.store.putLadder(plan.row, plan.expectedVer, news)) return plan.myNewRank;
  }
  return null;
}

// ---------------------------------------------------------------------------
// The inbox

/** GET /api/inbox?after= */
export async function inbox(request: Request, deps: Deps): Promise<Response> {
  const loaded = await authed(request, deps);
  const raw = Number(new URL(request.url).searchParams.get("after") ?? "0");
  const after = Number.isSafeInteger(raw) && raw > 0 ? raw : 0;
  const rows = await deps.store.inbox(loaded.accountId, after, INBOX_PAGE);
  const entries: InboxEntry[] = rows.map((r) => {
    const p = JSON.parse(r.payloadJson) as { text?: string; by?: InboxEntry["by"]; rank?: number | null };
    return { id: r.id, at: r.at, kind: r.kind, text: p.text ?? "", by: p.by ?? null, rank: p.rank ?? null };
  });
  return json(200, { ok: true, code: "ok", entries });
}
