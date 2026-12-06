// ON-03 part B (screens): the client wrapper of the arena routes, the arena store,
// and the ladder, card, hall, duel result and inbox drawn from the server's views.
// The server is a stand-in here: every view is a plain object of the shape
// server/arena.ts sends, so these tests pin what the screens do with it.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import type { ChallengeRefusal, StepEvent } from "../src/engine";
import { type ArenaApi, type BoardEntryView, type BoardView, createArenaApi, type DuelView, type InboxEntry, type ProfileView } from "../src/platform/arenaApi";
import { InboxList } from "../src/ui/arena/Inbox";
import { tierList, tierName } from "../src/ui/arena/names";
import { BoardRow } from "../src/ui/arena/parts";
import { ProfileCard } from "../src/ui/arena/ProfileSheet";
import { BoardList, hallBoards, PinnedRow } from "../src/ui/screens/BoardsScreen";
import { DuelResultSheet, resultLines } from "../src/ui/screens/DuelScreen";
import { LadderScreen, LadderView } from "../src/ui/screens/LadderScreen";
import { BoardsScreen } from "../src/ui/screens/BoardsScreen";
import { createArenaStore, unreadCount } from "../src/ui/store/arena";
import { gameStore } from "../src/ui/store/instance";
import { challengeText, PROBLEM_TEXT, untilText } from "../src/ui/text/arena";

const THAI = /[฀-๿]/;
const NOCODE = /undefined|NaN|null|\[object|[a-z]+_[a-z_]+/;
const data = gameData;
const text = (html: string): string => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

// ---------------------------------------------------------------------------
// A fake fetch that records what was asked and answers from a queue.

function fakeFetch(answers: { status: number; body: unknown }[] | "down" | "html") {
  const calls: { url: string; method: string; headers: Record<string, string>; body: unknown }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? "GET", headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (answers === "down") throw new TypeError("offline");
    if (answers === "html") return new Response("<html></html>", { status: 200 });
    const a = answers.shift();
    if (!a) throw new Error("no answer queued");
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, calls };
}

const quota = { used: 2, daily: 5, resetsAt: 2_000_000 };
const opponent = { name: "ซ่งหลาง", portrait: "char/n_sect_jade_cloud.webp", realm: 2, npc: true, publicId: null, rank: 7 };
const duelOf = (over: Partial<DuelView> = {}): DuelView => ({ seq: 1, status: "active", mode: "ladder", opponent, myRank: 8, fight: null, foe: { monster: {} as never, skills: [] }, result: null, ...over });

describe("the arena API wrapper", () => {
  it("sends the token, the query and the body as the routes expect", async () => {
    const { f, calls } = fakeFetch([
      { status: 200, body: { ok: true, board: { entries: [], board: "masters" } } },
      { status: 201, body: { ok: true, duel: duelOf(), events: [], quota } },
      { status: 200, body: { ok: true, duel: duelOf({ seq: 2 }), events: [] } },
      { status: 200, body: { ok: true, entries: [] } },
    ]);
    const api = createArenaApi({ fetch: f, token: () => "tok" });
    await api.board("masters", { scope: "empire", page: 2 });
    await api.challenge({ rank: 7 });
    await api.turn(1, { kind: "attack" });
    await api.inbox(9);
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ["GET", "/api/board/masters?scope=empire&page=2"],
      ["POST", "/api/challenge"],
      ["POST", "/api/duel"],
      ["GET", "/api/inbox?after=9"],
    ]);
    expect(calls[1]?.body).toEqual({ rank: 7 });
    expect(calls[2]?.body).toEqual({ seq: 1, command: { kind: "attack" } });
    expect(calls.every((c) => c.headers.authorization === "Bearer tok")).toBe(true);
  });

  it("sorts a challenge reply into started, refused, active or failed", async () => {
    const refusal: ChallengeRefusal = { code: "out_of_reach", rank: 2, mine: 8, reach: 3 };
    const { f } = fakeFetch([
      { status: 409, body: { ok: false, code: "out_of_reach", reason: refusal } },
      { status: 429, body: { ok: false, code: "quota", reason: { code: "quota", used: 5, daily: 5, resetsAt: 9 } } },
      { status: 409, body: { ok: false, code: "duel_active", duel: duelOf() } },
      { status: 409, body: { ok: false, code: "stale_duel" } },
      { status: 401, body: { ok: false, code: "unauthorized" } },
    ]);
    const api = createArenaApi({ fetch: f, token: () => null });
    expect(await api.challenge({ rank: 2 })).toEqual({ kind: "refused", code: "out_of_reach", reason: refusal });
    expect(await api.challenge({ rank: 3 })).toMatchObject({ kind: "refused", code: "quota" });
    expect(await api.challenge({ rank: 3 })).toMatchObject({ kind: "active", duel: { seq: 1 } });
    expect(await api.challenge({ rank: 3 })).toEqual({ kind: "stale" });
    expect(await api.challenge({ rank: 3 })).toEqual({ kind: "fail", problem: "bad_token" });
  });

  it("sorts a duel turn reply", async () => {
    const reason = { code: "day_over" };
    const { f } = fakeFetch([
      { status: 200, body: { ok: false, code: "refused", reason, seq: 1 } },
      { status: 409, body: { ok: false, code: "stale_duel", duel: duelOf({ seq: 4 }) } },
      { status: 404, body: { ok: false, code: "no_duel" } },
    ]);
    const api = createArenaApi({ fetch: f, token: () => null });
    expect(await api.turn(1, { kind: "guard" })).toEqual({ kind: "refused", reason });
    expect(await api.forfeit(1)).toMatchObject({ kind: "stale", duel: { seq: 4 } });
    expect(await api.turn(1, { kind: "guard" })).toEqual({ kind: "none" });
  });

  it("calls an unanswered request unreachable and a page that is not JSON a server problem", async () => {
    const a = createArenaApi({ fetch: fakeFetch("down").f, token: () => null });
    expect(await a.profile("x".repeat(22))).toEqual({ ok: false, problem: "unreachable" });
    expect(await a.challenge({ rank: 1 })).toEqual({ kind: "fail", problem: "unreachable" });
    const b = createArenaApi({ fetch: fakeFetch("html").f, token: () => null });
    expect(await b.duel()).toEqual({ ok: false, problem: "server" });
  });
});

