/**
 * What a job sees of Cartesia text-to-speech: already pinned to the job and
 * its ceiling (the Cartesia entry of its approved estimate, in credits).
 * Every call reserves its credits in the service ledger before it is sent.
 *
 * CONTRACT OWNED BY THE voice.lines BUILDER: extend as needed, keep the
 * forJob() entry point that context.ts calls.
 */

export interface SpeechRequest {
  voice_id: string;
  transcript: string;
  language: string;
  speed?: number;
  volume?: number;
  format: "mp3" | "wav";
}

export type SpeechResult =
  | { ok: true; bytes: Uint8Array; mime: string; credits: number }
  | { ok: false; reason: string; retry: boolean };

export interface JobCartesia {
  /** One /tts/bytes call. Throws ServiceCapError (402) when a ceiling would be crossed. */
  speak(req: SpeechRequest): Promise<SpeechResult>;
  /** Credits this job has spent on Cartesia so far. */
  spent(): Promise<number>;
}
