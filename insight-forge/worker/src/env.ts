export interface Env {
  DB: D1Database;
  RESULTS: R2Bucket;

  /** Origin for approval links. Empty = the origin the request arrived on. */
  PWA_ORIGIN?: string;
  /** Cloudflare Access team domain and application audience tag. */
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  /** Hard monthly ceiling in USD. Only changeable by a deploy. */
  MONTHLY_HARD_CAP_USD?: string;
  /** Monthly ceiling on Meshy credits. Only changeable by a deploy. */
  MESHY_MONTHLY_CREDIT_CAP?: string;
  /** Monthly ceiling on Gemini image spending, in USD. Only changeable by a deploy. */
  GEMINI_MONTHLY_CAP_USD?: string;
  /** Monthly ceiling on Cartesia voice credits. Only changeable by a deploy. */
  CARTESIA_MONTHLY_CREDIT_CAP?: string;
  /** "development" enables the local owner bypass. Unset in production. */
  ENVIRONMENT?: string;

  /** Cloudflare Browser Run binding, for screenshots of generated scenes. */
  BROWSER?: import("./browser/screenshot").BrowserBinding;
  /** Cloudflare Email Service binding; absent in tests and when not configured. */
  EMAIL?: { send(message: { to: string; from: string; subject: string; text: string }): Promise<unknown> };
  /** Where owner notifications go, and the sender on the onboarded domain. */
  NOTIFY_EMAIL_TO?: string;
  NOTIFY_EMAIL_FROM?: string;

  // Secrets (wrangler secret put). Never logged, never returned.
  ANTHROPIC_API_KEY?: string;
  GITHUB_TOKEN?: string;
  MCP_AUTH_TOKEN?: string;
  JOB_TOKEN_SIGNING_KEY?: string;
  GITHUB_CALLBACK_SECRET?: string;
  MESHY_API_KEY?: string;
  GEMINI_API_KEY?: string;
  CARTESIA_API_KEY?: string;
  /** Optional: PageSpeed Insights works without a key at a low shared quota. */
  PAGESPEED_API_KEY?: string;

  // Optional endpoint overrides.
  ANTHROPIC_BASE_URL?: string;
  GITHUB_API_URL?: string;
  MESHY_BASE_URL?: string;
  GEMINI_BASE_URL?: string;
  CARTESIA_BASE_URL?: string;
  PAGESPEED_BASE_URL?: string;
}
