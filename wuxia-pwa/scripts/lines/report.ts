// Turning the finished runs into the report: docs/balance/sim_lines.md and .json.
// Nothing here may depend on the clock, the machine or the order things finished
// in: the same runs always give the same bytes.
import { petLevel } from "../../src/engine";
import type { GameData } from "../../src/schema";
import {
  BLOCKER_KEYS,
  type BlockerKey,
  DAYS,
  EXPENSE_KEYS,
  type ExpenseKey,
  INCOME_KEYS,
  type IncomeKey,
  LINES,
  type LineId,
  PERIOD_DAYS,
  PERIODS,
  type RunResult,
  TIME_KEYS,
  type TimeKey,
} from "./types";

/** The closing criterion of phase 4: the day the foundation is reached, and how far apart the lines may be. */
export const BAND = { min: 30, max: 45 } as const;
export const SPREAD_MAX = 0.25;

export const LINE_NAME: Record<LineId, string> = { warrior: "สายยุทธ์", alchemist: "สายปรุงยา", sect: "สายสำนัก" };
const INCOME_NAME: Record<IncomeKey, string> = {
  work: "งานของผู้เฒ่า",
  sell_loot: "ขายของที่ตก",
  sell_pill: "ขายยา",
  sell_gear: "ขายของสวมใส่เก่า",
  event: "เหตุการณ์",
  other: "อื่น ๆ",
};
const EXPENSE_NAME: Record<ExpenseKey, string> = {
  gear: "ของสวมใส่",
  home: "เรือน",
  news: "ข่าวอสูร",
  pill: "ยา",
  material: "วัตถุดิบ",
  labor: "ค่าแรงช่าง",
  foundation: "ยาสร้างฐาน",
  recipe: "สูตรยา",
  manual: "คัมภีร์วิชา",
  defeat: "แพ้การต่อสู้",
  event: "เหตุการณ์",
  other: "อื่น ๆ (อาหารสัตว์ ฯลฯ)",
};
const TIME_NAME: Record<TimeKey, string> = {
  hunt: "ล่า",
  meditate: "นั่งฝึก",
  train_stat: "ฝึกค่าพลัง",
  work: "ทำงาน",
  brew: "ปรุงยา",
  duty: "เวรสำนัก",
  sect_train: "ห้องฝึกสำนัก",
  explore: "สำรวจป่า",
  breakthrough: "ทะลวงขั้น",
  exam: "สอบเข้าสำนัก",
  seek_event: "คุยกับชาวบ้าน / ฟังข่าวลือ",
  event: "เหตุการณ์ที่กินเวลา",
  tournament: "ประลอง (รวมเวลาที่เหลือของวัน)",
  defeat: "แพ้การต่อสู้ (เวลาที่เหลือของวัน)",
  early_sleep: "นอนก่อนเวลา",
};
const BLOCKER_NAME: Record<BlockerKey, string> = {
  qi: "ปราณสะสม",
  stat: "ค่าพลัง",
  item: "ของ",
  money: "เงิน",
  retry: "ทะลวงล้ม / รอลองใหม่",
};

// ---------------------------------------------------------------------------
// Aggregation

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: readonly number[]): number | null => (xs.length === 0 ? null : sum(xs) / xs.length);
const f1 = (x: number | null): string => (x === null ? "–" : x.toFixed(1));
const f0 = (x: number | null): string => (x === null ? "–" : String(Math.round(x)));
const pct = (x: number): string => `${(x * 100).toFixed(0)}%`;

export interface DaySpread {
  n: number;
  mean: number | null;
  min: number | null;
  max: number | null;
}

function spread(xs: readonly number[]): DaySpread {
  return { n: xs.length, mean: mean(xs), min: xs.length ? Math.min(...xs) : null, max: xs.length ? Math.max(...xs) : null };
}

export interface LineAgg {
  line: LineId;
  runs: number;
  /** Realm 2..7: the day reached. */
  arrival: Record<number, DaySpread>;
  band: { inBand: number; reached: number };
  periods: { income: Record<IncomeKey, number>; expense: Record<ExpenseKey, number>; cashEnd: number }[];
  time: Record<TimeKey, number>;
  timeAtDone: Record<TimeKey, number> | null;
  blockers: Record<number, { blocked: Record<BlockerKey, number>; last: Record<BlockerKey, number>; failures: number; n: number }>;
  fights: { won: number; lost: number; lostTo: [string, number][] };
  finalStats: { total: number; body: number; qi: number; mind: number; wit: number; luck: number };
  homeLevel: number;
  skills: number;
  equipment: { weapon: [string, number][]; armor: [string, number][]; accessory: [string, number][] };
  pet: { share: number; bond: number | null; levels: Record<number, number> };
  sect: { rank: Record<string, number>; examDay: DaySpread; tournament: Record<string, number>; earned: number | null };
  alchemy: { xp: number; brewed: [string, number][] };
  foundation: Record<string, number>;
  bought: Record<string, number>;
  eventsPerDay: number;
  refused: Record<string, number>;
  stuck: number;
  replayOk: number;
}

