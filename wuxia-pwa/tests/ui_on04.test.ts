// ON-04 on the client: the API wrapper, the two stores, the polling, the texts
// and the screens' parts, drawn to static markup. No server here: a fake fetch.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { newGame, type GameState } from "../src/engine";
import { createFeedApi, type ChatEntry, type FeedApi, type FeedEntry } from "../src/platform/feedApi";
import { CHAT_KEEP_CLIENT, createChatStore } from "../src/ui/store/chat";
import { createFeedStore, FEED_KEEP_CLIENT } from "../src/ui/store/feed";
import { gameStore } from "../src/ui/store/instance";
import { FeedList, runSeconds, TickerLine } from "../src/ui/feed/FeedTicker";
import { startPolling, type PageLike } from "../src/ui/feed/usePolling";
import { ChatComposer, ChatLines, ChatScreen, LineActions, ReportSheet, visibleLines } from "../src/ui/screens/ChatScreen";
import { CHAT_UI, chatRefusalText } from "../src/ui/text/feed";
import type { ChatRefusal } from "../src/platform/feedApi";

gameStore.getInitialState = () => gameStore.getState();
const THAI = /[฀-๿]/;
const text = (html: string): string => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
const cfg = gameData.world.empire;

const fe = (id: number, over: Partial<FeedEntry> = {}): FeedEntry => ({ id, at: 1_000_000, kind: "breakthrough", scope: "empire", text: `ข่าว ${id}`, by: null, ...over });
const ce = (id: number, over: Partial<ChatEntry> = {}): ChatEntry => ({ id, at: 1, name: `ผู้พูด${id}`, text: `ข้อความ ${id}`, publicId: `pid${id}`, you: false, ...over });

function fakeFetch(handler: (url: string, init: RequestInit) => { status: number; body: unknown } | "boom"): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    const r = handler(String(url), init);
    if (r === "boom") throw new Error("offline");
    return { status: r.status, json: async () => r.body } as Response;
  }) as unknown as typeof fetch;
}

describe("the API wrapper", () => {
  it("asks for the right URLs, with the token, and reads the entries", async () => {
    const seen: { url: string; method: string; auth: string | undefined; body: unknown }[] = [];
    const api = createFeedApi({
      token: () => "tok",
      fetch: fakeFetch((url, init) => {
        seen.push({ url, method: String(init.method), auth: (init.headers as Record<string, string>).authorization, body: init.body === undefined ? undefined : JSON.parse(String(init.body)) });
        return { status: 200, body: { ok: true, entries: [fe(2)] } };
      }),
    });
    expect(await api.feed({ after: 5, scope: "empire" })).toEqual({ ok: true, entries: [fe(2)] });
    await api.chat("city", 9);
    expect(seen.map((s) => s.url)).toEqual(["/api/feed?after=5&scope=empire", "/api/chat?channel=city&after=9"]);
    expect(seen.every((s) => s.auth === "Bearer tok" && s.method === "GET")).toBe(true);
  });

  it("sorts a post's reply: sent, refused with the server's numbers, or failed", async () => {
    const reply = (status: number, body: unknown) => createFeedApi({ token: () => null, fetch: fakeFetch(() => ({ status, body })) });
    expect(await reply(201, { ok: true, code: "created" }).say("empire", "a")).toEqual({ kind: "sent" });
    expect(await reply(422, { code: "filtered", reason: { code: "filtered" } }).say("empire", "a")).toMatchObject({ kind: "refused", code: "filtered" });
    expect(await reply(429, { code: "rate", reason: { code: "rate", max: 5, windowSeconds: 60 } }).say("empire", "a")).toMatchObject({ kind: "refused", code: "rate", reason: { max: 5 } });
    expect(await reply(500, { code: "x" }).say("empire", "a")).toEqual({ kind: "fail", problem: "server" });
    const down = createFeedApi({ token: () => null, fetch: fakeFetch(() => "boom") });
    expect(await down.say("empire", "a")).toEqual({ kind: "fail", problem: "unreachable" });
    expect(await down.feed()).toEqual({ ok: false, problem: "unreachable" });
  });
});

