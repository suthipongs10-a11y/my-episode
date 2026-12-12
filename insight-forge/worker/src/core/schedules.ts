import { getSettings } from "./budget";
import type { Caller } from "./caller";
import { ForgeError, forbidden, invalid, notFound } from "./errors";
import { approveBySchedule, getJob, propose, writeAudit, type JobRow } from "./jobs";
import { isAmountMicro } from "./money";
import { validateOrder } from "./order";
import type { Estimate, JobOrder, Registry } from "./registry";
import type { Pricing } from "./estimator";

/**
 * Recurring jobs. The owner creates a schedule in the owner API: that act is
 * a standing approval for one order, run at most once a day, each run within
 * the schedule's own ceiling (and, as always, the monthly ceiling). The
 * scheduler proposes each run and approves it against the schedule with
 * approveBySchedule(); it can approve nothing else.
 */

/** Asia/Bangkok has no daylight saving: UTC+7 all year. */
const TZ_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_SCHEDULES = 20;
const ID_RE = /^s[0-9a-f]{12}$/;

export interface ScheduleRow {
  id: string;
  name: string;
  order_json: string;
  hour: number;
  cap_micro: number;
  enabled: number;
  last_job_id: string | null;
  last_run_at: number | null;
  last_error: string | null;
  next_run_at: number;
  created_at: number;
  updated_at: number;
}

/** The next time `hour` o'clock (Bangkok) comes round after `now`. */
export function nextRunAt(hour: number, now: number): number {
  const local = now + TZ_OFFSET_MS;
  const todayStart = local - (((local % DAY_MS) + DAY_MS) % DAY_MS);
  let at = todayStart + hour * 3_600_000 - TZ_OFFSET_MS;
  if (at <= now) at += DAY_MS;
  return at;
}