function tally(xs: readonly (string | null)[]): [string, number][] {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x ?? "–", (m.get(x ?? "–") ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

const zeros = <K extends string>(keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

export function aggregateLine(line: LineId, runs: readonly RunResult[]): LineAgg {
  const n = runs.length;
  const arrival: Record<number, DaySpread> = {};
  const blockers: LineAgg["blockers"] = {};
  const realms = [2, 3, 4, 5, 6, 7];
  for (const realm of realms) {
    const steps = runs.flatMap((r) => r.steps.filter((s) => s.realm === realm));
    arrival[realm] = spread(steps.map((s) => s.day));
    const blocked = zeros(BLOCKER_KEYS);
    const last = zeros(BLOCKER_KEYS);
    for (const st of steps) {
      for (const k of BLOCKER_KEYS) blocked[k] += st.blocked[k] / Math.max(1, steps.length);
      if (st.last !== null) last[st.last] += 1 / Math.max(1, steps.length);
    }
    blockers[realm] = { blocked, last, failures: mean(steps.map((s) => s.failures)) ?? 0, n: steps.length };
  }
  const done = runs.filter((r) => r.steps.some((s) => s.realm === 7));
  const inBand = done.filter((r) => {
    const d = r.steps.find((s) => s.realm === 7)?.day ?? 0;
    return d >= BAND.min && d <= BAND.max;
  }).length;

  const periods = Array.from({ length: PERIODS }, (_, p) => {
    const income = zeros(INCOME_KEYS);
    const expense = zeros(EXPENSE_KEYS);
    let cash = 0;
    for (const r of runs) {
      const per = r.periods[p];
      if (!per) continue;
      for (const k of INCOME_KEYS) income[k] += per.income[k] / n;
      for (const k of EXPENSE_KEYS) expense[k] += per.expense[k] / n;
      cash += per.cashEnd / n;
    }
    return { income, expense, cashEnd: cash };
  });

  const time = zeros(TIME_KEYS);
  for (const r of runs) for (const k of TIME_KEYS) time[k] += r.time[k] / n;
  const withDone = runs.filter((r) => r.timeAtDone !== null);
  let timeAtDone: Record<TimeKey, number> | null = null;
  if (withDone.length > 0) {
    timeAtDone = zeros(TIME_KEYS);
    for (const r of withDone) for (const k of TIME_KEYS) timeAtDone[k] += (r.timeAtDone?.[k] ?? 0) / withDone.length;
  }

  const lostTo = new Map<string, number>();
  for (const r of runs) for (const [k, v] of Object.entries(r.lostTo)) lostTo.set(k, (lostTo.get(k) ?? 0) + v / n);
  const stat = (k: "body" | "qi" | "mind" | "wit" | "luck") => mean(runs.map((r) => r.finalStats[k])) ?? 0;
  const bought: Record<string, number> = {};
  for (const r of runs) for (const k of Object.keys(r.bought)) bought[k] = (bought[k] ?? 0) + 1 / n;
  const brewed = new Map<string, number>();
  for (const r of runs) for (const [k, v] of Object.entries(r.brewed)) brewed.set(k, (brewed.get(k) ?? 0) + v / n);
  const refused: Record<string, number> = {};
  for (const r of runs) for (const [k, v] of Object.entries(r.refused)) refused[k] = (refused[k] ?? 0) + v;
  const pets = runs.filter((r) => r.pet !== null);
  const petLevels: Record<number, number> = {};
  for (const r of pets) {
    const lv = petLevel(r.pet?.bond ?? 0);
    petLevels[lv] = (petLevels[lv] ?? 0) + 1;
  }
  const tour: Record<string, number> = { champion: 0, runner_up: 0, out: 0, none: 0 };
  const rank: Record<string, number> = { none: 0, outer: 0, inner: 0 };
  for (const r of runs) {
    tour[r.sect.result] = (tour[r.sect.result] ?? 0) + 1;
    rank[r.sect.rank] = (rank[r.sect.rank] ?? 0) + 1;
  }
  return {
    line,
    runs: n,
    arrival,
    band: { inBand, reached: done.length },
    periods,
    time,
    timeAtDone,
    blockers,
    fights: {
      won: mean(runs.map((r) => r.fights.won)) ?? 0,
      lost: mean(runs.map((r) => r.fights.lost)) ?? 0,
      lostTo: [...lostTo.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5),
    },
    finalStats: { total: stat("body") + stat("qi") + stat("mind") + stat("wit") + stat("luck"), body: stat("body"), qi: stat("qi"), mind: stat("mind"), wit: stat("wit"), luck: stat("luck") },
    homeLevel: mean(runs.map((r) => r.homeLevel)) ?? 0,
    skills: mean(runs.map((r) => r.skills.length)) ?? 0,
    equipment: {
      weapon: tally(runs.map((r) => r.equipment.weapon)).slice(0, 3),
      armor: tally(runs.map((r) => r.equipment.armor)).slice(0, 3),
      accessory: tally(runs.map((r) => r.equipment.accessory)).slice(0, 3),
    },
    pet: { share: pets.length / n, bond: mean(pets.map((r) => r.pet?.bond ?? 0)), levels: petLevels },
    sect: { rank, examDay: spread(runs.flatMap((r) => (r.sect.examDay === null ? [] : [r.sect.examDay]))), tournament: tour, earned: mean(runs.filter((r) => r.sect.rank !== "none").map((r) => r.sect.earned)) },
    alchemy: { xp: mean(runs.map((r) => r.alchemyXp)) ?? 0, brewed: [...brewed.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])) },
    foundation: Object.fromEntries(tally(runs.map((r) => r.foundation))),
    bought,
    eventsPerDay: (mean(runs.map((r) => sum(Object.values(r.events)))) ?? 0) / DAYS,
    refused,
    stuck: runs.filter((r) => r.stuck !== null).length,
    replayOk: runs.filter((r) => r.replayOk).length,
  };
}

export interface Summary {
  /** Mean day of reaching the foundation per line (null when no run reached it). */
  mean: Record<LineId, number | null>;
  inBand: Record<LineId, boolean>;
  fastest: LineId | null;
  slowest: LineId | null;
  /** How much longer the slowest takes than the fastest, and how much faster the fastest is than the slowest, as shares. */
  longer: number | null;
  faster: number | null;
  spreadOk: boolean;
}

export function summarize(lines: Record<LineId, LineAgg>): Summary {
  const m = Object.fromEntries(LINES.map((l) => [l, lines[l].arrival[7]?.mean ?? null])) as Record<LineId, number | null>;
  const inBand = Object.fromEntries(LINES.map((l) => [l, m[l] !== null && (m[l] as number) >= BAND.min && (m[l] as number) <= BAND.max])) as Record<LineId, boolean>;
  const ranked = LINES.filter((l) => m[l] !== null).sort((a, b) => (m[a] as number) - (m[b] as number) || a.localeCompare(b));
  const fastest = ranked[0] ?? null;
  const slowest = ranked[ranked.length - 1] ?? null;
  const F = fastest ? (m[fastest] as number) : null;
  const S = slowest ? (m[slowest] as number) : null;
  const longer = F !== null && S !== null ? S / F - 1 : null;
  const faster = F !== null && S !== null ? (S - F) / S : null;
  return { mean: m, inBand, fastest, slowest, longer, faster, spreadOk: longer !== null && longer <= SPREAD_MAX };
}

// ---------------------------------------------------------------------------
// Names of what is bought

interface Purchasable {
  key: string;
  name: string;
}

/** Everything a player can pay for, in data order: shop goods, the craftsman's pieces, recipes, the sect's exchange, news. */
export function purchasables(data: GameData): Purchasable[] {
  const item = (id: string) => data.items.find((i) => i.id === id)?.name ?? id;
  const out: Purchasable[] = [];
  const seen = new Set<string>();
  const add = (key: string, name: string) => {
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ key, name });
    }
  };
  for (const l of data.locations) for (const s of l.shop?.sells ?? []) add(s.item, `ซื้อ${item(s.item)} (${l.name})`);
  for (const i of data.items) if ((i.kind === "weapon" || i.kind === "armor" || i.kind === "accessory") && i.craft) add(`craft:${i.id}`, `สั่งช่างทำ${i.name}`);
  for (const r of data.recipes) if (r.learn?.coins !== undefined) add(`recipe:${r.id}`, `เรียนสูตร${item(r.product)}`);
  const sect = data.locations.find((l) => l.sect !== undefined)?.sect;
  for (const o of sect?.exchange ?? []) {
    const id = o.skill ?? o.item ?? "";
    add(`exchange:${id}`, `แลกที่สำนัก ${o.skill ? (data.skills.find((s) => s.id === o.skill)?.name ?? id) : item(id)}`);
  }
  add("news", "ซื้อข่าวอสูร");
  return out;
}

