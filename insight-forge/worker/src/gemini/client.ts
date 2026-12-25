import { ForgeError } from "../core/errors";
import { ServiceLedger } from "../meter/ledger";
import type { JobGemini } from "./port";

/** The only module that talks to the Gemini API (CLAUDE.md rule 2). STUB: the image.generate builder fills this in. */

export interface GeminiDeps {
  db: D1Database;
  apiKey: string | undefined;
  /** Deploy-time monthly ceiling in micro-USD. Missing or unusable = 0: fail closed. */
  monthlyCapMicro: number;
  fetch: typeof fetch;
  now: () => number;
  baseURL?: string;
}

export class GeminiGateway {
  readonly ledger: ServiceLedger;
  constructor(private readonly deps: GeminiDeps) {
    this.ledger = new ServiceLedger(deps.db, "gemini", deps.monthlyCapMicro, deps.now, (m) => `$${(m / 1_000_000).toFixed(2)}`);
  }

  forJob(jobId: string, jobCapMicro: number): JobGemini {
    void jobId;
    void jobCapMicro;
    return {
      generateImage: async () => {
        throw new ForgeError("not_configured", "Gemini is not implemented yet", 503);
      },
      spent: () => this.ledger.jobSpent(jobId),
    };
  }
}
