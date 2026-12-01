#!/usr/bin/env node
// Deploys the Worker (which also serves the built PWA) to one custom domain.
// The domain is an argument, not a file, so no hostname is committed.
//   npm run deploy -- forge.example.com
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const domain = process.argv[2] ?? process.env.FORGE_DOMAIN;
if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) {
  console.error("usage: npm run deploy -- <domain>   (for example forge.example.com)");
  process.exit(1);
}
const cwd = join(import.meta.dirname, "..", "worker");
const run = (args) => {
  const res = spawnSync("npx", ["wrangler", ...args], { cwd, stdio: "inherit", shell: process.platform === "win32" });
  if (res.status !== 0) process.exit(res.status ?? 1);
};
run(["d1", "migrations", "apply", "forge", "--remote"]);
run(["deploy", "--domain", domain]);
console.log(`\nDeployed. Check https://${domain}/healthz`);
