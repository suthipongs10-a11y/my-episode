// The companion beast rows (P4-03 task 8): the main row of each PET_FOES
// opponent fought again with each pet of pets.json at each PET_ROW_LEVELS bond
// level, set beside that main row. No target; a pet at the top level that
// raises the win rate by more than PET_FLAG is marked. Written to
// docs/balance/sim_pet.md and .json, apart from sim_report.*, sim_gear.* and
// sim_tournament.*, which do not change. The same results always give the same bytes.
import type { GameData } from "../../src/schema";
import { abilityAt, bondFor, findPet, PET, PET_LEVELS, type PetAbilityNow } from "../../src/engine";
import type { GameState } from "../../src/engine";
import { POLICY_NAME } from "./policies";
import { type Row, type RowResult, simulateRow, standardPlayer, winRate } from "./run";
import { PET_FLAG, PET_FOES, PET_ROW_LEVELS, PLAYERS } from "./tables";

export interface PetResult {
  pet: string;
  level: number;
  base: RowResult;
  with: RowResult;
  /** Win rate with the pet minus without, 0 to 1. */
  delta: number;
  flagged: boolean;
}

/** The standard player of `row` with `pet` at `level`: fed today, grown from the level that grows it. */
export function withPet(base: GameState, pet: string, level: number): GameState {
  const s = structuredClone(base);
  s.unlocked.pets = [pet];
  s.pets = [{ key: 1, id: pet, bond: bondFor(level) ?? 0, fedDay: s.day, grown: level >= PET.grownAt, hungry: false, sulking: false }];
  s.activePet = 1;
  return s;
}

