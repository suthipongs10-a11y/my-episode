import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ForgeError } from "../src/core/errors";
import {
  approve, cancel, canTransition, checkpoint, claimLease, expireStale, LEASE_MS, releaseLease, finish, getJob, markRunning, MAX_PROPOSED,
  PROPOSAL_TTL_MS, reject, STATUSES, TRANSITIONS, type JobStatus,
} from "../src/core/jobs";
import { deliverCallback, startJob, tick } from "../src/core/runner";
import { MCP, OWNER, proposed, running, SYSTEM, T0 } from "./helpers";

const db = env.DB;

/** Puts a fresh job directly into any status, to test transitions out of it. */
async function jobIn(status: JobStatus) {
  const job = await proposed();
  await db.prepare("UPDATE jobs SET status = ? WHERE id = ?").bind(status, job.id).run();
  return job.id;
}

/** Every public operation that moves a job to `to`. */
async function attempt(id: string, to: JobStatus): Promise<void> {
  switch (to) {
    case "approved": await approve(db, id, OWNER, T0); return;
    case "rejected": await reject(db, id, OWNER, T0); return;
    case "expired": {
      const before = (await getJob(db, id)).status;
      await expireStale(db, T0 + PROPOSAL_TTL_MS);
      if ((await getJob(db, id)).status !== "expired" || before === "expired") throw new ForgeError("conflict", "not expired");
      return;
    }
    case "running": await markRunning(db, id, T0); return;
    case "succeeded": await finish(db, id, { status: "succeeded", result: { summary: "x" } }, T0); return;
    case "failed": await finish(db, id, { status: "failed", error: "x" }, T0); return;
    case "budget_stopped": await finish(db, id, { status: "budget_stopped", error: "x" }, T0); return;
    case "cancelled": await cancel(db, id, OWNER, T0); return;
    case "proposed": throw new ForgeError("conflict", "nothing returns a job to proposed");
  }
}

describe("state machine", () => {
  it("matches the diagram in SPEC section 3", () => {
    expect(TRANSITIONS.proposed).toEqual(["approved", "rejected", "expired"]);
    expect(TRANSITIONS.approved).toEqual(["running"]);
    expect(TRANSITIONS.running).toEqual(["succeeded", "failed", "budget_stopped", "cancelled"]);
    for (const s of ["succeeded", "failed", "budget_stopped", "cancelled", "rejected", "expired"] as const) {
      expect(TRANSITIONS[s]).toEqual([]);
    }
  });

  for (const from of STATUSES) {
    for (const to of STATUSES) {
      const allowed = canTransition(from, to);
      it(`${from} -> ${to} is ${allowed ? "allowed" : "refused"}`, async () => {
        const id = await jobIn(from);
        if (allowed) {
          await attempt(id, to);
          expect((await getJob(db, id)).status).toBe(to);
        } else {
          await expect(attempt(id, to)).rejects.toBeInstanceOf(ForgeError);
          expect((await getJob(db, id)).status).toBe(from);
        }
      });
    }
  }
});

