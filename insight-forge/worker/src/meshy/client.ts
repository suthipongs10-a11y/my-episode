import { getSettings } from "../core/budget";
import { ForgeError } from "../core/errors";
import type { MeshyTaskV2, MeshyV2Kind } from "../core/registry";
import { assertRunning } from "../meter/ledger";

/**
 * The only module that talks to the Meshy API (CLAUDE.md rule 2).
 *
 * Meshy bills in credits, not dollars, so its spending sits outside the Claude
 * ledger and has its own two ceilings: a monthly cap fixed at deploy time and
 * a per-job cap set in the order. Credits are reserved in meshy_ledger before
 * a task is created, in one statement that checks both ceilings, and a failed
 * task is settled back to zero because Meshy refunds it.
 */

export type MeshyKind = "image-to-3d" | "rigging" | "animations";

/** Credits per call (docs.meshy.ai/en/api/pricing, checked 13 Dec 2026). */
export const MESHY_CREDITS = {
  model: 30,
  rig: 5,
  perAction: 3,
} as const;

export interface MeshyTask {
  id: string;
  status: "PENDING" | "IN_PROGRESS" | "SUCCEEDED" | "FAILED" | "CANCELED" | string;
  progress: number;
  consumed_credits?: number;
  task_error?: { message?: string } | null;
  model_urls?: Record<string, string>;
  result?: Record<string, unknown> | null;
}

export interface CatalogEntry {
  action_id: number;
  name: string;
  category: string;
  sub_category: string;
  preview_url: string;
}

export interface MeshyDeps {
  db: D1Database;
  apiKey: string | undefined;
  /** Deploy-time monthly credit ceiling. Missing or unusable = 0: fail closed. */
  monthlyCapCredits: number;
  fetch: typeof fetch;
  now: () => number;
  baseURL?: string;
}

/** A Meshy file larger than the caller's limit; nothing was buffered past the limit. */
export class FileTooLargeError extends ForgeError {
  constructor(readonly bytes: number, readonly maxBytes: number) {
    super("file_too_large", `the file is over ${(maxBytes / 1_000_000).toFixed(0)} MB (at least ${(bytes / 1_000_000).toFixed(1)} MB)`, 413);
  }
}

export class CreditError extends ForgeError {
  constructor(message: string) {
    super("budget_exceeded", message, 402);
  }
}

/**
 * A v2 refusal worth trying again on a later round: a 429 (rate limit or the
 * plan's concurrent task limit), a 5xx, or a read that got no answer.
 * `meshyCode` is Meshy's error code, e.g. pending_task_limit_reached.
 */
export class MeshyBusyError extends ForgeError {
  constructor(message: string, readonly meshyCode: string) {
    super("upstream_busy", message, 503, { meshy_code: meshyCode });
  }
}

/** A v2 task that no longer exists or never could (404 task_not_found, 400 request_invalid): terminal for that step. */
export class MeshyTaskGoneError extends ForgeError {
  constructor(message: string) {
    super("task_gone", message, 404);
  }
}

/**
 * A v2 create that got no usable answer. The task may exist and be billed, so
 * its credits stay reserved and the create must not be sent again.
 */
export class MeshyNoAnswerError extends ForgeError {
  constructor(message: string) {
    super("upstream_no_answer", message, 502);
  }
}

const V2_KINDS: readonly MeshyV2Kind[] = ["text-to-3d", "image-to-3d", "multi-image-to-3d", "retexture", "remesh"];
const TASK_ID = /^[0-9a-f-]{8,64}$/i;
/** Meshy's recommended client timeouts (docs.meshy.ai/api/task-lifecycle). */
const CREATE_TIMEOUT_MS = 60_000;
const READ_TIMEOUT_MS = 30_000;
/** A whole v2 file download, body included (GLBs are at most 20 MB). */
const DOWNLOAD_TIMEOUT_MS = 120_000;

/** Maps a v2 error answer ({type, code, message}) to the error a job type acts on. */
function v2Error(status: number, data: unknown): ForgeError {
  const body = (typeof data === "object" && data !== null ? data : {}) as { code?: unknown; message?: unknown };
  const code = typeof body.code === "string" ? body.code : "";
  const message = `Meshy: ${typeof body.message === "string" && body.message ? body.message : `HTTP ${status}`}`.slice(0, 300);
  // The input must change: the item fails, the job goes on.
  if (code.startsWith("moderation_blocked")) return new ForgeError("invalid", message, 400, { meshy_code: code });
  // Out of Meshy credits (or, on an unlimited plan, of credit-free tasks): stop spending.
  if (status === 402 || code === "concurrent_task_limit_reached") return new CreditError(`${message} (out of Meshy credits)`);
  if (status === 429 || status >= 500) return new MeshyBusyError(message, code || `http_${status}`);
  // Key, IP, scope or team problems: no retry fixes these.
  if (status === 401 || status === 403) return new ForgeError("not_configured", `${message} (check the Meshy key and its permissions)`, 503, { meshy_code: code });
  return new ForgeError("upstream", message, 502, { meshy_code: code });
}

