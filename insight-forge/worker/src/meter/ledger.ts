import { getSettings } from "../core/budget";
import { ForgeError } from "../core/errors";

/**
 * Two-ceiling metering for outside services billed in their own unit
 * (micro-USD for Gemini, credits for Cartesia). Before a call, its worst-case
 * price is reserved in service_ledger in ONE statement that checks the
 * service's monthly ceiling and the job's ceiling, so two Workers racing
 * cannot both slip under a ceiling. After the call the row is settled to the
 * real price (0 if the call failed). The ledger records the truth: when a
 * service reports more than was reserved (Gemini thinking tokens), the row
 * rises to it, and the next reservation sees it. Reserve the worst case so
 * this stays rare.
 *
 * The service clients (worker/src/gemini/, worker/src/cartesia/) are the only
 * callers. A missing or unusable monthly ceiling is 0: fail closed.
 */

export type MeteredService = "gemini" | "cartesia";

export class ServiceCapError extends ForgeError {
  constructor(message: string) {
    super("budget_exceeded", message, 402);
  }
}

export const monthStart = (now: number) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};

/** A deploy-time ceiling: a non-negative integer, or 0 when missing or malformed. */
export function parseCap(raw: string | undefined, max = 1_000_000_000_000): number {
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= max ? n : 0;
}

/** A deploy-time ceiling in USD, as micro-USD; 0 when missing or malformed. */
export function parseUsdCap(raw: string | undefined): number {
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isFinite(n) && n >= 0 && n <= 100_000 ? Math.round(n * 1_000_000) : 0;
}

export interface Reservation {
  id: string;
}

export class ServiceLedger {
  constructor(
    private readonly db: D1Database,
    private readonly service: MeteredService,
    private readonly monthlyCap: number,
    private readonly now: () => number,
    /** How to print an amount in an error, e.g. "$0.12" or "340 credits". */
    private readonly show: (amount: number) => string,
  ) {}

  get cap(): number {
    return this.monthlyCap;
  }

  async monthSpent(): Promise<number> {
    const row = await this.db
      .prepare("SELECT COALESCE(SUM(amount), 0) AS a FROM service_ledger WHERE service = ?1 AND created_at >= ?2")
      .bind(this.service, monthStart(this.now()))
      .first<{ a: number }>();
    return row?.a ?? 0;
  }

  async jobSpent(jobId: string): Promise<number> {
    const row = await this.db
      .prepare("SELECT COALESCE(SUM(amount), 0) AS a FROM service_ledger WHERE service = ?1 AND job_id = ?2")
      .bind(this.service, jobId)
      .first<{ a: number }>();
    return row?.a ?? 0;
  }

  /** Reserves `amount` for a job against both ceilings, or throws without reserving anything. */
  async reserve(jobId: string, jobCap: number, kind: string, amount: number): Promise<Reservation> {
    if (!Number.isInteger(amount) || amount < 0) throw new ForgeError("internal", "reservation must be a non-negative integer", 500);
    if ((await getSettings(this.db)).kill_switch) {
      throw new ForgeError("kill_switch", `the owner's stop-all switch is on; no ${this.service} calls are made`, 409);
    }
    const now = this.now();
    const id = `${this.service}-${crypto.randomUUID()}`;
    const res = await this.db
      .prepare(
        `INSERT INTO service_ledger (entry_id, service, job_id, kind, amount, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6
         WHERE (SELECT COALESCE(SUM(amount), 0) FROM service_ledger WHERE service = ?2 AND created_at >= ?7) + ?5 <= ?8
           AND (SELECT COALESCE(SUM(amount), 0) FROM service_ledger WHERE service = ?2 AND job_id = ?3) + ?5 <= ?9
           AND EXISTS (SELECT 1 FROM jobs WHERE id = ?3 AND status = 'running')`,
      )
      .bind(id, this.service, jobId, kind.slice(0, 40), amount, now, monthStart(now), this.monthlyCap, jobCap)
      .run();
    if (res.meta.changes !== 1) {
      await assertRunning(this.db, jobId, this.service);
      const [month, job] = await Promise.all([this.monthSpent(), this.jobSpent(jobId)]);
      throw new ServiceCapError(
        month + amount > this.monthlyCap
          ? `${this.service} monthly cap reached (${this.show(month)} of ${this.show(this.monthlyCap)} used, this step needs ${this.show(amount)})`
          : `this job's ${this.service} cap is reached (${this.show(job)} of ${this.show(jobCap)} used, this step needs ${this.show(amount)})`,
      );
    }
    return { id };
  }

  /** Settles a reservation to what the call really cost, even above the reservation. */
  async settle(r: Reservation, actual: number): Promise<void> {
    const v = Math.max(0, Math.ceil(Number.isFinite(actual) ? actual : 0));
    await this.db.prepare("UPDATE service_ledger SET amount = ?1 WHERE entry_id = ?2").bind(v, r.id).run();
  }

  /** Releases a reservation whose call never reached the service. */
  async release(r: Reservation): Promise<void> {
    await this.db.prepare("DELETE FROM service_ledger WHERE entry_id = ?1").bind(r.id).run();
  }
}

/**
 * Throws job_not_running when the job was cancelled or stopped: a reservation
 * refused for that reason is no cap problem, and the step must stop paying.
 */
export async function assertRunning(db: D1Database, jobId: string, service: string): Promise<void> {
  const row = await db.prepare("SELECT status FROM jobs WHERE id = ?1").bind(jobId).first<{ status: string }>();
  if (row?.status !== "running") {
    throw new ForgeError("job_not_running", `job ${jobId} is ${row?.status ?? "missing"}; no more ${service} calls are made for it`, 409);
  }
}
