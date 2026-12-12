import { ForgeError } from "./errors";
import { ceilMicro } from "./money";

export interface ModelPrice {
  api_id: string;
  input_per_mtok: number | null;
  output_per_mtok: number | null;
  cache_write_per_mtok: number | null;
  cache_read_per_mtok: number | null;
  /** Requests whose prompt could exceed this are refused (tiered pricing above it). */
  max_prompt_tokens?: number;
  /** Price multiplier for a request whose prompt did exceed max_prompt_tokens. */
  long_prompt_multiplier?: number;
  /** The web search tool version used with this model. */
  web_search_tool?: string;
}

/** Shape of config/pricing.json. Null means "the owner has not filled this in yet". */
export interface Pricing {
  updated_at: string;
  currency: string;
  batch_discount_multiplier: number | null;
  /** USD per 1,000 web searches. Not discounted by the Batch API. */
  web_search_per_1k_usd?: number | null;
  models: Record<string, ModelPrice>;
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_write_tokens: number;
  cache_read_tokens: number;
  web_searches?: number;
}

/**
 * Input tokens allowed for per web search when reserving a request's worst
 * case. Search results are billed as input tokens and their size is not known
 * in advance, so this is an estimate, not a bound: see the README.
 */
export const SEARCH_TOKEN_ALLOWANCE = 25_000;

interface Rates {
  key: string;
  apiId: string;
  /** micro-USD per million tokens, integers. */
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  maxPromptTokens: number | null;
  longPromptMultiplier: number;
  webSearchTool: string | null;
}

const pricingMissing = (what: string) =>
  new ForgeError("pricing_missing", `pricing is not filled in for ${what}; the owner must update config/pricing.json`, 409);

const isPrice = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
const isCount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** Accepts a short key ("haiku") or an API model id. Unknown or unpriced models throw. */
export function resolveModel(pricing: Pricing, model: string): Rates {
  const entry =
    Object.entries(pricing.models).find(([key]) => key === model) ??
    Object.entries(pricing.models).find(([, p]) => p.api_id === model);
  if (!entry) throw new ForgeError("unknown_model", `model "${model}" is not in the pricing table`, 400);
  const [key, p] = entry;
  if (!isPrice(p.input_per_mtok) || !isPrice(p.output_per_mtok) || !isPrice(p.cache_write_per_mtok) || !isPrice(p.cache_read_per_mtok)) {
    throw pricingMissing(`model "${key}"`);
  }
  const toMicro = (usd: number) => Math.round(usd * 1_000_000);
  return {
    key,
    apiId: p.api_id,
    input: toMicro(p.input_per_mtok),
    output: toMicro(p.output_per_mtok),
    cacheWrite: toMicro(p.cache_write_per_mtok),
    cacheRead: toMicro(p.cache_read_per_mtok),
    maxPromptTokens: typeof p.max_prompt_tokens === "number" && p.max_prompt_tokens > 0 ? p.max_prompt_tokens : null,
    longPromptMultiplier: typeof p.long_prompt_multiplier === "number" && p.long_prompt_multiplier >= 1 ? p.long_prompt_multiplier : 1,
    webSearchTool: typeof p.web_search_tool === "string" && p.web_search_tool !== "" ? p.web_search_tool : null,
  };
}

function batchMultiplier(pricing: Pricing, batch: boolean): number {
  if (!batch) return 1;
  const m = pricing.batch_discount_multiplier;
  if (typeof m !== "number" || !Number.isFinite(m) || m <= 0 || m > 1) throw pricingMissing("the batch discount");
  return m;
}

/** Slack on top of the byte count for message framing and tool-use preamble tokens. */
const INPUT_TOKEN_MARGIN = 1_000;

/**
 * Upper bound on a request's input tokens: a token is at least one byte of the
 * serialised request. `body` must be the request exactly as it will be sent,
 * with the API model id, so estimates and reservations agree.
 */
export function inputTokenBound(body: unknown): number {
  let images = 0;
  // An image costs about width x height / 750 tokens, far fewer than its
  // base64 bytes: count each one as a fixed allowance instead of its bytes.
  const text = JSON.stringify(body, (key, value: unknown) => {
    if (value && typeof value === "object" && (value as { type?: unknown }).type === "image") {
      images++;
      return { type: "image" };
    }
    return value;
  });
  return new TextEncoder().encode(text).byteLength + INPUT_TOKEN_MARGIN + images * IMAGE_TOKEN_ALLOWANCE;
}

