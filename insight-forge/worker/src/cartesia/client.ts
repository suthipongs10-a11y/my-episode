import { ForgeError } from "../core/errors";
import { ServiceCapError, ServiceLedger } from "../meter/ledger";
import type { CartesiaModel, JobCartesia, SpeechRequest, SpeechResult } from "./port";

/**
 * The only module that talks to the Cartesia API (CLAUDE.md rule 2).
 *
 * Text-to-speech is one synchronous POST /tts/bytes per line, answered with
 * raw audio. Cartesia returns no usage figure, and reading the balance needs
 * an admin key Forge does not hold, so the service ledger is the only count:
 * before each call the line's credits (1 per character on Sonic 3.x, counted
 * as Unicode code points, plus 1 per <break/> tag) are reserved against the
 * job's ceiling and the monthly ceiling in one statement. A 200 settles the
 * row to that amount, even when its body is empty or cut off, and so does a
 * connection that failed after the request may have been sent; an error
 * status or a timeout before any header releases it.
 */

export const CARTESIA_VERSION = "2026-08-14";
const DEFAULT_BASE = "https://api.cartesia.ai";
/** Most pages of 100 voices read for one language. */
const MAX_VOICE_PAGES = 10;
const TTS_TIMEOUT_MS = 90_000;

/** Languages each model accepts (live GET /models, 25 Dec 2026). */
const SONIC_3_LANGS = [
  "ar", "bg", "bn", "cs", "da", "de", "el", "en", "es", "fi", "fr", "gu", "he", "hi", "hr", "hu", "id", "it", "ja", "ka", "kn",
  "ko", "ml", "mr", "ms", "nl", "no", "pa", "pl", "pt", "ro", "ru", "sk", "sv", "ta", "te", "th", "tl", "tr", "uk", "vi", "zh",
];
export const CARTESIA_MODELS: Record<CartesiaModel, readonly string[]> = {
  "sonic-3.6": [...SONIC_3_LANGS, "or", "ur"].sort(),
  "sonic-3.5": SONIC_3_LANGS,
  "sonic-3": SONIC_3_LANGS,
};

export const OUTPUT_FORMATS = {
  mp3: { container: "mp3", sample_rate: 44100, bit_rate: 128000 },
  wav: { container: "wav", encoding: "pcm_s16le", sample_rate: 44100 },
} as const;
export const MP3_BIT_RATE = OUTPUT_FORMATS.mp3.bit_rate;
export const AUDIO_MIME = { mp3: "audio/mpeg", wav: "audio/wav" } as const;

/** Credits one transcript costs on Sonic 3.x: Unicode code points, plus 1 per <break/> tag. */
export function creditsFor(transcript: string): number {
  return [...transcript].length + (transcript.match(/<break\b[^>]*\/>/gi)?.length ?? 0);
}

export interface CartesiaDeps {
  db: D1Database;
  apiKey: string | undefined;
  /** Deploy-time monthly ceiling in credits. Missing or unusable = 0: fail closed. */
  monthlyCapCredits: number;
  fetch: typeof fetch;
  now: () => number;
  baseURL?: string;
}

export interface CartesiaVoice {
  id: string;
  name: string;
  description: string;
  /** As Cartesia names it: masculine, feminine or gender_neutral. */
  gender: string;
  /** The voice's own language. */
  language: string;
  /** True when the voice has a native accent in the requested language. */
  native: boolean;
}

/** Cartesia refused because the account itself is out of credits: stops a job like a ceiling. */
export class CartesiaQuotaError extends ServiceCapError {}

interface RawVoice {
  id?: unknown;
  name?: unknown;
  tagline?: unknown;
  description?: unknown;
  gender?: unknown;
  language?: unknown;
  accents?: { locale?: unknown; is_native?: unknown }[];
}

const langOf = (locale: unknown) => (typeof locale === "string" ? locale.toLowerCase().split(/[-_]/)[0] ?? "" : "");
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

function toVoice(v: RawVoice, language: string): CartesiaVoice | null {
  if (typeof v.id !== "string" || !/^[0-9a-f-]{36}$/i.test(v.id) || typeof v.name !== "string") return null;
  const accents = Array.isArray(v.accents) ? v.accents : [];
  const native = accents.length > 0
    ? accents.some((a) => a?.is_native === true && langOf(a.locale) === language)
    : langOf(v.language) === language;
  const ownLanguage = langOf(v.language) || langOf(accents.find((a) => a?.is_native === true)?.locale) || "";
  const tagline = str(v.tagline, 80);
  const description = str(v.description, 300);
  return {
    id: v.id,
    name: v.name.slice(0, 80),
    description: tagline && description ? `${tagline}: ${description}` : tagline || description,
    gender: str(v.gender, 20),
    language: ownLanguage,
    native,
  };
}

async function errorOf(res: Response): Promise<{ code: string | null; message: string }> {
  const text = await res.text().catch(() => "");
  try {
    const data = JSON.parse(text) as { error_code?: unknown; title?: unknown; message?: unknown };
    const code = typeof data.error_code === "string" ? data.error_code : null;
    const message = [data.title, data.message].filter((s): s is string => typeof s === "string" && s !== "").join(": ");
    return { code, message: message || `HTTP ${res.status}` };
  } catch {
    return { code: null, message: text.slice(0, 200) || `HTTP ${res.status}` };
  }
}

export class CartesiaGateway {
  readonly ledger: ServiceLedger;
  constructor(private readonly deps: CartesiaDeps) {
    this.ledger = new ServiceLedger(deps.db, "cartesia", deps.monthlyCapCredits, deps.now, (c) => `${c} credits`);
  }

