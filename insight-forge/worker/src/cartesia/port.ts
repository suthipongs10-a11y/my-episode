/**
 * What a job sees of Cartesia text-to-speech: already pinned to the job and
 * its ceiling (the Cartesia entry of its approved estimate, in credits).
 * Every call reserves its credits in the service ledger before it is sent.
 *
 * Owned by the voice.lines job type; context.ts reaches it through forJob().
 */

export type CartesiaModel = "sonic-3.6" | "sonic-3.5" | "sonic-3";

export interface SpeechRequest {
  model: CartesiaModel;
  voice_id: string;
  transcript: string;
  /** Two-letter language code, e.g. "th". */
  language: string;
  /** 0.6 to 1.5; left out = the voice's own pace. */
  speed?: number;
  /** 0.5 to 2.0; left out = 1. */
  volume?: number;
  format: "mp3" | "wav";
}

export type SpeechResult =
  /** 200: the audio, and the credits it was settled at. */
  | { ok: true; bytes: Uint8Array; mime: string; credits: number }
  /**
   * The call was refused or failed. `retry` = worth trying again on a later
   * round. `charged` is set when the line was billed (and settled in the
   * ledger) without usable audio: never retried, because the job's ceiling
   * covers each line exactly once and a second call would be refused anyway.
   */
  | { ok: false; reason: string; retry: boolean; charged?: number };

export interface JobCartesia {
  /**
   * One /tts/bytes call. Throws ForgeError "not_configured" (no key, before
   * reserving), ServiceCapError (a ceiling would be crossed, or Cartesia
   * reports the account is out of credits), "kill_switch", or "upstream"
   * when Cartesia rejects the key itself.
   */
  speak(req: SpeechRequest): Promise<SpeechResult>;
  /** Credits this job has spent on Cartesia so far. */
  spent(): Promise<number>;
}
