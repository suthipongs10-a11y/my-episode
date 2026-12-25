import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CartesiaGateway, creditsFor } from "../src/cartesia/client";
import { buildServices } from "../src/context";
import { approve, getJob, propose } from "../src/core/jobs";
import { validateOrder } from "../src/core/order";
import { outputsKey, type FileWrite, type JobContext, type JobOutputs, type JobResult, type JobStep } from "../src/core/registry";
import { startJob, tick } from "../src/core/runner";
import { buildRegistry } from "../src/jobtypes";
import { mp3Seconds, wavSeconds } from "../src/jobtypes/voice/audio";
import { allowRepo, fakeFetch, OWNER, PRICING, REPO, T0, type FakeCall } from "./helpers";

/** voice.lines through a stand-in Cartesia: batching over rounds, retries, ceilings, repo saves. */

const db = env.DB;
const TTS = "https://api.cartesia.ai/tts/bytes";
const CHAKRIT = "aaa0bf6d-bc07-40f2-bc6b-66afc5fd42f6";
const SUDA = "ccc7bb22-dcd0-42e4-822e-0731b950972f";
const DARIUS = "23112795-d54e-4560-9568-791a87c30201";

/** An mp3 as Cartesia sends it: a 20-byte ID3v2.4 tag, then 1,600 bytes of audio = 0.1 s at 128 kbps. */
function mp3(): Uint8Array {
  const b = new Uint8Array(20 + 1600);
  b.set([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 10]);
  b.fill(0xff, 20);
  return b;
}