// ---------------------------------------------------------------------------
// Markdown

const POLICY_TEXT = `
ผู้เล่นจำลองทุกสายเล่นผ่าน \`step()\` ทุกการกระทำ ไม่แก้สถานะตรง ๆ (ที่เลือกเองมีแต่ตัวเอก: ชายเมื่อค่าตั้งต้นเป็นเลขคี่ หญิงเมื่อเป็นเลขคู่) ทุกยามผู้เล่นให้ค่าเป็นเหรียญเทียบเท่ากับสิ่งที่ทำได้ แล้วเลือกสิ่งที่ค่ามากที่สุด ปราณสะสม 1 แต้มนับ 0.8 เหรียญ ยาม 1 ยามนับ 20 เหรียญ

**สิ่งที่ทุกสายทำเหมือนกัน**
- รับงานผู้เฒ่าวันละครั้ง ทะลวงขั้นทันทีที่ปราณและเงื่อนไขครบ (ใช้ยาทะลวงขั้นที่พกอยู่เมื่อโอกาสต่ำกว่า 80%) เลือกค่าพลังที่ขั้นเล็กยกให้ตามเงื่อนไขขั้นหลักถัดไป (จิตให้ถึง 8 ก่อนรวมปราณ ขั้น 1) ถ้าไม่มีเงื่อนไขค้างก็เป็นค่าประจำสาย (ยุทธ์: กาย ปรุงยา: จิต สำนัก: กาย) และฝึกค่าพลังเฉพาะเมื่อปราณครบแล้วแต่ค่าพลังยังกั้นอยู่
- ต่อสู้ด้วยวิธี "รู้ทัน" ของ \`scripts/sim/policies.ts\` กินยาฟื้นโลหิตจากเข็มขัดเมื่อเลือดต่ำกว่าหนึ่งในสาม กินยาฟื้นปราณเมื่อปราณหมดและศัตรูยังมีเลือดมาก
- เลือกต่อสู้เฉพาะอสูรที่อัตราชนะในรายงาน \`sim_report.json\` (ผู้เล่นมาตรฐานขั้นเดียวกันหรือต่ำกว่าที่ใกล้สุด วิธีรู้ทัน กลางวัน) เกิน 70% และไม่เคยแพ้ให้อสูรตัวนั้นสองครั้งที่ขั้นปัจจุบัน ล่าแบบต่อเนื่องเมื่อชนะมาแล้ว 3 ครั้งและเลือดพอสำหรับสู้ห้าครั้ง ท้าอสูรจ่าฝูงเมื่อผ่านเกณฑ์เดียวกัน ก่อนออกล่ากินยาจนเลือดและปราณถึงเกณฑ์ของแผนนั้น ถ้าไม่ถึงก็ไม่ออกล่า
- ซื้อข่าวอสูร (ระดับ 2) ของอสูรที่แผนล่าที่ดีที่สุดตอนเช้าอาจเจอ เมื่อมีเงินเกินสี่เท่าของราคา
- ธุระ (ขาย ซื้อ ส่งของ) ทำตอนเช้าตรู่กับตอนค่ำวันละครั้ง ไม่เดินไปตลาดทุกครั้งหลังสู้ เพราะการเดินทางทุกครั้งมีโอกาสเจอเหตุการณ์ข้างทาง ขายของที่ไม่ได้เก็บไว้ ซื้อของสวมใส่ที่เพิ่มพลังได้คุ้มราคา (ไม่เกิน 55 เหรียญต่อแต้ม) ซื้อยาตามจำนวนที่สายนั้นพก ใส่ของที่ดีที่สุด ตั้งวิชาสี่ช่อง เก็บเหรียญไว้ซื้อยาสร้างฐานเมื่ออยู่ห่างสร้างฐานไม่เกินสองขั้น (ยกเว้นยาสร้างฐานเอง) ซื้อเรือนชั้นถัดไปเมื่อยามนั่งฝึกที่ประหยัดได้คุ้มราคา (ชั้น 2 คุ้มเกือบเสมอ ชั้น 3 แทบไม่คุ้ม) ระหว่างเก็บเงินซื้อเรือน (ก่อนรวมปราณ ขั้น 3) ซื้อเฉพาะของสวมใส่ราคาไม่เกิน 60 กับยาฟื้นโลหิต
- เหตุการณ์ที่เกิดให้เลือกทางที่ค่าคาดหวังสูงสุด (เหรียญ ปราณ ของที่ได้ตามราคาที่สายนั้นให้ ค่าพลัง วิชา สัตว์คู่กาย ความสัมพันธ์ ยามที่เสีย และความเสี่ยงของการสู้) การทอยเช็คใช้โอกาสจริงจากเอนจิน ไม่คิดค่าคุณธรรม เพราะไม่มีกติกาใดอ่านค่านั้น
- เลี้ยงสัตว์คู่กาย (ถ้าได้) ด้วยอาหารสัตว์วันเว้นวัน ไม่ให้หิว
- ดูว่าควรหาเหตุการณ์ (คุย ฟังข่าวลือ สำรวจป่า) หรือไม่ จากค่าคาดหวังของเหตุการณ์ที่อาจเกิดตอนนั้น ไม่ออกหาตอนเลือดต่ำ

**สายยุทธ์** ใช้ยามส่วนใหญ่ล่า (ค่าของการล่าคูณ 1.6) เก็บของที่ตกเฉพาะวัสดุของชิ้นที่ช่างทำได้และเริ่มรวบรวมแล้ว ขายที่เหลือ งบไปที่กระบี่ เกราะ ยาฟื้นโลหิต (3 เม็ดตั้งแต่ขั้น 3) คัมภีร์ศิลาถล่มและสิงห์คำราม (ตลาดขายตั้งแต่ขั้น 4) เรือน และยาสร้างฐานระดับต่ำ ไม่เข้าสำนัก ไม่ปรุงยา

**สายปรุงยา** เรียนสูตรตามลำดับ (ถอนพิษ ฟื้นโลหิต เร่งปราณ ทะลวงขั้น เสริมกาย ฟื้นปราณ ยาสร้างฐานเมื่อความสัมพันธ์กับหมอยาเฒ่าถึงระดับ 2 และผงไล่อสูร) ซื้อกระบี่ เกราะ และคัมภีร์วิชาที่ตลาดขายเหมือนสายยุทธ์ (ไม่ซื้อยาสำเร็จ ปรุงเอง) เลือกปรุงชุดที่กำไรสุทธิดีที่สุด (ผลคาดหวังของยาตามราคาขายหรือราคาใช้ ลบวัตถุดิบตามราคาขาย ซื้อสมุนไพรที่ขาดจากเรือนหมอยา บวกค่าประสบการณ์) และถ้ามีกำไรเลยก็ปรุงก่อนนั่งฝึก ล่าตามค่าของวัตถุดิบ (วัตถุดิบปรุงยานับ 1.6 เท่าของราคาขาย คูณ 0.8) ยาสร้างฐานปรุงเองเมื่อสูตร ฝีมือ และวัตถุดิบครบ ไม่อย่างนั้นซื้อ \`gather\` (เก็บวัตถุดิบ) ยังปิดอยู่ในข้อมูล จึงใช้ "สำรวจ" หาเหตุการณ์ของป่า สมุนไพรที่เหลือมาจากอสูรแมงมุมกับเรือนหมอยา

**สายสำนัก** สอบเข้าทันทีที่ปราณสะสมถึง 350 และเลือดเกือบเต็ม (ถ้าพลาดรอ 5 วัน) ทำเวรทุกวัน ส่งแก่นอสูรทั้งหมดที่ได้ ฝึกในห้องฝึกเมื่อแต้มเกินที่กันไว้ (ยาฟื้นปราณ 4 เม็ดสำหรับประลองและวิชาศิลาถล่ม) แลกวิชา เกราะ และยาด้วยแต้มที่เหลือ ทะลวงขั้นในห้องฝึก (+10%) เมื่อโอกาสต่ำกว่า 90% เลื่อนเป็นศิษย์ใน เมื่อครบ ลงประลองตอนเช้าเมื่อถึงรวมปราณ ขั้น 2 พร้อมยาฟื้นปราณอย่างน้อย 3 เม็ด กินยาระหว่างรอบจนปราณเต็ม ใช้ยามที่เหลือล่าเพื่อแก่น (ค่าแก่นนับเป็นแต้ม) ซื้อกระบี่และเกราะด้วยเหรียญเมื่อคุ้ม หาเงินจากงานผู้เฒ่ากับของที่ตกที่ไม่ต้องส่งสำนัก ยาสร้างฐานได้จากรางวัลประลองหรือซื้อ

**สิ่งที่ผู้เล่นจำลองไม่ทำ**: ไม่เข้าสุสาน (ปิดอยู่) ไม่ซื้อยาสงบจิตหรือยาเสริมกาย (ฝึกค่าพลังเอาแทน) ไม่ใช้บันทึกนักล่า ไม่นอนก่อนเวลาเพื่อรอเลือดฟื้น (นอนแล้ววันหมด จึงไม่เคยช่วยให้ล่าต่อในวันเดียวกันได้ ผู้เล่นทำงานหรือนั่งฝึกในยามที่เลือดต่ำแล้วนอนตอนค่ำ) ไม่ซื้อของไว้เก็งกำไร ไม่ต่อรองราคา ไม่ผิดพลาดเรื่องเวลา (ไม่ลืมทำงานหรือเวร)
`;

