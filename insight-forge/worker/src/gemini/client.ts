import { ForgeError } from "../core/errors";
import { ServiceLedger } from "../meter/ledger";
import type { GeminiImageRequest, GeminiImageResult, GeminiReference, JobGemini } from "./port";
import { callReserveMicro, IMAGE_MODELS, usageMicro, type Usage } from "./pricing";

/**
 * The only module that talks to the Gemini API (CLAUDE.md rule 2).
 *
 * Synchronous generateContent, one picture per call. Each call reserves its
 * worst case in the service ledger against the job's ceiling and the monthly
 * ceiling first, then settles to the price usageMetadata reports.
 */

export interface GeminiDeps {
  db: D1Database;
  apiKey: string | undefined;
  /** Deploy-time monthly ceiling in micro-USD. Missing or unusable = 0: fail closed. */
  monthlyCapMicro: number;
  fetch: typeof fetch;
  now: () => number;
  baseURL?: string;
}

/** Google recommends a client timeout of 300 s or more: 4K and 8K at high thinking can take minutes. */
const CALL_TIMEOUT_MS = 300_000;
const RETRY_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

const LABEL_TEXT: Record<string, string> = {
  character: "character reference: keep this character's face, hair, outfit and body proportions",
  object: "object reference: keep this object's shape, materials and details",
  style: "style reference: match its rendering style, palette and line work, not its content",
};

/**
 * The text part of a request. Style and prompt are the order's data, so each
 * sits inside its own delimiters (CLAUDE.md rule 7). Google does not document
 * systemInstruction for image models, so the style goes in front of the prompt.
 */
export function composePrompt(req: Pick<GeminiImageRequest, "prompt" | "style" | "references">): string {
  const parts: string[] = [];
  if (req.style && req.style.trim() !== "") {
    parts.push(`Shared art direction for this picture, between the markers:\n<<<STYLE\n${req.style.trim()}\nSTYLE>>>`);
  }
  const refs = req.references ?? [];
  if (refs.length > 0) {
    parts.push(
      `Reference pictures follow this text, in this order:\n${refs.map((r, i) => `${i + 1}. ${r.label ? LABEL_TEXT[r.label] : "reference picture"}`).join("\n")}`,
    );
  }
  parts.push(`Picture to make, between the markers:\n<<<PICTURE\n${req.prompt.trim()}\nPICTURE>>>`);
  return parts.join("\n\n");
}

/** The worst-case price of a request, as callReserveMicro prices it. */
export function reserveFor(req: GeminiImageRequest): number {
  return callReserveMicro({
    model: req.model,
    promptChars: req.prompt.length,
    styleChars: req.style?.length ?? 0,
    references: req.references?.length ?? 0,
    imageSize: req.image_size,
    thinking: req.thinking,
  });
}

export function requestBody(req: GeminiImageRequest): Record<string, unknown> {
  const m = IMAGE_MODELS[req.model]!;
  const imageConfig: Record<string, unknown> = { aspectRatio: req.aspect_ratio };
  if (m.send_size) imageConfig.imageSize = req.image_size;
  if (req.transparent && m.transparency) imageConfig.background = "TRANSPARENT";
  const generationConfig: Record<string, unknown> = { responseModalities: ["IMAGE"], imageConfig };
  const level = req.thinking ?? m.default_thinking;
  if (m.thinking_levels.includes(level)) generationConfig.thinkingConfig = { thinkingLevel: level };
  return {
    contents: [{
      role: "user",
      parts: [
        { text: composePrompt(req) },
        ...(req.references ?? []).map((r: GeminiReference) => ({ inline_data: { mime_type: r.mime, data: r.base64 } })),
      ],
    }],
    generationConfig,
  };
}

interface Part {
  text?: string;
  thought?: boolean;
  inlineData?: { mimeType?: string; data?: string };
  inline_data?: { mime_type?: string; data?: string };
}

interface GenerateResponse {
  candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    candidatesTokensDetails?: { modality?: string; tokenCount?: number }[];
  };
}

/** Token counts from usageMetadata, or null when it is missing. Candidate tokens of unknown modality count as image tokens, the dearer rate. */
export function readUsage(data: GenerateResponse): Usage | null {
  const u = data.usageMetadata;
  if (!u || typeof u !== "object") return null;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.ceil(v) : 0);
  const candidates = n(u.candidatesTokenCount);
  const details = Array.isArray(u.candidatesTokensDetails) ? u.candidatesTokensDetails : null;
  let image = candidates;
  let text = 0;
  if (details) {
    const textTokens = details.filter((d) => d.modality === "TEXT").reduce((s, d) => s + n(d.tokenCount), 0);
    const detailed = details.reduce((s, d) => s + n(d.tokenCount), 0);
    text = textTokens;
    image = Math.max(detailed, candidates) - textTokens;
  }
  return { prompt: n(u.promptTokenCount), image, text: text + n(u.thoughtsTokenCount) };
}