/** A streamed WAV: data length left as 0xFFFFFFFF, then 8,820 bytes = 0.1 s at 44.1 kHz 16-bit mono. */
function wav(): Uint8Array {
  const b = new Uint8Array(44 + 8820);
  const v = new DataView(b.buffer);
  const put = (o: number, s: string) => [...s].forEach((c, i) => (b[o + i] = c.charCodeAt(0)));
  put(0, "RIFF"); v.setUint32(4, 0xffffffff, true); put(8, "WAVE");
  put(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 44100, true); v.setUint32(28, 88200, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  put(36, "data"); v.setUint32(40, 0xffffffff, true);
  return b;
}

const errorBody = (status: number, error_code: string | null, message: string) =>
  Response.json({ error_code, title: "Error", message, request_id: "r" }, { status });

interface Cartesia {
  fetch: typeof fetch;
  calls: FakeCall[];
  tts: () => FakeCall[];
  /** Answers queued per transcript, used before the default 200. */
  queue: Map<string, (() => Response)[]>;
  github: FakeCall[];
  failCommit: boolean;
}

function fakeCartesia(): Cartesia {
  const queue = new Map<string, (() => Response)[]>();
  const github: FakeCall[] = [];
  let branchExists = false;
  const state = { failCommit: false };
  const fake = fakeFetch((call) => {
    const u = new URL(call.url);
    if (call.url === TTS && call.method === "POST") {
      const body = call.body as { transcript: string; output_format: { container: string } };
      const next = queue.get(body.transcript)?.shift();
      if (next) return next();
      const wavOut = body.output_format.container === "wav";
      return new Response(wavOut ? wav() : mp3(), { headers: { "content-type": wavOut ? "audio/wav" : "audio/mpeg" } });
    }
    if (u.hostname === "api.github.com") {
      github.push(call);
      const p = u.pathname;
      if (call.method === "GET" && p.includes("/git/ref/heads/")) {
        return branchExists ? Response.json({ object: { sha: "commit111" } }) : Response.json({ message: "Not Found" }, { status: 404 });
      }
      if (call.method === "GET" && p.includes("/commits/")) return Response.json({ sha: "base000", commit: { tree: { sha: "tree000" } } });
      if (p.endsWith("/git/blobs")) return Response.json({ sha: `blob${github.length}` }, { status: 201 });
      if (p.endsWith("/git/trees")) return state.failCommit ? Response.json({ message: "Server Error" }, { status: 500 }) : Response.json({ sha: "tree111" }, { status: 201 });
      if (p.endsWith("/git/commits")) return Response.json({ sha: "commit111" }, { status: 201 });
      if (p.endsWith("/git/refs") && call.method === "POST") { branchExists = true; return Response.json({}, { status: 201 }); }
      if (p.includes("/git/refs/heads/") && call.method === "PATCH") return Response.json({});
      if (p.endsWith("/pulls")) return Response.json({ html_url: "https://github.com/owner/wuxia-game/pull/7" }, { status: 201 });
    }
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
  return {
    ...fake,
    queue,
    github,
    tts: () => fake.calls.filter((c) => c.url === TTS),
    get failCommit() { return state.failCommit; },
    set failCommit(v: boolean) { state.failCommit = v; },
  };
}

function voiceOrder(params: Record<string, unknown>, requested_by = "claude-code") {
  return { type: "voice.lines", title: "พากย์ฉากหนึ่ง", repo: REPO, ref: "main", requested_by, max_cost_usd: 0, params };
}

async function approvedVoice(params: Record<string, unknown>) {
  const registry = buildRegistry();
  const { order, errors } = validateOrder(voiceOrder(params), registry, [REPO]);
  if (!order) throw new Error(JSON.stringify(errors));
  const estimate = registry.get("voice.lines")!.estimate(order, { pricing: PRICING });
  const job = await propose(db, { order, estimate, requestedCapMicro: 0, defaultCapMicro: 0 }, OWNER, T0);
  await approve(db, job.id, OWNER, T0, 0);
  return { id: job.id, estimate };
}

const CAST = { "หลี่ เฟย": { voice_id: CHAKRIT, speed: 0.9 }, "เหมย": { voice_id: SUDA } };
const lines = (n: number, speaker = "หลี่ เฟย") =>
  Array.from({ length: n }, (_, i) => ({ id: `line-${String(i + 1).padStart(3, "0")}`, speaker, text: `บทที่ ${i + 1}` }));

const ledger = async (jobId: string) =>
  (await db.prepare("SELECT kind, amount FROM service_ledger WHERE service = 'cartesia' AND job_id = ? ORDER BY created_at").bind(jobId).all<{ kind: string; amount: number }>()).results;
const ledgerSum = async (jobId: string) => (await ledger(jobId)).reduce((s, r) => s + r.amount, 0);
const outputsOf = async (jobId: string) => (await (await env.RESULTS.get(outputsKey(jobId)))!.json()) as JobOutputs;
const services = (c: Cartesia, e: typeof env = env) => buildServices(e, { fetch: c.fetch, now: () => T0, pricing: PRICING });
/** start() only queues the job; the first cron round does the voicing. */
async function begin(runner: ReturnType<typeof services>["runner"], id: string) {
  await startJob(runner, id);
  await tick(runner);
}

beforeEach(async () => {
  await allowRepo();
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** The results bucket, with put failing for the keys `fails` says (counting each try). */
function flakyResults(fails: (key: string, attempt: number) => boolean): { bucket: R2Bucket; puts: Map<string, number> } {
  const real = env.RESULTS;
  const puts = new Map<string, number>();
  const bucket = {
    head: (k: string) => real.head(k),
    get: (k: string, o?: R2GetOptions) => real.get(k, o),
    list: (o?: R2ListOptions) => real.list(o),
    delete: (k: string) => real.delete(k),
    put: (k: string, v: Parameters<R2Bucket["put"]>[1], o?: R2PutOptions) => {
      const n = (puts.get(k) ?? 0) + 1;
      puts.set(k, n);
      return fails(k, n) ? Promise.reject(new Error("R2 is unavailable")) : real.put(k, v, o);
    },
  };
  return { bucket: bucket as unknown as R2Bucket, puts };
}

const transcripts = (c: Cartesia) => c.tts().map((x) => (x.body as { transcript: string }).transcript);

describe("voice.lines: orders", () => {
  it("is offered to MCP callers and describes its params", () => {
    const registry = buildRegistry();
    const type = registry.listPublic().find((t) => t.id === "voice.lines");
    expect(type).toBeDefined();
    const d = type!.describe();
    expect(d.summary).toContain("credit");
    expect(d.summary).toContain(CHAKRIT);
    expect((d.params_schema as { required: string[] }).required).toEqual(["lines"]);
  });

  it("checks its params with clear field errors", () => {
    const registry = buildRegistry();
    const bad = voiceOrder({
      model: "sonic-9", format: "ogg", extra: 1, save_to_repo: "yes",
      cast: { " ชื่อ ": { voice_id: "nope", speed: 3, mood: "x" } },
      lines: [
        { id: "Line 1", speaker: "ใคร", text: "ก" },
        { id: "a", speaker: " ชื่อ ", voice_id: CHAKRIT, text: "ก" },
        { id: "a", voice_id: CHAKRIT, text: "   " },
        { id: "b", voice_id: "123", text: "x".repeat(1501), volume: 9 },
        { id: "c", text: "ก" },
      ],
    });
    const fields = validateOrder(bad, registry, [REPO]).errors.map((e) => e.field);
    expect(fields).toEqual(expect.arrayContaining([
      "params.extra", "params.model", "params.format", "params.save_to_repo",
      'params.cast[" ชื่อ "]', 'params.cast[" ชื่อ "].voice_id', 'params.cast[" ชื่อ "].speed', 'params.cast[" ชื่อ "].mood',
      "params.lines[0].id", "params.lines[0].speaker", "params.lines[1]", "params.lines[2].id", "params.lines[2].text",
      "params.lines[3].voice_id", "params.lines[3].text", "params.lines[3].volume", "params.lines[4]",
    ]));
    expect(validateOrder(voiceOrder({ language: "xx", lines: lines(1), cast: CAST }), registry, [REPO]).errors[0]!.field).toBe("params.language");
    expect(validateOrder(voiceOrder({ model: "sonic-3", language: "ur", lines: lines(1), cast: CAST }), registry, [REPO]).errors[0]!.field).toBe("params.language");
    expect(validateOrder(voiceOrder({ lines: [] }), registry, [REPO]).errors[0]!.field).toBe("params.lines");
    expect(validateOrder(voiceOrder({ lines: lines(1001), cast: CAST }), registry, [REPO]).errors[0]!.field).toBe("params.lines");
    const tooMany = Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`ตัว${i}`, { voice_id: CHAKRIT }]));
    expect(validateOrder(voiceOrder({ lines: lines(1, "ตัว0"), cast: tooMany }), registry, [REPO]).errors[0]!.field).toBe("params.cast");
    expect(validateOrder(voiceOrder({ model: "sonic-3.5", language: "en", format: "wav", lines: lines(2), cast: CAST, save_to_repo: true }), registry, [REPO]).errors).toEqual([]);
  });

  it("estimates the exact credits: code points of each trimmed line plus 1 per break", () => {
    expect(creditsFor("สวัสดีท่านจอมยุทธ์")).toBe(18);
    expect(creditsFor('รอ<break time="500ms"/>ก่อน')).toBe(27 + 1);
    const registry = buildRegistry();
    const { order } = validateOrder(voiceOrder({
      cast: CAST,
      lines: [{ id: "a", speaker: "เหมย", text: "  สวัสดีท่านจอมยุทธ์  " }, { id: "b", voice_id: DARIUS, text: 'รอ<break time="500ms"/>ก่อน' }, { id: "c", speaker: "เหมย", text: "😀ab" }],
    }), registry, [REPO]);
    const est = registry.get("voice.lines")!.estimate(order!, { pricing: PRICING });
    expect(est).toEqual({ requests: 0, input_tokens: 0, output_tokens: 0, models: [], min_micro: 0, max_micro: 0, external: [{ service: "cartesia", amount: 18 + 28 + 3, unit: "credits" }] });
  });

  it("reads audio length from the file", () => {
    expect(mp3Seconds(mp3(), 128000)).toBe(0.1);
    expect(wavSeconds(wav())).toBe(0.1);
  });
});

describe("voice.lines: running", () => {
  it("voices every line over rounds, stores each file and settles the ledger", async () => {
    const all = [...lines(44), { id: "mei-1", speaker: "เหมย", text: "  ระวังข้างหลัง  ", volume: 1.5 }, { id: "narr", voice_id: DARIUS, text: "กาลครั้งหนึ่ง" }];
    const { id, estimate } = await approvedVoice({ cast: CAST, lines: all });
    expect(estimate.external![0]!.amount).toBe(all.reduce((s, l) => s + [...l.text.trim()].length, 0));
    const c = fakeCartesia();
    const svc = services(c);

    await startJob(svc.runner, id);
    expect(c.calls).toHaveLength(0); // start() only queues
    let job = await getJob(db, id);
    expect(job.status).toBe("running");
    expect(JSON.parse(job.progress_json!)).toMatchObject({ done: 0, total: 46 });

    await tick(svc.runner);
    expect(c.tts()).toHaveLength(40);
    job = await getJob(db, id);
    expect(job.status).toBe("running");
    expect(JSON.parse(job.progress_json!)).toMatchObject({ done: 40, total: 46 });
    expect((await outputsOf(id)).items).toHaveLength(40); // partial results are readable

    const first = c.tts()[0]!;
    expect(first.headers.get("authorization")).toBe("Bearer cartesia-test-not-a-real-key");
    expect(first.headers.get("cartesia-version")).toBe("2026-08-14");
    expect(first.body).toEqual({
      model_id: "sonic-3.6", transcript: "บทที่ 1", voice: { mode: "id", id: CHAKRIT }, language: "th",
      output_format: { container: "mp3", sample_rate: 44100, bit_rate: 128000 }, generation_config: { speed: 0.9 },
    });

    await tick(svc.runner);
    job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(job.spent_micro).toBe(0);
    expect(c.tts()).toHaveLength(46);
    const mei = c.tts().find((x) => (x.body as { transcript: string }).transcript === "ระวังข้างหลัง")!.body as Record<string, unknown>;
    expect(mei.generation_config).toEqual({ volume: 1.5 });
    const narr = c.tts().find((x) => (x.body as { transcript: string }).transcript === "กาลครั้งหนึ่ง")!.body as Record<string, unknown>;
    expect(narr.voice).toEqual({ mode: "id", id: DARIUS });
    expect(narr.generation_config).toBeUndefined();

    const outputs = await outputsOf(id);
    expect(outputs.items.map((i) => i.id)).toEqual(all.map((l) => l.id));
    expect(outputs.items.every((i) => i.status === "ok" && i.format === "audio")).toBe(true);
    expect(outputs.items[44]!.text).toBe("เหมย: ระวังข้างหลัง");
    expect(outputs.items[45]!.text).toBe(`voice ${DARIUS}: กาลครั้งหนึ่ง`);
    const file = outputs.items[0]!.files![0]!;
    expect(file).toEqual({ key: `results/${id}/audio/line-001.mp3`, kind: "audio", mime: "audio/mpeg", bytes: 1620, seconds: 0.1 });
    expect(file.key).toMatch(/^results\/j\d{8}-[0-9a-f]{10}\/(images|audio|models)\/[a-z0-9][a-z0-9_-]{0,39}(-\d{1,2})?\.(png|jpg|webp|mp3|wav|glb)$/);
    const stored = await env.RESULTS.get(file.key);
    expect(stored!.httpMetadata?.contentType).toBe("audio/mpeg");
    expect((await stored!.arrayBuffer()).byteLength).toBe(1620);

    expect(await ledgerSum(id)).toBe(estimate.external![0]!.amount);
    expect((await ledger(id)).every((r) => r.kind === "tts")).toBe(true);
    const result = JSON.parse(job.result_json!) as JobResult;
    expect(result.summary).toBe(`Voiced 46 of 46 lines with sonic-3.6 (th, mp3), ${estimate.external![0]!.amount} Cartesia credits.`);
  });

  it("writes wav files with their length from the header", async () => {
    const { id } = await approvedVoice({ format: "wav", cast: CAST, lines: lines(1) });
    const c = fakeCartesia();
    await begin(services(c).runner, id);
    expect((c.tts()[0]!.body as { output_format: unknown }).output_format).toEqual({ container: "wav", encoding: "pcm_s16le", sample_rate: 44100 });
    const file = (await outputsOf(id)).items[0]!.files![0]!;
    expect(file).toMatchObject({ key: `results/${id}/audio/line-001.wav`, mime: "audio/wav", seconds: 0.1 });
    expect((await env.RESULTS.get(file.key))!.httpMetadata?.contentType).toBe("audio/wav");
    expect((await getJob(db, id)).status).toBe("succeeded");
  });

  it("retries a line Cartesia was too busy for on a later round, without charging the refusal", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(3) });
    const c = fakeCartesia();
    c.queue.set("บทที่ 2", [() => errorBody(429, "concurrency_limited", "Too many concurrent requests")]);
    const svc = services(c);
    await begin(svc.runner, id);
    let job = await getJob(db, id);
    expect(job.status).toBe("running");
    expect(JSON.parse(job.state_json!).attempts).toEqual({ "line-002": 1 });
    expect((await outputsOf(id)).items.map((i) => i.id)).not.toContain("line-002");
    // The 429 was released: only voiced lines are charged.
    expect(await ledgerSum(id)).toBe((await outputsOf(id)).items.length * creditsFor("บทที่ 1"));

    await tick(svc.runner);
    job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect((await outputsOf(id)).items.map((i) => i.status)).toEqual(["ok", "ok", "ok"]);
    expect(c.tts().filter((x) => (x.body as { transcript: string }).transcript === "บทที่ 1")).toHaveLength(1);
    expect(await ledgerSum(id)).toBe(3 * creditsFor("บทที่ 1"));
  });

  it("gives up on a line after three retryable failures", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(2) });
    const c = fakeCartesia();
    const down = () => errorBody(503, null, "Service Unavailable");
    c.queue.set("บทที่ 1", [down, down, down]);
    const svc = services(c);
    await begin(svc.runner, id);
    await tick(svc.runner);
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    const items = (await outputsOf(id)).items;
    expect(items[0]).toMatchObject({ id: "line-001", status: "errored" });
    expect(items[0]!.note).toContain("gave up after 3 attempts");
    expect(items[1]!.status).toBe("ok");
    expect(JSON.parse(job.result_json!).summary).toContain("1 failed: line-001");
  });

  it("marks only the refused line failed when Cartesia rejects it", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(3) });
    const c = fakeCartesia();
    c.queue.set("บทที่ 2", [() => errorBody(400, "voice_not_found", "Voice not found")]);
    const svc = services(c);
    await begin(svc.runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    const items = (await outputsOf(id)).items;
    expect(items.map((i) => i.status)).toEqual(["ok", "errored", "ok"]);
    expect(items[1]!.note).toBe("Cartesia 400 voice_not_found: Error: Voice not found");
    expect(items[1]!.files).toEqual([]);
    expect(await ledgerSum(id)).toBe(2 * creditsFor("บทที่ 1"));
  });

  it("stops at the monthly cap with the lines done so far", async () => {
    // 100,000 credit cap in the test config; leave room for exactly two lines.
    await db.prepare("INSERT INTO service_ledger (entry_id, service, job_id, kind, amount, created_at) VALUES ('old', 'cartesia', 'j0', 'tts', ?, ?)")
      .bind(100_000 - 2 * creditsFor("บทที่ 1"), T0 - 1000).run();
    const { id } = await approvedVoice({ cast: CAST, lines: lines(5) });
    const c = fakeCartesia();
    await begin(services(c).runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(c.tts()).toHaveLength(2);
    const items = (await outputsOf(id)).items;
    expect(items.map((i) => i.status)).toEqual(["ok", "ok", "skipped", "skipped", "skipped"]);
    expect(items[2]!.note).toContain("cartesia monthly cap reached");
    expect(JSON.parse(job.result_json!).summary).toContain("3 not voiced: cartesia monthly cap reached");
  });

  it("fails without calling Cartesia when the month is already used up", async () => {
    await db.prepare("INSERT INTO service_ledger (entry_id, service, job_id, kind, amount, created_at) VALUES ('old', 'cartesia', 'j0', 'tts', 100000, ?)").bind(T0 - 1000).run();
    const { id } = await approvedVoice({ cast: CAST, lines: lines(2) });
    const c = fakeCartesia();
    await begin(services(c).runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("monthly cap");
    expect(c.tts()).toHaveLength(0);
    expect(await ledger(id)).toEqual([]);
  });

  it("stops at the job's own ceiling", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(3) });
    // Something already spent part of this job's ceiling: only one more line fits.
    await db.prepare("INSERT INTO service_ledger (entry_id, service, job_id, kind, amount, created_at) VALUES ('pre', 'cartesia', ?, 'tts', ?, ?)")
      .bind(id, 2 * creditsFor("บทที่ 1"), T0).run();
    const c = fakeCartesia();
    await begin(services(c).runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(c.tts()).toHaveLength(1);
    const items = (await outputsOf(id)).items;
    expect(items.filter((i) => i.status === "ok")).toHaveLength(1);
    expect(items.filter((i) => i.status === "skipped")).toHaveLength(2);
    expect(items.find((i) => i.status === "skipped")!.note).toContain("this job's cartesia cap is reached");
  });

  it("stops when Cartesia reports the account is out of credits", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(4) });
    const c = fakeCartesia();
    c.queue.set("บทที่ 2", [() => errorBody(402, "quota_exceeded", "You have run out of credits")]);
    await begin(services(c).runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    const items = (await outputsOf(id)).items;
    expect(items.filter((i) => i.status === "skipped").length).toBeGreaterThanOrEqual(2);
    expect(items[1]!.note).toContain("out of credits");
    expect(c.tts().length).toBeLessThanOrEqual(3);
  });

  it("stops when the owner's stop-all switch is on", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(45) });
    const c = fakeCartesia();
    const svc = services(c);
    await begin(svc.runner, id);
    await db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('kill_switch', 'true', ?)").bind(T0).run();
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(c.tts()).toHaveLength(40);
    const items = (await outputsOf(id)).items;
    expect(items.filter((i) => i.status === "skipped")).toHaveLength(5);
    expect(JSON.parse(job.result_json!).summary).toContain("stop-all switch");
  });

  it("fails the job when Cartesia rejects the key, keeping finished lines", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(4) });
    const c = fakeCartesia();
    c.queue.set("บทที่ 3", [() => errorBody(401, null, "Invalid API key")]);
    await begin(services(c).runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("rejected the API key");
    expect((await outputsOf(id)).items.filter((i) => i.status === "ok").length).toBeGreaterThanOrEqual(2);
    // The lines voiced before the failure were checkpointed as they finished.
    expect(JSON.parse(job.progress_json!).done).toBeGreaterThanOrEqual(2);
  });

  it("fails before reserving anything when no Cartesia key is set", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(2) });
    const c = fakeCartesia();
    await begin(services(c, { ...env, CARTESIA_API_KEY: undefined } as typeof env).runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("not_configured");
    expect(c.calls).toHaveLength(0);
    expect(await ledger(id)).toEqual([]);
  });

  it("never pays twice for a line whose audio was stored before a round was cut off", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(2) });
    await env.RESULTS.put(`results/${id}/audio/line-001.mp3`, mp3(), { httpMetadata: { contentType: "audio/mpeg" } });
    const c = fakeCartesia();
    await begin(services(c).runner, id);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect(c.tts().map((x) => (x.body as { transcript: string }).transcript)).toEqual(["บทที่ 2"]);
    expect((await outputsOf(id)).items[0]).toMatchObject({ status: "ok", files: [{ key: `results/${id}/audio/line-001.mp3`, bytes: 1620 }] });
  });

  it("gives up after too many rounds instead of retrying forever", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(1) });
    await db.prepare("UPDATE jobs SET status = 'running', state_json = ? WHERE id = ?")
      .bind(JSON.stringify({ stage: "voice", ticks: 26, attempts: {} }), id).run();
    const c = fakeCartesia();
    await tick(services(c).runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("gave up after 26 rounds");
    expect(c.tts()).toHaveLength(0);
  });
});

