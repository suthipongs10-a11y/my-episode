import { applyD1Migrations, env } from "cloudflare:test";
import { beforeEach } from "vitest";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

beforeEach(async () => {
  await env.DB.batch(
    ["service_ledger", "meshy_ledger", "anim_library", "ledger", "batches", "job_tokens", "audit_log", "rate_limits", "settings", "schedules", "jobs"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
});
