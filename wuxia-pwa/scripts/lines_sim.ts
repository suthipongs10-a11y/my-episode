// P4-06a: three simulated players, one for each growth line (martial, alchemy,
// sect), played for 60 days through the engine's own step(), from 20 starting
// values each; what they earned, spent, did and waited for is written to
// docs/balance/sim_lines.md and .json. It measures; it tunes nothing.
//
//   npm run lines-sim                 20 starting values, 60 days, the report on disk
//   npm run lines-sim -- --seeds 5    fewer starting values (the files are NOT written)
//
// Exits 0 whenever it ran to the end. The files hold no date or timing, so the
// same data and the same code give the same bytes; the run time goes to stderr.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { aggregateLine, reportJson, reportMarkdown, summarize, LINE_NAME } from "./lines/report";
import { runAll, SEEDS } from "./lines/run";
import { Safety } from "./lines/safety";
import { LINES } from "./lines/types";
import { loadGameData } from "./sim/data";

const OUT_DIR = fileURLToPath(new URL("../docs/balance/", import.meta.url));

function parseArgs(argv: readonly string[]): { seeds: number } {
  let seeds = SEEDS;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a === "--seeds") {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1) throw new Error(`--seeds needs a whole number of 1 or more, got "${argv[i] ?? ""}"`);
      seeds = n;
    } else throw new Error(`unknown option ${a}`);
  }
  return { seeds };
}

function main(): void {
  const started = performance.now();
  const { seeds } = parseArgs(process.argv.slice(2));
  const data = loadGameData();
  const runs = runAll(data, new Safety(), seeds);
  const lines = Object.fromEntries(LINES.map((l) => [l, aggregateLine(l, runs[l])])) as Record<(typeof LINES)[number], ReturnType<typeof aggregateLine>>;
  const s = summarize(lines);
  for (const l of LINES) {
    const a = lines[l].arrival[7];
    console.log(`${LINE_NAME[l]}: ถึงสร้างฐาน ${a?.n ?? 0}/${seeds} รอบ เฉลี่ยวันที่ ${a?.mean?.toFixed(1) ?? "–"} (${a?.min ?? "–"}–${a?.max ?? "–"}) ${s.inBand[l] ? "ผ่าน" : "ไม่ผ่าน"}`);
  }
  if (seeds === SEEDS) {
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(join(OUT_DIR, "sim_lines.md"), reportMarkdown(data, lines, seeds));
    writeFileSync(join(OUT_DIR, "sim_lines.json"), reportJson(lines, seeds));
    console.log("เขียน docs/balance/sim_lines.md และ docs/balance/sim_lines.json แล้ว");
  } else {
    console.log(`ใช้ --seeds ${seeds} ไม่เขียนไฟล์ (ไฟล์รายงานเขียนเฉพาะตอนใช้ ${SEEDS} ค่าตั้งต้น)`);
  }
  console.error(`ใช้เวลา ${((performance.now() - started) / 1000).toFixed(1)} วินาที`);
}

try {
  main();
} catch (err) {
  console.error(`lines-sim: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