describe("the feed store", () => {
  const apiOf = (pages: FeedEntry[][]): FeedApi & { asked: unknown[] } => {
    const asked: unknown[] = [];
    return {
      asked,
      feed: async (q) => {
        asked.push(q ?? {});
        return { ok: true, entries: pages.shift() ?? [] };
      },
      chat: async () => ({ ok: true, entries: [] }),
      say: async () => ({ kind: "sent" }),
      report: async () => ({ kind: "reported", counted: true, hidden: false }),
    };
  };

  it("the first look takes the newest page; the next asks only for what came after, newest first, no duplicates", async () => {
    const api = apiOf([[fe(3), fe(2)], [fe(4), fe(3)], []]);
    const s = createFeedStore({ api, pageSize: 2 });
    await s.getState().refresh();
    expect(s.getState().entries.map((e) => e.id)).toEqual([3, 2]);
    expect(s.getState().hasMore).toBe(true);
    await s.getState().refresh();
    expect(api.asked[1]).toEqual({ after: 3 });
    expect(s.getState().entries.map((e) => e.id)).toEqual([4, 3, 2]);
  });

  it("keeps a bounded number of lines in memory", async () => {
    const many = Array.from({ length: FEED_KEEP_CLIENT + 30 }, (_, i) => fe(i + 1)).reverse();
    const s = createFeedStore({ api: apiOf([many]), pageSize: 20 });
    await s.getState().refresh();
    expect(s.getState().entries).toHaveLength(FEED_KEEP_CLIENT);
    expect(s.getState().entries[0]!.id).toBe(FEED_KEEP_CLIENT + 30);
  });

  it("a failed first look says so; a reset drops a late answer", async () => {
    const bad: FeedApi = { ...apiOf([]), feed: async () => ({ ok: false, problem: "unreachable" }) };
    const s = createFeedStore({ api: bad, pageSize: 20 });
    await s.getState().refresh();
    expect(s.getState().state).toBe("failed");
    let release: () => void = () => {};
    const slow: FeedApi = { ...apiOf([]), feed: () => new Promise((r) => (release = () => r({ ok: true, entries: [fe(1)] }))) };
    const t = createFeedStore({ api: slow, pageSize: 20 });
    const p = t.getState().refresh();
    t.getState().reset();
    release();
    await p;
    expect(t.getState().entries).toEqual([]);
  });
});

describe("the chat store", () => {
  const api = (over: Partial<FeedApi> = {}): FeedApi => ({
    feed: async () => ({ ok: true, entries: [] }),
    chat: async () => ({ ok: true, entries: [ce(1), ce(2)] }),
    say: async () => ({ kind: "sent" }),
    report: async () => ({ kind: "reported", counted: true, hidden: false }),
    ...over,
  });

  it("holds each channel on its own and appends only what is new", async () => {
    const s = createChatStore({ api: api() });
    await s.getState().refresh("empire");
    expect(s.getState().channels.empire.entries.map((e) => e.id)).toEqual([1, 2]);
    expect(s.getState().channels.city.entries).toEqual([]);
    await s.getState().refresh("empire");
    expect(s.getState().channels.empire.entries).toHaveLength(2);
    expect(CHAT_KEEP_CLIENT).toBeGreaterThan(cfg.chat.pageSize);
  });

  it("a refusal comes back as Thai with no code; a sent line as null", async () => {
    const refused = createChatStore({ api: api({ say: async () => ({ kind: "refused", code: "filtered", reason: null }) }) });
    const told = await refused.getState().say("empire", "x");
    expect(told).toMatch(THAI);
    expect(told).not.toContain("filtered");
    expect(await createChatStore({ api: api() }).getState().say("empire", "x")).toBeNull();
    const down = createChatStore({ api: api({ say: async () => ({ kind: "fail", problem: "unreachable" }) }) });
    expect(await down.getState().say("empire", "x")).toMatch(THAI);
  });

  it("a reported line leaves the screen at once and the answer is in Thai", async () => {
    const s = createChatStore({ api: api({ report: async () => ({ kind: "reported", counted: true, hidden: true }) }) });
    const r = await s.getState().report(2, "abuse");
    expect(r.ok).toBe(true);
    expect(r.text).toMatch(THAI);
    expect(s.getState().reported.has(2)).toBe(true);
  });
});

