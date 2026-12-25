#!/usr/bin/env node
// Static checks for the rules in CLAUDE.md that a type checker cannot see.
// Run by `npm run check`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(import.meta.dirname, "..");
const src = join(root, "worker", "src");
const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
// Forward slashes on every platform, so the path checks below hold on Windows.
const posix = (p) => p.split("\\").join("/");
const files = walk(src).map((path) => ({ rel: posix(relative(src, path)), text: readFileSync(path, "utf8") }));
const failures = [];
const fail = (rule, file, why) => failures.push(`rule ${rule}: ${file}: ${why}`);

for (const { rel, text } of files) {
  const dir = rel.split("/")[0];
  // Rule 1: approve() is reachable only from the owner API.
  if (/\bapprove\s*\(/.test(text) && rel !== "core/jobs.ts" && dir !== "api") fail(1, rel, "calls approve() outside api/");
  // The one other approval path: a run of a schedule the owner created.
  if (/\bapproveBySchedule\s*\(/.test(text) && !["core/jobs.ts", "core/schedules.ts"].includes(rel)) fail(1, rel, "calls approveBySchedule() outside core/schedules.ts");
  if (/kind:\s*"owner"/.test(text) && rel !== "api/auth.ts" && rel !== "core/caller.ts") fail(1, rel, "builds an owner caller outside api/auth.ts");
  // Rule 2: only claude/ talks to the Claude API.
  if (/@anthropic-ai\/sdk|api\.anthropic\.com/.test(text) && dir !== "claude") fail(2, rel, "reaches the Claude API outside claude/");
  // Rule 2: only meshy/ talks to the Meshy API, and only it reads the Meshy key.
  if (/api\.meshy\.ai/.test(text) && dir !== "meshy") fail(2, rel, "reaches the Meshy API outside meshy/");
  if (/MESHY_API_KEY/.test(text) && !["env.ts", "context.ts", "meshy/client.ts"].includes(rel)) fail(2, rel, "touches MESHY_API_KEY");
  // Rule 2: Gemini and Cartesia each have one module, and only it reads its key.
  if (/generativelanguage\.googleapis\.com/.test(text) && dir !== "gemini") fail(2, rel, "reaches the Gemini API outside gemini/");
  if (/GEMINI_API_KEY/.test(text) && !["env.ts", "context.ts", "gemini/client.ts"].includes(rel)) fail(2, rel, "touches GEMINI_API_KEY");
  if (/api\.cartesia\.ai/.test(text) && dir !== "cartesia") fail(2, rel, "reaches the Cartesia API outside cartesia/");
  if (/CARTESIA_API_KEY/.test(text) && !["env.ts", "context.ts", "cartesia/client.ts"].includes(rel)) fail(2, rel, "touches CARTESIA_API_KEY");
  if (/pagespeedonline|googleapis\.com\/pagespeed/.test(text) && dir !== "pagespeed") fail(2, rel, "reaches PageSpeed Insights outside pagespeed/");
  if (/PAGESPEED_API_KEY/.test(text) && !["env.ts", "context.ts", "pagespeed/client.ts"].includes(rel)) fail(2, rel, "touches PAGESPEED_API_KEY");
  // Only the guarded fetcher fetches arbitrary web pages for job types.
  if (dir === "jobtypes" && /\bfetch\s*\(/.test(text)) fail(2, rel, "a job type calls fetch() directly; use ctx.web or its service port");
  // Rule 2: outside-service spending is written only by the service modules' ledger.
  if (/(INSERT INTO|UPDATE|DELETE FROM)\s+service_ledger/.test(text) && !["meter/ledger.ts"].includes(rel)) fail(2, rel, "writes service_ledger outside meter/ledger.ts");
  // Rule 3: the API key is read in exactly one place and never logged.
  if (/ANTHROPIC_API_KEY/.test(text) && !["env.ts", "context.ts", "claude/client.ts"].includes(rel)) fail(3, rel, "touches ANTHROPIC_API_KEY");
  if (/console\.\w+\([^)]*(apiKey|API_KEY|TOKEN|token\b|secret)/i.test(text)) fail(3, rel, "may log a secret");
  // Rule 5: shared modules contain no job-type-specific branches.
  if (["core", "mcp", "claude", "github", "api"].includes(dir) && /["'`](echo|prompt\\.batch|content\.events|playtest\.run)["'`]|jobtypes\//.test(text)) {
    fail(5, rel, "names a specific job type");
  }
}

const pwa = walk(join(root, "pwa", "src")).concat(walk(join(root, "pwa", "public")));
for (const path of pwa) {
  if (/\.(png)$/.test(path)) continue;
  if (/ANTHROPIC_API_KEY|sk-ant-|GITHUB_TOKEN|MESHY_API_KEY|msy_|GEMINI_API_KEY|AIza[0-9A-Za-z_-]{20}|CARTESIA_API_KEY|sk_car_/.test(readFileSync(path, "utf8"))) fail(3, posix(relative(root, path)), "PWA references a secret");
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`rules ok (${files.length} worker files, ${pwa.length} pwa files)`);
