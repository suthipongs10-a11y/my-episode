// The growth pacing table (P3-02 task 6): per realm, the qi to gather, the
// slots of sitting practice it takes at each house level, and what a
// breakthrough attempt looks like for a player of mind 5 and of mind 8, with
// and without a breakthrough pill. Everything is computed from the data and
// the engine's own rule functions; nothing is written in by hand.
//
// Model of the expectations (the same for every column):
//   - the player tries as soon as the qi is there, at exactly the realm's
//     qiRequired, and after a failure gathers the lost qi back first;
//   - attempt k (from 0) has the chance with k failures behind it, so
//     E[attempts] = sum over k of P(the first k all failed);
//   - each failure loses failureQiLoss(qiRequired, the qiRequired of the realm before);
//   - "with pill" means one pill on every attempt.
import { breakthroughPills, chanceOf, chanceParts, type GameState, newGame } from "../../src/engine";
import { failureQiLoss } from "../../src/engine/breakthrough";
import { homeLevels } from "../../src/engine/derived";
import { BREAKTHROUGH } from "../../src/engine/rules";
import type { GameData, Realm } from "../../src/schema";

export const MINDS = [5, 8] as const;

export interface Profile {
  mind: number;
  pill: boolean;
  /** Chance of the first attempt, in percent. */
  first: number;
  /** Expected attempts until the breakthrough succeeds. */
  attempts: number;
  /** Expected cultivated qi lost to failures on the way. */
  qiLost: number;
}

export interface PacingRow {
  realm: Realm;
  /** Qi to gather on top of the previous realm's requirement. */
  qiGain: number;
  /** Slots of sitting practice for qiGain, per house level (in house level order). */
  slots: { level: number; qiPerSlot: number; slots: number }[];
  /** The next realm's requirement holds for a player with that mind and nothing else (no items). */
  profiles: Profile[];
}

/** A player at `realm - 1` with every core stat 5 but `mind`, and `fails` failures behind. */
function playerBefore(data: GameData, realm: Realm, mind: number, fails: number): GameState {
  const s = newGame(data, { seed: 1, protagonist: "p_male" });
  return { ...s, realm: realm.order - 1, stats: { ...s.stats, mind }, breakthroughFails: fails, cultivatedQi: realm.qiRequired };
}

/** The chance of attempt `fails` (0-based) as the rules compute it. */
export function attemptChance(data: GameData, realm: Realm, mind: number, pill: string | null, fails: number): number {
  return chanceOf(chanceParts(playerBefore(data, realm, mind, fails), data, realm, pill));
}

/** Expected attempts until a success: the chances grow with each failure, then stay at their last value. */
export function expectedAttempts(chanceAt: (fails: number) => number): number {
  let expected = 0;
  let allFailed = 1;
  for (let k = 0; k < 1000; k++) {
    const p = chanceAt(k) / 100;
    expected += allFailed;
    if (p >= 1) return expected;
    // Once the chance stops growing the rest is a geometric series.
    if (k > 0 && chanceAt(k) === chanceAt(k - 1) && p > 0) return expected - allFailed + allFailed / p;
    allFailed *= 1 - p;
  }
  return expected;
}

export function pacingRows(data: GameData): PacingRow[] {
  const levels = homeLevels(data);
  const pill = breakthroughPills(data)[0]?.id ?? null;
  const realms = [...data.realms].sort((a, b) => a.order - b.order);
  return realms.slice(1).map((realm, i) => {
    const prev = realms[i] as Realm;
    const qiGain = realm.qiRequired - prev.qiRequired;
    const profiles: Profile[] = [];
    for (const mind of MINDS) {
      for (const withPill of pill === null ? [false] : [false, true]) {
        const p = withPill ? pill : null;
        const attempts = expectedAttempts((k) => attemptChance(data, realm, mind, p, k));
        profiles.push({
          mind,
          pill: withPill,
          first: attemptChance(data, realm, mind, p, 0),
          attempts,
          qiLost: (attempts - 1) * failureQiLoss(realm.qiRequired, prev.qiRequired),
        });
      }
    }
    return {
      realm,
      qiGain,
      slots: levels.map((l) => ({ level: l.level, qiPerSlot: l.qiPerSlot, slots: Math.ceil(qiGain / l.qiPerSlot) })),
      profiles,
    };
  });
}

