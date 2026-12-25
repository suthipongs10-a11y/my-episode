import type { Caller } from "./caller";
import { describeCaller } from "./caller";
import { conflict, forbidden, ForgeError, invalid, notFound } from "./errors";
import { isAmountMicro } from "./money";
import type { Estimate, JobOrder, JobResult } from "./registry";

export const STATUSES = [
  "proposed",
  "approved",
  "running",
  "succeeded",
  "failed",
  "budget_stopped",
  "cancelled",
  "rejected",
  "expired",
] as const;
export type JobStatus = (typeof STATUSES)[number];

/** The state diagram in SPEC section 3. Anything not listed here throws. */
export const TRANSITIONS: Readonly<Record<JobStatus, readonly JobStatus[]>> = {
  proposed: ["approved", "rejected", "expired"],
  approved: ["running"],
  running: ["succeeded", "failed", "budget_stopped", "cancelled"],
  succeeded: [],
  failed: [],
  budget_stopped: [],
  cancelled: [],
  rejected: [],
  expired: [],
};

export const TERMINAL: readonly JobStatus[] = STATUSES.filter((s) => TRANSITIONS[s].length === 0);
export const PROPOSAL_TTL_MS = 72 * 60 * 60 * 1000;
export const MAX_PROPOSED = 10;

