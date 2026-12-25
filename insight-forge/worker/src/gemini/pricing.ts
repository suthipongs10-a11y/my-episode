/**
 * Gemini image models Forge may call, their limits and their prices.
 *
 * Sources, checked 2026-12-25:
 * - https://aistudio.google.com/docs/pricing.md (prices per 1M tokens, tokens per output image)
 * - https://aistudio.google.com/docs/image-generation.md?generate-content=true (sizes, aspect ratios,
 *   reference limits, transparency, thinking levels)
 * - https://aistudio.google.com/docs/media-resolution.md (about 1120 tokens per input image)
 *
 * Where Google's pages disagree, the higher price is kept, so a reservation is
 * never below the real worst case (gemini-nano-banana-2.1 at 4K: 3780 tokens).
 */

export const PRICING_CHECKED = "2026-12-25";
export const PRICING_URL = "https://aistudio.google.com/docs/pricing.md";

export const ASPECT_RATIOS_ALL = ["1:1", "1:4", "4:1", "1:8", "8:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] as const;
const ASPECT_RATIOS_10 = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] as const;

export type ThinkingLevel = "MINIMAL" | "MEDIUM" | "HIGH";
export type ReferenceLabel = "character" | "object" | "style";

/** Thinking tokens reserved per call, by level. Thinking is billed even when hidden. */
export const THINKING_ALLOWANCE: Record<ThinkingLevel, number> = { MINIMAL: 2000, MEDIUM: 8000, HIGH: 24000 };
/** Input tokens reserved per call on top of the prompt and style, for the framing text. */
export const PROMPT_OVERHEAD_TOKENS = 1200;

export interface ImageModel {
  id: string;
  label: string;
  /** USD per 1M tokens. */
  input_per_mtok: number;
  /** Text and thinking output, USD per 1M tokens. */
  text_per_mtok: number;
  /** Image output, USD per 1M tokens. */
  image_per_mtok: number;
  /** Output image tokens by image_size. The keys are the sizes the model accepts. */
  image_tokens: Record<string, number>;
  default_size: string;
  /** False: imageSize is not sent (the model makes 1K only). */
  send_size: boolean;
  aspect_ratios: readonly string[];
  /** Tokens one reference picture costs as input. */
  input_image_tokens: number;
  /** Reference limits per call: in total, and by label. Unlabeled pictures count as objects. */
  max_references: number;
  max_characters: number;
  /** 0: the model has no style slots, and style pictures count as objects. */
  max_style: number;
  max_objects: number;
  /** imageConfig.background "TRANSPARENT". */
  transparency: boolean;
  /** Levels thinkingConfig.thinkingLevel accepts; empty = never sent. */
  thinking_levels: ThinkingLevel[];
  default_thinking: ThinkingLevel;
  /** Thinking tokens reserved when no level can be set. */
  thinking_reserve: ThinkingLevel;
  note: string;
}

export const IMAGE_MODELS: Record<string, ImageModel> = {
  "gemini-nano-banana-3": {
    id: "gemini-nano-banana-3",
    label: "Nano Banana 3",
    input_per_mtok: 1.5,
    text_per_mtok: 7.5,
    image_per_mtok: 30,
    image_tokens: { "1K": 1120, "2K": 1680, "4K": 3780, "8K": 11340 },
    default_size: "2K",
    send_size: true,
    aspect_ratios: ASPECT_RATIOS_ALL,
    input_image_tokens: 1120,
    max_references: 14,
    max_characters: 4,
    max_style: 0,
    max_objects: 10,
    transparency: true,
    thinking_levels: ["MINIMAL", "MEDIUM", "HIGH"],
    default_thinking: "MEDIUM",
    thinking_reserve: "MEDIUM",
    note: "Newest model and the default. Up to 8K, true transparent PNGs.",
  },
  "gemini-3-pro-image": {
    id: "gemini-3-pro-image",
    label: "Nano Banana Pro",
    input_per_mtok: 2,
    text_per_mtok: 12,
    image_per_mtok: 120,
    image_tokens: { "1K": 1120, "2K": 1120, "4K": 2000 },
    default_size: "2K",
    send_size: true,
    aspect_ratios: ASPECT_RATIOS_10,
    input_image_tokens: 560,
    max_references: 14,
    max_characters: 5,
    max_style: 3,
    max_objects: 6,
    transparency: false,
    // Google documents no thinking levels for this model: none is sent and the high allowance is reserved.
    thinking_levels: [],
    default_thinking: "HIGH",
    thinking_reserve: "HIGH",
    note: "Premium model for complex scenes, brand consistency and lettering. Has 3 dedicated style-reference slots.",
  },
  "gemini-nano-banana-2.1": {
    id: "gemini-nano-banana-2.1",
    label: "Nano Banana 2.1",
    input_per_mtok: 1.5,
    text_per_mtok: 7.5,
    image_per_mtok: 30,
    image_tokens: { "1K": 1120, "2K": 1680, "4K": 3780 },
    default_size: "2K",
    send_size: true,
    aspect_ratios: ASPECT_RATIOS_ALL,
    input_image_tokens: 1120,
    max_references: 14,
    max_characters: 4,
    max_style: 0,
    max_objects: 10,
    transparency: false,
    thinking_levels: ["MINIMAL", "MEDIUM", "HIGH"],
    default_thinking: "MEDIUM",
    thinking_reserve: "MEDIUM",
    note: "Previous model, same price as Nano Banana 3, up to 4K, no transparency.",
  },
  "gemini-3.1-flash-lite-image": {
    id: "gemini-3.1-flash-lite-image",
    label: "Nano Banana 2 Lite",
    input_per_mtok: 0.25,
    text_per_mtok: 1.5,
    image_per_mtok: 30,
    image_tokens: { "1K": 1120 },
    default_size: "1K",
    send_size: false,
    aspect_ratios: ASPECT_RATIOS_10,
    input_image_tokens: 1120,
    // Google: "not optimized for multiple reference inputs".
    max_references: 3,
    max_characters: 3,
    max_style: 0,
    max_objects: 3,
    transparency: false,
    thinking_levels: ["MINIMAL", "HIGH"],
    default_thinking: "MINIMAL",
    thinking_reserve: "MINIMAL",
    note: "Cheapest and fastest, 1K only, weak with several references. Good for drafts.",
  },
};