function table(head: readonly string[], rows: readonly (readonly string[])[]): string[] {
  return [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`), ""];
}

export function reportMarkdown(data: GameData, lines: Record<LineId, LineAgg>, seeds: number): string {
  const sumy = summarize(lines);
  const realmName = (order: number) => data.realms.find((r) => r.order === order)?.name ?? String(order);
  const monsterName = (id: string) => data.monsters.find((m) => m.id === id)?.name ?? id;
  const itemName = (id: string) => data.items.find((i) => i.id === id)?.name ?? id;
  const out: string[] = [];

  out.push("# รายงานจำลองสามสายการเติบโต");
  out.push("");
  out.push(`สร้างโดย \`npm run lines-sim\` (P4-06a) อย่าแก้ไฟล์นี้ด้วยมือ รันซ้ำบนข้อมูลเดิมได้ไฟล์เดิมทุกไบต์ ถ้าไฟล์นี้เปลี่ยนใน git แปลว่าสมดุลเปลี่ยน ไม่มีเป้า ไม่จูนอะไร ผู้ตรวจรับใช้จูน`);
  out.push("");
  out.push(`- ผู้เล่นจำลองสามสาย สายละ ${seeds} ค่าตั้งต้น (ค่าตัวสุ่มเริ่มต้น = ลำดับที่ 1 ถึง ${seeds} คูณ 7919) เล่น ${DAYS} วันเต็มผ่าน \`step()\` ทุกค่าตั้งต้น`);
  out.push(`- "วันที่ถึง" คือเลขวันของเกม (วันที่ 1 คือวันแรก) ที่ขั้นใหม่สำเร็จ ขั้น 7 คือสร้างฐาน (ปิดบทที่ 1) หลังสร้างฐานแล้วผู้เล่นยังเล่นต่อด้วยนโยบายเดิมจนครบ ${DAYS} วัน ตัวเลขรายได้รายจ่ายของช่วงหลัง ๆ จึงเป็นของผู้เล่นที่ไม่มีเป้าหมายต่อ`);
  out.push(`- ตัวเลขทุกค่าที่ไม่ได้บอกว่าเป็นค่าสูงสุด/ต่ำสุดเป็นค่าเฉลี่ยของ ${seeds} ค่าตั้งต้น`);
  out.push("");
  out.push("## นโยบายของผู้เล่นจำลอง");
  out.push(POLICY_TEXT.trim());
  out.push("");

  // ---- summary
  out.push("## สรุปเกณฑ์ปิดเฟส");
  out.push("");
  out.push(`เกณฑ์: ถึงสร้างฐานใน ${BAND.min} ถึง ${BAND.max} วัน ทั้งสามสาย และไม่มีสายใดเร็วกว่าสายอื่นเกิน ${SPREAD_MAX * 100}%`);
  out.push("");
  out.push(
    ...table(
      ["สาย", "ถึงสร้างฐาน (รอบ)", "วันที่เฉลี่ย", "เร็วสุด", "ช้าสุด", `อยู่ใน ${BAND.min}–${BAND.max} วัน`, "ผล"],
      LINES.map((l) => {
        const a = lines[l].arrival[7];
        const ok = sumy.inBand[l];
        return [LINE_NAME[l], `${a?.n ?? 0}/${lines[l].runs}`, f1(a?.mean ?? null), f0(a?.min ?? null), f0(a?.max ?? null), `${lines[l].band.inBand}/${lines[l].runs}`, ok ? "ผ่าน" : "ไม่ผ่าน"];
      }),
    ),
  );
  if (sumy.fastest && sumy.slowest && sumy.longer !== null && sumy.faster !== null) {
    out.push(
      `- สายที่เร็วที่สุดคือ${LINE_NAME[sumy.fastest]} (${f1(sumy.mean[sumy.fastest])} วัน) สายที่ช้าที่สุดคือ${LINE_NAME[sumy.slowest]} (${f1(sumy.mean[sumy.slowest])} วัน) ช้ากว่า ${pct(sumy.longer)} (หรือสายเร็วใช้เวลาน้อยกว่า ${pct(sumy.faster)} ของสายช้า) ตัดสินด้วยค่าที่เข้มกว่า คือ ช้ากว่าเท่าใด: ${sumy.spreadOk ? "ผ่าน" : "ไม่ผ่าน"} (เกณฑ์ไม่เกิน ${SPREAD_MAX * 100}%)`,
    );
  }
  out.push("");

  // ---- bought
  const items = purchasables(data);
  const rows = items.map((p) => ({ p, share: LINES.map((l) => lines[l].bought[p.key] ?? 0) }));
  const all = rows.filter((r) => r.share.every((x) => x >= 0.9));
  const none = rows.filter((r) => r.share.every((x) => x === 0));
  out.push("### ของที่ซื้อ");
  out.push("");
  out.push(`ทุกสายซื้อเกือบทุกรอบ (อย่างน้อย 90% ของรอบในทุกสาย): ${all.length === 0 ? "ไม่มี" : all.map((r) => r.p.name).join(", ")}`);
  out.push("");
  out.push(`ไม่มีสายใดซื้อเลย (0 รอบทั้งสามสาย): ${none.length === 0 ? "ไม่มี" : none.map((r) => r.p.name).join(", ")}`);
  out.push("");
  out.push(...table(["ของ / บริการ", ...LINES.map((l) => `${LINE_NAME[l]} (% ของรอบที่ซื้อ)`)], rows.map((r) => [r.p.name, ...r.share.map((x) => pct(x))])));

  // ---- arrival
  out.push("## วันที่ถึงแต่ละขั้น");
  out.push("");
  out.push("เฉลี่ย (เร็วสุด–ช้าสุด) เฉพาะรอบที่ถึงขั้นนั้นภายใน 60 วัน วงเล็บท้ายคือจำนวนรอบที่ถึง");
  out.push("");
  out.push(
    ...table(
      ["ขั้น", ...LINES.map((l) => LINE_NAME[l])],
      [2, 3, 4, 5, 6, 7].map((realm) => [
        `${realm} ${realmName(realm)}`,
        ...LINES.map((l) => {
          const a = lines[l].arrival[realm];
          return a && a.n > 0 ? `${f1(a.mean)} (${f0(a.min)}–${f0(a.max)}) [${a.n}]` : "ไม่ถึง";
        }),
      ]),
    ),
  );
  out.push(`จบบทใน ${DAYS} วัน (ถึงสร้างฐาน): ${LINES.map((l) => `${LINE_NAME[l]} ${lines[l].arrival[7]?.n ?? 0}/${lines[l].runs}`).join(" · ")}`);
  out.push("");

  // ---- ledgers
  out.push("## รายได้และรายจ่ายต่อช่วงสิบวัน");
  out.push("");
  out.push("เหรียญเฉลี่ยต่อรอบ แยกตามแหล่ง แถวสุดท้ายคือเงินคงเหลือเฉลี่ยเมื่อจบช่วง (ยอดรายได้ลบรายจ่ายทุกช่วงรวมกัน บวกเหรียญเริ่มต้น 20 ตรงกับเหรียญที่เหลือของแต่ละรอบ ตรวจแล้วในการทดสอบ)");
  out.push("");
  for (const l of LINES) {
    const a = lines[l];
    out.push(`### ${LINE_NAME[l]}`);
    out.push("");
    const head = ["แหล่ง", ...Array.from({ length: PERIODS }, (_, p) => `วัน ${p * PERIOD_DAYS + 1}–${(p + 1) * PERIOD_DAYS}`)];
    const body: string[][] = [];
    for (const k of INCOME_KEYS) body.push([`รายได้: ${INCOME_NAME[k]}`, ...a.periods.map((p) => f0(p.income[k]))]);
    body.push(["**รายได้รวม**", ...a.periods.map((p) => f0(sum(INCOME_KEYS.map((k) => p.income[k]))))]);
    for (const k of EXPENSE_KEYS) body.push([`รายจ่าย: ${EXPENSE_NAME[k]}`, ...a.periods.map((p) => f0(p.expense[k]))]);
    body.push(["**รายจ่ายรวม**", ...a.periods.map((p) => f0(sum(EXPENSE_KEYS.map((k) => p.expense[k]))))]);
    body.push(["**เงินคงเหลือตอนจบช่วง**", ...a.periods.map((p) => f0(p.cashEnd))]);
    out.push(...table(head, body));
  }

  // ---- time
  out.push("## ยามที่ใช้แยกตามการกระทำ");
  out.push("");
  out.push(`ยามเฉลี่ยต่อรอบ ตลอด ${DAYS} วัน (ทั้งหมด ${DAYS * 6} ยาม) และจนถึงวันที่ถึงสร้างฐาน (เฉพาะรอบที่ถึง) "นอนก่อนเวลา" คือยามที่ทิ้งไปเพราะนอนก่อนยามสุดท้ายของวัน`);
  out.push("");
  out.push(
    ...table(
      ["การกระทำ", ...LINES.map((l) => `${LINE_NAME[l]} ${DAYS} วัน`), ...LINES.map((l) => `${LINE_NAME[l]} จนสร้างฐาน`)],
      TIME_KEYS.map((k) => [TIME_NAME[k], ...LINES.map((l) => f1(lines[l].time[k])), ...LINES.map((l) => f1(lines[l].timeAtDone?.[k] ?? null))]),
    ),
  );

  // ---- blockers
  out.push("## สิ่งที่กั้นการทะลวงแต่ละขั้น");
  out.push("");
  out.push("นับวัน (เฉลี่ยต่อรอบ) ที่ตอนจบวันยังมีสิ่งนั้นกั้นขั้นถัดไปอยู่ ในช่วงตั้งแต่ได้ขั้นก่อนจนได้ขั้นนี้ วันหนึ่งมีสิ่งกั้นได้มากกว่าหนึ่งอย่าง \"ตัวกั้นสุดท้าย\" คือสิ่งที่เพิ่งพ้นเป็นอย่างสุดท้าย (ส่วนแบ่งของรอบ) \"ลองล้ม\" คือครั้งที่ทะลวงล้มในขั้นนั้น");
  out.push("");
  for (const l of LINES) {
    out.push(`### ${LINE_NAME[l]}`);
    out.push("");
    out.push(
      ...table(
        ["ขั้นที่ได้", ...BLOCKER_KEYS.map((k) => `วัน${BLOCKER_NAME[k]}`), "ตัวกั้นนานสุด", "ตัวกั้นสุดท้ายที่พบบ่อยสุด", "ลองล้ม"],
        [2, 3, 4, 5, 6, 7].map((realm) => {
          const b = lines[l].blockers[realm];
          if (!b || b.n === 0) return [`${realm} ${realmName(realm)}`, ...BLOCKER_KEYS.map(() => "–"), "–", "–", "–"];
          const real = BLOCKER_KEYS.filter((k) => k !== "retry");
          const longest = real.reduce((best, k) => (b.blocked[k] > b.blocked[best] ? k : best), real[0] as BlockerKey);
          const lastTop = BLOCKER_KEYS.reduce((best, k) => (b.last[k] > b.last[best] ? k : best), BLOCKER_KEYS[0] as BlockerKey);
          return [
            `${realm} ${realmName(realm)}`,
            ...BLOCKER_KEYS.map((k) => f1(b.blocked[k])),
            b.blocked[longest] > 0 ? BLOCKER_NAME[longest] : "ไม่มี",
            `${BLOCKER_NAME[lastTop]} (${pct(b.last[lastTop])})`,
            f1(b.failures),
          ];
        }),
      ),
    );
  }

  // ---- fights and finals
  out.push("## การต่อสู้ ค่าพลัง และของที่สวมตอนจบ");
  out.push("");
  out.push(
    ...table(
      ["ข้อมูล", ...LINES.map((l) => LINE_NAME[l])],
      [
        ["ชนะการต่อสู้ (ครั้งต่อรอบ)", ...LINES.map((l) => f1(lines[l].fights.won))],
        ["แพ้การต่อสู้ (ครั้งต่อรอบ)", ...LINES.map((l) => f1(lines[l].fights.lost))],
        ["แพ้บ่อยที่สุดให้", ...LINES.map((l) => lines[l].fights.lostTo.slice(0, 3).map(([id, n]) => `${monsterName(id)} ${f1(n)}`).join(", ") || "–")],
        ["ค่าพลังรวมตอนจบ (กาย/ปราณ/จิต/ปัญญา/วาสนา)", ...LINES.map((l) => { const s = lines[l].finalStats; return `${f1(s.total)} (${f1(s.body)}/${f1(s.qi)}/${f1(s.mind)}/${f1(s.wit)}/${f1(s.luck)})`; })],
        ["ชั้นเรือนเฉลี่ย", ...LINES.map((l) => f1(lines[l].homeLevel))],
        ["วิชาที่มีเฉลี่ย (รวมวิชาตั้งต้น)", ...LINES.map((l) => f1(lines[l].skills))],
        ["อาวุธที่สวมบ่อย", ...LINES.map((l) => lines[l].equipment.weapon.map(([id, n]) => `${id === "–" ? "ไม่มี" : itemName(id)} ${n}`).join(", "))],
        ["ชุดที่สวมบ่อย", ...LINES.map((l) => lines[l].equipment.armor.map(([id, n]) => `${id === "–" ? "ไม่มี" : itemName(id)} ${n}`).join(", "))],
        ["เครื่องประดับที่สวมบ่อย", ...LINES.map((l) => lines[l].equipment.accessory.map(([id, n]) => `${id === "–" ? "ไม่มี" : itemName(id)} ${n}`).join(", "))],
        ["ฐานที่ได้ (รอบ)", ...LINES.map((l) => Object.entries(lines[l].foundation).map(([k, n]) => `${k === "–" ? "ไม่ถึง" : k} ${n}`).join(", "))],
        ["เหตุการณ์ที่พบต่อวัน", ...LINES.map((l) => f1(lines[l].eventsPerDay))],
      ],
    ),
  );

  out.push("## สายสำนัก: สอบและประลอง");
  out.push("");
  out.push(
    ...table(
      ["ข้อมูล", ...LINES.map((l) => LINE_NAME[l])],
      [
        ["ศิษย์ (นอก / ใน / ไม่ได้เข้า)", ...LINES.map((l) => `${lines[l].sect.rank["outer"] ?? 0} / ${lines[l].sect.rank["inner"] ?? 0} / ${lines[l].sect.rank["none"] ?? 0}`)],
        ["สอบผ่านวันที่ (เฉลี่ย เร็วสุด–ช้าสุด)", ...LINES.map((l) => { const e = lines[l].sect.examDay; return e.n > 0 ? `${f1(e.mean)} (${f0(e.min)}–${f0(e.max)}) [${e.n}]` : "–"; })],
        ["ประลอง: ชนะเลิศ / รองชนะเลิศ / ตกรอบ / ไม่ได้ลง", ...LINES.map((l) => { const t = lines[l].sect.tournament; return `${t["champion"] ?? 0} / ${t["runner_up"] ?? 0} / ${t["out"] ?? 0} / ${t["none"] ?? 0}`; })],
        ["แต้มที่หามาได้ทั้งหมดของศิษย์ (เฉลี่ย)", ...LINES.map((l) => f0(lines[l].sect.earned))],
      ],
    ),
  );

  out.push("## สัตว์คู่กายและสายปรุงยา");
  out.push("");
  out.push(
    ...table(
      ["ข้อมูล", ...LINES.map((l) => LINE_NAME[l])],
      [
        ["ได้สัตว์คู่กาย (ส่วนของรอบ)", ...LINES.map((l) => pct(lines[l].pet.share))],
        ["ความผูกพันเฉลี่ย", ...LINES.map((l) => f1(lines[l].pet.bond))],
        ["ระดับความผูกพัน (ระดับ: จำนวนรอบ)", ...LINES.map((l) => Object.entries(lines[l].pet.levels).map(([k, n]) => `${k}: ${n}`).join(", ") || "–")],
        ["ประสบการณ์ปรุงยาเฉลี่ย", ...LINES.map((l) => f1(lines[l].alchemy.xp))],
        ["ยาที่ปรุงสำเร็จ (ชิ้นต่อรอบ)", ...LINES.map((l) => lines[l].alchemy.brewed.map(([id, n]) => `${itemName(id)} ${f1(n)}`).join(", ") || "–")],
      ],
    ),
  );

  out.push("## ตรวจความถูกต้องของการเล่น");
  out.push("");
  out.push(
    ...table(
      ["ข้อมูล", ...LINES.map((l) => LINE_NAME[l])],
      [
        ["การกระทำที่ step() ปฏิเสธโดยผู้เล่นไม่ได้คาดไว้ (ครั้ง รวมทุกรอบ)", ...LINES.map((l) => String(sum(Object.values(lines[l].refused))))],
        ["รอบที่ค้างกลางเหตุการณ์หรือการต่อสู้", ...LINES.map((l) => String(lines[l].stuck))],
        ["รอบที่เล่นซ้ำจากบันทึกการกระทำแล้วได้สถานะเดิม", ...LINES.map((l) => `${lines[l].replayOk}/${lines[l].runs}`)],
      ],
    ),
  );
  const refusedKeys = LINES.flatMap((l) => Object.entries(lines[l].refused).map(([k, n]) => `${LINE_NAME[l]} ${k} ${n}`));
  if (refusedKeys.length > 0) {
    out.push("การปฏิเสธที่เกิดขึ้น:");
    out.push("");
    for (const r of refusedKeys) out.push(`- ${r}`);
    out.push("");
  }
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// JSON

export function reportJson(lines: Record<LineId, LineAgg>, seeds: number): string {
  const sumy = summarize(lines);
  const round = (v: unknown): unknown => {
    if (typeof v === "number") return Math.round(v * 1000) / 1000;
    if (Array.isArray(v)) return v.map(round);
    if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)]));
    return v;
  };
  const body = {
    seeds,
    days: DAYS,
    criteria: { bandMin: BAND.min, bandMax: BAND.max, spreadMax: SPREAD_MAX },
    summary: {
      meanDayAtFoundation: sumy.mean,
      inBand: sumy.inBand,
      fastest: sumy.fastest,
      slowest: sumy.slowest,
      slowestLongerBy: sumy.longer,
      fastestFasterBy: sumy.faster,
      spreadOk: sumy.spreadOk,
    },
    lines: Object.fromEntries(LINES.map((l) => [l, lines[l]])),
  };
  return `${JSON.stringify(round(body), null, 2)}\n`;
}
