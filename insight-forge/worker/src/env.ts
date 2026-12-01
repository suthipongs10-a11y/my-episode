export interface Env {
  DB: D1Database;
  RESULTS: R2Bucket;

  /** Public origin of the PWA, used for approval links. */
  PWA_ORIGIN: string;
  /** Cloudflare Access team domain and application audience tag. */
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  /** "development" enables the local owner bypass. Unset in production. */
  ENVIRONMENT?: string;

  // Secrets (wrangler secret put). Never logged, never returned.
  ANTHROPIC_API_KEY?: string;
  GITHUB_TOKEN?: string;
  MCP_AUTH_TOKEN?: string;
  JOB_TOKEN_SIGNING_KEY?: string;
  GITHUB_CALLBACK_SECRET?: string;

  // Optional endpoint overrides.
  ANTHROPIC_BASE_URL?: string;
  GITHUB_API_URL?: string;
}
