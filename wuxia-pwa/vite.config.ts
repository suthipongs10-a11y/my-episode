import { execSync } from "node:child_process";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Short commit id baked into the build so the owner can see which version a
// phone has loaded. Cloudflare Pages first, then git, then "dev".
function buildId(): string {
  const fromCi = process.env.CF_PAGES_COMMIT_SHA;
  if (fromCi) return fromCi.slice(0, 7);
  try {
    const out = execSync("git rev-parse --short HEAD", {
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
    if (out) return out;
  } catch {
    // not a git checkout
  }
  return "dev";
}

export default defineConfig({
  plugins: [react()],
  define: {
    __BUILD_ID__: JSON.stringify(buildId()),
  },
  server: { host: true },
  preview: { host: true },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