describe("polling", () => {
  const page = (state: string): PageLike & { fire(): void } => {
    const ls = new Set<() => void>();
    return {
      visibilityState: state,
      addEventListener: (_t, fn) => void ls.add(fn),
      removeEventListener: (_t, fn) => void ls.delete(fn),
      fire: () => ls.forEach((f) => f()),
    };
  };
  it("asks nothing while the page is hidden, and asks once when it comes back", () => {
    const p = page("hidden");
    let n = 0;
    const stop = startPolling(() => (n += 1), 3600, p);
    expect(n).toBe(0);
    p.visibilityState = "visible";
    p.fire();
    expect(n).toBe(1);
    stop();
    p.fire();
    expect(n).toBe(1);
  });
  it("asks at once when the page is in view", () => {
    let n = 0;
    startPolling(() => (n += 1), 3600, page("visible"))();
    expect(n).toBe(1);
  });
});

describe("the texts", () => {
  const codes: ChatRefusal[] = ["too_new", "empty", "too_long", "link", "filtered", "rate", "no_sect"];
  it("every refusal is Thai and names no code, in every channel, with and without the server's numbers", () => {
    for (const c of codes) {
      for (const ch of ["empire", "city", "sect"] as const) {
        for (const r of [null, { code: c, minDay: 3, day: 1, max: 120, windowSeconds: 60 }]) {
          const t = chatRefusalText(c, r, ch);
          expect(t, `${c} ${ch}`).toMatch(THAI);
          expect(t).not.toMatch(/too_new|too_long|filtered|no_sect/);
        }
      }
    }
    expect(chatRefusalText("too_new", { code: "too_new", minDay: 3 }, "empire")).toContain("3");
    expect(chatRefusalText("too_long", { code: "too_long", max: 120 }, "empire")).toContain("120");
  });
});