describe("approval", () => {
  it("refuses every caller that is not the owner", async () => {
    const job = await proposed();
    for (const caller of [MCP, SYSTEM]) {
      await expect(approve(db, job.id, caller, T0)).rejects.toMatchObject({ code: "forbidden" });
      await expect(approve(db, job.id, caller, T0, 5)).rejects.toMatchObject({ code: "forbidden" });
    }
    expect((await getJob(db, job.id)).status).toBe("proposed");
  });

  it("refuses a forged owner-shaped caller that is not exactly the owner kind", async () => {
    const job = await proposed();
    const forged = { kind: "mcp", client: "claude", email: "owner@test" } as never;
    await expect(approve(db, job.id, forged, T0)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("lets the owner change the ceiling, and audits it", async () => {
    const job = await proposed(1_000_000);
    const approved = await approve(db, job.id, OWNER, T0, 250_000);
    expect(approved).toMatchObject({ status: "approved", cap_micro: 250_000, approved_at: T0 });
    const audit = await db.prepare("SELECT actor, action FROM audit_log WHERE job_id = ? ORDER BY id").bind(job.id).all();
    expect(audit.results).toEqual([
      { actor: "mcp:claude", action: "propose" },
      { actor: "owner:owner@test", action: "approve" },
    ]);
  });

  it("refuses ceilings that are negative, fractional or not finite", async () => {
    const job = await proposed();
    for (const bad of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 1e30]) {
      await expect(approve(db, job.id, OWNER, T0, bad)).rejects.toMatchObject({ code: "invalid" });
    }
  });

  it("only one of two racing approvals wins", async () => {
    const job = await proposed();
    const results = await Promise.allSettled([approve(db, job.id, OWNER, T0), approve(db, job.id, OWNER, T0)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("only the owner can reject", async () => {
    const job = await proposed();
    await expect(reject(db, job.id, MCP, T0)).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("limits", () => {
  it("closes proposals after 72 hours and not before", async () => {
    const job = await proposed();
    expect(await expireStale(db, T0 + PROPOSAL_TTL_MS - 1)).toBe(0);
    expect(await expireStale(db, T0 + PROPOSAL_TTL_MS)).toBe(1);
    expect((await getJob(db, job.id)).status).toBe("expired");
  });

  it("does not expire jobs that left proposed", async () => {
    const job = await running();
    expect(await expireStale(db, T0 + 10 * PROPOSAL_TTL_MS)).toBe(0);
    expect((await getJob(db, job.id)).status).toBe("running");
  });

  it(`holds at most ${MAX_PROPOSED} proposed jobs`, async () => {
    for (let i = 0; i < MAX_PROPOSED; i++) await proposed();
    await expect(proposed()).rejects.toMatchObject({ code: "conflict" });
    const first = await db.prepare("SELECT id FROM jobs LIMIT 1").first<{ id: string }>();
    await reject(db, (first as { id: string }).id, OWNER, T0);
    await expect(proposed()).resolves.toMatchObject({ status: "proposed" });
  });

  it("an MCP caller can cancel a running job but not a proposed one", async () => {
    const waiting = await proposed();
    await expect(cancel(db, waiting.id, MCP, T0)).rejects.toMatchObject({ code: "conflict" });
    const job = await running();
    expect((await cancel(db, job.id, MCP, T0)).status).toBe("cancelled");
  });
});

describe("job lease", () => {
  it("markRunning holds the lease, so no round can step a job before its start runs", async () => {
    const job = await running();
    expect(await claimLease(db, job.id, T0 + 1000)).toBe(false);
    await releaseLease(db, job.id);
    expect(await claimLease(db, job.id, T0 + 1000)).toBe(true);
  });

  it("checkpoint refuses, without saving, once the job was cancelled", async () => {
    const job = await running();
    await cancel(db, job.id, OWNER, T0 + 1000);
    await expect(checkpoint(db, job.id, { done: 1 }, { cursor: 1 }, T0 + 2000)).rejects.toMatchObject({ code: "job_not_running" });
    expect((await getJob(db, job.id)).state_json).toBeNull();
  });

  it("only one step holds a running job at a time, and an expired lease can be taken again", async () => {
    const job = await running();
    await releaseLease(db, job.id);
    expect(await claimLease(db, job.id, T0)).toBe(true);
    expect(await claimLease(db, job.id, T0 + 1000)).toBe(false);
    expect(await claimLease(db, job.id, T0 + LEASE_MS)).toBe(true);
    await releaseLease(db, job.id);
    expect(await claimLease(db, job.id, T0 + LEASE_MS + 1)).toBe(true);
  });

  it("a job that is not running cannot be leased", async () => {
    const job = await proposed();
    expect(await claimLease(db, job.id, T0)).toBe(false);
  });

  it("checkpoint saves state mid-step and renews the lease", async () => {
    const job = await running();
    await releaseLease(db, job.id);
    expect(await claimLease(db, job.id, T0)).toBe(true);
    await checkpoint(db, job.id, { done: 1, total: 3 }, { cursor: 1 }, T0 + 10 * 60 * 1000);
    const row = await getJob(db, job.id);
    expect(JSON.parse(row.state_json!)).toEqual({ cursor: 1 });
    // Renewed from the checkpoint's time, so the old expiry no longer frees it.
    expect(await claimLease(db, job.id, T0 + LEASE_MS)).toBe(false);
  });

  it("a cron round skips a job whose lease another step holds", async () => {
    const job = await running();
    const calls: string[] = [];
    const type = {
      id: job.type, describe: () => ({ summary: "", params_schema: {} }), validate: () => [],
      estimate: () => ({ requests: 0, input_tokens: 0, output_tokens: 0, models: [], min_micro: 0, max_micro: 0 }),
      allowedPaths: [], start: async () => ({}), onCallback: async () => ({}), summarize: async () => "",
      onTick: async (j: { id: string }) => { calls.push(j.id); return {}; },
    };
    const deps = {
      db, now: () => T0 + 1000,
      registry: { get: () => type, list: () => [type] } as unknown as Parameters<typeof tick>[0]["registry"],
      makeContext: async () => ({}) as never,
    };
    await claimLease(db, job.id, T0);
    expect((await tick(deps)).ticked).toBe(0);
    expect(calls).toEqual([]);
    await releaseLease(db, job.id);
    expect((await tick(deps)).ticked).toBe(1);
    expect(calls).toEqual([job.id]);
    // The step released its lease when it ended.
    expect(await claimLease(db, job.id, T0 + 2000)).toBe(true);
  });

  it("a callback that changes nothing is accepted while a step holds the job; one that would change it is refused to be sent again", async () => {
    const job = await running(); // markRunning holds the lease, as a start() still running would
    let step: Record<string, unknown> = {};
    const type = {
      id: job.type, describe: () => ({ summary: "", params_schema: {} }), validate: () => [],
      estimate: () => ({ requests: 0, input_tokens: 0, output_tokens: 0, models: [], min_micro: 0, max_micro: 0 }),
      allowedPaths: [], start: async () => ({}), onTick: async () => ({}), summarize: async () => "",
      onCallback: async () => step,
    };
    const deps = {
      db, now: () => T0 + 1000,
      registry: { get: () => type, list: () => [type] } as unknown as Parameters<typeof tick>[0]["registry"],
      makeContext: async () => ({}) as never,
    };
    await deliverCallback(deps, job.id, { done: true });
    step = { state: { seen: true } };
    await expect(deliverCallback(deps, job.id, { done: true })).rejects.toMatchObject({ code: "busy", httpStatus: 503 });
    expect((await getJob(db, job.id)).state_json).toBeNull();
    // Once the lease is free the callback runs as a step and its state is saved.
    await releaseLease(db, job.id);
    await deliverCallback(deps, job.id, { done: true });
    expect(JSON.parse((await getJob(db, job.id)).state_json!)).toEqual({ seen: true });
  });

  it("startJob runs start() under the lease markRunning took, and a round in between skips the job", async () => {
    const job = await proposed();
    await approve(db, job.id, OWNER, T0);
    const calls: string[] = [];
    const type = {
      id: job.type, describe: () => ({ summary: "", params_schema: {} }), validate: () => [],
      estimate: () => ({ requests: 0, input_tokens: 0, output_tokens: 0, models: [], min_micro: 0, max_micro: 0 }),
      allowedPaths: [], onCallback: async () => ({}), summarize: async () => "",
      start: async () => { calls.push("start"); return { state: { started: true } }; },
      onTick: async () => { calls.push("tick"); return {}; },
    };
    const deps = {
      db, now: () => T0 + 1000,
      registry: { get: () => type, list: () => [type] } as unknown as Parameters<typeof tick>[0]["registry"],
      makeContext: async () => ({}) as never,
    };
    await startJob(deps, job.id);
    expect(calls).toEqual(["start"]);
    expect(JSON.parse((await getJob(db, job.id)).state_json!)).toEqual({ started: true });
    // start() released the lease when it ended.
    expect((await tick(deps)).ticked).toBe(1);
    expect(calls).toEqual(["start", "tick"]);
  });
});
