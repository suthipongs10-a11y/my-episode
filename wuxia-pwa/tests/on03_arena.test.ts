// ON-03 parts 2 to 4: shadows, the character card, ladders, duels and boards.
// The pure rules first, then the server on the memory store and on a real
// SQLite behind the D1 shape (the write budget is counted there).
import { describe, expect, it } from "vitest";
import {
  arenaOf,
  combatStats,
  duelFoe,
  type GameState,
  LOOK_ORDER,
  ladderChallengeRefusal,
  newGame,
  newLadder,
  npcShadow,
  placeOn,
  portraitOf,
  rankOf,
  RUN_SAVE_VERSION,
  runFight,
  serializeRun,
  serverDay,
  shadowOf,
  step,
  stepScores,
  swapRanks,
  takeOff,
  wealthOf,
} from "../src/engine";
import type { ArtManifest } from "../src/schema";
import { type Deps, handle, type Route } from "../server/api";
import { serverGameData, serverPools } from "../server/data";
import { type D1Database, type D1PreparedStatement, d1Store, memoryStore, type Store } from "../server/store";

const data = serverGameData;
const arena = arenaOf(data);
const world = data.world;
const yard = data.locations.find((l) => l.sect !== undefined)!;
const OUTER = world.sects.filter((s) => s.standing === "outer");
const HIDDEN = world.sects.find((s) => s.standing === "hidden")!;
const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------
// The pure rules

describe("the card's portrait", () => {
  const files = (paths: string[]): ArtManifest => ({ version: 1, files: Object.fromEntries(paths.map((p) => [p, { width: 1, height: 1, bytes: 1 }])) });
  const all = files([
    "char/p_male_stigma.webp",
    "char/p_male_champion.webp",
    "char/p_male_jade_cloud.webp",
    "char/p_male_rich.webp",
    "char/p_male_poor.webp",
    "char/p_male_iron_cliff.webp",
    "char/p_female_iron_cliff.webp",
  ]);
  const look = { protagonist: "p_male" as const, robeOf: "f_jade_cloud", stigma: 2, champion: true, purse: "rich" as const, city: "c_iron_cliff" };

  it("takes the first look that applies and is drawn: stigma, champion, sect robe, purse, birth city", () => {
    expect(LOOK_ORDER).toEqual(["stigma", "champion", "sect", "purse", "city"]);
    expect(portraitOf(look, all)).toBe("char/p_male_stigma.webp");
    expect(portraitOf({ ...look, stigma: 0 }, all)).toBe("char/p_male_champion.webp");
    expect(portraitOf({ ...look, stigma: 0, champion: false }, all)).toBe("char/p_male_jade_cloud.webp");
    expect(portraitOf({ ...look, stigma: 0, champion: false, robeOf: null }, all)).toBe("char/p_male_rich.webp");
    expect(portraitOf({ ...look, stigma: 0, champion: false, robeOf: null, purse: "poor" }, all)).toBe("char/p_male_poor.webp");
    expect(portraitOf({ ...look, stigma: 0, champion: false, robeOf: null, purse: null }, all)).toBe("char/p_male_iron_cliff.webp");
    expect(portraitOf({ ...look, protagonist: "p_female", stigma: 0, champion: false, robeOf: null, purse: null }, all)).toBe("char/p_female_iron_cliff.webp");
  });

  it("skips a look whose file is not drawn yet, down to the hero's own picture", () => {
    expect(portraitOf({ ...look, stigma: 0, champion: false, purse: null }, files(["char/p_male_iron_cliff.webp"]))).toBe("char/p_male_iron_cliff.webp");
    expect(portraitOf({ ...look, city: "c_jade_stream" }, files([]))).toBe("char/p_male.webp");
    // the real manifest has the sect robe pictures (pack 20): the robe shows
    expect(portraitOf({ ...look, stigma: 0, champion: false, purse: null, city: "c_jade_stream" }, data.artManifest)).toBe("char/p_male_jade_cloud.webp");
  });
});