describe("voice.lines: interrupted invocations", () => {
  it("start() makes no outside call and only queues the job", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(3), save_to_repo: true });
    const c = fakeCartesia();
    await startJob(services(c).runner, id);
    expect(c.calls).toHaveLength(0);
    expect(await ledger(id)).toEqual([]);
    expect((await env.RESULTS.list({ prefix: `results/${id}/` })).objects).toEqual([]);
    const job = await getJob(db, id);
    expect(job.status).toBe("running");
    expect(JSON.parse(job.state_json!)).toEqual({ stage: "voice", ticks: 0, attempts: {} });
    expect(JSON.parse(job.progress_json!)).toMatchObject({ done: 0, total: 3 });
  });

  it("rebuilds a round with no saved state from what is already stored", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(3) });
    // A start or round that was killed: running, no state, one line already paid for and stored.
    await db.prepare("UPDATE jobs SET status = 'running', state_json = NULL, progress_json = NULL WHERE id = ?").bind(id).run();
    await env.RESULTS.put(`results/${id}/audio/line-002.mp3`, mp3(), { httpMetadata: { contentType: "audio/mpeg" } });
    const c = fakeCartesia();
    await tick(services(c).runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(transcripts(c).sort()).toEqual(["บทที่ 1", "บทที่ 3"]);
    const items = (await outputsOf(id)).items;
    expect(items.map((i) => i.status)).toEqual(["ok", "ok", "ok"]);
    expect(items[1]!.note).toContain("recovered after an interrupted round");
  });

  it("treats an unreadable or partial state as a fresh one", async () => {
    for (const bad of ["{", "[]", JSON.stringify({ stage: "voice" })]) {
      const { id } = await approvedVoice({ cast: CAST, lines: lines(1) });
      await db.prepare("UPDATE jobs SET status = 'running', state_json = ? WHERE id = ?").bind(bad, id).run();
      const c = fakeCartesia();
      await tick(services(c).runner);
      expect((await getJob(db, id)).status).toBe("succeeded");
      expect(c.tts()).toHaveLength(1);
    }
  });

  it("checkpoints after every stored line, with the line paid for and stored first", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(5) });
    const c = fakeCartesia();
    const svc = services(c);
    await startJob(svc.runner, id);
    const job = await getJob(db, id);
    const type = buildRegistry().get("voice.lines")!;
    const ctx = await svc.makeContext(job, type);
    const seen: { done: number; charged: number; stored: number; attempts: unknown }[] = [];
    const checkpoint: JobContext["checkpoint"] = async (step) => {
      const audio = await env.RESULTS.list({ prefix: `results/${id}/audio/` });
      seen.push({ done: step.progress!.done, charged: (await ledger(id)).length, stored: audio.objects.length, attempts: (step.state as { attempts: unknown }).attempts });
    };
    const step: JobStep = await type.onTick(job, { ...ctx, checkpoint });
    expect(step.finish?.status).toBe("succeeded");
    // One checkpoint per finished line (two run at once, so a count may repeat).
    expect(seen).toHaveLength(5);
    expect(seen.map((s) => s.done)).toEqual([...seen.map((s) => s.done)].sort((a, b) => a - b));
    expect(seen.at(-1)!.done).toBe(5);
    for (const s of seen) {
      expect(s.stored).toBeGreaterThanOrEqual(s.done);
      expect(s.charged).toBeGreaterThanOrEqual(s.done);
    }
    expect(seen[0]!.attempts).toEqual({});
  });

  it("starts no new line after about three minutes in one round", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(10) });
    const c = fakeCartesia();
    const svc = services(c);
    let clock = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    // Each line takes 100 s: two calls at a time, so the round stops after the first two.
    c.queue.set("บทที่ 1", [() => { clock += 100_000; return new Response(mp3()); }]);
    c.queue.set("บทที่ 2", [() => { clock += 100_000; return new Response(mp3()); }]);
    await begin(svc.runner, id);
    let job = await getJob(db, id);
    expect(job.status).toBe("running");
    expect(c.tts()).toHaveLength(2);
    expect(JSON.parse(job.progress_json!)).toMatchObject({ done: 2, total: 10 });

    vi.restoreAllMocks();
    await tick(svc.runner);
    job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(c.tts()).toHaveLength(10);
  });
});

