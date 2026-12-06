// ON-04 on the server: the feed (only the server writes it), the chat (limits,
// word filter, reports) and the schema. Run on the memory store and on a real
// SQLite behind the D1 shape.
import { describe, expect, it } from "vitest";
import { combatStats, type GameState, newGame, RUN_SAVE_VERSION, runFight, serializeRun, step } from "../src/engine";
import { type Deps, handle, type Route } from "../server/api";
import { serverGameData } from "../server/data";
import { filterVerdict } from "../server/chat";
import { announce, feedForStep, feedHits, whoIs } from "../server/feed";
import { SCHEMA_STATEMENTS, schemaSql } from "../server/schema";
import { type D1Database, type D1PreparedStatement, d1Store, memoryStore, type Store } from "../server/store";
import { readFileSync } from "node:fs";

const data = serverGameData;
const world = data.world;
const cfgFeed = world.empire.feed;
const cfgChat = world.empire.chat;
const yard = data.locations.find((l) => l.sect !== undefined)!;
const OUTER = world.sects.filter((s) => s.standing === "outer");
const HIDDEN = world.sects.find((s) => s.standing === "hidden")!;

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

const PATHS: Partial<Record<Route, string>> = { session: "/api/session", run_new: "/api/run/new", act: "/api/act", chat_report: "/api/chat/report" };