// ---------------------------------------------------------------------------
// Thai for every refusal, problem and state

describe("the Thai of the arena", () => {
  const codes: ChallengeRefusal[] = [
    { code: "not_on_ladder" },
    { code: "no_such_rank", rank: 40 },
    { code: "not_above", rank: 9, mine: 4 },
    { code: "out_of_reach", rank: 1, mine: 9, reach: 3 },
    { code: "not_a_traitor" },
    { code: "below_tier" },
    { code: "self" },
    { code: "quota", used: 5, daily: 5, resetsAt: 1 },
  ];

  it("every refusal code of a challenge has a Thai sentence with no code in it", () => {
    for (const r of codes) {
      const t = challengeText({ kind: "refused", code: r.code, reason: r });
      expect(THAI.test(t), r.code).toBe(true);
      expect(NOCODE.test(t), `${r.code}: ${t}`).toBe(false);
      // Without the server's numbers the sentence still stands.
      const bare = challengeText({ kind: "refused", code: r.code, reason: null });
      expect(THAI.test(bare), r.code).toBe(true);
    }
    expect(challengeText({ kind: "refused", code: "out_of_reach", reason: codes[3] ?? null })).toContain("3");
    for (const kind of ["active", "stale"] as const) expect(THAI.test(challengeText(kind === "active" ? { kind, duel: null } : { kind }))).toBe(true);
  });

  it("every problem has a Thai sentence", () => {
    for (const [k, v] of Object.entries(PROBLEM_TEXT)) {
      expect(THAI.test(v), k).toBe(true);
      expect(NOCODE.test(v), k).toBe(false);
    }
  });

  it("says when the day's count starts again", () => {
    expect(untilText(10 * 60_000, 0)).toBe("ในอีก 10 นาที");
    expect(untilText((5 * 60 + 12) * 60_000, 0)).toBe("ในอีก 5 ชั่วโมง 12 นาที");
    expect(untilText(3 * 3600_000, 0)).toBe("ในอีก 3 ชั่วโมง");
  });
});

// ---------------------------------------------------------------------------
// The store

function fakeApi(over: Partial<ArenaApi> = {}): ArenaApi {
  const nope = async () => ({ ok: false as const, problem: "server" as const });
  return {
    profile: nope,
    board: nope,
    challenge: async () => ({ kind: "fail", problem: "server" }),
    duel: async () => ({ ok: true, duel: null, quota }),
    turn: async () => ({ kind: "fail", problem: "server" }),
    forfeit: async () => ({ kind: "fail", problem: "server" }),
    inbox: async () => ({ ok: true, entries: [] }),
    ...over,
  };
}
const memory = () => {
  let seen = 0;
  return { read: () => seen, write: (n: number) => void (seen = n) };
};
const fight = (round: number) => ({ round }) as unknown as NonNullable<DuelView["fight"]>;
const line = (id: number): InboxEntry => ({ id, at: 1000 * id, kind: "news_lost_rank", text: `ข่าว ${id}`, by: null, rank: null });

