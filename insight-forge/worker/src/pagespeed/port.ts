/**
 * Google PageSpeed Insights (Lighthouse lab data and Chrome UX field data)
 * for one public URL. Free; the module caps calls per job. CONTRACT OWNED BY
 * THE seo.audit BUILDER: extend as needed, keep forJob().
 */
export type PageSpeedResult =
  | { ok: true; strategy: "mobile" | "desktop"; data: Record<string, unknown> }
  | { ok: false; reason: string };

export interface JobPageSpeed {
  run(url: string, strategy: "mobile" | "desktop"): Promise<PageSpeedResult>;
}
