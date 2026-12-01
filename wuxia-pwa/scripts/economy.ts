// Prints the economy table (P4-01 task 7) as Markdown:
//   npx tsx scripts/economy.ts
// The numbers come from src/data and the engine's rule functions
// (scripts/economy/rows.ts); nothing is written to disk.
import { economyMarkdown } from "./economy/rows";
import { buildGameData, readDataFiles } from "./sim/data";

console.log(economyMarkdown(buildGameData(readDataFiles())));
