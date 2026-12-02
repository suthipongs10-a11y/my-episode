// Prints the growth pacing table (P3-02 task 6) as Markdown:
//   npx tsx scripts/pacing.ts
// The numbers come from src/data and the engine's rule functions
// (scripts/pacing/rows.ts); a tuning pass reads it, nothing is written to disk.
// P4-08 added three simulated players (scripts/pacing/players.ts): one who
// picks body every time and trains only when blocked, one who trains a slot a
// day, one who never trains.
import { pacingMarkdown } from "./pacing/rows";
import { pacingVerdict, playersMarkdown } from "./pacing/players";
import { buildGameData, readDataFiles } from "./sim/data";

const data = buildGameData(readDataFiles());
console.log(pacingMarkdown(data));
console.log(playersMarkdown(data));
const v = pacingVerdict(data);
console.log("## เกณฑ์ผ่านข้อ 5 ของ P4-08");
console.log("");
console.log(`- ผู้ฝึกวันละยามถึงสร้างฐานช้ากว่าผู้ไม่ฝึก ${v.dailyLate.toFixed(1)} วัน (ต้องไม่เกิน 8)`);
console.log(`- ค่าพลังรวมตอนถึงสร้างฐานมากกว่า ${v.dailyStatsMore.toFixed(1)} แต้ม (ต้องอย่างน้อย 6)`);
console.log(`- ผู้เลือกกายทุกครั้งฝึกจิตจนผ่านเงื่อนไขรวมปราณ ขั้น 1 มากสุด ${v.bodyBlockedMax} ครั้ง (ต้องไม่เกิน 6)`);
console.log(
  `- จบบทเฉลี่ยวันที่ ${Object.entries(v.meanDone).map(([k, d]) => `${k} ${d.toFixed(1)}`).join(" · ")} และช้าสุดในทุกค่าเริ่มต้นวันที่ ${v.latestDone} (ต้องไม่เกิน 50)`,
);