export function parseCreditCap(raw: string | undefined): number {
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= 1_000_000 ? n : 0;
}

const monthStart = (now: number) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};

/** Files Meshy hands back are fetched only from its asset hosts. */
const ASSET_HOST = /^https:\/\/(assets|cdn)\.meshy\.ai\//;

export class MeshyGateway {
  constructor(private readonly deps: MeshyDeps) {}

  private get base() {
    return (this.deps.baseURL ?? "https://api.meshy.ai").replace(/\/$/, "");
  }

  private async request(method: string, path: string, body?: unknown): Promise<unknown> {
    if (!this.deps.apiKey) throw new ForgeError("not_configured", "MESHY_API_KEY is not set on the Worker", 503);
    const res = await this.deps.fetch(`${this.base}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.deps.apiKey}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = JSON.parse(text);
    } catch {
      // keep null
    }
    if (!res.ok) {
      const message = (data as { message?: string } | null)?.message ?? `HTTP ${res.status}`;
      throw new ForgeError("upstream", `Meshy: ${message}`.slice(0, 300), 502);
    }
    return data;
  }

  async monthSpent(): Promise<number> {
    const row = await this.deps.db
      .prepare("SELECT COALESCE(SUM(credits), 0) AS c FROM meshy_ledger WHERE created_at >= ?1")
      .bind(monthStart(this.deps.now()))
      .first<{ c: number }>();
    return row?.c ?? 0;
  }

  async jobSpent(jobId: string): Promise<number> {
    const row = await this.deps.db.prepare("SELECT COALESCE(SUM(credits), 0) AS c FROM meshy_ledger WHERE job_id = ?1").bind(jobId).first<{ c: number }>();
    return row?.c ?? 0;
  }

  /**
   * Reserves `credits` for a job against both ceilings, then creates the task.
   * The reservation is removed again if Meshy refuses the request.
   */
  async create(jobId: string, jobCapCredits: number, kind: MeshyKind, body: Record<string, unknown>, credits: number): Promise<string> {
    const hold = await this.reserve(jobId, jobCapCredits, kind, credits);
    try {
      const data = (await this.request("POST", `/openapi/v1/${kind}`, body)) as { result?: string };
      if (typeof data?.result !== "string") throw new ForgeError("upstream", "Meshy returned no task id", 502);
      await this.deps.db.prepare("UPDATE meshy_ledger SET task_id = ?1 WHERE task_id = ?2").bind(data.result, hold).run();
      return data.result;
    } catch (e) {
      await this.release(hold);
      throw e;
    }
  }

  /**
   * Checks the kill switch, then reserves `credits` for a job against both
   * ceilings in one statement. Returns the hold's row id, or throws without
   * reserving anything.
   */
  private async reserve(jobId: string, jobCapCredits: number, kind: string, credits: number): Promise<string> {
    if ((await getSettings(this.deps.db)).kill_switch) {
      throw new ForgeError("kill_switch", "the owner's stop-all switch is on; no Meshy calls are made", 409);
    }
    const now = this.deps.now();
    const hold = `hold-${crypto.randomUUID()}`;
    const res = await this.deps.db
      .prepare(
        `INSERT INTO meshy_ledger (task_id, job_id, kind, credits, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5
         WHERE (SELECT COALESCE(SUM(credits), 0) FROM meshy_ledger WHERE created_at >= ?6) + ?4 <= ?7
           AND (SELECT COALESCE(SUM(credits), 0) FROM meshy_ledger WHERE job_id = ?2) + ?4 <= ?8
           AND EXISTS (SELECT 1 FROM jobs WHERE id = ?2 AND status = 'running')`,
      )
      .bind(hold, jobId, kind, credits, now, monthStart(now), this.deps.monthlyCapCredits, jobCapCredits)
      .run();
    if (res.meta.changes !== 1) {
      await assertRunning(this.deps.db, jobId, "Meshy");
      const [month, job] = await Promise.all([this.monthSpent(), this.jobSpent(jobId)]);
      throw new CreditError(
        month + credits > this.deps.monthlyCapCredits
          ? `Meshy monthly credit cap reached (${month} of ${this.deps.monthlyCapCredits} used, this step needs ${credits})`
          : `this job's credit cap is reached (${job} of ${jobCapCredits} used, this step needs ${credits})`,
      );
    }
    return hold;
  }

