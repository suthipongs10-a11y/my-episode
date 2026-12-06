// Data validator. Reads every .json file under src/data/, checks it with
// validateData() from src/schema, prints the result and exits 0 or 1.
// `npm run check` runs it, and `npm run build` runs it before building, so
// broken data never reaches a player.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { validateQuestFiles } from "../src/schema/quest";
import { formatProblem, validateData } from "../src/schema/validate";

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

const input: Record<string, string> = {};
for (const file of listJson(dataDir)) {
  input[relative(dataDir, file).split(sep).join("/")] = readFileSync(file, "utf8");
}

const report = validateData(input);
const width = Math.max(...report.files.map((f) => f.file.length), 20);
for (const f of report.files) {
  const unit = f.file === "art-manifest.json" ? "images" : "entries";
  const status = f.problems === 0 ? "ok  " : "FAIL";
  const extra = f.problems === 0 ? "" : `, ${f.problems} problem(s)`;
  console.log(`${status} ${f.file.padEnd(width)} ${String(f.entries).padStart(4)} ${unit}${extra}`);
}
const eventFiles = report.files.filter((f) => f.file.startsWith("events/"));
if (eventFiles.length === 0) console.log(`ok   ${"events/".padEnd(width)}    0 files`);

// ON-07b: the secret quests (server-only), checked on their own.
const quests = validateQuestFiles(input);
console.log(`${quests.problems.length === 0 ? "ok  " : "FAIL"} ${"quests/".padEnd(width)} ${String(quests.lines).padStart(4)} lines, ${quests.wanderers} wanderers`);

if (!report.ok || quests.problems.length > 0) {
  console.error(`\nvalidate: ${report.problems.length + quests.problems.length} problem(s)`);
  for (const p of report.problems) console.error(`  ${formatProblem(p)}`);
  for (const p of quests.problems) console.error(`  ${p.file} ${p.path}: ${p.message}`);
  process.exit(1);
}
const events = eventFiles.reduce((n, f) => n + f.entries, 0);
console.log(`validate: ${report.files.length} file(s), ${events} event(s), no problems`);
