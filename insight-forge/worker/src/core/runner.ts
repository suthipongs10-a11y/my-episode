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
async function leased(deps: RunnerDeps, id: string, run: (job: JobRow) => Promise<void>): Promise<boolean> {
  if (!(await claimLease(deps.db, id, deps.now()))) return false;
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
    const done = await finish(deps.db, job.id, step.finish, deps.now());
    await deps.onFinished?.(done);
  }
}

/** approved -> running, then the job type's start(). */
export async function startJob(deps: RunnerDeps, id: string): Promise<void> {
  await markRunning(deps.db, id, deps.now());
  await leased(deps, id, (job) => apply(deps, job, (type, ctx) => type.start(job, ctx)));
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
    if (await leased(deps, id, (job) => apply(deps, job, (type, ctx) => type.onTick(job, ctx)))) ticked++;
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
  await apply(deps, job, (type, ctx) => type.onCallback(job, payload, ctx));
}
