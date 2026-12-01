// Turning row results into the summary table (screen and report), the full
// Markdown report and the raw JSON. Nothing here may depend on the clock, the
// machine or the order things finished in: the same results always give the
// same bytes, so a change of the report in git means the balance changed.
import type { GameData } from "../../src/schema";
import { POLICY_NAME } from "./policies";
import { judge, judgedRate, type RowResult, type Verdict, winRate } from "./run";
import { PLAYERS, type Range } from "./tables";

const PCT = 100;

const pct = (x: number, digits = 1) => `${(x * PCT).toFixed(digits)}%`;
const num = (x: number, digits = 1) => x.toFixed(digits);
const signed = (x: number, digits: number, unit: string) => `${x > 0 ? "+" : ""}${x.toFixed(digits)} ${unit}`;

function rangeText(r: Range, scale: number, unit: string): string {
  const f = (x: number) => `${Number((x * scale).toFixed(1))}${unit}`;
  if (r.min !== null && r.max !== null) return `${f(r.min)}–${f(r.max)}`;
  if (r.min !== null) return `≥ ${f(r.min)}`;
  if (r.max !== null) return `≤ ${f(r.max)}`;
  return "–";
}

const monsterName = (data: GameData, id: string) => data.monsters.find((m) => m.id === id)?.name ?? id;

/** A foe move, ultimate, copied skill or status as a short Thai label. */
function sourceName(data: GameData, foe: string, source: string): string {
  if (source === "attack") return "โจมตีธรรมดา";
  if (source === "tick:poison") return "พิษค้าง";
  if (source === "tick:burn") return "ไหม้ค้าง";
  if (source.startsWith("copy:")) {
    const id = source.slice("copy:".length);
    return `ลอก${data.skills.find((s) => s.id === id)?.name ?? id}`;
  }
  const u = data.monsters.find((m) => m.id === foe)?.ultimates.find((x) => x.id === source);
  if (u) return `${u.name} (ไม้ตาย)`;
  return data.skills.find((s) => s.id === source)?.name ?? source;
}

const TIME = (r: RowResult) => (r.row.night ? "ค่ำ" : "กลางวัน") + (r.row.item ? ` +${r.row.item}` : "");

// ---------------------------------------------------------------------------
// Ordering

export interface Judged {
  r: RowResult;
  v: Verdict;
  /** Position in table order, for stable sorting. */
  index: number;
}

/** Off-target rows first, farthest first (win-rate gap, then rounds gap); then rows on target; then rows with no target. */
export function orderForSummary(results: readonly RowResult[]): Judged[] {
  const all = results.map((r, index) => ({ r, v: judge(r), index }));
  const rank = (j: Judged) => (!j.v.judged ? 2 : j.v.ok ? 1 : 0);
  return [...all].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (rank(a) === 0 ? Math.abs(b.v.winGap) - Math.abs(a.v.winGap) || Math.abs(b.v.roundsGap) - Math.abs(a.v.roundsGap) : 0) ||
      a.index - b.index,
  );
}

const STATUS = (v: Verdict) => (!v.judged ? "เทียบ" : v.ok ? "เข้าเป้า" : "ไม่เข้า");

interface SummaryCells {
  status: string;
  foe: string;
  player: string;
  policy: string;
  time: string;
  win: string;
  winTarget: string;
  winGap: string;
  rounds: string;
  roundsTarget: string;
  roundsGap: string;
  lost: string;
  foeFled: string;
}

