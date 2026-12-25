import { ForgeError } from "./errors";
import { claimLease, expireStale, finish, getJob, listJobs, markRunning, releaseLease, saveStep, type JobRow } from "./jobs";
import type { JobContext, JobStep, JobType, Registry } from "./registry";

export interface RunnerDeps {
  db: D1Database;
  registry: Registry;
  now: () => number;
  /** Builds the per-job context. Lives outside core because it wires Claude and GitHub. */
  makeContext(job: JobRow, type: JobType): Promise<JobContext>;
  /** Called when a job reaches a terminal state, e.g. to revoke its proxy tokens. */
  onFinished?(job: JobRow): Promise<void>;
}

function describeError(e: unknown): string {
  if (e instanceof ForgeError) return `${e.code}: ${e.message}`;
  return e instanceof Error ? e.message : String(e);
}

/**
 * Runs one step of a job under its lease. Returns false, doing nothing, when
 * another step holds the lease. The job row is read again after the lease is
 * taken, so the step sees the state the last holder saved.
 */
async function leased(deps: RunnerDeps, id: string, run: (job: JobRow) => Promise<void>, held = false): Promise<boolean> {
  if (!held && !(await claimLease(deps.db, id, deps.now()))) return false;
  try {
    await run(await getJob(deps.db, id));
  } finally {
    await releaseLease(deps.db, id);
  }
  return true;
}

async function apply(deps: RunnerDeps, job: JobRow, run: (type: JobType, ctx: JobContext) => Promise<JobStep>): Promise<void> {
  const type = deps.registry.get(job.type);
  let step: JobStep;
  try {
    if (!type) throw new Error(`job type ${job.type} is not registered`);
    step = await run(type, await deps.makeContext(job, type));
  } catch (e) {
    step = { finish: { status: "failed", error: describeError(e) } };
  }
  // The job may have been cancelled or budget-stopped while the step ran.
  const current = await getJob(deps.db, job.id);
  if (current.status !== "running") {
    await deps.onFinished?.(current);
    return;
  }
  if (step.progress !== undefined || step.state !== undefined) {
    await saveStep(deps.db, job.id, step.progress, step.state);
  }
  if (step.finish) {
    let done: JobRow;
    try {
      done = await finish(deps.db, job.id, step.finish, deps.now());
    } catch (e) {
      // Cancelled or stopped between the read above and the finish: it ended elsewhere.
      if (!(e instanceof ForgeError && e.code === "conflict")) throw e;
      done = await getJob(deps.db, job.id);
    }
    await deps.onFinished?.(done);
  }
}

/** approved -> running, then the job type's start(). */
export async function startJob(deps: RunnerDeps, id: string): Promise<void> {
  // markRunning takes the lease with the transition; start() runs under it.
  await markRunning(deps.db, id, deps.now());
  await leased(deps, id, (job) => apply(deps, job, (type, ctx) => type.start(job, ctx)), true);
}

/** One cron round: expire stale proposals, start approved jobs, advance running ones. */
export async function tick(deps: RunnerDeps): Promise<{ expired: number; started: number; ticked: number }> {
  const expired = await expireStale(deps.db, deps.now());
  // Tick jobs that were already running before this round, so a job started
  // in this round waits for the next one.
  const running = await listJobs(deps.db, "running", 100);
  const approved = await listJobs(deps.db, "approved", 100);
  let ticked = 0;
  for (const { id } of running) {
    try {
      if (await leased(deps, id, (job) => apply(deps, job, (type, ctx) => type.onTick(job, ctx)))) ticked++;
    } catch (e) {
      // One job's failure must not hold up every other job in the round.
      console.error(`tick ${id}: ${describeError(e)}`);
    }
  }
  let started = 0;
  for (const job of approved) {
    try {
      await startJob(deps, job.id);
      started++;
    } catch {
      // Lost a race with another start; the winner owns the job.
    }
  }
  return { expired, started, ticked };
}

export async function deliverCallback(deps: RunnerDeps, id: string, payload: unknown): Promise<void> {
  const job = await getJob(deps.db, id);
  if (job.status !== "running") throw new ForgeError("conflict", `job ${id} is ${job.status}`, 409);
  // Under the lease like any other step, so it never overlaps a round's step.
  if (await leased(deps, id, (current) => apply(deps, current, (type, ctx) => type.onCallback(current, payload, ctx)))) return;
  // A step holds the job (up to LEASE_MS). A callback that changes nothing is
  // accepted at once, so a sender that does not retry loses nothing; only one
  // that would change the job is refused, to be sent again (freshly signed).
  const type = deps.registry.get(job.type);
  if (!type) throw new ForgeError("conflict", `job type ${job.type} is not registered`, 409);
  const step = await type.onCallback(job, payload, await deps.makeContext(job, type));
  if (step.state !== undefined || step.progress !== undefined || step.finish !== undefined) {
    throw new ForgeError("busy", `job ${id} is being worked on; send the callback again shortly`, 503);
  }
}
