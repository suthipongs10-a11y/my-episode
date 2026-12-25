import { AUDIO_MIME, CARTESIA_MODELS, creditsFor, MP3_BIT_RATE, OUTPUT_FORMATS } from "../../cartesia/client";
import type { CartesiaModel } from "../../cartesia/port";
import { ForgeError } from "../../core/errors";
import type { JobRow } from "../../core/jobs";
import { MAX_BINARY_BYTES } from "../../github/client";
import {
  outputsKey, type FieldError, type FileWrite, type JobContext, type JobOrder, type JobOutputs, type JobResult, type JobStep, type JobType, type MediaFile,
} from "../../core/registry";
import { mp3Seconds, mp3SecondsFromSize, wavSeconds, wavSecondsFromSize } from "./audio";

/**
 * Voices many dialogue lines through Cartesia text-to-speech, one audio file
 * per line, each speaker with its own voice. A line is one synchronous call,
 * so each round voices a bounded batch with a small fixed concurrency, for at
 * most a few minutes, and records every finished line in outputs.json and a
 * checkpoint at once: a stopped Worker never pays for a finished line twice.
 * start() only queues the job (it runs in a request's short waitUntil); the
 * cron rounds do the paid work, and a round with no saved state rebuilds it
 * from the order and from what is already stored. The job's Cartesia ceiling
 * is its estimate: the exact credits of every line (1 per character, plus 1
 * per <break/>), so audio already paid for is never asked for again.
 */

export const VOICE_TYPE_ID = "voice.lines";
const MODELS = Object.keys(CARTESIA_MODELS) as CartesiaModel[];
const DEFAULT_MODEL: CartesiaModel = "sonic-3.6";
const MAX_LINES = 1000;
const MAX_CAST = 40;
const MAX_TEXT = 1500;
const NAME_MAX = 40;
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SPEED = { min: 0.6, max: 1.5 } as const;
const VOLUME = { min: 0.5, max: 2 } as const;

/** Calls in flight at once: within every Cartesia plan's concurrency (Free allows 2). */
const CONCURRENCY = 2;
/** Lines started per round (cron every 5 minutes). */
const MAX_PER_TICK = 40;
/**
 * No new line is started after this long in one round, so other jobs in the
 * same scheduled invocation get their turn (calls in flight may add their own
 * timeout).
 */
const TICK_BUDGET_MS = 3 * 60_000;
/** Tries at storing audio already paid for, from the bytes in memory. */
const STORE_TRIES = 3;
const STORE_BACKOFF_MS = 250;
/** Tries per line for retryable failures (429, 5xx, timeouts). */
const MAX_ATTEMPTS = 3;
/** GitHub limits per commit. */
const COMMIT_FILES = 200;
const COMMIT_BYTES = 24_000_000;
/** Larger files stay in Forge, with a note: the GitHub client refuses them. */
const FILE_MAX_BYTES = MAX_BINARY_BYTES;
const WAV_BYTE_RATE = OUTPUT_FORMATS.wav.sample_rate * 2;

/** Native Thai voices listed by Cartesia (GET /voices?language=th, 25 Dec 2026). */
const THAI_VOICES = [
  ["aaa0bf6d-bc07-40f2-bc6b-66afc5fd42f6", "Chakrit", "male, clear and dependable"],
  ["5de076e9-7b28-4442-b279-e7d80d573505", "Somchai", "male, upbeat and confident"],
  ["a50a04b8-35ee-487e-8b87-97f0eee68a64", "Krit", "male, professional, everyday dialogue"],
  ["db938869-18b5-4c21-be8b-2ffdfba6d8d4", "Thaksin", "male, methodical"],
  ["ccc7bb22-dcd0-42e4-822e-0731b950972f", "Suda", "female, expressive storyteller"],
  ["273193f7-dbff-438e-b8af-fcc499200b1c", "Narin", "female, warm"],
  ["8810fbfa-b317-4503-9974-9774d08b5897", "Kanya", "female, gentle"],
  ["4ff0f045-c140-4aa3-9210-529083f86fca", "Supannee", "female, composed"],
  ["d051b675-6863-44cc-b7ba-356858ed7df8", "Nisa", "female, knowledgeable"],
] as const;