/** Plays every pet row; `results` are the main rows already played. */
export function simulatePets(data: GameData, results: readonly RowResult[], runs: number): PetResult[] {
  const out: PetResult[] = [];
  for (const foe of PET_FOES) {
    const base = results.find((r) => r.row.foe === foe && r.row.kind === "main");
    if (!base) throw new Error(`pet rows: ${foe} has no main row in the report`);
    for (const p of data.pets) {
      for (const level of PET_ROW_LEVELS) {
        const row: Row = { ...base.row, key: `${base.row.key}|${p.id}@${level}`, target: null };
        const start = withPet(standardPlayer(data, base.row.player, { night: false, item: null, foes: [foe] }), p.id, level);
        const r = simulateRow(data, row, runs, start);
        const delta = winRate(r) - winRate(base);
        out.push({ pet: p.id, level, base, with: r, delta, flagged: level === PET_LEVELS && delta > PET_FLAG });
      }
    }
  }
  return out;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const signed = (x: number) => `${x > 0 ? "+" : ""}${(x * 100).toFixed(1)}`;
const petName = (data: GameData, id: string) => findPet(data, id)?.name ?? id;
const monsterName = (data: GameData, id: string) => data.monsters.find((m) => m.id === id)?.name ?? id;

function abilityText(a: PetAbilityNow): string {
  switch (a.kind) {
    case "strike":
      return `ทุก ${a.everyTurns} ตา ตี × ${a.mult}${a.effects.length > 0 ? " + ลดป้องกัน" : ""}`;
    case "shield":
      return `ทุก ${a.everyTurns} ตา รับแทน ${Math.round(a.absorb * 100)}%${a.reflect > 0 ? ` สะท้อน ${Math.round(a.reflect * 100)}%` : ""}`;
    case "kindle":
      return `ทุก ${a.everyTurns} ตา ปราณ ${a.qi} ไหม้ ${a.burnTurns} ตา`;
  }
}

export function petMarkdown(data: GameData, results: readonly PetResult[], runs: number): string {
  const out: string[] = [];
  const flagged = results.filter((r) => r.flagged);
  out.push("# รายงานจำลอง: สัตว์คู่กาย (แถวเทียบ)");
  out.push("");
  out.push("สร้างโดย `npm run sim` (P4-03) แยกจาก `sim_report.md` `sim_gear.md` และ `sim_tournament.md` ซึ่งไม่เปลี่ยน อย่าแก้ไฟล์นี้ด้วยมือ");
  out.push("");
  out.push(`- แต่ละแถวคือแถวหลักของคู่ต่อสู้นั้นใน \`sim_report.md\` (ผู้เล่นมาตรฐาน วิธีเดิม กลางวัน) สู้ใหม่ ${runs} รอบ ค่าตั้งต้นของตัวสุ่มชุดเดิม โดยมีสัตว์คู่กายหนึ่งตัวที่ระดับความผูกพันนั้น ไม่หิว`);
  out.push(`- แถวเทียบ ไม่มีเป้า สัตว์ระดับ ${PET_LEVELS} ที่เพิ่มอัตราชนะเกิน ${PET_FLAG * 100} จุดร้อยละ ถูกทำเครื่องหมาย "เกิน" (รายงาน ไม่จูน)`);
  out.push("- ตารางอยู่ที่ `scripts/sim/tables.ts` (PET_FOES, PET_ROW_LEVELS) ค่าของสัตว์อยู่ที่ `src/data/pets.json`");
  out.push("");
  out.push(
    flagged.length === 0
      ? `ไม่มีสัตว์ระดับ ${PET_LEVELS} ตัวใดเพิ่มอัตราชนะเกิน ${PET_FLAG * 100} จุดร้อยละ`
      : `สัตว์ระดับ ${PET_LEVELS} ที่เพิ่มอัตราชนะเกิน ${PET_FLAG * 100} จุดร้อยละ ${flagged.length} แถว: ${flagged.map((r) => `${petName(data, r.pet)} กับ${monsterName(data, r.base.row.foe)} (${signed(r.delta)})`).join(", ")}`,
  );
  out.push("");
  out.push("| ผล | คู่ต่อสู้ | ผู้เล่น | วิธี | สัตว์ | ระดับ | ความสามารถ | ชนะ เดิม | ชนะ มีสัตว์ | ต่าง (จุด) | ตา กลาง เดิม → ใหม่ | แพ้ มีสัตว์ | เลือดเหลือเมื่อชนะ เดิม → ใหม่ |");
  out.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  const hp = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100)}%`);
  for (const r of results) {
    const p = findPet(data, r.pet);
    out.push(
      `| ${r.flagged ? "เกิน" : "เทียบ"} | ${r.base.row.foe} | ${PLAYERS[r.base.row.player].name} | ${POLICY_NAME[r.base.row.policy]} | ${petName(data, r.pet)} | ${r.level} | ${
        p ? abilityText(abilityAt(p, r.level)) : "–"
      } | ${pct(winRate(r.base))} | ${pct(winRate(r.with))} | ${signed(r.delta)} | ${r.base.rounds.p50} → ${r.with.rounds.p50} | ${pct(
        r.with.outcomes.lost / r.with.runs,
      )} | ${hp(r.base.hpLeftWin)} → ${hp(r.with.hpLeftWin)} |`,
    );
  }
  out.push("");
  return out.join("\n");
}

const round4 = (x: number) => Math.round(x * 10000) / 10000;

export function petJson(results: readonly PetResult[], runs: number): string {
  return `${JSON.stringify(
    {
      runs,
      flag: PET_FLAG,
      rows: results.map((r) => ({
        foe: r.base.row.foe,
        player: r.base.row.player,
        policy: r.base.row.policy,
        pet: r.pet,
        level: r.level,
        base: { winRate: round4(winRate(r.base)), outcomes: r.base.outcomes, rounds: r.base.rounds },
        with: { winRate: round4(winRate(r.with)), outcomes: r.with.outcomes, rounds: r.with.rounds },
        delta: round4(r.delta),
        flagged: r.flagged,
      })),
    },
    null,
    2,
  )}\n`;
}