function summaryCells(j: Judged): SummaryCells {
  const { r, v } = j;
  const t = r.row.target;
  return {
    status: STATUS(v),
    foe: r.row.foe,
    player: PLAYERS[r.row.player].name,
    policy: POLICY_NAME[r.row.policy],
    time: TIME(r),
    win: pct(winRate(r)),
    winTarget: t ? rangeText(t.win, PCT, "%") + (r.row.fleeCounts ? " รวมหนี" : "") : "–",
    winGap: v.judged && v.winGap !== 0 ? signed(v.winGap, 1, "จุด") : "",
    rounds: `${r.rounds.p50} (${r.rounds.p10}–${r.rounds.p90})`,
    roundsTarget: t?.rounds ? rangeText(t.rounds, 1, "") : "–",
    roundsGap: v.judged && v.roundsGap !== 0 ? signed(v.roundsGap, 0, "ตา") : "",
    lost: pct(r.outcomes.lost / r.runs),
    foeFled: r.outcomes.foe_fled > 0 ? pct(r.outcomes.foe_fled / r.runs) : "",
  };
}

const SUMMARY_HEAD: SummaryCells = {
  status: "ผล",
  foe: "คู่ต่อสู้",
  player: "ผู้เล่น",
  policy: "วิธี",
  time: "ยาม",
  win: "ชนะ",
  winTarget: "เป้าชนะ",
  winGap: "ห่าง",
  rounds: "ตา กลาง (10–90)",
  roundsTarget: "เป้าตา",
  roundsGap: "ห่าง",
  lost: "แพ้",
  foeFled: "อสูรหนี",
};

/** Columns of a terminal: Thai vowels and tone marks above and below a consonant take no width. */
function width(s: string): number {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (c === 0x0e31 || (c >= 0x0e34 && c <= 0x0e3a) || (c >= 0x0e47 && c <= 0x0e4e)) continue;
    w += 1;
  }
  return w;
}
const pad = (s: string, n: number) => s + " ".repeat(Math.max(0, n - width(s)));

/** The summary as aligned text for the terminal. */
export function summaryText(results: readonly RowResult[]): string {
  const rows = [SUMMARY_HEAD, ...orderForSummary(results).map(summaryCells)];
  const keys = Object.keys(SUMMARY_HEAD) as (keyof SummaryCells)[];
  const w = Object.fromEntries(keys.map((k) => [k, Math.max(...rows.map((r) => width(r[k])))])) as Record<keyof SummaryCells, number>;
  return rows.map((r) => keys.map((k) => pad(r[k], w[k])).join("  ").trimEnd()).join("\n");
}

function mdTable(head: string[], rows: string[][]): string {
  const esc = (s: string) => s.replace(/\|/g, "\\|");
  return [`| ${head.map(esc).join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.map(esc).join(" | ")} |`)].join(
    "\n",
  );
}

export function summaryMarkdown(results: readonly RowResult[]): string {
  const keys = Object.keys(SUMMARY_HEAD) as (keyof SummaryCells)[];
  return mdTable(
    keys.map((k) => SUMMARY_HEAD[k]),
    orderForSummary(results).map((j) => keys.map((k) => summaryCells(j)[k])),
  );
}

// ---------------------------------------------------------------------------
// Why: one line per row of the numbers behind its result

const CAUSE_HEAD = [
  "คู่ต่อสู้",
  "ผู้เล่น",
  "วิธี",
  "ยาม",
  "เลือดเหลือเมื่อชนะ",
  "ปราณที่ใช้",
  "ปราณไม่พอ",
  "ทำ/ตา",
  "รับ/ตา",
  "คำสั่ง",
  "ไม้ตาย ปล่อย/ขัด/ส่วนความเสียหาย",
  "รับความเสียหายจาก (3 อันดับ)",
];

const COMMAND_NAME: Record<string, string> = {
  skill: "วิชา",
  attack: "โจมตี",
  guard: "ตั้งรับ",
  dodge: "หลบ",
  item: "ยา",
  run: "หนี",
  stunned: "มึน",
};