export interface CastEntry {
  voice_id: string;
  speed?: number;
  volume?: number;
}

export interface VoiceLine {
  id: string;
  speaker?: string;
  voice_id?: string;
  text: string;
  speed?: number;
  volume?: number;
}

export interface VoiceParams {
  model?: CartesiaModel;
  language?: string;
  format?: "mp3" | "wav";
  cast?: Record<string, CastEntry>;
  lines: VoiceLine[];
  save_to_repo?: boolean;
}

/** A line with its voice and delivery settled and its transcript trimmed. */
interface Resolved {
  id: string;
  speaker: string | null;
  voice_id: string;
  text: string;
  speed?: number;
  volume?: number;
  credits: number;
}

interface VoiceState {
  stage: "voice" | "save";
  ticks: number;
  /** Retryable failures so far, per line id. */
  attempts: Record<string, number>;
  /** Why voicing stopped before every line was tried. */
  stop?: string;
  /** Save stage: how many of the voiced files have been handled. */
  saved?: number;
  committed?: string[];
  commits?: number;
  branch?: string;
  pr_url?: string | null;
  save_note?: string;
}

type Item = JobOutputs["items"][number];

const paramsOf = (job: JobRow) => (JSON.parse(job.order_json) as JobOrder).params as unknown as VoiceParams;
const settingsOf = (p: VoiceParams) => ({ model: p.model ?? DEFAULT_MODEL, language: p.language ?? "th", format: p.format ?? "mp3" });
export const audioKey = (jobId: string, id: string, format: "mp3" | "wav") => `results/${jobId}/audio/${id}.${format}`;
const repoPath = (jobId: string, name: string) => `forge/voice/${jobId}/${name}`;
/** Rounds a job may take before it gives up on retries. */
const maxTicks = (n: number) => Math.ceil(n / MAX_PER_TICK) * 2 + 24;

function resolve(p: VoiceParams): Resolved[] {
  return p.lines.map((l) => {
    const cast = l.speaker !== undefined ? p.cast?.[l.speaker] : undefined;
    const text = l.text.trim();
    const speed = l.speed ?? cast?.speed;
    const volume = l.volume ?? cast?.volume;
    return {
      id: l.id,
      speaker: l.speaker ?? null,
      voice_id: (cast?.voice_id ?? l.voice_id) as string,
      text,
      ...(speed !== undefined ? { speed } : {}),
      ...(volume !== undefined ? { volume } : {}),
      credits: creditsFor(text),
    };
  });
}

