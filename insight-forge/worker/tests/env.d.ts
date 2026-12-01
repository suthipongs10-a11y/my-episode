import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import type { Env as ForgeEnv } from "../src/env";

declare global {
  namespace Cloudflare {
    interface Env extends ForgeEnv {
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
