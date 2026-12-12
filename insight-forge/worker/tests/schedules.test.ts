import { createExecutionContext, createScheduledController, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { buildServices } from "../src/context";
import { updateSettings } from "../src/core/budget";
import { approve, approveBySchedule, finish, getJob, listJobs, markRunning, propose } from "../src/core/jobs";
import { createSchedule, getSchedule, nextRunAt, runDueSchedules, runSchedule, setScheduleEnabled, type SchedulerDeps } from "../src/core/schedules";
import { createHandler } from "../src/index";
import { prepareScheduledOrder } from "../src/planner";
import type { JobOrder } from "../src/core/registry";
import { allowRepo, MCP, OWNER, PRICING, REPO, T0, order as baseOrder } from "./helpers";

const db = env.DB;
const HOUR = 3_600_000;
// T0 is 2026-12-01 12:00 UTC = 19:00 Bangkok.

const reportOrder = (): JobOrder => ({
  ...baseOrder(),
  type: "prompt.batch",
  title: "รายงานช่องทางโปรโมต",
  max_cost_usd: 0,
  params: { model: "haiku", max_tokens: 1000, system: "Research.", items: [{ id: "a", prompt: "x" }] },
});

function deps(now = () => T0): SchedulerDeps {
  const svc = buildServices(env, { now, pricing: PRICING });
  return { db, registry: svc.registry, pricing: PRICING, now, prepareOrder: prepareScheduledOrder };
}

beforeEach(async () => {
  await allowRepo();
});

describe("schedule timing", () => {
  it("runs at the given Bangkok hour, the next time it comes round", () => {
    // 19:00 Bangkok now: 07:00 is tomorrow 00:00 UTC; 20:00 is today 13:00 UTC.
    expect(nextRunAt(7, T0)).toBe(Date.UTC(2026, 11, 2, 0, 0));
    expect(nextRunAt(20, T0)).toBe(Date.UTC(2026, 11, 1, 13, 0));
    expect(nextRunAt(19, T0)).toBe(Date.UTC(2026, 11, 2, 12, 0)); // exactly now: next day
  });
});

describe("schedules", () => {
  it("only the owner can create, toggle or delete one", async () => {
    await expect(createSchedule(db, { name: "x", order: reportOrder(), hour: 7, capMicro: 100_000 }, MCP, T0)).rejects.toMatchObject({ code: "forbidden" });
    const s = await createSchedule(db, { name: "x", order: reportOrder(), hour: 7, capMicro: 100_000 }, OWNER, T0);
    await expect(setScheduleEnabled(db, s.id, false, MCP, T0)).rejects.toMatchObject({ code: "forbidden" });
    await expect(createSchedule(db, { name: "x", order: reportOrder(), hour: 25, capMicro: 100_000 }, OWNER, T0)).rejects.toMatchObject({ code: "invalid" });
    await expect(createSchedule(db, { name: "x", order: reportOrder(), hour: 7, capMicro: 0 }, OWNER, T0)).rejects.toMatchObject({ code: "invalid" });
  });

  it("cron proposes and approves one run when due, once, with today's date and an audit trail", async () => {
    const s = await createSchedule(db, { name: "รายงาน", order: reportOrder(), hour: 7, capMicro: 100_000 }, OWNER, T0);
    expect(await runDueSchedules(deps())).toHaveLength(0); // not due yet

    const at = s.next_run_at + 60_000;
    const started = await runDueSchedules(deps(() => at));
    expect(started).toHaveLength(1);
    const job = await getJob(db, started[0]!.id);
    expect(job).toMatchObject({ status: "approved", schedule_id: s.id, cap_micro: 100_000, type: "prompt.batch" });
    expect(job.title).toBe("รายงานช่องทางโปรโมต (2026-12-02)");
    const sent = JSON.parse(job.order_json) as JobOrder;
    expect((sent.params as { system: string }).system).toContain("Today's date: 2026-12-02");
    const audit = await db.prepare("SELECT actor, action FROM audit_log WHERE job_id = ? ORDER BY id").bind(job.id).all();
    expect(audit.results).toEqual([{ actor: `schedule:${s.id}`, action: "propose" }, { actor: `schedule:${s.id}`, action: "approve" }]);

    // Same round again: nothing more; next run is tomorrow.
    expect(await runDueSchedules(deps(() => at))).toHaveLength(0);
    expect((await getSchedule(db, s.id)).next_run_at).toBe(s.next_run_at + 24 * HOUR);
  });

  it("carries the previous report into the next run", async () => {
    const s = await createSchedule(db, { name: "r", order: reportOrder(), hour: 7, capMicro: 100_000 }, OWNER, T0);
    const first = (await runSchedule(deps(), s))!;
    await markRunning(db, first.id, T0);
    await finish(db, first.id, { status: "succeeded", result: { summary: "ไอเดียเมื่อวาน: TikTok" } }, T0);
    const second = (await runSchedule(deps(() => T0 + 24 * HOUR), await getSchedule(db, s.id)))!;
    const system = (JSON.parse(second.order_json).params as { system: string }).system;
    expect(system).toContain("<previous_report>\nไอเดียเมื่อวาน: TikTok\n</previous_report>");
  });

  it("skips a run that would exceed its ceiling, a disabled schedule, and runs while the stop switch is on", async () => {
    const tight = await createSchedule(db, { name: "t", order: reportOrder(), hour: 7, capMicro: 1 }, OWNER, T0);
    expect(await runSchedule(deps(), tight)).toBeNull();
    expect((await getSchedule(db, tight.id)).last_error).toMatch(/above the ceiling per run/);

    const off = await createSchedule(db, { name: "o", order: reportOrder(), hour: 7, capMicro: 100_000 }, OWNER, T0);
    await setScheduleEnabled(db, off.id, false, OWNER, T0);
    expect(await runDueSchedules(deps(() => T0 + 48 * HOUR))).toHaveLength(0);

    await updateSettings(db, { kill_switch: true }, OWNER, T0);
    const on = await createSchedule(db, { name: "k", order: reportOrder(), hour: 7, capMicro: 100_000 }, OWNER, T0);
    expect(await runSchedule(deps(), on)).toBeNull();
    expect((await getSchedule(db, on.id)).last_error).toMatch(/stop-all switch/);
    expect(await listJobs(db)).toHaveLength(0);
  });
});

describe("schedule approval boundary", () => {
  it("approves only a run of that schedule, within its ceiling, while enabled", async () => {
    const s = await createSchedule(db, { name: "r", order: reportOrder(), hour: 7, capMicro: 100_000 }, OWNER, T0);
    const other = await createSchedule(db, { name: "r2", order: reportOrder(), hour: 7, capMicro: 100_000 }, OWNER, T0);
    const est = { requests: 1, input_tokens: 0, output_tokens: 0, models: [], min_micro: 0, max_micro: 0 };

    // A job proposed by MCP (no schedule) cannot be approved by any schedule.
    const mcpJob = await propose(db, { order: reportOrder(), estimate: est, requestedCapMicro: 50_000, defaultCapMicro: 50_000 }, MCP, T0);
    await expect(approveBySchedule(db, mcpJob.id, s.id, T0)).rejects.toMatchObject({ code: "forbidden" });

    // A run of one schedule cannot be approved under another.
    const run = await propose(db, { order: reportOrder(), estimate: est, requestedCapMicro: 50_000, defaultCapMicro: 50_000, scheduleId: s.id }, { kind: "schedule", scheduleId: s.id }, T0);
    await expect(approveBySchedule(db, run.id, other.id, T0)).rejects.toMatchObject({ code: "forbidden" });

    // Above the ceiling: refused.
    const big = await propose(db, { order: reportOrder(), estimate: est, requestedCapMicro: 200_000, defaultCapMicro: 200_000, scheduleId: s.id }, { kind: "schedule", scheduleId: s.id }, T0);
    await expect(approveBySchedule(db, big.id, s.id, T0)).rejects.toMatchObject({ code: "forbidden" });

    // Disabled: refused.
    await setScheduleEnabled(db, s.id, false, OWNER, T0);
    await expect(approveBySchedule(db, run.id, s.id, T0)).rejects.toMatchObject({ code: "forbidden" });
    await setScheduleEnabled(db, s.id, true, OWNER, T0);
    expect((await approveBySchedule(db, run.id, s.id, T0)).status).toBe("approved");

    // The plain approve() still refuses a schedule caller.
    await expect(approve(db, big.id, { kind: "schedule", scheduleId: s.id }, T0)).rejects.toMatchObject({ code: "forbidden" });
    expect((await getJob(db, mcpJob.id)).status).toBe("proposed");
  });
});

describe("owner routes and cron wiring", () => {
  const devEnv = { ...env, ENVIRONMENT: "development" } as typeof env;
  const handler = () => createHandler({ now: () => T0, pricing: PRICING });
  async function call(method: string, path: string, body?: unknown) {
    const ctx = createExecutionContext();
    const res = await handler().fetch!(new Request(`https://forge.test/api${path}`, {
      method, headers: { "content-type": "application/json", "x-forge-request": "1" }, body: body === undefined ? undefined : JSON.stringify(body),
    }) as never, devEnv, ctx);
    await waitOnExecutionContext(ctx);
    return { status: res.status, json: (await res.json()) as any };
  }

  it("creates a schedule priced for its largest run, lists it, runs it now and toggles it", async () => {
    const created = await call("POST", "/schedules", { order: reportOrder(), name: "ช่องทางโปรโมต", hour: 8 });
    expect(created.status).toBe(200);
    const s = created.json.schedule;
    expect(s).toMatchObject({ name: "ช่องทางโปรโมต", hour: 8, enabled: true });
    // The default ceiling covers the run with the largest previous report.
    expect(s.cap_micro).toBeGreaterThanOrEqual(created.json.worst_case_micro);

    expect((await call("POST", "/schedules", { order: reportOrder(), hour: 8, cap_usd: 0.000001 })).status).toBe(400);

    const listed = await call("GET", "/schedules");
    expect(listed.json.schedules.map((x: { id: string }) => x.id)).toEqual([s.id]);

    const ran = await call("POST", `/schedules/${s.id}/run`);
    expect(ran.json.job_id).toMatch(/^j/);
    expect((await getJob(db, ran.json.job_id)).schedule_id).toBe(s.id);

    expect((await call("POST", `/schedules/${s.id}/disable`)).json.schedule.enabled).toBe(false);
    expect((await call("POST", `/schedules/${s.id}/run`)).status).toBe(400);
    expect((await call("POST", `/schedules/${s.id}/delete`)).json.ok).toBe(true);
    expect((await call("GET", "/schedules")).json.schedules).toEqual([]);
  });

  it("the cron handler runs due schedules", async () => {
    const s = await createSchedule(db, { name: "r", order: reportOrder(), hour: 7, capMicro: 100_000 }, OWNER, T0);
    const at = s.next_run_at + 1000;
    const ctx = createExecutionContext();
    await createHandler({ now: () => at, pricing: PRICING }).scheduled!(createScheduledController({ scheduledTime: at, cron: "*/5 * * * *" }), env, ctx);
    await waitOnExecutionContext(ctx);
    const jobs = await listJobs(db);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.schedule_id).toBe(s.id);
    // Started in the same round (it fails here only because there is no batch API in this test).
    expect(["running", "failed"]).toContain(jobs[0]!.status);
  });
});