export function bangkokDate(now: number): string {
  return new Date(now + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

function ownerOnly(caller: Caller): void {
  if (caller.kind !== "owner") throw forbidden("only the owner can manage schedules, from the Forge app");
}

export async function getSchedule(db: D1Database, id: string): Promise<ScheduleRow> {
  const row = ID_RE.test(id) ? await db.prepare("SELECT * FROM schedules WHERE id = ?").bind(id).first<ScheduleRow>() : null;
  if (!row) throw notFound(`schedule ${id}`);
  return row;
}

export async function listSchedules(db: D1Database): Promise<ScheduleRow[]> {
  return (await db.prepare("SELECT * FROM schedules ORDER BY created_at DESC").all<ScheduleRow>()).results;
}

export async function createSchedule(
  db: D1Database,
  input: { name: string; order: JobOrder; hour: number; capMicro: number },
  caller: Caller,
  now: number,
): Promise<ScheduleRow> {
  ownerOnly(caller);
  const name = input.name.trim().slice(0, 120);
  if (name === "") throw invalid("ตั้งชื่อรายงานก่อน");
  if (!Number.isInteger(input.hour) || input.hour < 0 || input.hour > 23) throw invalid("hour must be 0 to 23");
  if (!isAmountMicro(input.capMicro) || input.capMicro === 0) throw invalid("ceiling per run must be more than zero");
  const count = await db.prepare("SELECT COUNT(*) AS n FROM schedules").first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_SCHEDULES) throw new ForgeError("conflict", `at most ${MAX_SCHEDULES} schedules`, 409);
  const id = `s${[...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  await db
    .prepare(
      `INSERT INTO schedules (id, name, order_json, hour, cap_micro, enabled, next_run_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    )
    .bind(id, name, JSON.stringify(input.order), input.hour, input.capMicro, nextRunAt(input.hour, now), now, now)
    .run();
  await writeAudit(db, now, caller, "schedule_create", null, { schedule: id, cap_micro: input.capMicro, hour: input.hour });
  return getSchedule(db, id);
}

export async function setScheduleEnabled(db: D1Database, id: string, enabled: boolean, caller: Caller, now: number): Promise<ScheduleRow> {
  ownerOnly(caller);
  const row = await getSchedule(db, id);
  await db
    .prepare("UPDATE schedules SET enabled = ?, next_run_at = ?, updated_at = ? WHERE id = ?")
    .bind(enabled ? 1 : 0, nextRunAt(row.hour, now), now, id)
    .run();
  await writeAudit(db, now, caller, enabled ? "schedule_enable" : "schedule_disable", null, { schedule: id });
  return getSchedule(db, id);
}

export async function deleteSchedule(db: D1Database, id: string, caller: Caller, now: number): Promise<void> {
  ownerOnly(caller);
  await getSchedule(db, id);
  await db.prepare("DELETE FROM schedules WHERE id = ?").bind(id).run();
  await writeAudit(db, now, caller, "schedule_delete", null, { schedule: id });
}

export interface SchedulerDeps {
  db: D1Database;
  registry: Registry;
  pricing: Pricing;
  now: () => number;
  /**
   * Adds run-specific context (date, the previous report) to the stored order.
   * Supplied by the wiring, since only it knows the job types' params.
   */
  prepareOrder(order: JobOrder, previousSummary: string | null, date: string): JobOrder;
}

async function previousSummary(db: D1Database, row: ScheduleRow): Promise<string | null> {
  if (!row.last_job_id) return null;
  try {
    const job = await getJob(db, row.last_job_id);
    if (job.status !== "succeeded" || !job.result_json) return null;
    return (JSON.parse(job.result_json) as { summary?: string }).summary ?? null;
  } catch {
    return null;
  }
}

/**
 * Proposes and approves one run of a schedule. Returns the approved job, or
 * records why the run was skipped (the run is not retried until the next day).
 */
export async function runSchedule(deps: SchedulerDeps, row: ScheduleRow): Promise<JobRow | null> {
  const now = deps.now();
  const skip = async (why: string) => {
    await deps.db
      .prepare("UPDATE schedules SET last_run_at = ?, last_error = ?, next_run_at = ?, updated_at = ? WHERE id = ?")
      .bind(now, why.slice(0, 500), nextRunAt(row.hour, now), now, row.id)
      .run();
    return null;
  };
  const settings = await getSettings(deps.db);
  if (settings.kill_switch) return skip("skipped: the stop-all switch is on");

  const stored = JSON.parse(row.order_json) as JobOrder;
  const order = { ...deps.prepareOrder(stored, await previousSummary(deps.db, row), bangkokDate(now)), max_cost_usd: row.cap_micro / 1_000_000 };
  const { order: valid, errors } = validateOrder(order, deps.registry, settings.allowed_repos);
  if (!valid) return skip(`skipped: the order is no longer valid (${errors.map((e) => `${e.field}: ${e.message}`).join("; ").slice(0, 300)})`);
  let estimate: Estimate;
  try {
    estimate = deps.registry.get(valid.type)!.estimate(valid, { pricing: deps.pricing });
  } catch (e) {
    return skip(`skipped: ${e instanceof Error ? e.message : "estimate failed"}`);
  }
  if (estimate.max_micro > row.cap_micro) {
    return skip(`skipped: worst case $${(estimate.max_micro / 1e6).toFixed(4)} is above the ceiling per run $${(row.cap_micro / 1e6).toFixed(4)}`);
  }

  const caller: Caller = { kind: "schedule", scheduleId: row.id };
  let job: JobRow;
  try {
    job = await propose(deps.db, { order: valid, estimate, requestedCapMicro: row.cap_micro, defaultCapMicro: row.cap_micro, scheduleId: row.id }, caller, now);
    job = await approveBySchedule(deps.db, job.id, row.id, now);
  } catch (e) {
    return skip(`skipped: ${e instanceof Error ? e.message : "could not create the run"}`);
  }
  await deps.db
    .prepare("UPDATE schedules SET last_job_id = ?, last_run_at = ?, last_error = NULL, next_run_at = ?, updated_at = ? WHERE id = ?")
    .bind(job.id, now, nextRunAt(row.hour, now), now, row.id)
    .run();
  return job;
}

/** Called from cron: runs every enabled schedule that is due. */
export async function runDueSchedules(deps: SchedulerDeps): Promise<JobRow[]> {
  const due = await deps.db
    .prepare("SELECT * FROM schedules WHERE enabled = 1 AND next_run_at <= ? ORDER BY next_run_at LIMIT 5")
    .bind(deps.now())
    .all<ScheduleRow>();
  const started: JobRow[] = [];
  for (const row of due.results) {
    // Claim the run first, so overlapping cron rounds cannot both run it.
    const claimed = await deps.db
      .prepare("UPDATE schedules SET next_run_at = ? WHERE id = ? AND next_run_at = ?")
      .bind(nextRunAt(row.hour, deps.now()), row.id, row.next_run_at)
      .run();
    if (claimed.meta.changes !== 1) continue;
    const job = await runSchedule(deps, row);
    if (job) started.push(job);
  }
  return started;
}