/** The exact worst case: every line's credits. */
export function voiceCredits(p: Pick<VoiceParams, "lines">): number {
  return p.lines.reduce((s, l) => s + creditsFor(l.text.trim()), 0);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const inRange = (v: unknown, r: { min: number; max: number }) => typeof v === "number" && Number.isFinite(v) && v >= r.min && v <= r.max;
const codePoints = (s: string) => [...s].length;

function validateParams(raw: unknown): FieldError[] {
  const errors: FieldError[] = [];
  if (!isObj(raw)) return [{ field: "params", message: "required, an object" }];
  const p = raw;
  for (const k of Object.keys(p)) {
    if (!["model", "language", "format", "cast", "lines", "save_to_repo"].includes(k)) errors.push({ field: `params.${k}`, message: "unknown field" });
  }
  const model = (p.model ?? DEFAULT_MODEL) as CartesiaModel;
  if (!MODELS.includes(model)) errors.push({ field: "params.model", message: `one of ${MODELS.join(", ")}` });
  if (p.language !== undefined) {
    const langs = CARTESIA_MODELS[model] ?? CARTESIA_MODELS[DEFAULT_MODEL];
    if (typeof p.language !== "string" || !langs.includes(p.language)) {
      errors.push({ field: "params.language", message: `a two-letter language code ${MODELS.includes(model) ? model : "the model"} supports: ${langs.join(", ")}` });
    }
  }
  if (p.format !== undefined && p.format !== "mp3" && p.format !== "wav") errors.push({ field: "params.format", message: 'either "mp3" or "wav"' });
  if (p.save_to_repo !== undefined && typeof p.save_to_repo !== "boolean") errors.push({ field: "params.save_to_repo", message: "true or false" });

  const castNames = new Set<string>();
  if (p.cast !== undefined) {
    if (!isObj(p.cast)) {
      errors.push({ field: "params.cast", message: 'an object of speaker name -> { "voice_id": ... }' });
    } else {
      const names = Object.keys(p.cast);
      if (names.length > MAX_CAST) errors.push({ field: "params.cast", message: `at most ${MAX_CAST} speakers` });
      for (const name of names) {
        const f = `params.cast[${JSON.stringify(name)}]`;
        castNames.add(name);
        if (name.trim() === "" || name !== name.trim() || codePoints(name) > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
          errors.push({ field: f, message: `speaker names are 1 to ${NAME_MAX} characters with no spaces at either end` });
        }
        const c = p.cast[name];
        if (!isObj(c)) {
          errors.push({ field: f, message: 'an object such as { "voice_id": "<uuid>" }' });
          continue;
        }
        for (const k of Object.keys(c)) if (!["voice_id", "speed", "volume"].includes(k)) errors.push({ field: `${f}.${k}`, message: "unknown field" });
        if (typeof c.voice_id !== "string" || !UUID_RE.test(c.voice_id)) errors.push({ field: `${f}.voice_id`, message: "a Cartesia voice id (a UUID)" });
        if (c.speed !== undefined && !inRange(c.speed, SPEED)) errors.push({ field: `${f}.speed`, message: `a number from ${SPEED.min} to ${SPEED.max}` });
        if (c.volume !== undefined && !inRange(c.volume, VOLUME)) errors.push({ field: `${f}.volume`, message: `a number from ${VOLUME.min} to ${VOLUME.max}` });
      }
    }
  }

  if (!Array.isArray(p.lines) || p.lines.length === 0 || p.lines.length > MAX_LINES) {
    errors.push({ field: "params.lines", message: `a list of 1 to ${MAX_LINES} lines` });
    return errors;
  }
  const seen = new Set<string>();
  p.lines.forEach((raw: unknown, i) => {
    const f = `params.lines[${i}]`;
    if (!isObj(raw)) return void errors.push({ field: f, message: 'an object such as { "id": "line-001", "speaker": "...", "text": "..." }' });
    const l = raw;
    for (const k of Object.keys(l)) if (!["id", "speaker", "voice_id", "text", "speed", "volume"].includes(k)) errors.push({ field: `${f}.${k}`, message: "unknown field" });
    if (typeof l.id !== "string" || !ID_RE.test(l.id)) errors.push({ field: `${f}.id`, message: "lowercase letters, digits, - and _, starting with a letter or digit, at most 40 characters" });
    else if (seen.has(l.id)) errors.push({ field: `${f}.id`, message: `repeated id "${l.id}"` });
    else seen.add(l.id);
    if (l.speaker !== undefined && l.voice_id !== undefined) errors.push({ field: f, message: "give either speaker or voice_id, not both" });
    else if (l.speaker === undefined && l.voice_id === undefined) errors.push({ field: f, message: "give a speaker from cast, or a voice_id" });
    else if (l.speaker !== undefined && (typeof l.speaker !== "string" || !castNames.has(l.speaker))) errors.push({ field: `${f}.speaker`, message: "must be a name in params.cast" });
    else if (l.voice_id !== undefined && (typeof l.voice_id !== "string" || !UUID_RE.test(l.voice_id))) errors.push({ field: `${f}.voice_id`, message: "a Cartesia voice id (a UUID)" });
    if (typeof l.text !== "string" || l.text.trim() === "" || codePoints(l.text.trim()) > MAX_TEXT) {
      errors.push({ field: `${f}.text`, message: `required, 1 to ${MAX_TEXT} characters` });
    }
    if (l.speed !== undefined && !inRange(l.speed, SPEED)) errors.push({ field: `${f}.speed`, message: `a number from ${SPEED.min} to ${SPEED.max}` });
    if (l.volume !== undefined && !inRange(l.volume, VOLUME)) errors.push({ field: `${f}.volume`, message: `a number from ${VOLUME.min} to ${VOLUME.max}` });
  });
  return errors.slice(0, 30);
}

const initialState = (): VoiceState => ({ stage: "voice", ticks: 0, attempts: {} });

/**
 * The saved state, or a fresh one when it is missing, empty or unreadable (a
 * killed start or round): the round then rebuilds from outputs.json and the
 * audio already stored, so nothing paid for is lost or bought again.
 */
function stateOf(job: JobRow): VoiceState {
  let raw: unknown = null;
  try {
    raw = job.state_json ? JSON.parse(job.state_json) : null;
  } catch {
    raw = null;
  }
  if (!isObj(raw)) return initialState();
  const attempts = isObj(raw.attempts)
    ? Object.fromEntries(Object.entries(raw.attempts).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1])))
    : {};
  return {
    ...(raw as Partial<VoiceState>),
    stage: raw.stage === "save" ? "save" : "voice",
    ticks: typeof raw.ticks === "number" && Number.isFinite(raw.ticks) ? raw.ticks : 0,
    attempts,
  };
}