describe("voice.lines: audio already paid for", () => {
  it("retries storing the audio from memory instead of calling Cartesia again", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(2) });
    const c = fakeCartesia();
    const key = `results/${id}/audio/line-001.mp3`;
    const r2 = flakyResults((k, n) => k === key && n <= 2);
    await begin(services(c, { ...env, RESULTS: r2.bucket } as typeof env).runner, id);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect(r2.puts.get(key)).toBe(3);
    expect(transcripts(c).filter((t) => t === "บทที่ 1")).toHaveLength(1);
    expect((await outputsOf(id)).items.map((i) => i.status)).toEqual(["ok", "ok"]);
  });

  it("marks the line failed, without a second call, when storing keeps failing", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(2) });
    const c = fakeCartesia();
    const key = `results/${id}/audio/line-001.mp3`;
    const r2 = flakyResults((k) => k === key);
    const svc = services(c, { ...env, RESULTS: r2.bucket } as typeof env);
    await begin(svc.runner, id);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(r2.puts.get(key)).toBe(3);
    expect(transcripts(c).filter((t) => t === "บทที่ 1")).toHaveLength(1);
    const items = (await outputsOf(id)).items;
    expect(items[0]).toMatchObject({ status: "errored" });
    expect(items[0]!.note).toContain("storing the audio failed 3 times");
    expect(await ledgerSum(id)).toBe(2 * creditsFor("บทที่ 1"));
  });

  it("does not call again for a billed 200 with empty audio", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(2) });
    const c = fakeCartesia();
    c.queue.set("บทที่ 1", [() => new Response(new Uint8Array(0), { headers: { "content-type": "audio/mpeg" } })]);
    const svc = services(c);
    await begin(svc.runner, id);
    await tick(svc.runner);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect(transcripts(c).filter((t) => t === "บทที่ 1")).toHaveLength(1);
    const items = (await outputsOf(id)).items;
    expect(items[0]).toMatchObject({ status: "errored" });
    expect(items[0]!.note).toContain("empty audio");
    expect(items[0]!.note).toContain(`${creditsFor("บทที่ 1")} credits`);
    expect(await ledgerSum(id)).toBe(2 * creditsFor("บทที่ 1")); // the empty answer was billed
  });

  it("does not call again when the audio download is cut off", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(2) });
    const c = fakeCartesia();
    const broken = () => new Response(new ReadableStream({ start(ctl) { ctl.enqueue(new Uint8Array(10)); ctl.error(new Error("connection reset")); } }), { headers: { "content-type": "audio/mpeg" } });
    c.queue.set("บทที่ 1", [broken]);
    await begin(services(c).runner, id);
    expect((await getJob(db, id)).status).toBe("succeeded");
    expect(transcripts(c).filter((t) => t === "บทที่ 1")).toHaveLength(1);
    const items = (await outputsOf(id)).items;
    expect(items[0]).toMatchObject({ status: "errored" });
    expect(items[0]!.note).toContain("download was cut off");
    expect(await ledgerSum(id)).toBe(2 * creditsFor("บทที่ 1"));
  });

  it("releases a timeout before any answer and retries it; counts a broken connection as charged", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(3) });
    const c = fakeCartesia();
    c.queue.set("บทที่ 1", [() => { const e = new Error("timed out"); e.name = "TimeoutError"; throw e; }]);
    c.queue.set("บทที่ 2", [() => { throw new TypeError("Network connection lost."); }]);
    const svc = services(c);
    await begin(svc.runner, id);
    let job = await getJob(db, id);
    expect(job.status).toBe("running");
    expect(JSON.parse(job.state_json!).attempts).toEqual({ "line-001": 1 });
    await tick(svc.runner);
    job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(transcripts(c).filter((t) => t === "บทที่ 1")).toHaveLength(2);
    expect(transcripts(c).filter((t) => t === "บทที่ 2")).toHaveLength(1);
    const items = (await outputsOf(id)).items;
    expect(items.map((i) => i.status)).toEqual(["ok", "errored", "ok"]);
    expect(items[1]!.note).toContain("counted as charged");
    // Lines 1 and 3 voiced, line 2 counted; the timed-out try was released.
    expect(await ledgerSum(id)).toBe(3 * creditsFor("บทที่ 1"));
  });
});

