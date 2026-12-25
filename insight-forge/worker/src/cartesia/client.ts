import { ForgeError } from "../core/errors";
import { ServiceLedger } from "../meter/ledger";
import type { JobCartesia } from "./port";

/** The only module that talks to the Cartesia API (CLAUDE.md rule 2). STUB: the voice.lines builder fills this in. */

export interface CartesiaDeps {
  db: D1Database;
  apiKey: string | undefined;
  /** Deploy-time monthly ceiling in credits. Missing or unusable = 0: fail closed. */
  monthlyCapCredits: number;
  fetch: typeof fetch;
  now: () => number;
  baseURL?: string;
}

export interface CartesiaVoice {
  id: string;
  name: string;
  description: string;
  gender: string;
  language: string;
  native: boolean;
}

export class CartesiaGateway {
  readonly ledger: ServiceLedger;
  constructor(private readonly deps: CartesiaDeps) {
    this.ledger = new ServiceLedger(deps.db, "cartesia", deps.monthlyCapCredits, deps.now, (c) => `${c} credits`);
  }

  /** Voices for a language. Free to read. */
  async voices(language: string): Promise<CartesiaVoice[]> {
    void language;
    throw new ForgeError("not_configured", "Cartesia is not implemented yet", 503);
  }

  forJob(jobId: string, jobCapCredits: number): JobCartesia {
    void jobCapCredits;
    return {
      speak: async () => {
        throw new ForgeError("not_configured", "Cartesia is not implemented yet", 503);
      },
      spent: () => this.ledger.jobSpent(jobId),
    };
  }
}