async function call(deps: Deps, route: Route, opts: { body?: unknown; token?: string; path?: string; method?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const path = opts.path ?? PATHS[route] ?? `/api/${route}`;
  const method = opts.method ?? (opts.body === undefined && !["session", "run_new"].includes(route) ? "GET" : "POST");
  const res = await handle(route, new Request(`https://example.test${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), deps);
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) as Record<string, any> };
}

function disciple(sect: string): GameState {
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
    return { ...done, location: "home", pendingEvent: null };
  }
  throw new Error(`no seed passes ${sect}`);
}

interface Player {
  token: string;
  accountId: string;
  name: string;
  publicId: string;
}

/** A new account whose stored life is `state`, slept once so it has a shadow (and so a public id). `day` overrides the game day. */
async function player(deps: Deps & { store: Store }, state: GameState, name: string): Promise<Player> {
  const s = await call(deps, "session");
  const token = s.body.token as string;
  const accountId = s.body.accountId as string;
  expect((await call(deps, "run_new", { token, body: { protagonist: "p_male", name } })).status).toBe(201);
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
  expect(slept.body.ok, JSON.stringify(slept.body).slice(0, 200)).toBe(true);
  const publicId = (await deps.store.loadShadow(accountId))!.publicId;
  return { token, accountId, name, publicId };
}

const say = (d: Deps, p: Player, channel: string, text: string) => call(d, "chat", { token: p.token, body: { channel, text } });
const read = (d: Deps, p: Player, channel: string, after = 0) => call(d, "chat", { token: p.token, path: `/api/chat?channel=${channel}&after=${after}` });
const feedOf = (d: Deps, token?: string, q = "") => call(d, "feed", { ...(token ? { token } : {}), path: `/api/feed${q}` });

// ---------------------------------------------------------------------------
// The pure parts

describe("the word filter", () => {
  const f = { thai: ["เหี้ย"], latin: ["fuck", "shit"], fragments: ["http", ".com", "www."] };
  it("refuses Thai and English words, disguised or spelled out, and links", () => {
    expect(filterVerdict("ไอ้เหี้ย", f)).toBe("filtered");
    expect(filterVerdict("เ หี้ ย", f)).toBe("filtered");
    expect(filterVerdict("what the FUCK", f)).toBe("filtered");
    expect(filterVerdict("fuuuck", f)).toBe("filtered");
    expect(filterVerdict("f u c k", f)).toBe("filtered");
    expect(filterVerdict("sh1t", f)).toBe("filtered");
    expect(filterVerdict("go to example.com", f)).toBe("link");
    expect(filterVerdict("HTTP://x", f)).toBe("link");
  });
  it("lets an innocent word through (a word inside another is not a word)", () => {
    expect(filterVerdict("สวัสดี ยินดีที่ได้รู้จัก", f)).toBeNull();
    expect(filterVerdict("shiitake mushrooms", f)).toBeNull();
    expect(filterVerdict("class", f)).toBeNull();
  });
  it("the shipped list refuses its own words", () => {
    const real = JSON.parse(readFileSync("src/data/world/wordfilter.json", "utf8")) as typeof f;
    for (const w of real.thai) expect(filterVerdict(w, real), w).not.toBeNull();
    for (const w of real.latin) expect(filterVerdict(w, real), w).toBe("filtered");
  });
});

describe("the schema is add-only and rerunnable", () => {
  it("every statement is CREATE ... IF NOT EXISTS and schema.sql is what schemaSql() makes", () => {
    for (const s of SCHEMA_STATEMENTS) expect(s).toMatch(/^CREATE (TABLE|INDEX|UNIQUE INDEX) IF NOT EXISTS /);
    expect(readFileSync("server/schema.sql", "utf8")).toBe(schemaSql());
    for (const t of ["feed", "feed_firsts", "chat", "reports"]) expect(schemaSql()).toContain(`IF NOT EXISTS ${t} `);
  });
});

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

function suite(name: string, makeStore: () => Promise<Store | null>) {
  describe(name, () => {
    let clock = 1_700_000_000_000;
    const deps = async (): Promise<(Deps & { store: Store }) | null> => {
      const store = await makeStore();
      return store ? { store, data, now: () => (clock += 1000), randomBytes: counterBytes(7) } : null;
    };
    const sect = OUTER[0]!;

    it("a client cannot write the feed: no route takes a post, and an action cannot announce", async () => {
      const d = await deps();
      if (!d) return;
      const p = await player(d, disciple(sect.id), "ผู้ฝึก");
      expect((await call(d, "feed", { token: p.token, method: "POST", path: "/api/feed", body: { kind: "breakthrough", text: "ปลอม" } })).status).toBe(405);
      expect((await call(d, "act", { token: p.token, body: { rev: 99, action: { type: "announce", text: "ปลอม" } } })).status).toBeGreaterThanOrEqual(400);
      expect((await feedOf(d, p.token)).body.entries.map((e: { text: string }) => e.text)).not.toContain("ปลอม");
    });

    it("announce() writes a line of the pool, scoped, with no account id anywhere", async () => {
      const d = await deps();
      if (!d) return;
      const p = await player(d, disciple(sect.id), "หลิวเฟิง");
      const who = await whoIs(d, p.accountId, "หลิวเฟิง", sect.id);
      await announce(d, { kind: "breakthrough", scope: "empire", who, words: { realm: "ขั้นหนึ่ง", sect: sect.name, city: "เมือง" } });
      await announce(d, { kind: "join_sect", scope: { city: sect.city }, who, words: { sect: sect.name, city: "เมือง" } });
      const r = await feedOf(d, p.token);
      expect(r.status).toBe(200);
      expect(r.body.entries).toHaveLength(2);
      expect(r.body.entries[0].id).toBeGreaterThan(r.body.entries[1].id);
      expect(r.text).not.toContain(p.accountId);
      expect(r.text).toContain("หลิวเฟิง");
      expect(r.body.entries.map((e: { scope: string }) => e.scope).sort()).toEqual(["city", "empire"]);
      // a stranger far from the city hears the empire's only
      const stranger = await feedOf(d, undefined, "?scope=city");
      expect(stranger.body.entries).toHaveLength(0);
      expect((await feedOf(d, p.token, "?scope=empire")).body.entries).toHaveLength(1);
      expect((await feedOf(d, p.token, `?after=${r.body.entries[0].id}`)).body.entries).toHaveLength(0);
    });

    it("a step's results announce: breakthrough, boss kill (once), betrayal and egg hatch", async () => {
      const d = await deps();
      if (!d) return;
      const p = await player(d, disciple(sect.id), "ผู้บุกเบิก");
      const s = disciple(sect.id);
      const tiers = [...new Set(data.realms.map((r) => r.stage))];
      const hi = data.realms.find((r) => r.stage !== data.realms[0]!.stage)!;
      const boss = data.monsters.find((m) => m.tier === "boss" || m.tier === "king")!;
      const egg = data.pets.find((x) => ["superb", "legend"].includes(x.grade));
      expect(tiers.length).toBeGreaterThan(1);
      const events = [
        { type: "realm_reached", from: data.realms[0]!.order, realm: hi.order },
        { type: "foe_defeated", foe: boss.id, escaped: false },
        { type: "sect_left", sect: sect.id, how: "betrayed" },
        ...(egg ? [{ type: "egg_hatched", egg: "x", pet: egg.id }] : []),
      ] as never[];
      const hits = feedHits(d, s, s, events, sect.id, null);
      const kinds = hits.map((h) => h.rule.kind);
      expect(kinds).toEqual(expect.arrayContaining(["breakthrough", "boss_first", "betray"]));
      if (egg) expect(kinds).toContain("egg_hatch");
      const batch = await feedForStep(d, p.accountId, "ผู้บุกเบิก", s.city, hits);
      expect(batch).toBeDefined();
      await d.store.feed.add(batch!);
      const first = await feedOf(d, p.token);
      expect(first.body.entries.length).toBe(kinds.length);
      // the same boss beaten again is not news
      const again = await feedForStep(d, p.accountId, "ผู้บุกเบิก", s.city, feedHits(d, s, s, [events[1]!], sect.id, sect.id));
      await d.store.feed.add(again!);
      expect((await feedOf(d, p.token)).body.entries.length).toBe(kinds.length);
      // a sect joined announces in the city; a step with nothing announces nothing
      expect(feedHits(d, s, s, [], sect.id, sect.id)).toEqual([]);
      expect(feedHits(d, s, s, [], null, sect.id).map((h) => h.rule.kind)).toEqual(["join_sect"]);
    });

    it("a disciple of the star-wheel is told under an alias, to the empire, with no sect name", async () => {
      const d = await deps();
      if (!d) return;
      const p = await player(d, disciple(HIDDEN.id), "ศิษย์ลับ");
      const who = await whoIs(d, p.accountId, "ศิษย์ลับ", HIDDEN.id);
      expect(who.sealed).toBe(true);
      expect(who.name).not.toBe("ศิษย์ลับ");
      await announce(d, { kind: "join_sect", scope: { city: HIDDEN.city }, who, words: { sect: HIDDEN.name, city: "เมืองลับ" } });
      await announce(d, { kind: "betray", scope: { city: HIDDEN.city }, who, words: { sect: HIDDEN.name, city: "เมืองลับ" } });
      const r = await feedOf(d, p.token);
      expect(r.body.entries.length).toBe(2);
      for (const e of r.body.entries) expect(e.scope).toBe("empire");
      expect(r.text).not.toContain(HIDDEN.name);
      expect(r.text).not.toContain("ศิษย์ลับ");
      expect(r.text).toContain(who.name);
    });

    it("the feed keeps only the newest rows", async () => {
      const d = await deps();
      if (!d) return;
      const rows = Array.from({ length: cfgFeed.keep + 15 }, (_, i) => ({ at: i, kind: "breakthrough", scope: "empire", payloadJson: JSON.stringify({ text: `n${i}`, by: null }) }));
      for (let i = 0; i < rows.length; i += 25) await d.store.feed.add({ rows: rows.slice(i, i + 25), keep: cfgFeed.keep });
      const all = await d.store.feed.page({ scopes: ["empire"], after: 0, before: null, limit: 1000 });
      expect(all.length).toBe(cfgFeed.keep);
      expect(JSON.parse(all[0]!.payloadJson).text).toBe(`n${rows.length - 1}`);
    });

    it("chat: a new account waits for its day; the length, the links and the words are refused with a reason", async () => {
      const d = await deps();
      if (!d) return;
      const fresh = await call(d, "session");
      const token = fresh.body.token as string;
      await call(d, "run_new", { token, body: { protagonist: "p_male", name: "ใหม่" } });
      const young = await call(d, "chat", { token, body: { channel: "empire", text: "สวัสดี" } });
      expect(young.status).toBe(403);
      expect(young.body.reason).toMatchObject({ code: "too_new", minDay: cfgChat.minDays.empire });

      const p = await player(d, disciple(sect.id), "หลิวเฟิง");
      const ok = await say(d, p, "empire", "  สวัสดี    ทุกท่าน  ");
      expect(ok.status).toBe(201);
      const lines = (await read(d, p, "empire")).body.entries;
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ text: "สวัสดี ทุกท่าน", you: true, publicId: p.publicId });
      expect((await say(d, p, "empire", "   ")).body.reason).toMatchObject({ code: "empty" });
      const long = await say(d, p, "empire", "ก".repeat(cfgChat.maxChars + 1));
      expect(long.status).toBe(400);
      expect(long.body.reason).toMatchObject({ code: "too_long", max: cfgChat.maxChars });
      expect((await say(d, p, "empire", "ก".repeat(cfgChat.maxChars))).status).toBe(201);
      const link = await say(d, p, "empire", "ดูที่ www.example.com");
      expect([link.status, link.body.reason.code]).toEqual([422, "link"]);
      const bad = await say(d, p, "empire", "ไอ้เหี้ย");
      expect([bad.status, bad.body.reason.code]).toEqual([422, "filtered"]);
      // refused is refused: nothing was written, nothing starred out
      expect((await read(d, p, "empire")).body.entries).toHaveLength(2);
      expect((await call(d, "chat", { token: p.token, body: { channel: "bogus", text: "a" } })).status).toBe(400);
    });

    it("chat: a rate limit per account", async () => {
      const d = await deps();
      if (!d) return;
      const p = await player(d, disciple(sect.id), "รัว");
      let refused = null as Awaited<ReturnType<typeof say>> | null;
      // the clock moves a second per call, the window is a minute
      for (let i = 0; i < cfgChat.rate.max + 1; i++) {
        const r = await say(d, p, "empire", `ข้อความ ${i}`);
        if (r.status === 429) refused = r;
      }
      expect(refused?.body.reason).toMatchObject({ code: "rate", max: cfgChat.rate.max });
    });

    it("chat: the channels are the player's own, and the sect channel needs a sect", async () => {
      const d = await deps();
      if (!d) return;
      const a = await player(d, disciple(sect.id), "คนในสำนัก");
      const other = OUTER.find((s) => s.id !== sect.id)!;
      const b = await player(d, disciple(other.id), "คนนอก");
      expect((await say(d, a, "sect", "ในสำนัก")).status).toBe(201);
      expect((await say(d, a, "city", "ในเมือง")).status).toBe(201);
      expect((await read(d, b, "sect")).body.entries).toHaveLength(0);
      expect((await read(d, b, "empire")).body.entries).toHaveLength(0);
      expect((await read(d, a, "sect")).body.entries[0].text).toBe("ในสำนัก");
      const nobody = await call(d, "session");
      await call(d, "run_new", { token: nobody.body.token, body: { protagonist: "p_male", name: "ไร้สังกัด" } });
      expect((await call(d, "chat", { token: nobody.body.token, path: "/api/chat?channel=sect" })).status).toBe(409);
    });

    it("chat: a star-wheel disciple speaks under an alias", async () => {
      const d = await deps();
      if (!d) return;
      const p = await player(d, disciple(HIDDEN.id), "ศิษย์ลับ");
      expect((await say(d, p, "empire", "ข้ามาแล้ว")).status).toBe(201);
      const r = await read(d, p, "empire");
      expect(r.body.entries[0].name).not.toBe("ศิษย์ลับ");
      expect(r.text).not.toContain(p.accountId);
    });

    it("reports: one per account counts once; at the threshold the line is hidden from everyone; no report on one's own line", async () => {
      const d = await deps();
      if (!d) return;
      const author = await player(d, disciple(sect.id), "ผู้พูด");
      await say(d, author, "empire", "ข้อความที่ถูกแจ้ง");
      const line = (await read(d, author, "empire")).body.entries[0];
      const own = await call(d, "chat_report", { token: author.token, body: { id: line.id, reason: "spam" } });
      expect([own.status, own.body.code]).toEqual([409, "own_line"]);
      const readers: Player[] = [];
      for (let i = 0; i < cfgChat.reports.hideAt; i++) readers.push(await player(d, disciple(sect.id), `ผู้อ่าน${i}`));
      expect((await call(d, "chat_report", { token: readers[0]!.token, body: { id: line.id, reason: "nonsense" } })).status).toBe(400);
      const first = await call(d, "chat_report", { token: readers[0]!.token, body: { id: line.id, reason: "abuse" } });
      expect(first.body).toMatchObject({ code: "reported", counted: true, hidden: false });
      const dup = await call(d, "chat_report", { token: readers[0]!.token, body: { id: line.id, reason: "abuse" } });
      expect(dup.body).toMatchObject({ counted: false, hidden: false });
      expect((await read(d, readers[1]!, "empire")).body.entries).toHaveLength(1);
      for (const r of readers.slice(1)) await call(d, "chat_report", { token: r.token, body: { id: line.id, reason: "spam" } });
      for (const who of [author, ...readers]) expect((await read(d, who, "empire")).body.entries).toHaveLength(0);
      // a line in a channel the reporter cannot read does not exist for them
      await say(d, author, "sect", "ในสำนัก");
      const sectLine = (await read(d, author, "sect")).body.entries[0];
      const outsider = await player(d, disciple(OUTER.find((s) => s.id !== sect.id)!.id), "คนนอก");
      expect((await call(d, "chat_report", { token: outsider.token, body: { id: sectLine.id, reason: "abuse" } })).status).toBe(404);
    });

    it("chat keeps only the newest lines of a channel", async () => {
      const d = await deps();
      if (!d) return;
      const p = await player(d, disciple(sect.id), "ผู้พูดมาก");
      for (let i = 0; i < 12; i++) await d.store.feed.addChat({ at: i, channel: "empire", accountId: p.accountId, name: "ก", text: `m${i}` }, 10);
      const rows = await d.store.feed.chatPage("empire", 0, 100, 3);
      expect(rows.length).toBe(10);
      expect(rows.at(-1)!.text).toBe("m11");
    });
  });
}

suite("ON-04 feed and chat on the memory store", async () => memoryStore());
suite("ON-04 feed and chat on SQLite (D1)", async () => {
  const db = await sqlite();
  if (!db) return null;
  const store = d1Store(d1Of(db));
  await store.ensureSchema(true);
  return store;
});

describe("ON-04 schema reruns on a real SQLite", () => {
  it("running the schema twice changes nothing", async () => {
    const db = await sqlite();
    if (!db) return;
    const store = d1Store(d1Of(db));
    await store.ensureSchema(true);
    const names = () => (db.prepare("SELECT name FROM sqlite_master ORDER BY name").all() as { name: string }[]).map((r) => r.name);
    const before = names();
    await store.ensureSchema(true);
    expect(names()).toEqual(before);
    for (const t of ["feed", "feed_firsts", "chat", "reports"]) expect(before).toContain(t);
  });
});