describe("voice.lines: save_to_repo", () => {
  it("commits the audio and script.json to the job branch, splitting large sets over rounds", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(250), save_to_repo: true });
    const c = fakeCartesia();
    const svc = services(c);
    await startJob(svc.runner, id);
    for (let i = 0; i < 7; i++) await tick(svc.runner); // 250 lines at 40 a round
    let job = await getJob(db, id);
    expect(job.status).toBe("running");
    expect(c.github).toHaveLength(0);

    await tick(svc.runner); // first commit: script.json + 199 files
    const trees = () => c.github.filter((x) => x.url.endsWith("/git/trees"));
    expect(trees()).toHaveLength(1);
    const tree1 = (trees()[0]!.body as { tree: { path: string; sha?: string; content?: string }[] }).tree;
    expect(tree1).toHaveLength(200);
    expect(tree1[0]!.path).toBe(`forge/voice/${id}/script.json`);
    const manifest = JSON.parse(tree1[0]!.content!) as { lines: { id: string; speaker: string; file: string }[] };
    expect(manifest.lines[0]).toMatchObject({ id: "line-001", speaker: "หลี่ เฟย", file: "line-001.mp3" });
    expect(tree1[1]).toMatchObject({ path: `forge/voice/${id}/line-001.mp3` });
    expect(tree1[1]!.sha).toBeDefined();
    expect(c.github.filter((x) => x.url.endsWith("/pulls"))).toHaveLength(1);

    await tick(svc.runner); // second commit: the other 51 files
    job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(trees()).toHaveLength(2);
    expect((trees()[1]!.body as { tree: unknown[] }).tree).toHaveLength(51);
    expect(c.github.filter((x) => x.method === "PATCH")).toHaveLength(1);
    const result = JSON.parse(job.result_json!) as JobResult;
    expect(result.branch).toBe(`forge/${id}`);
    expect(result.pr_url).toBe("https://github.com/owner/wuxia-game/pull/7");
    expect(result.files).toHaveLength(251);
    expect(result.summary).toContain(`Saved 251 files to forge/${id}`);
  });

  it("does not fail the job when the commit fails", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(2), save_to_repo: true });
    const c = fakeCartesia();
    c.failCommit = true;
    const svc = services(c);
    await begin(svc.runner, id);
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    const result = JSON.parse(job.result_json!) as JobResult;
    expect(result.summary).toContain("saving to the game repo failed");
    expect(result.branch).toBeUndefined();
  });
  it("hands the commit lazily loaded files and keeps files over 10 MB in Forge", async () => {
    const { id } = await approvedVoice({ cast: CAST, lines: lines(3), save_to_repo: true });
    const c = fakeCartesia();
    const svc = services(c);
    await begin(svc.runner, id); // voiced; next round saves
    expect(JSON.parse((await getJob(db, id)).state_json!).stage).toBe("save");
    await env.RESULTS.put(`results/${id}/audio/line-002.mp3`, new Uint8Array(10_000_001));
    const job = await getJob(db, id);
    const type = buildRegistry().get("voice.lines")!;
    const ctx = await svc.makeContext(job, type);
    let handed: FileWrite[] = [];
    const github = { ...ctx.github, writeFiles: async (files: FileWrite[]) => {
      handed = files;
      return { branch: `forge/${id}`, commit: "c1", pr_url: null, files: files.map((f) => f.path) };
    } };
    const step = await type.onTick(job, { ...ctx, github });
    expect(handed.map((f) => f.path)).toEqual([`forge/voice/${id}/script.json`, `forge/voice/${id}/line-001.mp3`, `forge/voice/${id}/line-003.mp3`]);
    const audio = handed[1]!;
    expect(audio.bytes).toBeUndefined();
    if (audio.load === undefined) throw new Error("expected a lazily loaded file");
    expect(audio.size).toBe(1620);
    expect((await audio.load()).byteLength).toBe(1620);
    expect(step.finish?.status).toBe("succeeded");
    expect((step.finish as { result: JobResult }).result.summary).toContain("not saved (over 10 MB, kept in Forge): line-002");
  });
});