describe("the arena store", () => {
  it("starts a duel from a challenge and tells why one did not start", async () => {
    const answers = [{ kind: "started", duel: duelOf({ fight: fight(1) }), events: [] as StepEvent[], quota }, { kind: "refused", code: "quota", reason: { code: "quota", used: 5, daily: 5, resetsAt: 1 } }] as const;
    let i = 0;
    const s = createArenaStore({ api: fakeApi({ challenge: async () => answers[i++] as never }), data, seen: memory() });
    expect(await s.getState().challenge({ rank: 7 })).toBeNull();
    expect(s.getState().duel?.seq).toBe(1);
    expect(s.getState().quota).toEqual(quota);
    const told = await s.getState().challenge({ rank: 6 });
    expect(THAI.test(told ?? "")).toBe(true);
  });

  it("plays a command: the step carries the view it began in, and the duel moves on", async () => {
    const before = fight(1);
    const events = [{ type: "fight_turn" }] as unknown as StepEvent[];
    const s = createArenaStore({
      api: fakeApi({
        challenge: async () => ({ kind: "started", duel: duelOf({ fight: before }), events: [], quota }),
        turn: async (seq) => ({ kind: "ok", duel: duelOf({ seq: seq + 1, fight: fight(2) }), events }),
      }),
      data,
      seen: memory(),
    });
    await s.getState().challenge({ rank: 7 });
    expect(await s.getState().command({ kind: "attack" })).toBeNull();
    const st = s.getState();
    expect(st.duel?.seq).toBe(2);
    expect(st.step).toMatchObject({ seq: 1, events, beforeView: before });
    expect(st.events).toEqual(events);
    expect(st.stage).toBeNull();
    // A new command waits until the screen has played this one.
    expect(THAI.test((await s.getState().command({ kind: "guard" })) ?? "")).toBe(true);
    s.getState().finishStep(1);
    expect(s.getState().step).toBeNull();
  });

  it("keeps the last stage when the duel ends, and a forfeit ends it with no events", async () => {
    const result = { outcome: "lost" as const, forfeit: true, swapped: false, ladderMoved: false, rank: 8 };
    const before = fight(3);
    const s = createArenaStore({
      api: fakeApi({
        challenge: async () => ({ kind: "started", duel: duelOf({ fight: before }), events: [], quota }),
        forfeit: async (seq) => ({ kind: "ok", duel: duelOf({ seq: seq + 1, status: "done", fight: null, result }), events: [] }),
      }),
      data,
      seen: memory(),
    });
    await s.getState().challenge({ rank: 7 });
    expect(await s.getState().forfeit()).toBeNull();
    expect(s.getState().duel?.result).toEqual(result);
    expect(s.getState().stage).toBe(before);
    expect(s.getState().step).toBeNull();
    s.getState().closeDuel();
    expect(s.getState().duel).toBeNull();
  });

  it("tells a command the engine refused in the engine's own Thai, and a stale duel by taking the server's", async () => {
    let n = 0;
    const s = createArenaStore({
      api: fakeApi({
        challenge: async () => ({ kind: "started", duel: duelOf({ fight: fight(1) }), events: [], quota }),
        turn: async () => (n++ === 0 ? { kind: "refused", reason: { code: "day_over" } } : { kind: "stale", duel: duelOf({ seq: 7, fight: fight(5) }) }),
      }),
      data,
      seen: memory(),
    });
    await s.getState().challenge({ rank: 7 });
    expect(THAI.test((await s.getState().command({ kind: "guard" })) ?? "")).toBe(true);
    expect(s.getState().duel?.seq).toBe(1);
    await s.getState().command({ kind: "guard" });
    expect(s.getState().duel?.seq).toBe(7);
  });

  it("resumes a duel left half-played on entering, but not a finished one", async () => {
    const active = duelOf({ seq: 4, fight: fight(6) });
    const s = createArenaStore({ api: fakeApi({ duel: async () => ({ ok: true, duel: active, quota }) }), data, seen: memory() });
    await s.getState().enter();
    expect(s.getState().duel?.seq).toBe(4);
    expect(s.getState().inboxOpen).toBe(false);

    const done = duelOf({ status: "done", result: { outcome: "won", forfeit: false, swapped: true, ladderMoved: false, rank: 7 } });
    const t = createArenaStore({ api: fakeApi({ duel: async () => ({ ok: true, duel: done, quota }) }), data, seen: memory() });
    await t.getState().enter();
    expect(t.getState().duel).toBeNull();
  });

  it("counts unread lines against what was seen, opens the inbox once on entering, and counts closing it as reading", async () => {
    const mem = memory();
    mem.write(8);
    const s = createArenaStore({ api: fakeApi({ inbox: async () => ({ ok: true, entries: [line(10), line(9), line(8)] }) }), data, seen: mem });
    await s.getState().enter();
    expect(unreadCount(s.getState())).toBe(2);
    expect(s.getState().inboxOpen).toBe(true);
    s.getState().closeInbox();
    expect(unreadCount(s.getState())).toBe(0);
    expect(mem.read()).toBe(10);
    expect(s.getState().inboxOpen).toBe(false);
    // Nothing newer: nothing opens by itself.
    await s.getState().enter();
    expect(s.getState().inboxOpen).toBe(false);
  });

  it("drops an answer that comes after a reset", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const s = createArenaStore({
      api: fakeApi({
        challenge: async () => {
          await gate;
          return { kind: "started", duel: duelOf({ fight: fight(1) }), events: [], quota };
        },
      }),
      data,
      seen: memory(),
    });
    const pending = s.getState().challenge({ rank: 7 });
    s.getState().reset();
    release();
    await pending;
    expect(s.getState().duel).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The screens, drawn from views

const entry = (rank: number, over: Partial<BoardEntryView> = {}): BoardEntryView => ({
  rank,
  publicId: `P${rank}`.padEnd(22, "x"),
  name: `ศิษย์${rank}`,
  portrait: "char/p_male.webp",
  realm: 2,
  sect: gameData.world.sects[0]?.id ?? null,
  score: null,
  you: false,
  challenge: false,
  ...over,
});
const sect0 = gameData.world.sects[0]!;
const ladder = (over: Partial<BoardView> = {}): BoardView => ({
  board: "disciples",
  name: "อันดับศิษย์",
  scope: "sect",
  where: sect0.id,
  tier: tierList(data)[0]?.stage ?? "",
  page: 0,
  pageSize: 20,
  entries: [
    entry(1, { publicId: null, name: "ศิษย์ประจำ", portrait: `char/n_sect_${sect0.id.replace(/^f_/, "")}.webp` }),
    entry(2),
    entry(3, { challenge: true }),
    entry(4, { you: true, name: "เจ้าเอง" }),
  ],
  me: { rank: 4, score: null, quota },
  ...over,
});

describe("the ladder", () => {
  const html = renderToStaticMarkup(createElement(LadderView, { view: ladder(), tier: tierList(data)[0]?.stage ?? "", onTier: () => {}, onOpen: () => {}, onChallenge: () => {}, locked: false, now: 0 }));

  it("has a tab for each tier, the chosen one on", () => {
    const tiers = tierList(data);
    expect(tiers.length).toBeGreaterThanOrEqual(2);
    for (const t of tiers) expect(html).toContain(`data-tier="${t.stage}"`);
    expect(html.match(/aria-selected="true"/g)?.length).toBe(1);
    expect(tierName(data, tiers[0]?.stage ?? "")).not.toMatch(/ขั้น \d/);
  });

  it("puts a challenge button only on the places the server flagged", () => {
    expect(html.match(/data-act="challenge"/g)?.length).toBe(1);
    const row3 = html.slice(html.indexOf('data-rank="3"'), html.indexOf('data-rank="4"'));
    expect(row3).toContain('data-act="challenge"');
    expect(html.slice(html.indexOf('data-rank="2"'), html.indexOf('data-rank="3"'))).not.toContain('data-act="challenge"');
  });

  it("highlights the viewer's own row and marks a made disciple with its sect's picture", () => {
    const row4 = html.slice(html.indexOf('data-rank="4"'));
    expect(row4).toContain('data-you="1"');
    expect(html).toContain(`arena-row is-you" data-rank="4"`);
    const row1 = html.slice(html.indexOf('data-rank="1"'), html.indexOf('data-rank="2"'));
    expect(row1).toContain("char/n_sect_");
    expect(row1).not.toContain("<button");
    expect(text(row1)).toContain("ศิษย์ประจำสำนัก");
  });

  it("says how many challenges are left and when the count starts again, in Thai", () => {
    const t = text(html);
    expect(t).toContain("ท้าได้อีก 3 ครั้ง จาก 5 ครั้งในวันนี้");
    expect(t).toContain("ในอีก");
    expect(t).toContain("เจ้าอยู่อันดับ 4");
  });

  it("says the quota is spent when it is", () => {
    const spent = renderToStaticMarkup(createElement(LadderView, { view: ladder({ me: { rank: 4, score: null, quota: { ...quota, used: 5 } } }), tier: "", onTier: () => {}, onOpen: () => {}, onChallenge: () => {}, locked: false, now: 0 }));
    expect(text(spent)).toContain("เจ้าท้าครบ 5 ครั้งแล้วในวันนี้");
  });

  it("says why the page is empty for a single-player life and for a life with no sect", () => {
    gameStore.getInitialState = () => gameStore.getState();
    gameStore.setState({ mode: "local" });
    expect(text(renderToStaticMarkup(createElement(LadderScreen)))).toContain("ออนไลน์");
    expect(text(renderToStaticMarkup(createElement(BoardsScreen)))).toContain("ออนไลน์");
  });
});

describe("a player's card", () => {
  const eq = Object.fromEntries([
    ["weapon", gameData.items.find((i) => i.kind === "weapon")?.id ?? null],
    ["armor", null],
    ["accessory", null],
    ["sectToken", sect0.signature.token],
  ]);
  const skills = gameData.skills.filter((s) => s.owner === "player").slice(0, 2).map((s) => s.id);
  const profile: ProfileView = {
    publicId: "Q".repeat(22),
    name: "ซ่งหลาง",
    portrait: "char/p_male.webp",
    protagonist: "p_male",
    realm: 5,
    tier: tierList(data)[1]?.stage ?? "",
    sect: sect0.id,
    sectRank: "inner",
    city: sect0.city,
    equipment: eq,
    loadout: [skills[0] ?? null, skills[1] ?? null, null, null],
    pet: { id: gameData.pets[0]?.id ?? "", level: 3, grown: false },
    stigma: 2,
    ranks: [
      { board: "disciples", scope: "sect", where: sect0.id, tier: tierList(data)[1]?.stage ?? "", rank: 3, score: null },
      { board: "masters", scope: "empire", where: null, tier: null, rank: 2, score: 410 },
    ],
    wins: 9,
    losses: 4,
    updatedAt: 1,
  };
  const html = renderToStaticMarkup(createElement(ProfileCard, { profile }));

  it("shows the name, realm, sect with rank, record and the stigma mark", () => {
    const t = text(html);
    expect(t).toContain("ซ่งหลาง");
    expect(t).toContain(sect0.name);
    expect(t).toContain("ศิษย์ใน");
    expect(t).toContain("ชนะ 9");
    expect(t).toContain("แพ้ 4");
    expect(html).toContain('data-part="stigma"');
    expect(t).toContain("บาป");
  });

  it("draws every worn slot as an icon, empty ones as holes, and the sect token in its own slot", () => {
    expect(html.match(/data-slot="/g)?.length).toBe(4);
    expect(html).toContain('data-slot="sectToken"');
    expect(html).toContain(`data-item="${sect0.signature.token}"`);
    expect(html.match(/profile-slot is-empty/g)?.length).toBe(2);
  });

  it("draws the loadout as icons, the pet, and each board rank with its place", () => {
    expect(html.match(/data-skill="/g)?.length).toBe(2);
    expect(html).toContain('data-part="profile-pet"');
    expect(text(html)).toContain("อันดับ 3");
    expect(text(html)).toContain("410 แต้ม");
  });

  it("shows no stigma and says so for a clean card, and a hidden sect as it is given", () => {
    const clean = renderToStaticMarkup(createElement(ProfileCard, { profile: { ...profile, stigma: 0, sect: null, sectRank: "none", city: null, equipment: { ...eq, sectToken: null }, pet: null, loadout: [null], ranks: [] } }));
    expect(clean).not.toContain('data-part="stigma"');
    const t = text(clean);
    expect(t).toContain("ไม่สังกัดสำนัก");
    expect(t).toContain("ไม่มีสัตว์คู่กาย");
    expect(t).toContain("ยังไม่ได้จัดวิชา");
    expect(t).toContain("ยังไม่มีชื่อในทำเนียบใด");
  });
});

describe("the hall of boards", () => {
  it("lists the data's boards but the ladder, which has its own screen", () => {
    const ids = hallBoards().map((b) => b.id);
    expect(ids).toEqual(gameData.world.empire.arena.boards.filter((b) => b.measure.kind !== "ladder").map((b) => b.id));
    expect(ids).not.toContain("disciples");
    expect(ids.length).toBeGreaterThanOrEqual(5);
  });

  it("draws scores, the viewer's row, an empty board, and the pinned row either way", () => {
    const view: BoardView = { board: "masters", name: "ทำเนียบยอดฝีมือ", scope: "city", where: sect0.city, tier: null, page: 0, pageSize: 20, entries: [entry(1, { score: 90 }), entry(2, { score: 40, you: true })], me: { rank: 2, score: 40, quota: null } };
    const html = renderToStaticMarkup(createElement(BoardList, { view, onOpen: () => {} }));
    expect(text(html)).toContain("90 แต้ม");
    expect(html).toContain('data-you="1"');
    expect(html).not.toContain('data-act="challenge"');
    expect(text(renderToStaticMarkup(createElement(PinnedRow, { view })))).toContain("เจ้าอยู่อันดับ 2 · 40 แต้ม");
    expect(text(renderToStaticMarkup(createElement(PinnedRow, { view: { ...view, me: { rank: null, score: null, quota: null } } })))).toContain("เจ้ายังไม่มีชื่อในทำเนียบนี้");
    expect(text(renderToStaticMarkup(createElement(BoardList, { view: { ...view, entries: [] }, onOpen: () => {} })))).toContain("ยังไม่มีชื่อใด");
  });

  it("a row of a made disciple cannot be opened", () => {
    const html = renderToStaticMarkup(createElement(BoardRow, { entry: entry(1, { publicId: null }), score: false, onOpen: () => {} }));
    expect(html).not.toContain("<button");
  });
});

describe("the end of a duel", () => {
  const done = (over: Partial<DuelView["result"] & object>, mode: DuelView["mode"] = "ladder", myRank = 8): DuelView =>
    duelOf({ status: "done", mode, myRank, result: { outcome: "won", forfeit: false, swapped: false, ladderMoved: false, rank: myRank, ...over } });

  it("explains a swap, a ladder that moved meanwhile, a loss and a hunt, each in Thai", () => {
    const swapped = resultLines(done({ swapped: true, rank: 7 })).join(" ");
    expect(swapped).toContain("อันดับ 8");
    expect(swapped).toContain("อันดับ 7");
    const moved = resultLines(done({ ladderMoved: true })).join(" ");
    expect(moved).toContain("อันดับจึงยังไม่เปลี่ยน");
    expect(resultLines(done({ outcome: "lost" })).join(" ")).toContain("อันดับไม่ตก");
    expect(resultLines(done({}, "hunt", 0))[0]).toContain("ผู้ทรยศ");
    expect(resultLines(done({ outcome: "lost" }, "hunt", 0))[0]).toContain("ผู้ทรยศ");
    for (const l of [swapped, moved]) expect(NOCODE.test(l)).toBe(false);
  });

  it("the sheet says won, lost or gave up, and how many challenges are left", () => {
    const sheet = (d: DuelView) => text(renderToStaticMarkup(createElement(DuelResultSheet, { duel: d, quota, onClose: () => {} })));
    expect(sheet(done({ swapped: true, rank: 7 }))).toContain("เจ้าชนะ");
    expect(sheet(done({ outcome: "lost" }))).toContain("เจ้าพ่าย");
    expect(sheet(done({ outcome: "lost", forfeit: true }))).toContain("เจ้ายอมแพ้");
    expect(sheet(done({}))).toContain("ท้าได้อีก 3 จาก 5 ครั้ง");
  });
});

describe("the inbox", () => {
  it("marks the lines newer than what was seen and lets a named challenger be opened", () => {
    const entries: InboxEntry[] = [{ ...line(3), by: { name: "ซ่งหลาง", publicId: "Z".repeat(22) } }, line(2), line(1)];
    const html = renderToStaticMarkup(createElement(InboxList, { entries, seen: 1 }));
    expect(html.match(/data-new="1"/g)?.length).toBe(2);
    expect(text(html)).toContain("ข่าว 3");
    expect(text(html)).toContain("จาก ซ่งหลาง");
    expect(html.match(/inbox-by/g)?.length).toBe(1);
  });

  it("says so when there is no news", () => {
    expect(text(renderToStaticMarkup(createElement(InboxList, { entries: [], seen: 0 })))).toContain("ยังไม่มีข่าวใหม่");
  });
});