describe("ladders, made disciples and the challenge rule", () => {
  const sect = OUTER[0]!;
  const tier = data.realms[0]!.stage;

  it("a new ladder is full of made disciples; the same seed makes the same ones", () => {
    const l = newLadder(data, sect.id, tier, 1234);
    expect(l.entries).toHaveLength(arena.ladder.size);
    const a = npcShadow(data, serverPools, l, l.entries[0] as { n: number; p: number });
    const b = npcShadow(data, serverPools, l, l.entries[0] as { n: number; p: number });
    expect(a).toEqual(b);
    expect(a.sect).toBe(sect.id);
    expect(a.equipment.sectToken).toBe(sect.signature.token);
    expect([...serverPools.male, ...serverPools.female]).toContain(a.name);
    const weakest = npcShadow(data, serverPools, l, l.entries.at(-1) as { n: number; p: number });
    expect(a.combat.atk).toBeGreaterThan(weakest.combat.atk);
  });

  it("a player takes the lowest made disciple's place, and gives it back to a new one", () => {
    const l = newLadder(data, sect.id, tier, 1);
    const on = placeOn(l, "acc")!;
    expect(rankOf(on.entries, "acc")).toBe(arena.ladder.size);
    expect(placeOn(on, "acc")).toBeNull();
    const two = placeOn(on, "bcc")!;
    expect(rankOf(two.entries, "bcc")).toBe(arena.ladder.size - 1);
    const off = takeOff(two, "acc", arena)!;
    expect(rankOf(off.entries, "acc")).toBeNull();
    expect(off.entries).toHaveLength(arena.ladder.size);
    expect(off.nextNpc).toBe(l.nextNpc + 1);
    const swapped = swapRanks(two.entries, 19, 20);
    expect(rankOf(swapped, "acc")).toBe(19);
    expect(rankOf(swapped, "bcc")).toBe(20);
  });

  it("reaches only up, at most `reach` places; a traitor at any place", () => {
    const { reach } = arena.ladder;
    const size = arena.ladder.size;
    expect(ladderChallengeRefusal(arena, 10, 10 - reach, size, false)).toBeNull();
    expect(ladderChallengeRefusal(arena, 10, 10 - reach - 1, size, false)?.code).toBe("out_of_reach");
    expect(ladderChallengeRefusal(arena, 10, 11, size, false)?.code).toBe("not_above");
    expect(ladderChallengeRefusal(arena, 10, 1, size, true)).toBeNull();
    expect(ladderChallengeRefusal(arena, null, 1, size, false)?.code).toBe("not_on_ladder");
    expect(ladderChallengeRefusal(arena, 10, size + 1, size, false)?.code).toBe("no_such_rank");
  });

  it("the server's day turns at the arena's midnight", () => {
    const offset = arena.calendar.offsetMinutes * 60_000;
    const midnight = 20_000 * DAY_MS - offset;
    expect(serverDay(midnight - 1, arena)).toBe(19_999);
    expect(serverDay(midnight, arena)).toBe(20_000);
  });

  it("a shadow becomes an opponent the engine knows: its numbers and its skill slots", () => {
    const s = newGame(data, { seed: 3, protagonist: "p_female" });
    const shadow = shadowOf(s, data, "ผู้ฝึก");
    const foe = duelFoe(shadow, data, "char/p_female.webp");
    expect(foe.monster.stats.hp).toBe(combatStats(s, data).maxHp);
    expect(foe.monster.skills).toEqual(foe.skills.map((k) => k.id));
    expect(foe.skills.map((k) => k.id)).toEqual(s.loadout.filter((x) => x !== null).map((x) => `shadow_${x}`));
  });

  it("scores come from the step's results only", () => {
    const s = newGame(data, { seed: 3, protagonist: "p_female" });
    const beaten = data.monsters.find((m) => m.tier === "elite")!;
    const scores = stepScores(s, s, { type: "work" }, [{ type: "foe_defeated", foe: beaten.id, escaped: false }], data);
    const hunters = arena.boards.find((b) => b.measure.kind === "defeats")!;
    expect(scores).toEqual([{ board: hunters.id, mode: "add", value: (hunters.measure as { tiers: Record<string, number> }).tiers.elite }]);
    const night = stepScores(s, s, { type: "sleep" }, [], data);
    expect(night.find((x) => x.mode === "set")?.value).toBe(wealthOf(s, data));
  });
});

// ---------------------------------------------------------------------------
// The server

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

const PATHS: Record<"session" | "run_new" | "act", string> = { session: "/api/session", run_new: "/api/run/new", act: "/api/act" };