describe("Cartesia voices", () => {
  const voice = (id: string, name: string, gender: string, language: string, accents: { locale: string; is_native: boolean }[]) =>
    ({ id, name, gender, language, tagline: "Tag", description: "Desc", is_owner: false, status: "active", access: "public", accents: accents.map((a) => ({ accent: "x", ...a })) });

  it("reads every page, marks native speakers and lists them first", async () => {
    const fake = fakeFetch((call) => {
      const u = new URL(call.url);
      expect(u.pathname).toBe("/voices");
      expect(call.headers.get("cartesia-version")).toBe("2026-08-14");
      expect(u.searchParams.get("language")).toBe("th");
      if (!u.searchParams.get("starting_after")) {
        return Response.json({ data: [voice(DARIUS, "Darius", "masculine", "en", [{ locale: "en-US", is_native: true }, { locale: "th-TH", is_native: false }])], has_more: true, next_page: DARIUS });
      }
      expect(u.searchParams.get("starting_after")).toBe(DARIUS);
      return Response.json({ data: [voice(CHAKRIT, "Chakrit", "masculine", "th", [{ locale: "th-TH", is_native: true }]), { id: "bad" }], has_more: false, next_page: null });
    });
    const gw = new CartesiaGateway({ db, apiKey: "k", monthlyCapCredits: 100, fetch: fake.fetch, now: () => T0 });
    const voices = await gw.voices("th");
    expect(voices).toEqual([
      { id: CHAKRIT, name: "Chakrit", description: "Tag: Desc", gender: "masculine", language: "th", native: true },
      { id: DARIUS, name: "Darius", description: "Tag: Desc", gender: "masculine", language: "en", native: false },
    ]);
    expect(fake.calls).toHaveLength(2);
  });

  it("needs the key", async () => {
    const gw = new CartesiaGateway({ db, apiKey: undefined, monthlyCapCredits: 100, fetch: fakeFetch(() => new Response()).fetch, now: () => T0 });
    await expect(gw.voices("th")).rejects.toThrow(/CARTESIA_API_KEY is not set/);
  });
});
