import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.toml" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(path.join(path.dirname(fileURLToPath(import.meta.url)), "migrations")),
          // Test-only values. Real secrets are set with `wrangler secret put`.
          // Pinned so a developer's local .dev.vars cannot switch tests into the dev bypass.
          ENVIRONMENT: "test",
          MONTHLY_HARD_CAP_USD: "100",
          PWA_ORIGIN: "https://forge.test",
          ACCESS_TEAM_DOMAIN: "team.test",
          ACCESS_AUD: "test-aud",
          MCP_AUTH_TOKEN: "test-mcp-token-0123456789abcdef",
          JOB_TOKEN_SIGNING_KEY: "test-signing-key-0123456789abcdef",
          GITHUB_CALLBACK_SECRET: "test-callback-secret-0123456789",
          ANTHROPIC_API_KEY: "sk-ant-test-not-a-real-key",
          GITHUB_TOKEN: "ghp_test_not_a_real_token",
          MESHY_API_KEY: "meshy-test-not-a-real-key",
          MESHY_MONTHLY_CREDIT_CAP: "500",
          GEMINI_API_KEY: "gemini-test-not-a-real-key",
          GEMINI_MONTHLY_CAP_USD: "20",
          CARTESIA_API_KEY: "cartesia-test-not-a-real-key",
          CARTESIA_MONTHLY_CREDIT_CAP: "100000",
        },
      },
    }),
  ],
  test: { setupFiles: ["./tests/setup.ts"] },
}));