const f2 = (n: number) => n.toFixed(2);
const f0 = (n: number) => Math.round(n).toString();

/** The table as Markdown. */
export function pacingMarkdown(data: GameData): string {
  const rows = pacingRows(data);
  const levels = homeLevels(data);
  const pillName = breakthroughPills(data)[0]?.name ?? "ยาทะลวงขั้น";
  const out: string[] = [];
  out.push("# ตารางจังหวะการเติบโต");
  out.push("");
  out.push("สร้างโดย `npx tsx scripts/pacing.ts` (P3-02) คำนวณจากข้อมูลและฟังก์ชันกติกาของเอนจิน");
  out.push("");
  out.push(
    `- ผู้เล่นค่าหลักทุกอย่าง 5 ยกเว้นจิต ไม่มีของสวมใส่ ลองทันทีที่ปราณถึงเกณฑ์ ล้มแล้วนั่งฝึกเก็บปราณที่เสียคืนก่อนลองใหม่`,
  );
  out.push(`- กินยา = กิน${pillName} 1 เม็ดทุกครั้งที่ลอง เพดาน ${BREAKTHROUGH.cap}% ล้มแต่ละครั้ง +${BREAKTHROUGH.perFailure}%`);
  out.push(`- ปราณที่คาดว่าจะเสีย = (ครั้งที่คาดว่าต้องลอง − 1) × ${Math.round(BREAKTHROUGH.failQiLoss * 100)}% ของปราณที่ต้องสะสมเพิ่มในขั้นนั้น ปัดลง`);
  out.push("- ขั้นที่มีเงื่อนไขเพิ่ม (ของหรือค่าหลัก) ถ้าจิตไม่ถึงจะลองไม่ได้จริง ตารางยังแสดงโอกาสไว้เทียบ");
  out.push("");
  out.push("## ปราณและเวลา");
  out.push("");
  out.push(
    `| ขั้น | ปราณสะสมรวม | ต้องเพิ่มจากขั้นก่อน | ${levels.map((l) => `ยามที่เรือน ${l.level} (${l.qiPerSlot}/ยาม)`).join(" | ")} | เงื่อนไขเพิ่ม |`,
  );
  out.push(`| --- | --- | --- | ${levels.map(() => "---").join(" | ")} | --- |`);
  for (const r of rows) {
    const req = JSON.stringify(r.realm.requires) === "{}" ? "" : JSON.stringify(r.realm.requires).replaceAll("|", "/");
    out.push(
      `| ${r.realm.order} ${r.realm.name} | ${r.realm.qiRequired} | ${r.qiGain} | ${r.slots.map((s) => s.slots).join(" | ")} | ${req} |`,
    );
  }
  out.push("");
  out.push("## โอกาสและความเสี่ยง");
  out.push("");
  const heads = rows[0]?.profiles.map((p) => `จิต ${p.mind}${p.pill ? " กินยา" : ""}`) ?? [];
  out.push(
    `| ขั้น | ${heads.map((h) => `โอกาสครั้งแรก ${h}`).join(" | ")} | ${heads.map((h) => `ครั้งที่คาด ${h}`).join(" | ")} | ${heads
      .map((h) => `ปราณเสีย ${h}`)
      .join(" | ")} |`,
  );
  out.push(`| --- | ${heads.map(() => "---").join(" | ")} | ${heads.map(() => "---").join(" | ")} | ${heads.map(() => "---").join(" | ")} |`);
  for (const r of rows) {
    out.push(
      `| ${r.realm.order} ${r.realm.name} | ${r.profiles.map((p) => `${p.first}%`).join(" | ")} | ${r.profiles
        .map((p) => f2(p.attempts))
        .join(" | ")} | ${r.profiles.map((p) => f0(p.qiLost)).join(" | ")} |`,
    );
  }
  out.push("");
  return out.join("\n");
}