  private async release(hold: string): Promise<void> {
    await this.deps.db.prepare("DELETE FROM meshy_ledger WHERE task_id = ?1").bind(hold).run();
  }

  async get(kind: MeshyKind, taskId: string): Promise<MeshyTask> {
    if (!/^[0-9a-f-]{8,64}$/i.test(taskId)) throw new ForgeError("invalid", "bad Meshy task id", 400);
    const task = (await this.request("GET", `/openapi/v1/${kind}/${taskId}`)) as MeshyTask;
    // Settle the reservation to what Meshy actually charged (0 for a failed task).
    if (task.status === "SUCCEEDED" && typeof task.consumed_credits === "number") {
      await this.settle(taskId, task.consumed_credits);
    } else if (task.status === "FAILED" || task.status === "CANCELED") {
      await this.settle(taskId, 0);
    }
    return task;
  }

  private async settle(taskId: string, credits: number) {
    // Never raise a reservation: the reserved price is the most a task may cost.
    await this.deps.db.prepare("UPDATE meshy_ledger SET credits = MIN(credits, ?1) WHERE task_id = ?2").bind(Math.max(0, Math.round(credits)), taskId).run();
  }

  /**
   * Downloads a file a finished task produced. With maxBytes (the v2 path), a
   * larger file throws FileTooLargeError before it is buffered whole (the
   * Worker has 128 MB of memory), and the whole download, body included, is
   * aborted after DOWNLOAD_TIMEOUT_MS so a stalled file cannot hold a round.
   * Without maxBytes (v1 sprites) it behaves as before.
   */
  async download(url: string, maxBytes?: number): Promise<ArrayBuffer> {
    if (!ASSET_HOST.test(url)) throw new ForgeError("upstream", "Meshy returned a file outside its asset hosts", 502);
    if (maxBytes === undefined) {
      const res = await this.deps.fetch(url);
      if (!res.ok) throw new ForgeError("upstream", `Meshy file download failed: HTTP ${res.status}`, 502);
      return res.arrayBuffer();
    }
    try {
      return await this.downloadBounded(url, maxBytes);
    } catch (e) {
      if (e instanceof ForgeError) throw e;
      const name = (e as { name?: unknown } | null)?.name;
      if (name === "TimeoutError" || name === "AbortError") {
        throw new ForgeError("upstream", `Meshy file download did not finish within ${DOWNLOAD_TIMEOUT_MS / 1000} s`, 504);
      }
      throw new ForgeError("upstream", `Meshy file download failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300), 502);
    }
  }

  private async downloadBounded(url: string, maxBytes: number): Promise<ArrayBuffer> {
    const res = await this.deps.fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!res.ok) throw new ForgeError("upstream", `Meshy file download failed: HTTP ${res.status}`, 502);
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel();
      throw new FileTooLargeError(declared, maxBytes);
    }
    if (!res.body) return new ArrayBuffer(0);
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new FileTooLargeError(total, maxBytes);
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.byteLength;
    }
    return out.buffer;
  }

  /** One Meshy API v2 request. Throws only when no HTTP answer arrived (network error or timeout). */
  private async requestV2(method: "GET" | "POST", path: string, body: unknown, timeoutMs: number): Promise<{ ok: boolean; status: number; data: unknown }> {
    const res = await this.deps.fetch(`${this.base}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.deps.apiKey}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = JSON.parse(text);
    } catch {
      // keep null
    }
    return { ok: res.ok, status: res.status, data };
  }