function causeCells(data: GameData, r: RowResult): string[] {
  const commands = Object.entries(r.commands)
    .filter(([, s]) => s >= 0.005)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([k, s]) => `${COMMAND_NAME[k] ?? k} ${pct(s, 0)}`)
    .join(" ");
  const u = r.ultimate;
  return [
    `${monsterName(data, r.row.foe)} (${r.row.foe})`,
    PLAYERS[r.row.player].name,
    POLICY_NAME[r.row.policy],
    TIME(r),
    r.hpLeftWin === null ? "–" : pct(r.hpLeftWin, 0),
    num(r.qiSpent, 0),
    pct(r.starvedShare, 0),
    num(r.dealtPerRound),
    num(r.takenPerRound),
    commands,
    u ? `${num(u.releases, 2)} / ${num(u.interrupts, 2)} / ${pct(u.damageShare, 0)}` : "–",
    r.sources
      .slice(0, 3)
      .map((s) => `${sourceName(data, r.row.foe, s.source)} ${pct(s.share, 0)}`)
      .join(", "),
  ];
}

export function causeMarkdown(data: GameData, results: readonly RowResult[]): string {
  return mdTable(
    CAUSE_HEAD,
    results.map((r) => causeCells(data, r)),
  );
}

/** The same per row as plain lines, for the terminal when one opponent is run. */
export function causeText(data: GameData, results: readonly RowResult[]): string {
  return results
    .map((r) => {
      const c = causeCells(data, r);
      const out = r.outcomes;
      return [
        `${c[0]} · ${c[1]} ${c[2]} · ${c[3]}`,
        `  ผล: ชนะ ${out.won} แพ้ ${out.lost} ผู้เล่นหนี ${out.fled} อสูรหนี ${out.foe_fled} ไม่จบใน 200 ตา ${out.unfinished} (จาก ${r.runs})`,
        `  ตา: ร้อยละ 10 = ${r.rounds.p10}, กลาง = ${r.rounds.p50}, ร้อยละ 90 = ${r.rounds.p90}`,
        `  เลือดเหลือเมื่อชนะ ${c[4]} · ปราณที่ใช้ ${c[5]} · ตาที่ปราณไม่พอใช้วิชา ${c[6]}`,
        `  ความเสียหายต่อตา ทำ ${c[7]} รับ ${c[8]} · คำสั่ง ${c[9]}`,
        `  ท่าไม้ตาย ปล่อย/ขัดสำเร็จต่อการต่อสู้/ส่วนของความเสียหายที่รับ: ${c[10]}`,
        `  รับความเสียหายจาก: ${r.sources.map((s) => `${sourceName(data, r.row.foe, s.source)} ${pct(s.share, 0)}`).join(", ") || "–"}`,
      ].join("\n");
    })
    .join("\n\n");
}

// ---------------------------------------------------------------------------
// The files