/**
 * Tokens allowed per image. Forge only sends its own screenshots, at most
 * 1280 x 800 (about 1,400 tokens by the published formula); the rest is margin.
 */
export const IMAGE_TOKEN_ALLOWANCE = 3_000;

/** Price of one web search in micro-USD. Throws when the owner has not filled it in. */
export function searchPriceMicro(pricing: Pricing): number {
  const p = pricing.web_search_per_1k_usd;
  if (!isPrice(p)) throw pricingMissing("web search");
  return Math.round((p * 1_000_000) / 1000);
}

/** Cost of one request from its actual usage, in micro-USD, rounded up. */
export function costMicro(pricing: Pricing, model: string, usage: Usage, batch = false): number {
  const r = resolveModel(pricing, model);
  for (const v of Object.values(usage)) if (v !== undefined && !isCount(v)) throw new ForgeError("invalid", "token counts must be non-negative integers");
  const prompt = usage.input_tokens + usage.cache_write_tokens + usage.cache_read_tokens;
  // A model priced by prompt length bills every token at the higher tier above it.
  const tier = r.maxPromptTokens !== null && prompt > r.maxPromptTokens ? r.longPromptMultiplier : 1;
  const numerator =
    (usage.input_tokens * r.input +
      usage.output_tokens * r.output +
      usage.cache_write_tokens * r.cacheWrite +
      usage.cache_read_tokens * r.cacheRead) * tier;
  const searches = usage.web_searches ?? 0;
  return ceilMicro((numerator * batchMultiplier(pricing, batch)) / 1_000_000) + (searches > 0 ? searches * searchPriceMicro(pricing) : 0);
}

/**
 * The most a request can cost: every input token billed at the dearest input
 * rate (plain or cache write) and the full max_tokens generated.
 */
export function maxRequestCostMicro(pricing: Pricing, model: string, inputTokenBound: number, maxTokens: number, batch = false): number {
  const r = resolveModel(pricing, model);
  if (!isCount(inputTokenBound) || !isCount(maxTokens)) throw new ForgeError("invalid", "token bounds must be non-negative integers");
  const numerator = inputTokenBound * Math.max(r.input, r.cacheWrite, r.cacheRead) + maxTokens * r.output;
  return ceilMicro((numerator * batchMultiplier(pricing, batch)) / 1_000_000);
}

export interface PlannedCall {
  model: string;
  requests: number;
  /** Per request. `cached_input_tokens` is the shared prefix expected to be read from cache. */
  input_tokens: number;
  cached_input_tokens?: number;
  min_output_tokens: number;
  max_output_tokens: number;
  batch?: boolean;
}

/**
 * Price range for a planned set of calls. Minimum assumes the cache works after
 * the first request and outputs are short; maximum assumes no cache hits at all
 * and every output runs to its limit.
 */
export function estimateRange(pricing: Pricing, calls: PlannedCall[]): { min_micro: number; max_micro: number; requests: number; input_tokens: number; output_tokens: number; models: string[] } {
  let min = 0;
  let max = 0;
  let requests = 0;
  let input = 0;
  let output = 0;
  const models = new Set<string>();
  for (const c of calls) {
    const r = resolveModel(pricing, c.model);
    const mult = batchMultiplier(pricing, c.batch === true);
    const cached = Math.min(c.cached_input_tokens ?? 0, c.input_tokens);
    const fresh = c.input_tokens - cached;
    models.add(r.key);
    requests += c.requests;
    input += c.requests * c.input_tokens;
    output += c.requests * c.max_output_tokens;
    if (c.requests === 0) continue;
    const best =
      cached * r.cacheWrite + (c.requests - 1) * cached * r.cacheRead + c.requests * fresh * r.input + c.requests * c.min_output_tokens * r.output;
    const worst = c.requests * (c.input_tokens * Math.max(r.input, r.cacheWrite) + c.max_output_tokens * r.output);
    min += ceilMicro((Math.min(best, worst) * mult) / 1_000_000);
    max += ceilMicro((worst * mult) / 1_000_000);
  }
  return { min_micro: min, max_micro: max, requests, input_tokens: input, output_tokens: output, models: [...models] };
}

/** Days since the table was last updated, or null when the date is missing. */
export function pricingAgeDays(pricing: Pricing, now: number): number | null {
  const t = Date.parse(pricing.updated_at);
  return Number.isNaN(t) ? null : Math.floor((now - t) / 86_400_000);
}