async function call(deps: Deps, route: Route, opts: { body?: unknown; token?: string; path?: string; method?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const path = opts.path ?? PATHS[route as keyof typeof PATHS] ?? `/api/${route}`;
  const method = opts.method ?? (opts.body === undefined && !["session", "run_new"].includes(route) ? "GET" : "POST");
  const res = await handle(
    route,
    new Request(`https://example.test${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }),
    deps,
  );
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) as Record<string, any> };
}

/** A disciple of `sect` who passed its exam (the engine gave the token). */
function disciple(sect: string, extra: Partial<GameState> = {}): GameState {
  const p = world.sects.find((s) => s.id === sect)!;
  for (let seed = 11; seed < 60; seed++) {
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
      flags: p.standing === "hidden" ? ["met_hidden_sect"] : [],
    });
    const max = combatStats(s, data);
    const started = step({ ...s, hp: max.maxHp, castingQi: max.maxCastingQi }, data, { type: "sect_exam", sect });
    if (!started.ok) continue;
    const done = runFight(started.state, data, undefined, 400).state;
    if (done.sect.rank === "none") continue;
    return { ...done, location: "home", pendingEvent: null, ...extra };
  }
  throw new Error(`no seed passes ${sect}`);
}

const STRONG = { stats: { body: 60, qi: 30, mind: 30, wit: 30, luck: 30 } };
const WEAK = { stats: { body: 1, qi: 1, mind: 1, wit: 1, luck: 1 } };

interface Player {
  token: string;
  accountId: string;
  rev: number;
  name: string;
}

/** A new account whose stored life is `state`, then put to sleep through /api/act (its shadow and its place). */
async function sleeper(deps: Deps & { store: Store }, state: GameState, name: string): Promise<Player> {
  const s = await call(deps, "session");
  const token = s.body.token as string;
  const accountId = s.body.accountId as string;
  const made = await call(deps, "run_new", { token, body: { protagonist: "p_male", name } });
  expect(made.status).toBe(201);
  const loaded = await deps.store.loadGame(accountId);
  const rev = loaded.run!.rev + 1;
  expect(
    await deps.store.saveStep(accountId, {
      run: { version: RUN_SAVE_VERSION, stateJson: serializeRun(state) },
      legacy: loaded.legacy!,
      expectedRev: loaded.run!.rev,
      rev,
      now: 0,
      member: { city: state.city, sect: state.sect.id },
    }),
  ).toBe(true);
  const slept = await call(deps, "act", { token, body: { rev, action: { type: "sleep" } } });
  expect(slept.body.ok, JSON.stringify(slept.body).slice(0, 300)).toBe(true);
  return { token, accountId, rev: slept.body.rev, name };
}

/** Attacks until the duel is over; the number of turn requests and the last answer. */
async function fightOut(deps: Deps, p: Player, seq: number): Promise<{ turns: number; last: Record<string, any> }> {
  let turns = 0;
  for (;;) {
    const r = await call(deps, "duel", { token: p.token, body: { seq, command: { kind: "attack" } } });
    turns += 1;
    expect(r.body.ok, JSON.stringify(r.body).slice(0, 300)).toBe(true);
    if (r.body.duel.status === "done") return { turns, last: r.body };
    seq = r.body.duel.seq;
    if (turns > 80) throw new Error("the duel does not end");
  }
}

const ladderOf = async (deps: Deps, sect: string, token?: string) =>
  call(deps, "board", { path: `/api/board/disciples?scope=${sect}&tier=${data.realms.find((r) => r.order === 7)!.stage}`, ...(token ? { token } : {}) });

function keysDeep(v: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(v)) for (const x of v) keysDeep(x, out);
  else if (v !== null && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      keysDeep(x, out);
    }
  }
  return out;
}

function suite(name: string, makeStore: () => Promise<{ store: Store; writes: () => number } | null>) {
  describe(name, () => {
    let clock = 1_700_000_000_000;
    const deps = async (): Promise<(Deps & { store: Store; writes: () => number }) | null> => {
      const made = await makeStore();
      return made ? { store: made.store, writes: made.writes, data, now: () => clock, randomBytes: counterBytes(7) } : null;
    };
    const sect = OUTER[0]!;

    it("a sleep writes the shadow, with no secret in it, and stands the disciple on the ladder's last place", async () => {
      const d = await deps();
      if (!d) return;
      const state = disciple(sect.id);
      const p = await sleeper(d, state, "หลิวเฟิง");
      const row = await d.store.loadShadow(p.accountId);
      expect(row).not.toBeNull();
      const payload = JSON.parse(row!.payloadJson);
      const keys = keysDeep(payload);
      for (const secret of ["rng", "seed", "bag", "coins", "log", "legacy", "origin", "relations", "flags"]) expect(keys.has(secret), secret).toBe(false);
      expect(payload).toMatchObject({ name: "หลิวเฟิง", sect: sect.id, rank: state.sect.rank, realm: 7, stigma: 0, protagonist: "p_male" });
      expect(payload.equipment.sectToken).toBe(sect.signature.token);
      expect(row!.publicId).toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(row!.publicId).not.toContain(p.accountId.slice(0, 8));
      const l = await ladderOf(d, sect.id, p.token);
      expect(l.body.board.me.rank).toBe(arena.ladder.size);
      expect(l.body.board.entries).toHaveLength(arena.ladder.size);
      expect(l.body.board.entries.at(-1)).toMatchObject({ you: true, publicId: row!.publicId, name: "หลิวเฟิง" });
      // a second sleep keeps the public id and the place
      const again = await call(d, "act", { token: p.token, body: { rev: p.rev, action: { type: "sleep" } } });
      expect(again.body.ok).toBe(true);
      expect((await d.store.loadShadow(p.accountId))!.publicId).toBe(row!.publicId);
    });

    it("the card shows public fields only: no account id, token, seed, bag or coins", async () => {
      const d = await deps();
      if (!d) return;
      const state = disciple(sect.id);
      const p = await sleeper(d, state, "เฉินหยาง");
      const pub = (await d.store.loadShadow(p.accountId))!.publicId;
      const r = await call(d, "profile", { path: `/api/profile/${pub}` });
      expect(r.status).toBe(200);
      expect(r.text).not.toContain(p.accountId);
      expect(r.text).not.toContain(p.token);
      const stored = JSON.parse((await d.store.loadGame(p.accountId)).run!.stateJson).state as GameState;
      expect(r.text).not.toContain(`${stored.origin.seed}`.length > 4 ? `${stored.origin.seed}` : "\u0000");
      const keys = keysDeep(r.body);
      for (const secret of ["accountId", "token", "rng", "seed", "bag", "coins", "betrayed", "combat"]) expect(keys.has(secret), secret).toBe(false);
      expect(r.body.profile).toMatchObject({ publicId: pub, name: "เฉินหยาง", sect: sect.id, realm: 7, stigma: 0, wins: 0, losses: 0 });
      expect(r.body.profile.ranks).toContainEqual(expect.objectContaining({ board: "disciples", scope: "sect", where: sect.id, rank: arena.ladder.size }));
      expect(typeof r.body.profile.portrait).toBe("string");
      expect((await call(d, "profile", { path: "/api/profile/AAAAAAAAAAAAAAAAAAAAAA" })).status).toBe(404);
      expect((await call(d, "profile", { path: `/api/profile/${p.accountId}` })).status).toBe(404);
    });

    it("refuses a challenge out of reach, of a place below, past the end, and over the day's count", async () => {
      const d = await deps();
      if (!d) return;
      const p = await sleeper(d, disciple(sect.id, STRONG), "ผู้ท้า");
      const mine = arena.ladder.size;
      for (const [rank, code] of [
        [mine - arena.ladder.reach - 1, "out_of_reach"],
        [mine, "self"],
        [mine + 1, "no_such_rank"],
      ] as const) {
        const r = await call(d, "challenge", { token: p.token, body: { rank } });
        expect(r.status, `${rank}`).toBe(409);
        expect(r.body.code).toBe(code);
      }
      expect((await call(d, "challenge", { token: p.token, body: { rank: 1, score: 99 } })).status).toBe(400);
      // the day's count: each won, one place up each time
      for (let i = 0; i < arena.ladder.daily; i++) {
        const before = mine - i;
        const r = await call(d, "challenge", { token: p.token, body: { rank: before - 1 } });
        expect(r.status, JSON.stringify(r.body).slice(0, 200)).toBe(201);
        const { last } = await fightOut(d, p, r.body.duel.seq);
        expect(last.duel.result).toMatchObject({ outcome: "won", swapped: true, rank: before - 1 });
      }
      const over = await call(d, "challenge", { token: p.token, body: { rank: mine - arena.ladder.daily - 1 } });
      expect(over.status).toBe(429);
      expect(over.body.code).toBe("quota");
      clock += DAY_MS;
      const next = await call(d, "challenge", { token: p.token, body: { rank: mine - arena.ladder.daily - 1 } });
      expect(next.status).toBe(201);
      clock -= DAY_MS;
    });

    it("a win changes the two places over at once; a loss costs nothing; the run is untouched", async () => {
      const d = await deps();
      if (!d) return;
      const p = await sleeper(d, disciple(sect.id, STRONG), "ผู้ชนะ");
      const runBefore = (await d.store.loadGame(p.accountId)).run!.stateJson;
      const before = (await ladderOf(d, sect.id)).body.board.entries;
      const mine = arena.ladder.size;
      const target = before[mine - 2];
      const r = await call(d, "challenge", { token: p.token, body: { rank: mine - 1 } });
      expect(r.body.duel.opponent).toMatchObject({ npc: true, rank: mine - 1, name: target.name });
      expect(r.body.duel.fight).not.toBeNull();
      expect(keysDeep(r.body).has("rng")).toBe(false);
      const { last } = await fightOut(d, p, r.body.duel.seq);
      expect(last.duel.result).toMatchObject({ outcome: "won", swapped: true, rank: mine - 1 });
      const after = (await ladderOf(d, sect.id, p.token)).body.board;
      expect(after.me.rank).toBe(mine - 1);
      expect(after.entries[mine - 1]).toMatchObject({ name: target.name, publicId: null });
      expect((await d.store.loadGame(p.accountId)).run!.stateJson).toBe(runBefore);

      const weak = await sleeper(d, disciple(sect.id, WEAK), "ผู้แพ้");
      const weakRank = mine; // the lowest made disciple stood at the place the winner left
      const w = await call(d, "challenge", { token: weak.token, body: { rank: weakRank - 1 } });
      expect(w.status).toBe(201);
      const forfeit = await call(d, "duel", { token: weak.token, body: { seq: w.body.duel.seq, forfeit: true } });
      expect(forfeit.body.duel.result).toMatchObject({ outcome: "lost", forfeit: true, swapped: false });
      expect((await ladderOf(d, sect.id, weak.token)).body.board.me.rank).toBe(weakRank);
    });

    it("two challengers of one place at once never hold one rank twice", async () => {
      const d = await deps();
      if (!d) return;
      const a = await sleeper(d, disciple(sect.id, STRONG), "ผู้ท้าหนึ่ง");
      const b = await sleeper(d, disciple(sect.id, STRONG), "ผู้ท้าสอง");
      const size = arena.ladder.size;
      const target = size - 2;
      const ra = await call(d, "challenge", { token: a.token, body: { rank: target } });
      const rb = await call(d, "challenge", { token: b.token, body: { rank: target } });
      expect([ra.status, rb.status]).toEqual([201, 201]);
      const [fa, fb] = await Promise.all([fightOut(d, a, ra.body.duel.seq), fightOut(d, b, rb.body.duel.seq)]);
      const results = [fa.last.duel.result, fb.last.duel.result];
      expect(results.every((x) => x.outcome === "won")).toBe(true);
      expect(results.filter((x) => x.swapped)).toHaveLength(1);
      expect(results.filter((x) => x.ladderMoved)).toHaveLength(1);
      const l = await d.store.loadLadder(sect.id, data.realms.find((r) => r.order === 7)!.stage);
      const entries = JSON.parse(l!.entriesJson) as ({ a: string } | { n: number })[];
      expect(entries).toHaveLength(size);
      const keys = entries.map((e) => ("a" in e ? `a${e.a}` : `n${e.n}`));
      expect(new Set(keys).size).toBe(size);
      const ranks = [rankOf(entries as never, a.accountId), rankOf(entries as never, b.accountId)];
      expect(ranks).toContain(target);
    });

    it("the defender reads it in the inbox; the winner's score is the server's", async () => {
      const d = await deps();
      if (!d) return;
      const a = await sleeper(d, disciple(sect.id, STRONG), "ผู้มาท้า");
      const b = await sleeper(d, disciple(sect.id, WEAK), "ผู้ถูกท้า");
      const bRank = arena.ladder.size - 1;
      const r = await call(d, "challenge", { token: a.token, body: { rank: bRank } });
      expect(r.body.duel.opponent).toMatchObject({ npc: false, name: "ผู้ถูกท้า" });
      const { last } = await fightOut(d, a, r.body.duel.seq);
      expect(last.duel.result.swapped).toBe(true);
      const news = await call(d, "inbox", { token: b.token });
      expect(news.body.entries).toHaveLength(1);
      expect(news.body.entries[0]).toMatchObject({ kind: "news_lost_rank", rank: bRank, by: { name: "ผู้มาท้า" } });
      expect(news.body.entries[0].text).toContain("ผู้มาท้า");
      expect(news.body.entries[0].text).toContain(String(bRank));
      expect(news.text).not.toContain(a.accountId);
      const masters = arena.boards.find((x) => x.measure.kind === "duelWins")!;
      const board = await call(d, "board", { path: `/api/board/${masters.id}?scope=empire`, token: a.token });
      expect(board.body.board.entries[0]).toMatchObject({ name: "ผู้มาท้า", score: 1, you: true });
      const bPub = (await d.store.loadShadow(b.accountId))!.publicId;
      const card = await call(d, "profile", { path: `/api/profile/${bPub}` });
      expect(card.body.profile).toMatchObject({ wins: 0, losses: 1 });
    });

    it("a client cannot write a score: no route takes one, and what it sends is not counted", async () => {
      const d = await deps();
      if (!d) return;
      const p = await sleeper(d, disciple(sect.id), "ผู้ซื่อ");
      expect((await call(d, "board", { path: "/api/board/wealthy", method: "POST", body: { score: 1e9 }, token: p.token })).status).toBe(405);
      const forged = await call(d, "act", { token: p.token, body: { rev: p.rev, action: { type: "board_score", board: "wealthy", score: 1e9 } } });
      expect(forged.status).toBe(400);
      const slept = await call(d, "act", { token: p.token, body: { rev: p.rev, action: { type: "sleep", score: 1e9 } } });
      expect(slept.body.ok).toBe(true); // the extra key is dropped, never read
      const wealthy = await call(d, "board", { path: "/api/board/wealthy", token: p.token });
      const stored = JSON.parse((await d.store.loadGame(p.accountId)).run!.stateJson).state as GameState;
      expect(wealthy.body.board.me.score).toBe(wealthOf(stored, data));
      expect(wealthy.body.board.scope).toBe("city");
    });

    it("a traitor may be hunted by the sect it betrayed, at any rank; nobody else may be", async () => {
      const d = await deps();
      if (!d) return;
      const betrayed = step({ ...disciple(sect.id), location: yard.id }, data, { type: "sect_betray" });
      if (!betrayed.ok) throw new Error("betray refused");
      const traitor = await sleeper(d, { ...betrayed.state, location: "home" }, "ผู้ทรยศ");
      const honest = await sleeper(d, disciple(OUTER[1]!.id), "ผู้สุจริต");
      const hunter = await sleeper(d, disciple(sect.id, STRONG), "ผู้ล่า");
      const tPub = (await d.store.loadShadow(traitor.accountId))!.publicId;
      const hPub = (await d.store.loadShadow(honest.accountId))!.publicId;
      const no = await call(d, "challenge", { token: hunter.token, body: { publicId: hPub } });
      expect(no.body.code).toBe("not_a_traitor");
      const hunt = await call(d, "challenge", { token: hunter.token, body: { publicId: tPub } });
      expect(hunt.status).toBe(201);
      expect(hunt.body.duel.mode).toBe("hunt");
      const { last } = await fightOut(d, hunter, hunt.body.duel.seq);
      expect(last.duel.result.outcome).toBe("won");
      const news = await call(d, "inbox", { token: traitor.token });
      expect(news.body.entries[0]).toMatchObject({ kind: "hunted_won" });
      expect(news.body.entries[0].text).toContain("ผู้ล่า");
      expect(news.body.entries[0].text).not.toMatch(/[%{}]/);
      const outlaws = arena.boards.find((x) => x.measure.kind === "outlaw")!;
      const board = await call(d, "board", { path: `/api/board/${outlaws.id}?scope=empire` });
      expect(board.body.board.entries.map((e: { name: string }) => e.name)).toEqual(["ผู้ทรยศ"]);
    });

    it("the hidden sect's disciple goes by an alias and is on no city's board", async () => {
      const d = await deps();
      if (!d) return;
      const p = await sleeper(d, disciple(HIDDEN.id), "ชื่อจริง");
      const l = await ladderOf(d, HIDDEN.id, p.token);
      const me = l.body.board.entries.find((e: { you: boolean }) => e.you);
      expect(me.name).not.toBe("ชื่อจริง");
      expect(serverPools.alias).toContain(me.name);
      expect((await ladderOf(d, HIDDEN.id)).status).toBe(404);
      const city = await call(d, "board", { path: `/api/board/wealthy?scope=${HIDDEN.city}` });
      expect(city.body.board.entries).toHaveLength(0);
      const card = await call(d, "profile", { path: `/api/profile/${me.publicId}` });
      expect(card.text).not.toContain("ชื่อจริง");
      expect(card.body.profile.sect).toBeNull();
    });

    it("leaving the sect gives the place back to a made disciple at once", async () => {
      const d = await deps();
      if (!d) return;
      const p = await sleeper(d, disciple(sect.id), "ผู้จากไป");
      const went = await call(d, "act", { token: p.token, body: { rev: p.rev, action: { type: "travel", to: yard.id } } });
      expect(went.body.ok, JSON.stringify(went.body).slice(0, 200)).toBe(true);
      const left = await call(d, "act", { token: p.token, body: { rev: went.body.rev, action: { type: "sect_leave" } } });
      expect(left.body.ok, JSON.stringify(left.body).slice(0, 200)).toBe(true);
      const l = await ladderOf(d, sect.id, p.token);
      expect(l.body.board.entries.some((e: { you: boolean }) => e.you)).toBe(false);
      expect(l.body.board.entries).toHaveLength(arena.ladder.size);
      expect(l.body.board.me.rank).toBeNull();
      const r = await call(d, "challenge", { token: p.token, body: { rank: 1 } });
      expect(r.body.code).toBe("not_on_ladder");
    });

    it("a challenge writes at most its turns plus four rows", async () => {
      const d = await deps();
      if (!d || name.includes("memory")) return;
      const a = await sleeper(d, disciple(sect.id, STRONG), "ผู้นับ");
      await sleeper(d, disciple(sect.id, WEAK), "ผู้รับ");
      const start = d.writes();
      const r = await call(d, "challenge", { token: a.token, body: { rank: arena.ladder.size - 1 } });
      const { turns, last } = await fightOut(d, a, r.body.duel.seq);
      expect(last.duel.result.swapped).toBe(true);
      const written = d.writes() - start;
      expect(written).toBeLessThanOrEqual(turns + 4);
      expect(written).toBe(turns + 4);
      // and a board page is one request
      const page = await call(d, "board", { path: "/api/board/masters?scope=empire" });
      expect(page.status).toBe(200);
    });
  });
}

// ---------------------------------------------------------------------------
// A real SQLite behind the D1 shape, counting the rows written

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

function d1Of(db: SqliteDb, count: { rows: number }): D1Database {
  const statement = (sql: string, values: unknown[] = []): D1PreparedStatement => ({
    bind: (...v: unknown[]) => statement(sql, v),
    first: async <T,>() => (db.prepare(sql).get(...values) ?? null) as T | null,
    run: async () => {
      const changes = Number(db.prepare(sql).run(...values).changes);
      if (!/^\s*CREATE/i.test(sql)) count.rows += changes;
      return { meta: { changes } };
    },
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

suite("ON-03 arena on the memory store", async () => ({ store: memoryStore(), writes: () => 0 }));
suite("ON-03 arena on SQLite (D1)", async () => {
  const db = await sqlite();
  if (!db) return null;
  const count = { rows: 0 };
  const store = d1Store(d1Of(db, count));
  await store.ensureSchema(true);
  return { store, writes: () => count.rows };
});
