/**
 * What a job sees of Gemini image generation: already pinned to the job and
 * its ceiling (the Gemini entry of its approved estimate, in micro-USD).
 * Every call reserves its worst-case price in the service ledger before it is
 * sent and is settled to the real price from usageMetadata afterwards.
 *
 * CONTRACT OWNED BY THE image.generate BUILDER: extend as needed, keep the
 * forJob() entry point that context.ts calls.
 */

export interface GeminiReference {
  mime: "image/png" | "image/jpeg" | "image/webp";
  data: Uint8Array;
}

export interface GeminiImageRequest {
  model: string;
  prompt: string;
  /** Shared art direction, sent as the system instruction. */
  style?: string;
  references?: GeminiReference[];
  aspect_ratio?: string;
  image_size?: string;
  transparent?: boolean;
}

export type GeminiImageResult =
  | { ok: true; images: { mime: string; bytes: Uint8Array }[]; text?: string; cost_micro: number }
  | { ok: false; reason: string; retry: boolean; cost_micro: number };

export interface JobGemini {
  /** One generateContent call. Throws ServiceCapError (402) when a ceiling would be crossed. */
  generateImage(req: GeminiImageRequest): Promise<GeminiImageResult>;
  /** Micro-USD this job has spent on Gemini so far. */
  spent(): Promise<number>;
}
