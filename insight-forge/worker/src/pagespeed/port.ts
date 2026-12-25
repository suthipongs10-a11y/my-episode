/**
 * Google PageSpeed Insights (Lighthouse lab data and Chrome UX field data)
 * for one public URL. Free; the module caps calls per job. CONTRACT OWNED BY
 * THE seo.audit BUILDER: extend as needed, keep forJob().
 */
export type PageSpeedStrategy = "mobile" | "desktop";

export interface PageSpeedMetric {
  /** Display text such as "2.4 s". */
  display: string;
  /** Raw value: milliseconds, or unitless for CLS. */
  value: number | null;
}

export interface FieldMetric {
  /** 75th percentile, in the metric's own unit. */
  percentile: number | null;
  category: string | null;
}

export interface PageSpeedIssue {
  id: string;
  title: string;
  display: string;
  savings_ms: number | null;
  savings_bytes: number | null;
  /** 0 to 1. */
  score: number | null;
}

/** The only parts of the API response the audit keeps. */
export interface PageSpeedData {
  final_url: string;
  /** Category scores 0 to 100, by category id (performance, seo, accessibility, best-practices). */
  scores: Record<string, number | null>;
  lab: Record<string, PageSpeedMetric>;
  field: { overall: string | null; metrics: Record<string, FieldMetric> } | null;
  origin_field: { overall: string | null; metrics: Record<string, FieldMetric> } | null;
  issues: PageSpeedIssue[];
}

export type PageSpeedResult =
  | { ok: true; strategy: PageSpeedStrategy; data: PageSpeedData }
  | { ok: false; reason: string };

export interface PageSpeedRunOptions {
  /**
   * Calls this job already made, as the job recorded them durably before each
   * call. A gateway lives only as long as one Worker invocation, so its own
   * count starts at zero in every invocation; the cap is checked against the
   * larger of the two.
   */
  priorCalls?: number;
}

export interface JobPageSpeed {
  run(url: string, strategy: PageSpeedStrategy, opts?: PageSpeedRunOptions): Promise<PageSpeedResult>;
}