  /**
   * Meshy API v2 create (POST /openapi/v2/{kind}). Reserves `credits` against
   * the job's cap and the monthly cap first, exactly as create() does, then
   * swaps the hold row's id to the task id and settles it at once to what
   * Meshy says it charged. A refusal with an HTTP answer releases the hold; a
   * request that got no answer keeps it, because the task may exist and be
   * billed, and must not be sent again (MeshyNoAnswerError).
   */
  async createTask(jobId: string, jobCapCredits: number, kind: MeshyV2Kind, body: Record<string, unknown>, credits: number): Promise<string> {
    if (!this.deps.apiKey) throw new ForgeError("not_configured", "MESHY_API_KEY is not set on the Worker", 503);
    if (!V2_KINDS.includes(kind)) throw new ForgeError("invalid", `unknown Meshy v2 task kind ${String(kind)}`, 400);
    if (!Number.isInteger(credits) || credits <= 0) throw new ForgeError("internal", "a Meshy reservation must be a positive integer", 500);
    const hold = await this.reserve(jobId, jobCapCredits, kind, credits);
    let res: { ok: boolean; status: number; data: unknown };
    try {
      res = await this.requestV2("POST", `/openapi/v2/${kind}`, body, CREATE_TIMEOUT_MS);
    } catch {
      throw new MeshyNoAnswerError(`Meshy ${kind}: no answer to the create request; its ${credits} credits stay reserved in case the task was made`);
    }
    if (!res.ok) {
      await this.release(hold);
      throw v2Error(res.status, res.data);
    }
    const data = (res.data ?? {}) as { id?: unknown; result?: unknown; consumed_credits?: unknown };
    const id = typeof data.id === "string" ? data.id : typeof data.result === "string" ? data.result : null;
    if (id === null || !TASK_ID.test(id)) {
      // Meshy accepted the request, so a task probably exists: keep the hold.
      throw new MeshyNoAnswerError(`Meshy ${kind}: accepted but returned no usable task id; its ${credits} credits stay reserved`);
    }
    await this.deps.db.prepare("UPDATE meshy_ledger SET task_id = ?1 WHERE task_id = ?2").bind(id, hold).run();
    // Settle to the charge Meshy already reports. A 0 here is not trusted: a
    // task that later fails is settled to 0 when read, and one that succeeds
    // would otherwise stay under-recorded, since settling never raises a row.
    if (typeof data.consumed_credits === "number" && data.consumed_credits > 0) await this.settle(id, data.consumed_credits);
    return id;
  }

  /**
   * Meshy API v2 read (GET /openapi/v2/tasks/{id}). Settles the task's hold to
   * consumed_credits when it succeeded (left as reserved while Meshy reports
   * null, so the next read settles it) and to 0 when it failed. An unknown,
   * expired or malformed id throws MeshyTaskGoneError; a missing answer, 429
   * or 5xx throws MeshyBusyError, to be read again later.
   */
  async getTask(taskId: string): Promise<MeshyTaskV2> {
    if (!TASK_ID.test(taskId)) throw new MeshyTaskGoneError("bad Meshy task id");
    if (!this.deps.apiKey) throw new ForgeError("not_configured", "MESHY_API_KEY is not set on the Worker", 503);
    let res: { ok: boolean; status: number; data: unknown };
    try {
      res = await this.requestV2("GET", `/openapi/v2/tasks/${taskId}`, undefined, READ_TIMEOUT_MS);
    } catch {
      throw new MeshyBusyError("Meshy did not answer a task read", "no_answer");
    }
    if (!res.ok) {
      if (res.status === 404 || res.status === 400) {
        const message = (res.data as { message?: unknown } | null)?.message;
        throw new MeshyTaskGoneError(`Meshy task ${taskId} is gone: ${typeof message === "string" ? message : `HTTP ${res.status}`}`.slice(0, 300));
      }
      throw v2Error(res.status, res.data);
    }
    const task = res.data as MeshyTaskV2 | null;
    if (typeof task !== "object" || task === null || typeof task.status !== "string") throw new MeshyBusyError("Meshy returned an unreadable task", "bad_body");
    if (task.status === "SUCCEEDED" && typeof task.consumed_credits === "number") {
      await this.settle(taskId, task.consumed_credits);
    } else if (task.status === "FAILED" || task.status === "CANCELED") {
      await this.settle(taskId, 0);
    }
    return task;
  }

  async library(): Promise<Map<string, string>> {
    const rows = await this.deps.db.prepare("SELECT action_id, r2_key FROM anim_library").all<{ action_id: string; r2_key: string }>();
    return new Map(rows.results.map((r) => [r.action_id, r.r2_key]));
  }

  async addToLibrary(jobId: string, entry: { action_id: string; name: string; r2_key: string }): Promise<void> {
    await this.deps.db
      .prepare("INSERT OR IGNORE INTO anim_library (action_id, name, r2_key, job_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5)")
      .bind(entry.action_id, entry.name.slice(0, 120), entry.r2_key, jobId, this.deps.now())
      .run();
  }

  /** The biped animation library. Free to read. */
  async catalog(): Promise<CatalogEntry[]> {
    const data = (await this.request("GET", "/openapi/v1/animations/library")) as unknown;
    const list = Array.isArray(data) ? data : ((data as { result?: unknown[] } | null)?.result ?? []);
    return (list as Record<string, unknown>[])
      .filter((a) => a.rig_type === "biped" && typeof a.action_id === "number")
      .map((a) => ({
        action_id: a.action_id as number,
        name: String(a.name ?? ""),
        category: String(a.category ?? ""),
        sub_category: String(a.sub_category ?? ""),
        preview_url: typeof a.preview_url === "string" && ASSET_HOST.test(a.preview_url) ? a.preview_url : "",
      }));
  }
}