export interface JobRow {
  id: string;
  type: string;
  title: string;
  status: JobStatus;
  requested_by: string;
  repo: string;
  ref: string;
  order_json: string;
  estimate_json: string;
  est_min_micro: number;
  est_max_micro: number;
  requested_cap_micro: number;
  cap_micro: number;
  spent_micro: number;
  reserved_micro: number;
  progress_json: string | null;
  state_json: string | null;
  result_json: string | null;
  error: string | null;
  proposed_at: number;
  approved_at: number | null;
  started_at: number | null;
  finished_at: number | null;
  schedule_id: string | null;
}

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function newJobId(now: number): string {
  const d = new Date(now);
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  const rand = [...crypto.getRandomValues(new Uint8Array(5))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `j${ymd}-${rand}`;
}

export const JOB_ID_RE = /^j\d{8}-[0-9a-f]{10}$/;

export async function getJob(db: D1Database, id: string): Promise<JobRow> {
  const row = JOB_ID_RE.test(id)
    ? await db.prepare("SELECT * FROM jobs WHERE id = ?").bind(id).first<JobRow>()
    : null;
  if (!row) throw notFound(`job ${id}`);
  return row;
}

export async function listJobs(db: D1Database, status?: JobStatus, limit = 20): Promise<JobRow[]> {
  const q = status
    ? db.prepare("SELECT * FROM jobs WHERE status = ? ORDER BY proposed_at DESC LIMIT ?").bind(status, limit)
    : db.prepare("SELECT * FROM jobs ORDER BY proposed_at DESC LIMIT ?").bind(limit);
  return (await q.all<JobRow>()).results;
}

async function audit(db: D1Database, now: number, caller: Caller, action: string, jobId: string | null, detail?: unknown) {
  await db
    .prepare("INSERT INTO audit_log (at, actor, action, job_id, detail) VALUES (?, ?, ?, ?, ?)")
    .bind(now, describeCaller(caller), action, jobId, detail === undefined ? null : JSON.stringify(detail))
    .run();
}
export { audit as writeAudit };

/**
 * The single place a status changes. The UPDATE is conditional on the current
 * status, so two racing transitions cannot both win.
 */
async function transition(
  db: D1Database,
  id: string,
  from: JobStatus,
  to: JobStatus,
  set: Record<string, string | number | null> = {},
): Promise<JobRow> {
  if (!canTransition(from, to)) throw conflict(`illegal transition ${from} -> ${to}`);
  const cols = Object.keys(set);
  const sql = `UPDATE jobs SET status = ?${cols.map((c) => `, ${c} = ?`).join("")} WHERE id = ? AND status = ?`;
  const res = await db.prepare(sql).bind(to, ...cols.map((c) => set[c] ?? null), id, from).run();
  if (res.meta.changes !== 1) {
    const current = await getJob(db, id);
    throw conflict(`job ${id} is ${current.status}, expected ${from}`);
  }
  return getJob(db, id);
}

export interface ProposeInput {
  order: JobOrder;
  estimate: Estimate;
  requestedCapMicro: number;
  defaultCapMicro: number;
  /** Set when the scheduler proposes a run of a schedule. */
  scheduleId?: string;
}

/** Creates a job in `proposed`. Refuses once MAX_PROPOSED proposals are waiting. */
export async function propose(db: D1Database, input: ProposeInput, caller: Caller, now: number): Promise<JobRow> {
  const { order, estimate } = input;
  if (!isAmountMicro(input.requestedCapMicro) || !isAmountMicro(input.defaultCapMicro)) {
    throw invalid("ceiling is not a valid amount");
  }
  const id = newJobId(now);
  const res = await db
    .prepare(
      `INSERT INTO jobs (id, type, title, status, requested_by, repo, ref, order_json, estimate_json,
                         est_min_micro, est_max_micro, requested_cap_micro, cap_micro, proposed_at, schedule_id)
       SELECT ?, ?, ?, 'proposed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM jobs WHERE status = 'proposed') < ?`,
    )
    .bind(
      id, order.type, order.title, order.requested_by, order.repo, order.ref,
      JSON.stringify(order), JSON.stringify(estimate),
      estimate.min_micro, estimate.max_micro, input.requestedCapMicro, input.defaultCapMicro, now,
      input.scheduleId ?? null,
      MAX_PROPOSED,
    )
    .run();
  if (res.meta.changes !== 1) {
    throw conflict(
      `${MAX_PROPOSED} jobs are already waiting for approval. Ask the owner to approve or reject some in the PWA before proposing more.`,
    );
  }
  await audit(db, now, caller, "propose", id);
  return getJob(db, id);
}

/**
 * proposed -> approved. Only the owner API may call this; every other caller
 * is refused before the database is touched (CLAUDE.md rule 1).
 */
export async function approve(db: D1Database, id: string, caller: Caller, now: number, capMicro?: number): Promise<JobRow> {
  if (caller.kind !== "owner") throw forbidden("only the owner can approve a job, from the PWA");
  const job = await getJob(db, id);
  const cap = capMicro ?? job.cap_micro;
  if (!isAmountMicro(cap)) throw invalid("ceiling must be a non-negative amount");
  const updated = await transition(db, id, "proposed", "approved", { cap_micro: cap, approved_at: now });
  await audit(db, now, caller, "approve", id, { cap_micro: cap });
  return updated;
}

/**
 * proposed -> approved for a run of a schedule. The owner's standing approval
 * is the schedule row they created in the owner API; this checks the job
 * belongs to that schedule, the schedule is enabled, and the run stays within
 * the schedule's ceiling. Nothing else can be approved this way.
 */
export async function approveBySchedule(db: D1Database, id: string, scheduleId: string, now: number): Promise<JobRow> {
  const job = await getJob(db, id);
  const schedule = await db
    .prepare("SELECT id, enabled, cap_micro FROM schedules WHERE id = ?")
    .bind(scheduleId)
    .first<{ id: string; enabled: number; cap_micro: number }>();
  if (!schedule || schedule.enabled !== 1) throw forbidden("the schedule is missing or disabled");
  if (job.schedule_id !== scheduleId) throw forbidden("the job is not a run of this schedule");
  if (job.cap_micro > schedule.cap_micro || job.est_max_micro > schedule.cap_micro) {
    throw forbidden("the run is above the schedule's ceiling");
  }
  const updated = await transition(db, id, "proposed", "approved", { approved_at: now });
  await audit(db, now, { kind: "schedule", scheduleId }, "approve", id, { cap_micro: job.cap_micro });
  return updated;
}

export async function reject(db: D1Database, id: string, caller: Caller, now: number): Promise<JobRow> {
  if (caller.kind !== "owner") throw forbidden("only the owner can reject a job, from the PWA");
  const updated = await transition(db, id, "proposed", "rejected", { finished_at: now });
  await audit(db, now, caller, "reject", id);
  return updated;
}

/** running -> cancelled. Never spends: it only stops further work. */
export async function cancel(db: D1Database, id: string, caller: Caller, now: number): Promise<JobRow> {
  const job = await getJob(db, id);
  if (job.status !== "running") {
    throw conflict(
      job.status === "proposed"
        ? `job ${id} is still waiting for approval; the owner can reject it in the PWA`
        : `job ${id} is ${job.status} and cannot be cancelled`,
    );
  }
  const updated = await transition(db, id, "running", "cancelled", { finished_at: now });
  await audit(db, now, caller, "cancel", id);
  return updated;
}

/** approved -> running, holding the lease from the same statement so no round can step the job before start() runs. */
export async function markRunning(db: D1Database, id: string, now: number): Promise<JobRow> {
  return transition(db, id, "approved", "running", { started_at: now, lease_until: now + LEASE_MS });
}

export async function finish(
  db: D1Database,
  id: string,
  outcome: { status: "succeeded"; result: JobResult } | { status: "failed"; error: string } | { status: "budget_stopped"; error: string },
  now: number,
): Promise<JobRow> {
  const set: Record<string, string | number | null> = { finished_at: now };
  if (outcome.status === "succeeded") set.result_json = JSON.stringify(outcome.result);
  else set.error = outcome.error.slice(0, 2000);
  return transition(db, id, "running", outcome.status, set);
}

export async function saveStep(db: D1Database, id: string, progress: unknown, state: unknown): Promise<void> {
  await db
    .prepare(
      `UPDATE jobs SET progress_json = COALESCE(?, progress_json), state_json = COALESCE(?, state_json)
       WHERE id = ? AND status = 'running'`,
    )
    .bind(progress === undefined ? null : JSON.stringify(progress), state === undefined ? null : JSON.stringify(state), id)
    .run();
}

/**
 * How long a step may hold a job. A scheduled invocation may run for 15
 * minutes; a lease that outlives a killed invocation expires on its own, and
 * the next round picks the job up from its last saved state.
 */
export const LEASE_MS = 14 * 60 * 1000;

/** Takes the job's lease; false when another step holds it or the job is not running. */
export async function claimLease(db: D1Database, id: string, now: number): Promise<boolean> {
  const res = await db
    .prepare("UPDATE jobs SET lease_until = ? WHERE id = ? AND status = 'running' AND (lease_until IS NULL OR lease_until <= ?)")
    .bind(now + LEASE_MS, id, now)
    .run();
  return res.meta.changes === 1;
}

export async function releaseLease(db: D1Database, id: string): Promise<void> {
  await db.prepare("UPDATE jobs SET lease_until = NULL WHERE id = ?").bind(id).run();
}

/**
 * Saves a step's progress and state in the middle of a step, so paid work
 * done so far survives the invocation being killed, and renews the lease.
 * Throws job_not_running once the job was cancelled or stopped, so the step
 * stops before paying for anything more.
 */
export async function checkpoint(db: D1Database, id: string, progress: unknown, state: unknown, now: number): Promise<void> {
  const res = await db
    .prepare(
      `UPDATE jobs SET progress_json = COALESCE(?, progress_json), state_json = COALESCE(?, state_json), lease_until = ?
       WHERE id = ? AND status = 'running'`,
    )
    .bind(progress === undefined ? null : JSON.stringify(progress), state === undefined ? null : JSON.stringify(state), now + LEASE_MS, id)
    .run();
  if (res.meta.changes !== 1) {
    const row = await db.prepare("SELECT status FROM jobs WHERE id = ?").bind(id).first<{ status: string }>();
    throw new ForgeError("job_not_running", `job ${id} is ${row?.status ?? "missing"}; the step stops here`, 409);
  }
}

/** proposed jobs older than 72h become expired. Returns how many were closed. */
export async function expireStale(db: D1Database, now: number): Promise<number> {
  const res = await db
    .prepare("UPDATE jobs SET status = 'expired', finished_at = ? WHERE status = 'proposed' AND proposed_at <= ?")
    .bind(now, now - PROPOSAL_TTL_MS)
    .run();
  return res.meta.changes;
}

export async function countByStatus(db: D1Database): Promise<Record<JobStatus, number>> {
  const out = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<JobStatus, number>;
  const rows = await db.prepare("SELECT status, COUNT(*) AS n FROM jobs GROUP BY status").all<{ status: JobStatus; n: number }>();
  for (const r of rows.results) out[r.status] = r.n;
  return out;
}