describe("report email", () => {
  it("a scheduled run that succeeds is emailed as the report itself", async () => {
    const { notifyFinished } = await import("../src/notify/email");
    const sent: { subject: string; text: string }[] = [];
    const box = { EMAIL: { send: async (m: { subject: string; text: string }) => void sent.push(m) }, NOTIFY_EMAIL_TO: "o@x.test", NOTIFY_EMAIL_FROM: "f@x.test" };
    const s = await createSchedule(db, { name: "r", order: reportOrder(), hour: 7, capMicro: 100_000 }, OWNER, T0);
    const job = (await runSchedule(deps(), s))!;
    await markRunning(db, job.id, T0);
    const done = await finish(db, job.id, { status: "succeeded", result: { summary: "1. ลงประกาศใน Facebook กลุ่มหางานโรงงาน" } }, T0);
    await notifyFinished({ ...env, ...box } as typeof env, done, "https://forge.test");
    expect(sent[0]!.subject).toBe(`[Forge] รายงาน: ${done.title}`);
    expect(sent[0]!.text.startsWith("1. ลงประกาศใน Facebook กลุ่มหางานโรงงาน")).toBe(true);
    expect(sent[0]!.text).toContain(`https://forge.test/#/results/${job.id}`);
  });
});

void REPO;