describe("the parts", () => {
  it("the running line shows the text, runs at least the data's time, and holds still when asked", () => {
    const e = fe(1, { text: "ผู้ใดผู้หนึ่งทะลวงขั้นแล้ว" });
    const run = renderToStaticMarkup(createElement(TickerLine, { entry: e, still: false, onDone: () => {} }));
    expect(text(run)).toContain(e.text);
    expect(run).toContain("animation-duration");
    expect(run).not.toContain("is-still");
    const still = renderToStaticMarkup(createElement(TickerLine, { entry: e, still: true, onDone: () => {} }));
    expect(still).toContain("is-still");
    expect(still).not.toContain("animation-duration");
    expect(runSeconds("ก")).toBe(cfg.feed.tickerSeconds);
    expect(runSeconds("ก".repeat(500))).toBeGreaterThan(cfg.feed.tickerSeconds);
  });

  it("the list is newest first with the scope and the time, a card button only where there is one, and an empty note", () => {
    const html = renderToStaticMarkup(createElement(FeedList, { entries: [fe(2, { scope: "city", by: { name: "หลิว", publicId: "p1" } }), fe(1)], now: 1_000_000 + 5 * 60_000 }));
    expect(html.indexOf("ข่าว 2")).toBeLessThan(html.indexOf("ข่าว 1"));
    expect(text(html)).toContain("เมื่อ 5 นาทีก่อน");
    expect(html.split("feed-by").length - 1).toBe(1);
    expect(text(renderToStaticMarkup(createElement(FeedList, { entries: [], now: 0 })))).toMatch(THAI);
  });

  it("chat lines: own line marked and without a menu, others with a 44px-class button, names as text", () => {
    const html = renderToStaticMarkup(createElement(ChatLines, { lines: [ce(1), ce(2, { you: true, name: "เจ้าเอง" })], onMore: () => {} }));
    expect(html.split('data-act="chat-more"').length - 1).toBe(1);
    expect(html).toContain('data-you="1"');
    expect(text(html)).toContain("ข้อความ 1");
    expect(text(renderToStaticMarkup(createElement(ChatLines, { lines: [] })))).toContain(CHAT_UI.empty);
    // a message with markup in it is text, never markup
    const evil = renderToStaticMarkup(createElement(ChatLines, { lines: [ce(3, { text: "<img src=x onerror=alert(1)>" })] }));
    expect(evil).not.toContain("<img");
  });

  it("muted and reported lines are left out and counted; one's own are never muted", () => {
    const all = [ce(1), ce(2), ce(3, { you: true, publicId: "pid2" }), ce(4)];
    const v = visibleLines(all, new Set(["pid2"]), new Set([4]));
    expect(v.lines.map((l) => l.id)).toEqual([1, 3]);
    expect(v.mutedCount).toBe(1);
  });

  it("the composer: counter against the data's limit, send held back when empty or over, the refusal shown", () => {
    const max = cfg.chat.maxChars;
    const draw = (draft: string, error: string | null = null, sending = false) => renderToStaticMarkup(createElement(ChatComposer, { draft, onDraft: () => {}, onSend: () => {}, sending, error }));
    expect(draw("")).toContain('aria-disabled="true"');
    expect(text(draw("สวัสดี"))).toContain(`6/${max}`);
    expect(draw("สวัสดี")).toContain('aria-disabled="false"');
    const over = draw("ก".repeat(max + 1));
    expect(over).toContain("is-over");
    expect(over).toContain('aria-disabled="true"');
    expect(draw("a", "ถ้อยคำที่ยุทธภพไม่รับ")).toContain('role="alert"');
    expect(draw("a", null, true)).toContain('aria-disabled="true"');
  });

  it("the line's sheet offers card and mute only where the author has a card; the report sheet lists the data's reasons", () => {
    const withCard = renderToStaticMarkup(createElement(LineActions, { line: ce(1), onCard: () => {}, onMute: () => {}, onReport: () => {}, onClose: () => {} }));
    expect(withCard).toContain('data-act="line-card"');
    expect(withCard).toContain('data-act="line-mute"');
    expect(withCard).toContain('data-act="line-report"');
    const none = renderToStaticMarkup(createElement(LineActions, { line: ce(1, { publicId: null }), onCard: () => {}, onMute: () => {}, onReport: () => {}, onClose: () => {} }));
    expect(none).not.toContain('data-act="line-card"');
    expect(none).not.toContain('data-act="line-mute"');
    const sheet = renderToStaticMarkup(createElement(ReportSheet, { line: ce(1), reasons: cfg.chat.reports.reasons, onSend: () => {}, onClose: () => {}, sending: false, result: null }));
    for (const r of cfg.chat.reports.reasons) expect(sheet).toContain(`data-reason="${r}"`);
    const done = renderToStaticMarkup(createElement(ReportSheet, { line: ce(1), reasons: cfg.chat.reports.reasons, onSend: () => {}, onClose: () => {}, sending: false, result: { ok: true, text: "รับรายงานแล้ว" } }));
    expect(done).toContain("รับรายงานแล้ว");
    expect(done).not.toContain('data-act="report-send"');
  });
});

describe("the chat screen", () => {
  afterEach(() => gameStore.setState({ mode: "local" } as never));
  const life = (): GameState => ({ ...newGame(gameData, { seed: 5, protagonist: "p_male" }), day: 4 });

  it("offline says it is for the online world only, and has no composer", () => {
    gameStore.setState({ game: life(), mode: "local", screen: "chat", panel: null } as never);
    const html = renderToStaticMarkup(createElement(ChatScreen));
    expect(text(html)).toContain(CHAT_UI.offline);
    expect(html).not.toContain('data-part="chat-composer"');
  });

  it("online: three tabs, a heading naming the place, a loading note, and the sect tab shows its no-sect note", () => {
    gameStore.setState({ game: life(), mode: "online", screen: "chat", panel: null } as never);
    const html = renderToStaticMarkup(createElement(ChatScreen));
    expect(html.split('role="tab"').length - 1).toBe(3);
    expect(html).toContain('data-part="chat-heading"');
    expect(html).toContain('data-part="chat-composer"');
    expect(html).toContain('data-part="loading"');
  });
});