/** The final picture: the last inline image that is not an interim thought. */
function pickImage(data: GenerateResponse): { mime: string; base64: string } | null {
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]!;
    if (p.thought) continue;
    const inline = p.inlineData ?? (p.inline_data ? { mimeType: p.inline_data.mime_type, data: p.inline_data.data } : undefined);
    if (inline?.data) return { mime: inline.mimeType ?? "application/octet-stream", base64: inline.data };
  }
  return null;
}

function refusalReason(data: GenerateResponse): string {
  const block = data.promptFeedback?.blockReason;
  if (block) return `prompt blocked by Gemini (${block})`;
  const c = data.candidates?.[0];
  const finish = c?.finishReason;
  const text = (c?.content?.parts ?? []).filter((p) => !p.thought && p.text).map((p) => p.text).join(" ").trim();
  if (!c) return "Gemini returned no picture";
  return `no picture returned${finish ? ` (${finish})` : ""}${text ? `: ${text}` : ""}`.slice(0, 300);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** A 429 that only billing fixes: the project is on the free tier, whose image quota is 0. */
export function isFreeTierZero(status: number, body: string): boolean {
  return status === 429 && /free_?tier/i.test(body) && /limit:\s*0\b/.test(body);
}

export class GeminiGateway {
  readonly ledger: ServiceLedger;
  constructor(private readonly deps: GeminiDeps) {
    this.ledger = new ServiceLedger(deps.db, "gemini", deps.monthlyCapMicro, deps.now, (m) => `$${(m / 1_000_000).toFixed(2)}`);
  }

  private get base() {
    return (this.deps.baseURL ?? "https://generativelanguage.googleapis.com").replace(/\/$/, "");
  }

  async generateImage(jobId: string, jobCapMicro: number, req: GeminiImageRequest): Promise<GeminiImageResult> {
    if (!this.deps.apiKey) throw new ForgeError("not_configured", "the Gemini API key is not set on the Worker", 503);
    if (!IMAGE_MODELS[req.model]) throw new ForgeError("invalid", `unknown Gemini image model ${req.model}`, 400);
    const reserve = reserveFor(req);
    const hold = await this.ledger.reserve(jobId, jobCapMicro, req.model, reserve);

    let res: Response;
    try {
      res = await this.deps.fetch(`${this.base}/v1beta/models/${encodeURIComponent(req.model)}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": this.deps.apiKey, "content-type": "application/json" },
        body: JSON.stringify(requestBody(req)),
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
    } catch (e) {
      // No answer: Google may still have made and billed the picture, so the reservation stands.
      await this.ledger.settle(hold, reserve);
      const what = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError") ? "timed out" : "network error";
      return { ok: false, outcome: "retry", reason: `Gemini ${what}`, cost_micro: reserve };
    }

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      // Google bills only answers it produced: an HTTP error costs nothing.
      await this.ledger.release(hold);
      let message = "";
      try {
        message = (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? "";
      } catch {
        // not JSON
      }
      const reason = `Gemini HTTP ${res.status}${message ? `: ${message}` : ""}`.slice(0, 300);
      if (isFreeTierZero(res.status, body)) {
        return {
          ok: false,
          outcome: "stop",
          reason: "Gemini refused: the API key's Google project is on the free tier, which allows 0 image requests. Enable billing on the Gemini project (Tier 1) and order again.",
          cost_micro: 0,
        };
      }
      return { ok: false, outcome: RETRY_STATUSES.has(res.status) ? "retry" : "failed", reason, cost_micro: 0 };
    }

    let data: GenerateResponse;
    try {
      data = (await res.json()) as GenerateResponse;
    } catch {
      await this.ledger.settle(hold, reserve);
      return { ok: false, outcome: "retry", reason: "Gemini sent an unreadable answer", cost_micro: reserve };
    }
    const usage = readUsage(data);
    const cost = usage ? usageMicro(req.model, usage) : reserve;
    await this.ledger.settle(hold, cost);

    const picked = pickImage(data);
    if (!picked) return { ok: false, outcome: "refused", reason: refusalReason(data), cost_micro: cost };
    let bytes: Uint8Array;
    try {
      bytes = fromBase64(picked.base64);
    } catch {
      return { ok: false, outcome: "retry", reason: "Gemini sent a picture that is not valid base64", cost_micro: cost };
    }
    return { ok: true, image: { mime: picked.mime, bytes }, cost_micro: cost };
  }

  forJob(jobId: string, jobCapMicro: number): JobGemini {
    return {
      generateImage: (req) => this.generateImage(jobId, jobCapMicro, req),
      spent: () => this.ledger.jobSpent(jobId),
    };
  }
}
