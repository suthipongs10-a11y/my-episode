import type { JobPageSpeed } from "./port";

/** The only module that calls the PageSpeed Insights API (CLAUDE.md rule 2). STUB: the seo.audit builder fills this in. */
export interface PageSpeedDeps {
  apiKey: string | undefined;
  fetch: typeof fetch;
  baseURL?: string;
}

export class PageSpeedGateway {
  constructor(private readonly deps: PageSpeedDeps) {}

  forJob(jobId: string): JobPageSpeed {
    void jobId;
    void this.deps;
    return { run: async () => ({ ok: false, reason: "not implemented yet" }) };
  }
}