function script(l: Resolved): string {
  return `${l.speaker ?? `voice ${l.voice_id}`}: ${l.text}`;
}

const isStop = (e: unknown) => e instanceof ForgeError && (e.code === "budget_exceeded" || e.code === "kill_switch" || e.code === "job_not_running");

async function loadOutputs(ctx: JobContext, jobId: string): Promise<Map<string, Item>> {
  const object = await ctx.results.get(outputsKey(jobId));
  const items = object ? ((await object.json()) as JobOutputs).items : [];
  return new Map(items.map((i) => [i.id, i]));
}

function ordered(lines: Resolved[], outputs: Map<string, Item>): JobOutputs {
  return { items: lines.flatMap((l) => (outputs.has(l.id) ? [outputs.get(l.id)!] : [])) };
}

async function writeOutputs(ctx: JobContext, jobId: string, lines: Resolved[], outputs: Map<string, Item>): Promise<void> {
  await ctx.results.put(outputsKey(jobId), JSON.stringify(ordered(lines, outputs)), { httpMetadata: { contentType: "application/json" } });
}

/** Audio already stored for this job, in case a round was cut off before outputs.json caught up. */
async function storedAudio(ctx: JobContext, jobId: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const list = await ctx.results.list({ prefix: `results/${jobId}/audio/`, cursor });
    for (const o of list.objects) out.set(o.key, o.size);
    if (!list.truncated) break;
    cursor = list.cursor;
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Stores audio already paid for, retrying from the same bytes: never calls Cartesia again for it. */
async function storeAudio(ctx: JobContext, key: string, bytes: Uint8Array, format: "mp3" | "wav"): Promise<boolean> {
  for (let t = 1; t <= STORE_TRIES; t++) {
    try {
      await ctx.results.put(key, bytes, { httpMetadata: { contentType: AUDIO_MIME[format] } });
      return true;
    } catch {
      if (t < STORE_TRIES) await sleep(STORE_BACKOFF_MS * t);
    }
  }
  return false;
}

const okItem = (l: Resolved, file: MediaFile, note: string): Item => ({ id: l.id, status: "ok", format: "audio", text: script(l), note, files: [file] });
const badItem = (l: Resolved, status: "errored" | "skipped", note: string): Item => ({ id: l.id, status, format: "audio", text: script(l), note: note.slice(0, 300), files: [] });

/** Voices up to MAX_PER_TICK pending lines, CONCURRENCY at a time, starting none after TICK_BUDGET_MS. */
async function voiceBatch(
  job: JobRow, ctx: JobContext, p: VoiceParams, lines: Resolved[], pending: Resolved[], outputs: Map<string, Item>, state: VoiceState,
): Promise<{ stop?: string; fatal?: unknown }> {
  const { model, language, format } = settingsOf(p);
  const queue = pending.slice(0, MAX_PER_TICK);
  const deadline = Date.now() + TICK_BUDGET_MS;
  let next = 0;
  let pause = false;
  let stop: string | undefined;
  let fatal: unknown;
  // Writes of outputs.json run one after another, each with the latest items,
  // and each is followed by a checkpoint of the job's state and progress.
  let writing = Promise.resolve();
  const record = () => {
    writing = writing.then(async () => {
      await writeOutputs(ctx, job.id, lines, outputs);
      const done = lines.filter((l) => outputs.has(l.id)).length;
      // Best effort: outputs.json and the stored audio already hold the work,
      // and a round that finds no state rebuilds it from them.
      await ctx.checkpoint({
        progress: { done, total: lines.length, note: `voiced ${done} of ${lines.length} lines` },
        state: JSON.parse(JSON.stringify(state)) as VoiceState,
      }).catch(() => undefined);
    });
    return writing;
  };
  const retryLater = (l: Resolved, reason: string) => {
    const n = (state.attempts[l.id] ?? 0) + 1;
    state.attempts[l.id] = n;
    if (n >= MAX_ATTEMPTS) outputs.set(l.id, badItem(l, "errored", `gave up after ${n} attempts: ${reason}`));
    else pause = true; // the service is busy or failing: leave the rest for the next round
  };

  const worker = async () => {
    while (!stop && fatal === undefined && !pause && next < queue.length && Date.now() < deadline) {
      const l = queue[next++]!;
      try {
        const r = await ctx.cartesia.speak({
          model, language, format, voice_id: l.voice_id, transcript: l.text,
          ...(l.speed !== undefined ? { speed: l.speed } : {}),
          ...(l.volume !== undefined ? { volume: l.volume } : {}),
        });
        if (r.ok) {
          const key = audioKey(job.id, l.id, format);
          const seconds = format === "mp3" ? mp3Seconds(r.bytes, MP3_BIT_RATE) : wavSeconds(r.bytes);
          if (await storeAudio(ctx, key, r.bytes, format)) {
            const file: MediaFile = { key, kind: "audio", mime: AUDIO_MIME[format], bytes: r.bytes.byteLength, ...(seconds !== undefined ? { seconds } : {}) };
            outputs.set(l.id, okItem(l, file, `${r.credits} credits`));
          } else {
            // Paid for: asking Cartesia again would pay twice (and the job's exact ceiling refuses it).
            outputs.set(l.id, badItem(l, "errored", `paid ${r.credits} credits, but storing the audio failed ${STORE_TRIES} times`));
          }
        } else if (r.charged !== undefined) {
          outputs.set(l.id, badItem(l, "errored", `${r.reason} (${r.charged} credits)`));
        } else if (r.retry) {
          retryLater(l, r.reason);
        } else {
          outputs.set(l.id, badItem(l, "errored", r.reason));
        }
      } catch (e) {
        if (isStop(e)) stop = (e as ForgeError).message;
        else fatal = e;
      }
      await record();
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  await writing;
  return { stop, fatal };
}

async function advance(job: JobRow, ctx: JobContext, initial: VoiceState): Promise<JobStep> {
  const p = paramsOf(job);
  const lines = resolve(p);
  const state: VoiceState = { ...initial, attempts: { ...initial.attempts }, ticks: initial.ticks + 1 };
  if (state.stage === "save") return saveRound(job, ctx, p, lines, state);

  const { format } = settingsOf(p);
  const outputs = await loadOutputs(ctx, job.id);
  // Lines whose audio was stored by a round that was cut off are done: never paid twice.
  const stored = await storedAudio(ctx, job.id);
  let recovered = false;
  for (const l of lines) {
    const size = stored.get(audioKey(job.id, l.id, format));
    if (outputs.get(l.id)?.status === "ok" || size === undefined) continue;
    const seconds = format === "mp3" ? mp3SecondsFromSize(size, MP3_BIT_RATE) : wavSecondsFromSize(size, WAV_BYTE_RATE);
    const file: MediaFile = { key: audioKey(job.id, l.id, format), kind: "audio", mime: AUDIO_MIME[format], bytes: size, ...(seconds !== undefined ? { seconds } : {}) };
    outputs.set(l.id, okItem(l, file, `${l.credits} credits, recovered after an interrupted round`));
    recovered = true;
  }
  if (recovered) await writeOutputs(ctx, job.id, lines, outputs);

  let pending = lines.filter((l) => !outputs.has(l.id));
  if (pending.length > 0 && state.ticks > maxTicks(lines.length)) state.stop = `gave up after ${state.ticks - 1} rounds`;
  if (pending.length > 0 && !state.stop) {
    const r = await voiceBatch(job, ctx, p, lines, pending, outputs, state);
    if (r.fatal !== undefined) throw r.fatal; // outputs.json already holds every finished line
    if (r.stop) state.stop = r.stop;
    pending = lines.filter((l) => !outputs.has(l.id));
  }
  const done = lines.length - pending.length;
  if (pending.length > 0 && !state.stop) {
    return { progress: { done, total: lines.length, note: `voiced ${done} of ${lines.length} lines` }, state };
  }

  for (const l of pending) outputs.set(l.id, badItem(l, "skipped", `not voiced: ${state.stop ?? "stopped"}`));
  await writeOutputs(ctx, job.id, lines, outputs);
  const anyOk = lines.some((l) => outputs.get(l.id)?.status === "ok");
  if (p.save_to_repo === true && anyOk) {
    const next: VoiceState = { ...state, stage: "save", saved: 0, committed: [], commits: 0 };
    return { progress: { done: lines.length, total: lines.length, note: "saving to the game repo" }, state: next };
  }
  return finishVoice(job, ctx, p, lines, outputs, state);
}

/** One commit per round: up to 200 files and 24 MB, so a long script spreads over several rounds. */
async function saveRound(job: JobRow, ctx: JobContext, p: VoiceParams, lines: Resolved[], state: VoiceState): Promise<JobStep> {
  const outputs = await loadOutputs(ctx, job.id);
  const files = lines.flatMap((l) => {
    const f = outputs.get(l.id)?.status === "ok" ? outputs.get(l.id)!.files?.[0] : undefined;
    return f ? [{ line: l, file: f }] : [];
  });
  const start = state.saved ?? 0;
  const committed = [...(state.committed ?? [])];
  const writes: FileWrite[] = [];
  const tooBig: string[] = [];
  const missing: string[] = [];
  if (start === 0) {
    const { model, language, format } = settingsOf(p);
    const manifest = {
      job_id: job.id, model, language, format,
      lines: lines.map((l) => ({
        id: l.id, speaker: l.speaker, voice_id: l.voice_id, text: l.text,
        status: outputs.get(l.id)?.status ?? "skipped",
        file: outputs.get(l.id)?.status === "ok" ? `${l.id}.${format}` : null,
        seconds: outputs.get(l.id)?.files?.[0]?.seconds ?? null,
      })),
    };
    writes.push({ path: repoPath(job.id, "script.json"), content: `${JSON.stringify(manifest, null, 2)}\n` });
  }
  let i = start;
  let bytes = 0;
  for (; i < files.length && writes.length < COMMIT_FILES; i++) {
    const { line, file } = files[i]!;
    const head = await ctx.results.head(file.key);
    if (!head) {
      missing.push(line.id);
      continue;
    }
    if (head.size > FILE_MAX_BYTES) {
      tooBig.push(line.id);
      continue;
    }
    if (writes.length > 0 && bytes + head.size > COMMIT_BYTES) break;
    const key = file.key;
    // Loaded only when the commit uploads it: one file in memory at a time.
    writes.push({
      path: repoPath(job.id, key.slice(key.lastIndexOf("/") + 1)),
      size: head.size,
      load: async () => {
        const object = await ctx.results.get(key);
        if (!object) throw new Error(`${key} is no longer stored in Forge`);
        return new Uint8Array(await object.arrayBuffer());
      },
    });
    bytes += head.size;
  }
  const next: VoiceState = { ...state, saved: i };
  const notes = [
    state.save_note,
    tooBig.length ? `not saved (over ${FILE_MAX_BYTES / 1_000_000} MB, kept in Forge): ${tooBig.join(", ")}` : undefined,
    missing.length ? `not saved (missing from Forge storage): ${missing.join(", ")}` : undefined,
  ].filter(Boolean);
  if (notes.length) next.save_note = notes.join("; ");
  if (writes.length > 0) {
    try {
      const part = (state.commits ?? 0) + 1;
      const written = await ctx.github.writeFiles(
        writes,
        `forge: ${job.id} voice lines${files.length + 1 > COMMIT_FILES ? ` (part ${part})` : ""}`,
        start === 0 ? { title: `Forge: ${job.title}`.slice(0, 200), body: `Voice lines from job \`${job.id}\`, under \`forge/voice/${job.id}/\`.` } : undefined,
      );
      committed.push(...written.files);
      next.committed = committed;
      next.commits = part;
      next.branch = written.branch;
      if (start === 0) next.pr_url = written.pr_url;
    } catch (e) {
      // A failed commit never fails the job: the audio stays in Forge.
      const why = e instanceof Error ? e.message : String(e);
      next.save_note = [next.save_note, `saving to the game repo failed after ${committed.length} files: ${why}`.slice(0, 300)].filter(Boolean).join("; ");
      return finishVoice(job, ctx, p, lines, outputs, next);
    }
  }
  if (i < files.length) {
    return { progress: { done: lines.length, total: lines.length, note: `saving to the game repo, ${i} of ${files.length} files` }, state: next };
  }
  return finishVoice(job, ctx, p, lines, outputs, next);
}

async function finishVoice(job: JobRow, ctx: JobContext, p: VoiceParams, lines: Resolved[], outputs: Map<string, Item>, state: VoiceState): Promise<JobStep> {
  const { model, language, format } = settingsOf(p);
  const status = (l: Resolved) => outputs.get(l.id)?.status ?? "skipped";
  const ok = lines.filter((l) => status(l) === "ok").length;
  const errored = lines.filter((l) => status(l) === "errored").map((l) => l.id);
  const skipped = lines.filter((l) => status(l) === "skipped").length;
  const spent = await ctx.cartesia.spent();
  const list = (ids: string[]) => `${ids.slice(0, 10).join(", ")}${ids.length > 10 ? ` and ${ids.length - 10} more` : ""}`;
  let summary =
    `Voiced ${ok} of ${lines.length} lines with ${model} (${language}, ${format}), ${spent.toLocaleString("en-US")} Cartesia credits.` +
    (errored.length ? ` ${errored.length} failed: ${list(errored)}.` : "") +
    (skipped ? ` ${skipped} not voiced: ${state.stop ?? "stopped"}.` : "");
  const result: JobResult = { summary, files: [] };
  if (p.save_to_repo === true) {
    if (state.committed && state.committed.length > 0) {
      summary += ` Saved ${state.committed.length} files to ${state.branch} under forge/voice/${job.id}/.`;
      result.branch = state.branch;
      result.pr_url = state.pr_url ?? null;
      result.files = state.committed;
    }
    if (state.save_note) summary += ` ${state.save_note}.`;
  }
  result.summary = summary.slice(0, 4000);
  const total = lines.length;
  if (ok === 0) return { progress: { done: total, total }, finish: { status: "failed", error: result.summary } };
  return { progress: { done: total, total }, finish: { status: "succeeded", result } };
}

const voiceList = THAI_VOICES.map(([id, name, what]) => `${name} ${id} (${what})`).join("; ");

export const voiceJobType: JobType = {
  id: VOICE_TYPE_ID,

  describe() {
    return {
      summary:
        "Voice many dialogue lines for the game with Cartesia text-to-speech (Thai by default): one audio file per line, each speaker with its own voice. " +
        "Define the speakers once in cast (name -> voice_id, optional speed and volume), then list lines that each name a speaker from cast (or give a voice_id directly). " +
        "Each line's text is spoken exactly as written; write it in the chosen language, one line of dialogue per item. Inline <break time=\"500ms\"/> adds a pause. Emotion controls are not used. " +
        "Cost: Cartesia credits, not Claude spend: 1 credit per character of text (Unicode code points, after trimming) plus 1 per <break/> tag. The estimate is the exact total and is also the job's Cartesia ceiling. " +
        "Results: an mp3 (or wav) per line, listed in outputs.json with the speaker and text; with save_to_repo, the files and a script.json are committed to forge/voice/<job_id>/ on the job's forge/ branch. " +
        `Native Thai voices: ${voiceList}. The owner can pick any other voice in the Forge app.`,
      params_schema: {
        type: "object",
        additionalProperties: false,
        required: ["lines"],
        properties: {
          model: { type: "string", enum: MODELS, default: DEFAULT_MODEL, description: "Cartesia Sonic model. sonic-3.6 is the newest and the default." },
          language: {
            type: "string", pattern: "^[a-z]{2}$", default: "th",
            description: `Language of every line, a two-letter code the model supports. sonic-3.6: ${CARTESIA_MODELS["sonic-3.6"].join(", ")}.`,
          },
          format: { type: "string", enum: ["mp3", "wav"], default: "mp3", description: "mp3 (44.1 kHz, 128 kbps, small, for shipping) or wav (16-bit PCM 44.1 kHz, about 10x larger, for editing)." },
          cast: {
            type: "object",
            maxProperties: MAX_CAST,
            description: `Speakers, by name (1 to ${NAME_MAX} characters, any script, e.g. Thai), each with its voice. Up to ${MAX_CAST}.`,
            additionalProperties: {
              type: "object",
              additionalProperties: false,
              required: ["voice_id"],
              properties: {
                voice_id: { type: "string", format: "uuid", description: "A Cartesia voice id." },
                speed: { type: "number", minimum: SPEED.min, maximum: SPEED.max, description: "Speaking pace for this speaker; 1 is normal. Guidance, not an exact multiplier." },
                volume: { type: "number", minimum: VOLUME.min, maximum: VOLUME.max, description: "Loudness for this speaker; 1 is normal." },
              },
            },
          },
          lines: {
            type: "array", minItems: 1, maxItems: MAX_LINES,
            description: `The lines to voice, in script order, up to ${MAX_LINES}. Each needs exactly one of speaker or voice_id.`,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "text"],
              properties: {
                id: { type: "string", pattern: ID_RE.source, description: "Unique id, also the file name, e.g. line-001 or ch1-guard-03." },
                speaker: { type: "string", description: "A name from cast." },
                voice_id: { type: "string", format: "uuid", description: "A Cartesia voice id, for a line without a cast speaker." },
                text: { type: "string", minLength: 1, maxLength: MAX_TEXT, description: `What is said, 1 to ${MAX_TEXT} characters after trimming. Keep to one line of dialogue (about 300 characters or fewer sounds best).` },
                speed: { type: "number", minimum: SPEED.min, maximum: SPEED.max, description: "Overrides the speaker's speed for this line." },
                volume: { type: "number", minimum: VOLUME.min, maximum: VOLUME.max, description: "Overrides the speaker's volume for this line." },
              },
            },
          },
          save_to_repo: { type: "boolean", default: false, description: "Also commit the audio files and script.json to forge/voice/<job_id>/ on the job's forge/<job_id> branch, with a pull request." },
        },
      },
    };
  },

  validate(order) {
    return validateParams(order.params);
  },

  estimate(order) {
    const p = order.params as unknown as VoiceParams;
    return { requests: 0, input_tokens: 0, output_tokens: 0, models: [], min_micro: 0, max_micro: 0, external: [{ service: "cartesia", amount: voiceCredits(p), unit: "credits" }] };
  },

  allowedPaths: ["forge/voice/"],

  // Runs inside the request's short waitUntil: queue only, no paid or slow work.
  async start(job): Promise<JobStep> {
    const total = paramsOf(job).lines.length;
    return { progress: { done: 0, total, note: "queued, voicing starts on the next round" }, state: initialState() };
  },

  async onTick(job, ctx): Promise<JobStep> {
    return advance(job, ctx, stateOf(job));
  },

  async onCallback(): Promise<JobStep> {
    return {};
  },

  async summarize(job) {
    return job.result_json ? (JSON.parse(job.result_json) as JobResult).summary : "";
  },
};
