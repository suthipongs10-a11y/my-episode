// TEMPORARY validator (P0-01). It only checks that every .json file under
// src/data/ parses. P0-04 replaces this file with a check against the real
// schemas. It exists so that `npm run check` has all three steps from day one.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dataDir = fileURLToPath(new URL("../src/data", import.meta.url));

function listJson(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listJson(full));
    else if (entry.isFile() && entry.name.endsWith(".json")) out.push(full);
  }
  return out;
}

const files = listJson(dataDir);
let failed = 0;
for (const file of files) {
  try {
    JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    failed++;
    console.error(`${file}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

if (failed > 0) {
  console.error(`validate: ${failed} of ${files.length} JSON file(s) unreadable`);
  process.exit(1);
}
console.log(`validate: ${files.length} JSON file(s) checked, all readable`);
