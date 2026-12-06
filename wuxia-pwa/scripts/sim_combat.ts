// npm run sim                      every row; summary on screen, the full report
//                                  in docs/balance/sim_report.md and the raw
//                                  numbers in docs/balance/sim_report.json; the
//                                  gear comparison rows (P4-01) in
//                                  docs/balance/sim_gear.md and .json; the
//                                  tournament (P4-02) in sim_tournament.*; the
//                                  companion beast rows (P4-03) in sim_pet.*;
//                                  the legend relics (ON-07a) in sim_relic.*:
//                                  <runs> duels each way round, so 2000 a
//                                  pair at the default
// npm run sim -- <opponent id>     only that opponent's rows, on screen only
// npm run sim -- --runs 200        fights per row (default 1000)
// npm run sim -- --city <id>       ON-08: that city's forest beasts against the
//                                  home city's of the same tier and depth, on
//                                  screen only; --city all for every city
//
// Exits 0 whenever it ran to the end: a row off target is a finding, not an
// error of the tool. It exits 1 only for bad arguments or broken data.
// `npm run check` does not run it; tuning is judged by a person.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadGameData } from "./sim/data";
import { gearJson, gearMarkdown, simulateGear } from "./sim/gear";
import { causeText, reportJson, reportMarkdown, summaryText } from "./sim/report";
import { expandRows, simulateRow } from "./sim/run";
import { petJson, petMarkdown, simulatePets } from "./sim/pets";
import { simulateTournament, tournamentJson, tournamentMarkdown } from "./sim/tournament";
import { relicJson, relicMarkdown, simulateRelics } from "./sim/relics";
import { DEFAULT_RUNS } from "./sim/tables";
import { cityIds, cityText, simulateCity } from "./sim/cities";

const OUT_DIR = fileURLToPath(new URL("../docs/balance/", import.meta.url));

interface Args {
  runs: number;
  foe: string | null;
  /** ON-08: a city id, "all", or null. */
  city: string | null;
}

function parseArgs(argv: readonly string[]): Args {
  const args: Args = { runs: DEFAULT_RUNS, foe: null, city: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a === "--runs") {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1) throw new Error(`--runs needs a whole number of 1 or more, got "${argv[i] ?? ""}"`);
      args.runs = n;
    } else if (a === "--city") {
      const c = argv[++i];
      if (c === undefined || c.startsWith("--")) throw new Error("--city needs a city id of world/cities.json, or all");
      args.city = c;
    } else if (a.startsWith("--")) {
      throw new Error(`unknown option ${a}`);
    } else if (args.foe === null) {
      args.foe = a;
    } else {
      throw new Error(`one opponent id at a time (got "${args.foe}" and "${a}")`);
    }
  }
  return args;
}

function main(): void {
  const started = performance.now();
  const args = parseArgs(process.argv.slice(2));
  const data = loadGameData();
  if (args.city !== null) {
    const all = cityIds(data);
    const cities = args.city === "all" ? all : [args.city];
    for (const c of cities) {
      if (!data.world.cities.some((x) => x.id === c)) throw new Error(`no city "${c}" in world/cities.json`);
      console.log(`${cityText(data, c, simulateCity(data, c, args.runs))}\n`);
    }
    console.error(`${cities.length} เมือง x ${args.runs} รอบ ใช้เวลา ${((performance.now() - started) / 1000).toFixed(1)} วินาที`);
    return;
  }
  let rows = expandRows(data);
  if (args.foe !== null) {
    const foe = args.foe;
    rows = rows.filter((r) => r.foe === foe);
    if (rows.length === 0) {
      const known = data.monsters.some((m) => m.id === foe);
      throw new Error(known ? `${foe} has no row in scripts/sim/tables.ts` : `no opponent "${foe}" in monsters.json`);
    }
  }
  const results = rows.map((row) => simulateRow(data, row, args.runs));

  console.log(summaryText(results));
  if (args.foe !== null) {
    console.log(`\n${causeText(data, results)}`);
  } else {
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(join(OUT_DIR, "sim_report.md"), reportMarkdown(data, results, args.runs));
    writeFileSync(join(OUT_DIR, "sim_report.json"), reportJson(results, args.runs));
    // P4-01: the gear comparison rows, in files of their own so sim_report.* keeps every byte.
    const gear = simulateGear(data, results, args.runs);
    writeFileSync(join(OUT_DIR, "sim_gear.md"), gearMarkdown(data, gear, args.runs));
    writeFileSync(join(OUT_DIR, "sim_gear.json"), gearJson(gear, args.runs));
    // P4-02: the whole tournament, in files of its own as well.
    const tournament = simulateTournament(data, args.runs);
    writeFileSync(join(OUT_DIR, "sim_tournament.md"), tournamentMarkdown(data, tournament, args.runs));
    writeFileSync(join(OUT_DIR, "sim_tournament.json"), tournamentJson(tournament, args.runs));
    // P4-03: the companion beast rows, in files of their own too.
    const pets = simulatePets(data, results, args.runs);
    writeFileSync(join(OUT_DIR, "sim_pet.md"), petMarkdown(data, pets, args.runs));
    writeFileSync(join(OUT_DIR, "sim_pet.json"), petJson(pets, args.runs));
    // ON-07a: the legend relics against a whole stage, in files of their own.
    const relics = simulateRelics(data, args.runs);
    writeFileSync(join(OUT_DIR, "sim_relic.md"), relicMarkdown(data, relics, args.runs));
    writeFileSync(join(OUT_DIR, "sim_relic.json"), relicJson(relics, args.runs));
    console.log(
      "\nเขียน docs/balance/sim_report.md docs/balance/sim_report.json docs/balance/sim_gear.md docs/balance/sim_gear.json docs/balance/sim_tournament.md docs/balance/sim_tournament.json docs/balance/sim_pet.md docs/balance/sim_pet.json docs/balance/sim_relic.md และ docs/balance/sim_relic.json แล้ว",
    );
  }
  // On the screen only, never in the files: the files must not change between runs.
  const seconds = (performance.now() - started) / 1000;
  console.error(`${rows.length} แถว x ${args.runs} รอบ ใช้เวลา ${seconds.toFixed(1)} วินาที`);
}

try {
  main();
} catch (err) {
  console.error(`sim: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