export const DEFAULT_MODEL = "gemini-nano-banana-3";
export const MODEL_IDS = Object.keys(IMAGE_MODELS);

/** Rates in 1/100 micro-USD per token (USD per 1M tokens x 100), so all arithmetic stays in integers. */
function centiRates(m: ImageModel) {
  return { input: Math.round(m.input_per_mtok * 100), text: Math.round(m.text_per_mtok * 100), image: Math.round(m.image_per_mtok * 100) };
}

/** Thinking tokens reserved for one call: the chosen level, or the model's reserve when no level can be set. */
export function thinkingTokens(m: ImageModel, level: ThinkingLevel | undefined): number {
  if (m.thinking_levels.length === 0) return THINKING_ALLOWANCE[m.thinking_reserve];
  return THINKING_ALLOWANCE[level ?? m.default_thinking];
}

export interface CallShape {
  model: string;
  promptChars: number;
  styleChars: number;
  references: number;
  imageSize: string;
  thinking?: ThinkingLevel;
}

/**
 * The worst-case price of one generateContent call, in whole micro-USD:
 * (prompt/2 + style/2 + 1200) input tokens and the reference pictures at the
 * input rate, the output image at the image rate, and the thinking allowance
 * at the text rate. The job's estimate is the sum of this over every call, so
 * the approved estimate is exactly the reservations' total.
 */
export function callReserveMicro(c: CallShape): number {
  const m = IMAGE_MODELS[c.model];
  if (!m) throw new Error(`unknown image model ${c.model}`);
  const imageTokens = m.image_tokens[c.imageSize];
  if (imageTokens === undefined) throw new Error(`${c.model} has no size ${c.imageSize}`);
  const r = centiRates(m);
  // Doubled so the halves of prompt and style characters stay integers; /200 undoes x2 and the 1/100 rates.
  const doubled =
    r.input * (c.promptChars + c.styleChars + 2 * PROMPT_OVERHEAD_TOKENS + 2 * c.references * m.input_image_tokens) +
    2 * r.image * imageTokens +
    2 * r.text * thinkingTokens(m, c.thinking);
  return Math.ceil(doubled / 200);
}

export interface Usage {
  prompt: number;
  image: number;
  /** Visible text output plus thinking tokens. */
  text: number;
}

/** What a call really cost, in whole micro-USD, from its usageMetadata. */
export function usageMicro(model: string, u: Usage): number {
  const m = IMAGE_MODELS[model];
  if (!m) throw new Error(`unknown image model ${model}`);
  const r = centiRates(m);
  return Math.ceil((u.prompt * r.input + u.image * r.image + u.text * r.text) / 100);
}

/** The price of one picture with a short prompt, no references and the default thinking: for price tables. */
export function typicalPictureMicro(model: string, imageSize: string): number {
  const m = IMAGE_MODELS[model]!;
  return callReserveMicro({ model, promptChars: 0, styleChars: 0, references: 0, imageSize, thinking: m.thinking_levels.length ? m.default_thinking : undefined });
}
