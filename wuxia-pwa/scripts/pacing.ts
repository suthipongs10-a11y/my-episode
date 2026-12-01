// Prints the growth pacing table (P3-02 task 6) as Markdown:
//   npx tsx scripts/pacing.ts
// The numbers come from src/data and the engine's rule functions
// (scripts/pacing/rows.ts); a tuning pass reads it, nothing is written to disk.
import { pacingMarkdown } from "./pacing/rows";
import { buildGameData, readDataFiles } from "./sim/data";

console.log(pacingMarkdown(buildGameData(readDataFiles())));
