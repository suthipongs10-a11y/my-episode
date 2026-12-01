// The gear comparison rows (P4-01 task 6): each GEAR_ROWS entry of tables.ts
// is the main row of its opponent fought again with one new piece worn in
// place of the standard one, and set beside that main row. No target; a
// piece that raises the win rate by more than GEAR_FLAG is marked. Written to
// docs/balance/sim_gear.md and .json, apart from sim_report.*, so the old
// report keeps every byte. Same rule as report.ts: the same results always
// give the same bytes.
import type { GameData } from "../../src/schema";
import { POLICY_NAME } from "./policies";
import { type Row, type RowResult, simulateRow, standardPlayer, winRate, withGear } from "./run";
import { GEAR_FLAG, GEAR_ROWS, type GearRow, PLAYERS } from "./tables";

export interface GearResult {
  gear: GearRow;
  /** What the standard player wears in the slots the row changes. */
  replaced: Record<string, string | null>;
  base: RowResult;
  worn: RowResult;
  /** Win rate with the piece minus without, 0 to 1. */
  delta: number;
  flagged: boolean;
}

const keyOf = (g: GearRow) => [g.foe, g.player, g.policy, "day", "-"].join("|");

/** Plays every gear row; `results` are the main rows already played (the base of each comparison). */
export function simulateGear(data: GameData, results: readonly RowResult[], runs: number): GearResult[] {
  return GEAR_ROWS.map((g) => {
    const base = results.find((r) => r.row.key === keyOf(g));
    if (!base) throw new Error(`gear row ${keyOf(g)} has no main row in the report`);
    const spec = PLAYERS[g.player];
    const replaced: Record<string, string | null> = {};
    for (const slot of Object.keys(g.gear)) {
      replaced[slot] = slot === "weapon" ? spec.weapon : slot === "armor" ? spec.armor : null;
    }
    const row: Row = { ...base.row, key: `${base.row.key}|${Object.values(g.gear).join("+")}`, target: null };
    const start = withGear(data, standardPlayer(data, g.player, { night: false, item: null, foes: [g.foe] }), g.gear);
    const worn = simulateRow(data, row, runs, start);
    const delta = winRate(worn) - winRate(base);
    return { gear: g, replaced, base, worn, delta, flagged: delta > GEAR_FLAG };
  });
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const signed = (x: number) => `${x > 0 ? "+" : ""}${(x * 100).toFixed(1)}`;
const itemName = (data: GameData, id: string | null) => (id === null ? "ไม่มี" : (data.items.find((i) => i.id === id)?.name ?? id));
const monsterName = (data: GameData, id: string) => data.monsters.find((m) => m.id === id)?.name ?? id;

export function gearMarkdown(data: GameData, results: readonly GearResult[], runs: number): string {
  const out: string[] = [];
  const flagged = results.filter((r) => r.flagged);
  out.push("# รายงานจำลอง: ของสวมใส่ใหม่ (แถวเทียบ)");
  out.push("");
  out.push("สร้างโดย `npm run sim` (P4-01) แยกจาก `sim_report.md` ซึ่งไม่เปลี่ยน อย่าแก้ไฟล์นี้ด้วยมือ");
  out.push("");
  out.push(`- แต่ละแถวคือแถวหลักของคู่ต่อสู้นั้นใน \`sim_report.md\` (ผู้เล่นมาตรฐาน วิธีเดิม กลางวัน) สู้ใหม่ ${runs} รอบ ค่าตั้งต้นของตัวสุ่มชุดเดิม โดยสวมของใหม่หนึ่งชิ้นแทนชิ้นมาตรฐานในช่องเดียวกัน`);
  out.push("- แถวเทียบ ไม่มีเป้า แถวไหนอัตราชนะเพิ่มเกิน " + `${GEAR_FLAG * 100} จุดร้อยละ ถูกทำเครื่องหมาย "เกิน"`);
  out.push(`- ตารางแถวอยู่ที่ \`scripts/sim/tables.ts\` (GEAR_ROWS)`);
  out.push("");
  out.push(
    flagged.length === 0
      ? `ไม่มีของชิ้นใดเพิ่มอัตราชนะเกิน ${GEAR_FLAG * 100} จุดร้อยละ`
      : `ของที่เพิ่มอัตราชนะเกิน ${GEAR_FLAG * 100} จุดร้อยละ ${flagged.length} แถว: ${flagged.map((r) => `${Object.values(r.gear.gear).map((id) => itemName(data, id)).join(" ")} กับ${monsterName(data, r.gear.foe)} (${signed(r.delta)})`).join(", ")}`,
  );
  out.push("");
  out.push("| ผล | คู่ต่อสู้ | ผู้เล่น | วิธี | สวม | แทน | ชนะ เดิม | ชนะ ใส่ของ | ต่าง (จุด) | ตา กลาง เดิม → ใหม่ | แพ้ ใส่ของ | เลือดเหลือเมื่อชนะ เดิม → ใหม่ | ปราณไม่พอ เดิม → ใหม่ |");
  out.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const r of results) {
    const hp = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100)}%`);
    out.push(
      `| ${r.flagged ? "เกิน" : "เทียบ"} | ${r.gear.foe} | ${PLAYERS[r.gear.player].name} | ${POLICY_NAME[r.gear.policy]} | ${Object.values(r.gear.gear)
        .map((id) => itemName(data, id))
        .join(" ")} | ${Object.values(r.replaced)
        .map((id) => itemName(data, id))
        .join(" ")} | ${pct(winRate(r.base))} | ${pct(winRate(r.worn))} | ${signed(r.delta)} | ${r.base.rounds.p50} → ${r.worn.rounds.p50} | ${pct(
        r.worn.outcomes.lost / r.worn.runs,
      )} | ${hp(r.base.hpLeftWin)} → ${hp(r.worn.hpLeftWin)} | ${Math.round(r.base.starvedShare * 100)}% → ${Math.round(r.worn.starvedShare * 100)}% |`,
    );
  }
  out.push("");
  return out.join("\n");
}

const round4 = (x: number) => Math.round(x * 10000) / 10000;

export function gearJson(results: readonly GearResult[], runs: number): string {
  return `${JSON.stringify(
    {
      runs,
      flag: GEAR_FLAG,
      rows: results.map((r) => ({
        foe: r.gear.foe,
        player: r.gear.player,
        policy: r.gear.policy,
        gear: r.gear.gear,
        replaced: r.replaced,
        base: { winRate: round4(winRate(r.base)), outcomes: r.base.outcomes, rounds: r.base.rounds },
        worn: { winRate: round4(winRate(r.worn)), outcomes: r.worn.outcomes, rounds: r.worn.rounds },
        delta: round4(r.delta),
        flagged: r.flagged,
      })),
    },
    null,
    2,
  )}\n`;
}