export function reportMarkdown(data: GameData, results: readonly RowResult[], runs: number): string {
  const judged = results.map(judge);
  const off = judged.filter((v) => v.judged && !v.ok).length;
  const on = judged.filter((v) => v.judged && v.ok).length;
  return `# รายงานจำลองการต่อสู้

สร้างโดย \`npm run sim\` (P2-02) อย่าแก้ไฟล์นี้ด้วยมือ รันซ้ำบนข้อมูลเดิมได้ไฟล์เดิมทุกไบต์ ถ้าไฟล์นี้เปลี่ยนใน git แปลว่าสมดุลเปลี่ยน

- แต่ละแถวสู้ ${runs} รอบ ค่าตั้งต้นของตัวสุ่ม 1 ถึง ${runs} เหมือนกันทุกแถว
- ผู้เล่นมาตรฐานและตารางคู่อยู่ที่ \`scripts/sim/tables.ts\` วิธีเล่นอยู่ที่ \`scripts/sim/policies.ts\`
- ทุกคนเริ่มด้วยเลือดและปราณเต็ม ไม่มียาในเข็มขัด ไม่มีของวิเศษ รู้จักคู่ต่อสู้ระดับ 2 ยกเว้นชุดรู้จุดอ่อนระดับ 3
- สู้ยามเที่ยง แถว "ค่ำ" สู้ยามดึก (คู่ต่อสู้โจมตี +15%) มีให้ทุกอสูรป่าที่พบได้ยามเย็นหรือดึก ยามค่ำเป็นความเสี่ยงที่ผู้เล่นเลือกเองเพื่อของที่ตกมากขึ้น แถวค่ำของอสูรธรรมดาจึงยังวัดกับเป้า ส่วนของจ่าฝูงขึ้นไปเป็นแถวเทียบ
- ชนะ: ปราบคู่ต่อสู้ทุกตัวในการต่อสู้ อสูรที่หนีไปนับแยกในช่อง "อสูรหนี" ไม่นับเป็นชนะ
- เป้าที่ลงท้ายว่า "รวมหนี": อสูรตัวนั้นหนีเป็นนิสัย การหนีคือจุดจบที่ออกแบบไว้ (ผู้เล่นไม่แพ้ แต่ไม่ได้ของ) จึงวัดเป้าจาก ชนะ + อสูรหนี
- จำนวนตา: รอบของการต่อสู้ รวมรอบที่ผู้เล่นมึนงง และรวมทั้งสองตัวของหมาป่าที่มาเป็นคู่
- ห่าง: ส่วนต่างจากขอบที่ใกล้ที่สุดของเป้า เป็นจุดร้อยละ และเป็นตา (ค่ากลาง)

## ตารางสรุป

ไม่เข้าเป้า ${off} แถว เข้าเป้า ${on} แถว แถวเทียบที่ไม่มีเป้า ${judged.length - off - on} แถว ไม่เข้าเป้าเรียงจากห่างที่สุดก่อน

${summaryMarkdown(results)}

## เหตุของผล

เรียงตามตารางคู่ ทุกค่าเฉลี่ยจาก ${runs} รอบของแถวนั้น

- เลือดเหลือเมื่อชนะ: ค่ากลาง ร้อยละของเลือดสูงสุด
- ปราณที่ใช้: ค่ากลางต่อการต่อสู้ ปราณไม่พอ: ร้อยละของตาที่ผู้เล่นได้เลือกแล้วปราณไม่พอใช้วิชาโจมตีที่ใช้ปราณสักวิชา
- ทำ/ตา รับ/ตา: ความเสียหายเฉลี่ยต่อตา คำสั่ง: สัดส่วนของสิ่งที่ผู้เล่นทำ
- ไม้ตาย: ครั้งที่ปล่อยต่อการต่อสู้ / ครั้งที่ขัดสำเร็จต่อการต่อสู้ / ส่วนของความเสียหายที่ผู้เล่นรับที่มาจากท่าไม้ตาย

${causeMarkdown(data, results)}
`;
}

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

/** The raw numbers of every row, in table order. */
export function reportJson(results: readonly RowResult[], runs: number): string {
  const rows = results.map((r) => {
    const v = judge(r);
    return {
      key: r.row.key,
      foe: r.row.foe,
      player: r.row.player,
      policy: r.row.policy,
      night: r.row.night,
      item: r.row.item,
      kind: r.row.kind,
      target: r.row.target,
      verdict: { judged: v.judged, ok: v.ok, winGap: round4(v.winGap), roundsGap: v.roundsGap },
      runs: r.runs,
      outcomes: r.outcomes,
      winRate: round4(winRate(r)),
      fleeCounts: r.row.fleeCounts,
      judgedRate: round4(judgedRate(r)),
      rounds: r.rounds,
      hpLeftWin: r.hpLeftWin === null ? null : round4(r.hpLeftWin),
      qiSpent: r.qiSpent,
      starvedShare: round4(r.starvedShare),
      commands: Object.fromEntries(Object.entries(r.commands).map(([k, s]) => [k, round4(s)])),
      dealtPerRound: round4(r.dealtPerRound),
      takenPerRound: round4(r.takenPerRound),
      ultimate: r.ultimate
        ? Object.fromEntries(Object.entries(r.ultimate).map(([k, x]) => [k, round4(x)]))
        : null,
      sources: r.sources.map((s) => ({ source: s.source, share: round4(s.share) })),
    };
  });
  return `${JSON.stringify({ runs, seeds: { first: 1, last: runs }, rows }, null, 2)}\n`;
}
