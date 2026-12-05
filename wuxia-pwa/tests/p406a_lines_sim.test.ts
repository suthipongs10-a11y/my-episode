// P4-06a: the three-lines simulator (scripts/lines/). The simulated players
// must play the real game (every action through step(), nothing refused by
// surprise, the log replaying to the same state), the books must add up to the
// state, the same inputs must give the same report bytes, and the report must
// carry every section the work order asks for.
import { describe, expect, it } from "vitest";
import { newLegacy, replay } from "../src/engine";
import { START_COINS, TESTER_FLAG } from "../src/engine/rules";
import { aggregateLine, BAND, LINE_NAME, purchasables, reportJson, reportMarkdown } from "../scripts/lines/report";
import { playLine, runAll } from "../scripts/lines/run";
import { Safety } from "../scripts/lines/safety";
import { DAYS, EXPENSE_KEYS, INCOME_KEYS, LINES, TIME_KEYS } from "../scripts/lines/types";
import { buildGameData, readDataFiles } from "../scripts/sim/data";

const data = buildGameData(readDataFiles());
const safety = new Safety();
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

describe("the simulated players play the real game", () => {
  for (const line of LINES) {
    for (const seed of [1, 2]) {
      it(`${line} from starting value ${seed}: 15 days, nothing refused by surprise, the log replays to the same state`, () => {
        const a = playLine(data, safety, line, seed, 15);
        const r = a.result();
        expect(r.refused).toEqual({});
        expect(r.stuck).toBeNull();
        expect(a.s.day).toBe(16);
        expect(r.replayOk).toBe(true);
        // The replay is the independent check: the log alone, from a new game with the same origin.
        const again = replay(data, a.s.origin, a.s.log);
        expect(again.ok).toBe(true);
        if (again.ok) expect(again.state).toEqual(a.s);
        // Nothing but the game's own actions, and the tester's mark was never set.
        expect(a.s.log.some((x) => x.type.startsWith("tester_"))).toBe(false);
        expect(a.s.flags).not.toContain(TESTER_FLAG);
        expect(r.actions).toBe(a.s.log.length);
      }, 60_000);
    }
  }

  it("a starting value picks the protagonist and the random state, nothing else", () => {
    const a = playLine(data, safety, "warrior", 3, 1);
    expect(a.s.origin).toEqual({ seed: 3 * 7919, protagonist: "p_male", city: "c_jade_stream", legacy: newLegacy() }); // ON-02: the home city
    const b = playLine(data, safety, "warrior", 4, 1);
    expect(b.s.origin.protagonist).toBe("p_female");
  });
});

describe("the books add up to the state", () => {
  for (const line of LINES) {
    it(`${line}: income minus expense is what the coins did, and every slot of every day is counted`, () => {
      for (const seed of [1, 2]) {
        const days = 30;
        const a = playLine(data, safety, line, seed, days);
        const r = a.result();
        const income = sum(r.periods.flatMap((p) => INCOME_KEYS.map((k) => p.income[k])));
        const expense = sum(r.periods.flatMap((p) => EXPENSE_KEYS.map((k) => p.expense[k])));
        expect(income - expense).toBe(a.s.coins - START_COINS);
        expect(r.coins).toBe(a.s.coins);
        // Six slots a day, each used or given up.
        expect(sum(TIME_KEYS.map((k) => r.time[k]))).toBe(6 * days);
        // The cash at the end of period 3 (day 30) is what is held after the last sleep.
        expect(r.periods[2]?.cashEnd).toBe(a.s.coins);
        // A period's net is its cash change.
        const net = (i: number) => sum(INCOME_KEYS.map((k) => r.periods[i]?.income[k] ?? 0)) - sum(EXPENSE_KEYS.map((k) => r.periods[i]?.expense[k] ?? 0));
        expect((r.periods[0]?.cashEnd ?? 0) - START_COINS).toBe(net(0));
        expect((r.periods[1]?.cashEnd ?? 0) - (r.periods[0]?.cashEnd ?? 0)).toBe(net(1));
      }
    }, 60_000);
  }
});

describe("the report", () => {
  const runs = runAll(data, safety, 2, 20);
  const aggregate = () => Object.fromEntries(LINES.map((l) => [l, aggregateLine(l, runs[l])])) as Record<(typeof LINES)[number], ReturnType<typeof aggregateLine>>;

  it("is byte for byte the same when made again from the same runs and from a second play", () => {
    const first = [reportMarkdown(data, aggregate(), 2), reportJson(aggregate(), 2)];
    const again = runAll(data, safety, 2, 20);
    const lines = Object.fromEntries(LINES.map((l) => [l, aggregateLine(l, again[l])])) as ReturnType<typeof aggregate>;
    expect([reportMarkdown(data, lines, 2), reportJson(lines, 2)]).toEqual(first);
  }, 120_000);

  it("carries every section the work order asks for, and the policy in Thai at the top", () => {
    const md = reportMarkdown(data, aggregate(), 2);
    const headings = [
      "## นโยบายของผู้เล่นจำลอง",
      "## สรุปเกณฑ์ปิดเฟส",
      "### ของที่ซื้อ",
      "## วันที่ถึงแต่ละขั้น",
      "## รายได้และรายจ่ายต่อช่วงสิบวัน",
      "## ยามที่ใช้แยกตามการกระทำ",
      "## สิ่งที่กั้นการทะลวงแต่ละขั้น",
      "## การต่อสู้ ค่าพลัง และของที่สวมตอนจบ",
      "## สายสำนัก: สอบและประลอง",
      "## สัตว์คู่กายและสายปรุงยา",
    ];
    const at = headings.map((h) => md.indexOf(h));
    expect(at.every((i) => i >= 0)).toBe(true);
    // The policy comes before every table of results.
    expect(at[0]).toBeLessThan(at[1] ?? 0);
    for (const l of LINES) expect(md).toContain(LINE_NAME[l]);
    // Ten-day periods: one column each, six of them.
    expect(md).toContain("วัน 1–10");
    expect(md).toContain("วัน 51–60");
    expect(md).toContain(`${BAND.min}`);
  });

  it("lists the purchases of every kind the game offers, each once", () => {
    const keys = purchasables(data).map((p) => p.key);
    expect(keys).toContain("w_iron_sword");
    expect(keys).toContain("pill_foundation");
    expect(keys.some((k) => k.startsWith("craft:"))).toBe(true);
    expect(keys.some((k) => k.startsWith("recipe:"))).toBe(true);
    expect(keys.some((k) => k.startsWith("exchange:"))).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("holds the numbers of the plays it was made from", () => {
    const j = JSON.parse(reportJson(aggregate(), 2)) as { seeds: number; days: number; lines: Record<string, { runs: number }> };
    expect(j.seeds).toBe(2);
    expect(j.days).toBe(DAYS);
    for (const l of LINES) expect(j.lines[l]?.runs).toBe(2);
  });
});

describe("the safety table", () => {
  it("reads the combat report: a realm 4 player beats the silver wolf, a realm 1 player has no row for it", () => {
    expect(safety.row("m05_wolf_silverfur", 4)?.win).toBeGreaterThan(0.7);
    expect(safety.row("m05_wolf_silverfur", 1)).toBeNull();
    // Above the last standard player the nearest one below is taken.
    expect(safety.row("m09_tiger_flamestripe", 7)).toEqual(safety.row("m09_tiger_flamestripe", 6));
  });
});
