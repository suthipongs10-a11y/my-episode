import { getSettings } from "../core/budget";
import { ForgeError } from "../core/errors";
import type { MeshyTaskV2, MeshyV2Kind } from "../core/registry";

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

export class CreditError extends ForgeError {
  constructor(message: string) {
    super("budget_exceeded", message, 402);
  }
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
           AND (SELECT COALESCE(SUM(credits), 0) FROM meshy_ledger WHERE job_id = ?2) + ?4 <= ?8`,
      )
      .bind(hold, jobId, kind, credits, now, monthStart(now), this.deps.monthlyCapCredits, jobCapCredits)
      .run();
    if (res.meta.changes !== 1) {
      const [month, job] = await Promise.all([this.monthSpent(), this.jobSpent(jobId)]);
      throw new CreditError(
        month + credits > this.deps.monthlyCapCredits
          ? `Meshy monthly credit cap reached (${month} of ${this.deps.monthlyCapCredits} used, this step needs ${credits})`
          : `this job's credit cap is reached (${job} of ${jobCapCredits} used, this step needs ${credits})`,
      );
    }
    try {
      const data = (await this.request("POST", `/openapi/v1/${kind}`, body)) as { result?: string };
      if (typeof data?.result !== "string") throw new ForgeError("upstream", "Meshy returned no task id", 502);
      await this.deps.db.prepare("UPDATE meshy_ledger SET task_id = ?1 WHERE task_id = ?2").bind(data.result, hold).run();
      return data.result;
    } catch (e) {
      await this.deps.db.prepare("DELETE FROM meshy_ledger WHERE task_id = ?1").bind(hold).run();
      throw e;
    }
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

  /** Downloads a file a finished task produced. */
  async download(url: string): Promise<ArrayBuffer> {
    if (!ASSET_HOST.test(url)) throw new ForgeError("upstream", "Meshy returned a file outside its asset hosts", 502);
    const res = await this.deps.fetch(url);
    if (!res.ok) throw new ForgeError("upstream", `Meshy file download failed: HTTP ${res.status}`, 502);
    return res.arrayBuffer();
  }

  /** Meshy API v2 create. STUB: the prop.model builder fills this in. */
  async createTask(jobId: string, jobCapCredits: number, kind: MeshyV2Kind, body: Record<string, unknown>, credits: number): Promise<string> {
    void jobId; void jobCapCredits; void kind; void body; void credits;
    throw new ForgeError("not_configured", "Meshy v2 is not implemented yet", 503);
  }

  /** Meshy API v2 read. STUB: the prop.model builder fills this in. */
  async getTask(taskId: string): Promise<MeshyTaskV2> {
    void taskId;
    throw new ForgeError("not_configured", "Meshy v2 is not implemented yet", 503);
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