  private get base() {
    return (this.deps.baseURL ?? DEFAULT_BASE).replace(/\/$/, "");
  }

  private key(): string {
    if (!this.deps.apiKey) throw new ForgeError("not_configured", "CARTESIA_API_KEY is not set on the Worker", 503);
    return this.deps.apiKey;
  }

  private headers(key: string, json: boolean): Record<string, string> {
    return { authorization: `Bearer ${key}`, "cartesia-version": CARTESIA_VERSION, ...(json ? { "content-type": "application/json" } : {}) };
  }

  /** Voices that can speak a language, native speakers first. Free to read. */
  async voices(language: string): Promise<CartesiaVoice[]> {
    if (!/^[a-z]{2}$/.test(language)) throw new ForgeError("invalid", "language must be a two-letter code", 400);
    const key = this.key();
    const seen = new Map<string, CartesiaVoice>();
    let after: string | null = null;
    for (let page = 0; page < MAX_VOICE_PAGES; page++) {
      const q = new URLSearchParams({ language, limit: "100" });
      if (after) q.set("starting_after", after);
      const res = await this.deps.fetch(`${this.base}/voices?${q}`, { headers: this.headers(key, false) });
      if (!res.ok) {
        const err = await errorOf(res);
        throw new ForgeError("upstream", `Cartesia voices: ${err.message}`.slice(0, 300), 502);
      }
      const data = (await res.json()) as { data?: RawVoice[]; has_more?: unknown; next_page?: unknown };
      for (const raw of Array.isArray(data.data) ? data.data : []) {
        const v = toVoice(raw, language);
        if (v && !seen.has(v.id)) seen.set(v.id, v);
      }
      const next = typeof data.next_page === "string" && data.next_page !== "" ? data.next_page : null;
      if (data.has_more !== true || !next || next === after) break;
      after = next;
    }
    return [...seen.values()].sort((a, b) => Number(b.native) - Number(a.native) || a.name.localeCompare(b.name));
  }

  forJob(jobId: string, jobCapCredits: number): JobCartesia {
    return {
      speak: (req) => this.speak(jobId, jobCapCredits, req),
      spent: () => this.ledger.jobSpent(jobId),
    };
  }

  private async speak(jobId: string, jobCap: number, req: SpeechRequest): Promise<SpeechResult> {
    const key = this.key(); // before reserving anything
    const credits = creditsFor(req.transcript);
    const generation: Record<string, number> = {};
    if (req.speed !== undefined) generation.speed = req.speed;
    if (req.volume !== undefined) generation.volume = req.volume;
    const body = {
      model_id: req.model,
      transcript: req.transcript,
      voice: { mode: "id", id: req.voice_id },
      language: req.language,
      output_format: OUTPUT_FORMATS[req.format],
      ...(Object.keys(generation).length > 0 ? { generation_config: generation } : {}),
    };
    const hold = await this.ledger.reserve(jobId, jobCap, "tts", credits);

    let res: Response;
    try {
      res = await this.deps.fetch(`${this.base}/tts/bytes`, {
        method: "POST",
        headers: this.headers(key, true),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TTS_TIMEOUT_MS),
      });
    } catch (e) {
      if (e instanceof Error && e.name === "TimeoutError") {
        // No headers in 90 s. /tts/bytes streams from its first chunk, so a
        // line that was being generated would have answered long before.
        await this.ledger.release(hold);
        return { ok: false, retry: true, reason: "Cartesia did not answer in time" };
      }
      // The request may have reached Cartesia and been billed: count it, as
      // the Gemini module does, so neither ceiling can be crossed unseen.
      await this.ledger.settle(hold, credits);
      return { ok: false, retry: false, charged: credits, reason: "the connection to Cartesia failed after the request was sent; counted as charged" };
    }

    if (res.ok) {
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await res.arrayBuffer());
      } catch {
        // The line was generated and billed; only the download broke.
        await this.ledger.settle(hold, credits);
        return { ok: false, retry: false, charged: credits, reason: "the audio download was cut off after Cartesia charged for the line" };
      }
      await this.ledger.settle(hold, credits);
      if (bytes.byteLength === 0) return { ok: false, retry: false, charged: credits, reason: "Cartesia charged for the line but returned empty audio" };
      const mime = (res.headers.get("content-type") ?? "").split(";")[0]!.trim();
      return { ok: true, bytes, mime: mime.startsWith("audio/") ? mime : AUDIO_MIME[req.format], credits };
    }

    await this.ledger.release(hold);
    const err = await errorOf(res);
    const label = `Cartesia ${res.status}${err.code ? ` ${err.code}` : ""}: ${err.message}`.slice(0, 300);
    if (res.status === 401 || res.status === 403) {
      throw new ForgeError("upstream", `Cartesia rejected the API key (${label}); check the Cartesia key set on the Worker`, 502);
    }
    const otherClientError = res.status >= 400 && res.status < 500 && ![400, 404, 408, 422, 429].includes(res.status);
    if (res.status === 402 || err.code === "quota_exceeded" || (otherClientError && /\bcredits?\b|\bquota\b/i.test(err.message))) {
      throw new CartesiaQuotaError(`the Cartesia account is out of credits (${label})`);
    }
    if (res.status === 429 || res.status === 408 || res.status >= 500) return { ok: false, retry: true, reason: label };
    return { ok: false, retry: false, reason: label };
  }
}
