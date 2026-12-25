import type { ReferenceLabel, ThinkingLevel } from "./pricing";

/**
 * What a job sees of Gemini image generation: already pinned to the job and
 * its ceiling (the Gemini entry of its approved estimate, in micro-USD).
 * Every call reserves its worst-case price (pricing.ts callReserveMicro) in
 * the service ledger before it is sent, and is settled to the real price from
 * usageMetadata afterwards. A call Google refused with an HTTP error is
 * released; a call whose answer never arrived stays at its reservation,
 * because Google may have billed it.
 */

export interface GeminiReference {
  mime: "image/png" | "image/jpeg" | "image/webp";
  /** The picture, base64-encoded once by the caller and reused across calls. */
  base64: string;
  /** How the prompt describes this picture to the model. */
  label?: ReferenceLabel;
}

export interface GeminiImageRequest {
  model: string;
  prompt: string;
  /** Shared art direction, put in front of the prompt inside delimiters. */
  style?: string;
  references?: GeminiReference[];
  aspect_ratio: string;
  image_size: string;
  /** Transparent background (gemini-nano-banana-3 only). */
  transparent?: boolean;
  thinking?: ThinkingLevel;
}

export type GeminiImageResult =
  | { ok: true; image: { mime: string; bytes: Uint8Array }; cost_micro: number; reserved_micro?: number }
  | {
      ok: false;
      /**
       * refused: the model answered without a picture (safety and the like), billed per usage.
       * retry: rate limit, server error or no answer; worth trying again later.
       * failed: Google rejected the request; trying again will not help.
       * stop: no call can succeed until the owner acts (billing not enabled, a bad or
       *   blocked key, the API not enabled, an unsupported location).
       */
      outcome: "refused" | "retry" | "failed" | "stop";
      reason: string;
      cost_micro: number;
      reserved_micro?: number;
    };

/**
 * reserved_micro is what the call reserved before it was sent. cost_micro above
 * it means Google billed more than the worst case priced in: the job should slow
 * down (pricing.ts THINKING_ALLOWANCE is the usual cause).
 */
export interface JobGemini {
  /**
   * One generateContent call. Throws ServiceCapError (402, code budget_exceeded)
   * when a ceiling would be crossed, ForgeError kill_switch when the owner's
   * stop-all switch is on, and ForgeError not_configured when there is no key,
   * all before anything is sent or reserved.
   */
  generateImage(req: GeminiImageRequest): Promise<GeminiImageResult>;
  /** Micro-USD this job has spent on Gemini so far. */
  spent(): Promise<number>;
}
