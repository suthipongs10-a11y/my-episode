import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { BatchManager } from "../src/claude/batch";
import { buildServices } from "../src/context";
import { updateSettings } from "../src/core/budget";
import { approve, cancel, getJob, propose } from "../src/core/jobs";
import { validateOrder } from "../src/core/order";
import { outputsKey, type JobOutputs } from "../src/core/registry";
import { startJob, tick } from "../src/core/runner";
import { buildRegistry } from "../src/jobtypes";
import { OUTPUT_PAGE_CHARS, TOOLS } from "../src/mcp/tools";
import { notifyFinished, notifyProposed, notifyStatus, recallOrigin, rememberOrigin } from "../src/notify/email";
import { allowRepo, fakeFetch, MCP, order, OWNER, PRICING, REPO, running, T0, type FakeCall } from "./helpers";

const db = env.DB;
const API = "https://api.anthropic.com/v1/messages/batches";

interface Sent {
  custom_id: string;
  params: { model: string; max_tokens: number; system?: string; messages: { content: string }[] };
}

/** A stand-in for the Message Batches API. `answer` decides each item's result line. */
function fakeBatches(answer: (r: Sent) => Record<string, unknown> = (r) => succeeded(r, `ตอบ: ${r.params.messages[0]?.content}`)) {
  const state = { submitted: [] as Sent[], ended: false, cancelled: 0, github: [] as FakeCall[] };
  const counts = () => ({
    processing: state.ended ? 0 : state.submitted.length,
    succeeded: state.ended ? state.submitted.length : 0,
    errored: 0, canceled: 0, expired: 0,
  });
  const batch = () => ({
    id: "msgbatch_test", type: "message_batch", processing_status: state.ended ? "ended" : "in_progress",
    request_counts: counts(), results_url: state.ended ? `${API}/msgbatch_test/results` : null,
    created_at: "2026-12-01T12:00:00Z", expires_at: "2026-12-02T12:00:00Z", ended_at: null,
    archived_at: null, cancel_initiated_at: null,
  });
  const fake = fakeFetch((call) => {
    const u = new URL(call.url);
    if (u.hostname === "api.github.com") {
      state.github.push(call);
      if (call.method === "GET" && u.pathname.includes("/git/ref/heads/")) return Response.json({ message: "Not Found" }, { status: 404 });
      if (call.method === "GET") return Response.json({ sha: "base000", commit: { tree: { sha: "tree000" } } });
      if (u.pathname.endsWith("/pulls")) return Response.json({ html_url: "https://github.test/pr/7" }, { status: 201 });
      return Response.json({ sha: "sha111" }, { status: 201 });
    }
    if (call.method === "POST" && call.url === API) {
      state.submitted = (call.body as { requests: Sent[] }).requests;
      return Response.json(batch());
    }
    if (call.method === "POST" && call.url === `${API}/msgbatch_test/cancel`) {
      state.cancelled++;
      state.ended = true;
      return Response.json(batch());
    }
    if (call.method === "GET" && call.url === `${API}/msgbatch_test`) return Response.json(batch());
    if (call.method === "GET" && call.url === `${API}/msgbatch_test/results`) {
      const lines = state.submitted.map((r) => JSON.stringify({ custom_id: r.custom_id, result: answer(r) })).join("\n");
      return new Response(`${lines}\n`, { headers: { "content-type": "application/x-jsonl" } });
    }
    throw new Error(`unexpected call ${call.method} ${call.url}`);
  });
  return { ...fake, state };
}

function succeeded(r: Sent, text: string, usage = { input_tokens: 1000, output_tokens: 400 }, stop_reason = "end_turn") {
  return {
    type: "succeeded",
    message: {
      id: `msg_${r.custom_id}`, type: "message", role: "assistant", model: r.params.model,
      content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text }],
      stop_reason, stop_sequence: null,
      usage: { cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...usage },
    },
  };
}

const batchOrder = (params: Record<string, unknown> = {}): ReturnType<typeof order> =>
  order({
    type: "prompt.batch",
    title: "เกลาสำนวนคำบรรยายไอเทม 3 ชิ้น",
    max_cost_usd: 1,
    params: {
      model: "haiku",
      max_tokens: 800,
      system: "เกลาสำนวนให้กระชับ",
      items: [{ id: "sword", prompt: "ดาบเก่า" }, { id: "herb", prompt: "สมุนไพร" }, { id: "ring", prompt: "แหวน" }],
      ...params,
    },
  });

async function approvedJob(params: Record<string, unknown> = {}, capMicro = 1_000_000) {
  const registry = buildRegistry();
  const { order: valid, errors } = validateOrder(batchOrder(params), registry, [REPO]);
  if (!valid) throw new Error(JSON.stringify(errors));
  const estimate = registry.get("prompt.batch")!.estimate(valid, { pricing: PRICING });
  const job = await propose(db, { order: valid, estimate, requestedCapMicro: capMicro, defaultCapMicro: capMicro }, MCP, T0);
  await approve(db, job.id, OWNER, T0);
  return { id: job.id, estimate };
}

const services = (fetchImpl: typeof fetch, extra: Record<string, unknown> = {}) =>
  buildServices({ ...env, ...extra } as typeof env, { fetch: fetchImpl, now: () => T0, pricing: PRICING }, "https://forge.test");

const readTool = TOOLS.find((t) => t.name === "forge_read_output")!;
const toolDeps = (svc: ReturnType<typeof services>) => ({
  db, registry: svc.registry, pricing: PRICING, pwaOrigin: "https://forge.test", results: env.RESULTS, now: () => T0, makeContext: svc.makeContext,
});

beforeEach(async () => {
  await allowRepo();
});

describe("prompt.batch job type", () => {
  it("validates params and reports each bad field", () => {
    const registry = buildRegistry();
    const bad = validateOrder(
      batchOrder({ model: "gpt", max_tokens: 0, items: [{ id: "Bad ID", prompt: "" }, { id: "a", prompt: "x" }, { id: "a", prompt: "y" }], extra: 1 }),
      registry, [REPO],
    );
    expect(bad.errors.map((e) => e.field).sort()).toEqual([
      "params.extra", "params.items[0].id", "params.items[0].prompt", "params.items[2].id", "params.max_tokens", "params.model",
    ]);
    expect(validateOrder(batchOrder({ items: [] }), registry, [REPO]).errors[0]?.field).toBe("params.items");
    expect(validateOrder(batchOrder(), registry, [REPO]).errors).toEqual([]);
  });

  it("estimates a range at batch prices whose maximum bounds the real cost", async () => {
    const { estimate } = await approvedJob();
    expect(estimate).toMatchObject({ requests: 3, models: ["haiku"] });
    expect(estimate.min_micro).toBeGreaterThan(0);
    expect(estimate.min_micro).toBeLessThanOrEqual(estimate.max_micro);
    // 3 x 800 output tokens at $5/M, halved for batch, is 6,000 micro; input adds more.
    expect(estimate.max_micro).toBeGreaterThan(6_000);
  });

  it("runs end to end: submit, wait, settle the ledger, store outputs, read them back", async () => {
    const { id, estimate } = await approvedJob();
    const fake = fakeBatches();
    const svc = services(fake.fetch);

    await startJob(svc.runner, id);
    expect(fake.state.submitted.map((r) => r.custom_id)).toEqual(["sword", "herb", "ring"]);
    expect(fake.state.submitted[0]?.params).toMatchObject({ model: "claude-haiku-5-5", max_tokens: 800, system: "เกลาสำนวนให้กระชับ" });
    let job = await getJob(db, id);
    expect(job).toMatchObject({ status: "running", spent_micro: 0, reserved_micro: estimate.max_micro });

    await tick(svc.runner); // still processing
    expect((await getJob(db, id)).status).toBe("running");

    fake.state.ended = true;
    await tick(svc.runner);
    job = await getJob(db, id);
    // per item: (1000 x $1 + 400 x $5) / 2 = 1,500 micro; three items
    expect(job).toMatchObject({ status: "succeeded", spent_micro: 4_500, reserved_micro: 0 });
    expect(job.spent_micro).toBeLessThanOrEqual(estimate.max_micro);
    const ledger = await db.prepare("SELECT model, is_batch, cost_micro FROM ledger WHERE job_id = ?").bind(id).all();
    expect(ledger.results).toEqual(Array.from({ length: 3 }, () => ({ model: "haiku", is_batch: 1, cost_micro: 1_500 })));
    expect((await db.prepare("SELECT status FROM batches").first<{ status: string }>())?.status).toBe("settled");

    const stored = (await (await env.RESULTS.get(outputsKey(id)))!.json()) as JobOutputs;
    expect(stored.items.map((i) => [i.id, i.status, i.text])).toEqual([
      ["sword", "ok", "ตอบ: ดาบเก่า"], ["herb", "ok", "ตอบ: สมุนไพร"], ["ring", "ok", "ตอบ: แหวน"],
    ]);

    const list = (await readTool.run({ job_id: id }, toolDeps(svc), MCP)) as { items: { id: string; status: string }[] };
    expect(list.items.map((i) => i.id)).toEqual(["sword", "herb", "ring"]);
    const one = await readTool.run({ job_id: id, item_id: "herb" }, toolDeps(svc), MCP);
    expect(one).toMatchObject({ item_id: "herb", status: "ok", text: "ตอบ: สมุนไพร", next_offset: null });
    await expect(readTool.run({ job_id: id, item_id: "nope" }, toolDeps(svc), MCP)).rejects.toMatchObject({ code: "invalid" });

    // A second tick must not settle or bill the batch again.
    await tick(svc.runner);
    expect((await getJob(db, id)).spent_micro).toBe(4_500);
  });

  it("flags truncated, refused and errored items instead of hiding them", async () => {
    const { id } = await approvedJob();
    const fake = fakeBatches((r) =>
      r.custom_id === "sword" ? succeeded(r, "ครึ่งเดียว", { input_tokens: 10, output_tokens: 800 }, "max_tokens")
        : r.custom_id === "herb" ? { type: "errored", error: { type: "error", error: { type: "invalid_request_error", message: "secret detail" } } }
          : succeeded(r, "ดี"),
    );
    const svc = services(fake.fetch);
    await startJob(svc.runner, id);
    fake.state.ended = true;
    await tick(svc.runner);
    const job = await getJob(db, id);
    expect(job.status).toBe("succeeded");
    expect(JSON.parse(job.result_json!).summary).toContain("1 of 3 items answered cleanly");
    const list = (await readTool.run({ job_id: id }, toolDeps(svc), MCP)) as { items: { id: string; status: string; note?: string }[] };
    expect(list.items.map((i) => [i.id, i.status])).toEqual([["sword", "truncated"], ["herb", "errored"], ["ring", "ok"]]);
    expect(JSON.stringify(list)).not.toContain("secret detail");
  });

  it("pages long answers", async () => {
    const { id } = await approvedJob({ items: [{ id: "long", prompt: "ยาว" }] });
    const long = "ก".repeat(OUTPUT_PAGE_CHARS + 50);
    const fake = fakeBatches((r) => succeeded(r, long));
    const svc = services(fake.fetch);
    await startJob(svc.runner, id);
    fake.state.ended = true;
    await tick(svc.runner);
    const first = (await readTool.run({ job_id: id, item_id: "long" }, toolDeps(svc), MCP)) as { text: string; next_offset: number };
    expect(first.text.length).toBe(OUTPUT_PAGE_CHARS);
    const rest = (await readTool.run({ job_id: id, item_id: "long", offset: first.next_offset }, toolDeps(svc), MCP)) as { text: string; next_offset: null };
    expect(rest).toMatchObject({ next_offset: null });
    expect(first.text + rest.text).toBe(long);
  });

  it("commits answers to forge/outputs on the job branch when asked", async () => {
    const { id } = await approvedJob({ save_to_repo: true });
    const fake = fakeBatches();
    const svc = services(fake.fetch);
    await startJob(svc.runner, id);
    fake.state.ended = true;
    await tick(svc.runner);
    const result = JSON.parse((await getJob(db, id)).result_json!);
    expect(result).toMatchObject({ branch: `forge/${id}`, pr_url: "https://github.test/pr/7" });
    expect(result.files).toEqual([`forge/outputs/${id}/sword.md`, `forge/outputs/${id}/herb.md`, `forge/outputs/${id}/ring.md`, `forge/jobs/${id}.json`]);
    const tree = fake.state.github.find((c) => c.url.endsWith("/git/trees"))?.body as { tree: { path: string }[] };
    expect(tree.tree.every((f) => f.path.startsWith("forge/"))).toBe(true);
  });
});

describe("batch ceilings", () => {
  it("submits nothing when the batch's worst case does not fit the job ceiling", async () => {
    const { id } = await approvedJob({}, 5_000); // worst case is above 6,000
    const fake = fakeBatches();
    await startJob(services(fake.fetch).runner, id);
    expect(fake.calls).toHaveLength(0);
    expect(await getJob(db, id)).toMatchObject({ status: "budget_stopped", spent_micro: 0, reserved_micro: 0 });
  });

  it("submits nothing when it does not fit the monthly ceiling, or when the stop switch is on", async () => {
    const a = await approvedJob();
    const fake = fakeBatches();
    await startJob(services(fake.fetch, { MONTHLY_HARD_CAP_USD: "0.005" }).runner, a.id);
    expect(fake.calls).toHaveLength(0);
    expect((await getJob(db, a.id)).status).toBe("budget_stopped");

    const b = await approvedJob();
    await updateSettings(db, { kill_switch: true }, OWNER, T0);
    await startJob(services(fake.fetch).runner, b.id);
    expect(fake.calls).toHaveLength(0);
    expect(await getJob(db, b.id)).toMatchObject({ status: "failed" });
  });

  it("a held batch reservation counts against the monthly ceiling for other jobs", async () => {
    const a = await approvedJob();
    const fake = fakeBatches();
    const svc = services(fake.fetch, { MONTHLY_HARD_CAP_USD: "0.012" }); // room for one batch (~7,6xx reserved), not two
    await startJob(svc.runner, a.id);
    expect((await getJob(db, a.id)).status).toBe("running");
    const b = await approvedJob();
    await startJob(svc.runner, b.id);
    expect((await getJob(db, b.id)).status).not.toBe("succeeded");
    expect(fake.calls.filter((c) => c.method === "POST" && c.url === API)).toHaveLength(1);
  });

  it("releases the reservation when submission fails", async () => {
    const job = await running(1_000_000);
    const fake = fakeFetch(() => Response.json({ type: "error", error: { type: "invalid_request_error", message: "bad" } }, { status: 400 }));
    const svc = services(fake.fetch);
    await expect(svc.batches.submit(job.id, "answer", [{ custom_id: "a", params: { model: "haiku", max_tokens: 10, messages: [{ role: "user", content: "x" }] } }])).rejects.toBeDefined();
    expect(await getJob(db, job.id)).toMatchObject({ reserved_micro: 0, spent_micro: 0 });
    expect((await db.prepare("SELECT COUNT(*) AS n FROM batches").first<{ n: number }>())?.n).toBe(0);
  });

  it("refuses unpriceable or oversized batch requests before sending", async () => {
    const job = await running(1_000_000);
    const fake = fakeBatches();
    const mgr: BatchManager = services(fake.fetch).batches;
    const req = (params: Record<string, unknown>, custom_id = "a") => [{ custom_id, params: { model: "haiku", max_tokens: 10, messages: [{ role: "user", content: "x" }], ...params } }];
    await expect(mgr.submit(job.id, "s", req({ stream: true }))).rejects.toBeDefined();
    await expect(mgr.submit(job.id, "s", req({ model: "gpt-9" }))).rejects.toBeDefined();
    await expect(mgr.submit(job.id, "s", req({}, "bad id!"))).rejects.toBeDefined();
    await expect(mgr.submit(job.id, "s", [...req({}), ...req({})])).rejects.toBeDefined();
    await expect(mgr.submit(job.id, "s", [])).rejects.toBeDefined();
    // Haiku is priced higher above 100,000 prompt tokens, so longer prompts are refused.
    const pricing = { ...PRICING, models: { ...PRICING.models, haiku: { ...PRICING.models.haiku!, max_prompt_tokens: 100_000 } } };
    const strict = buildServices(env, { fetch: fake.fetch, now: () => T0, pricing }).batches;
    await expect(strict.submit(job.id, "s", req({ messages: [{ role: "user", content: "x".repeat(100_001) }] }))).rejects.toMatchObject({ code: "invalid" });
    expect(fake.calls).toHaveLength(0);
  });

  it("a cancelled job's batch is cancelled upstream and its real cost still reaches the ledger", async () => {
    const { id, estimate } = await approvedJob();
    const fake = fakeBatches();
    const svc = services(fake.fetch);
    await startJob(svc.runner, id);
    await cancel(db, id, OWNER, T0);
    expect(await getJob(db, id)).toMatchObject({ status: "cancelled", reserved_micro: estimate.max_micro });

    expect(await svc.batches.settleOrphans()).toBe(0); // asks the API to cancel
    expect(fake.state.cancelled).toBe(1);
    expect(await svc.batches.settleOrphans()).toBe(1); // ended: settle what was processed
    expect(await getJob(db, id)).toMatchObject({ status: "cancelled", spent_micro: 4_500, reserved_micro: 0 });
    expect(await svc.batches.settleOrphans()).toBe(0);
  });
});

describe("email notifications", () => {
  const mailbox = () => {
    const sent: { to: string; from: string; subject: string; text: string }[] = [];
    return { sent, EMAIL: { send: async (m: (typeof sent)[number]) => void sent.push(m) }, NOTIFY_EMAIL_TO: "owner@example.test", NOTIFY_EMAIL_FROM: "forge@example.test" };
  };

  it("tells the owner when a job is proposed and when it finishes", async () => {
    const box = mailbox();
    const { id } = await approvedJob();
    const fake = fakeBatches();
    const svc = services(fake.fetch, box);
    await notifyProposed({ ...env, ...box } as typeof env, await getJob(db, id), "https://forge.test");
    await startJob(svc.runner, id);
    fake.state.ended = true;
    await tick(svc.runner);
    expect(box.sent.map((m) => m.subject)).toEqual([
      "[Forge] รออนุมัติ: เกลาสำนวนคำบรรยายไอเทม 3 ชิ้น",
      "[Forge] สำเร็จ: เกลาสำนวนคำบรรยายไอเทม 3 ชิ้น",
    ]);
    expect(box.sent[0]).toMatchObject({ to: "owner@example.test", from: "forge@example.test" });
    expect(box.sent[0]?.text).toContain(`https://forge.test/#/pending/${id}`);
    expect(box.sent[1]?.text).toContain(`https://forge.test/#/results/${id}`);
    expect(box.sent[1]?.text).toContain("$0.0045");
  });

  it("reports failures and budget stops, stays silent on rejection, and never breaks a job", async () => {
    const box = mailbox();
    const { id } = await approvedJob({}, 5_000);
    await startJob(services(fakeBatches().fetch, box).runner, id);
    expect(box.sent.map((m) => m.subject)).toEqual(["[Forge] หยุดเพราะถึงเพดานงบ: เกลาสำนวนคำบรรยายไอเทม 3 ชิ้น"]);

    const job = await getJob(db, id);
    await notifyFinished({ ...env, ...box } as typeof env, { ...job, status: "rejected" }, "https://forge.test");
    expect(box.sent).toHaveLength(1);

    // Unconfigured, or a throwing binding: no error escapes.
    await expect(notifyFinished(env, job, "https://forge.test")).resolves.toBeUndefined();
    const broken = { ...box, EMAIL: { send: async () => { throw Object.assign(new Error("x"), { code: "E_RECIPIENT_NOT_ALLOWED" }); } } };
    await expect(notifyFinished({ ...env, ...broken } as typeof env, job, "https://forge.test")).resolves.toBeUndefined();

    // The lost notice is recorded for the owner by code, and cleared by the next success.
    expect(await notifyStatus({ ...env, ...broken } as typeof env)).toMatchObject({ configured: true, last_error: { kind: "finished", code: "E_RECIPIENT_NOT_ALLOWED" } });
    expect((await notifyStatus(env)).configured).toBe(false);
    await notifyFinished({ ...env, ...box } as typeof env, job, "https://forge.test");
    expect((await notifyStatus({ ...env, ...box } as typeof env)).last_error).toBeNull();
  });

  it("a cron-run job still links to the site, using the origin remembered at proposal time", async () => {
    const box = mailbox();
    const { id } = await approvedJob();
    await rememberOrigin(db, "https://forge.example.test", T0);
    await rememberOrigin(db, "javascript:alert(1)", T0); // ignored: not an origin
    expect(await recallOrigin(db)).toBe("https://forge.example.test");
    const fake = fakeBatches();
    // No origin passed, as in the scheduled handler.
    const svc = buildServices({ ...env, ...box, PWA_ORIGIN: "" } as typeof env, { fetch: fake.fetch, now: () => T0, pricing: PRICING });
    await startJob(svc.runner, id);
    fake.state.ended = true;
    await tick(svc.runner);
    expect(box.sent[0]?.text).toContain(`ดูผลลัพธ์: https://forge.example.test/#/results/${id}`);
  });

  it("keeps a hostile title on one line", async () => {
    const box = mailbox();
    const job = await getJob(db, (await approvedJob()).id);
    await notifyProposed({ ...env, ...box } as typeof env, { ...job, title: "ok\r\nBcc: attacker@example.test\nmore" }, "https://forge.test");
    expect(box.sent[0]?.subject).toBe("[Forge] รออนุมัติ: ok  Bcc: attacker@example.test more");
    expect(box.sent[0]?.subject).not.toMatch(/[\r\n]/);
  });
});

describe("web search", () => {
  const searchOrder = (web_search: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    model: "sonnet", max_tokens: 1000, items: [{ id: "a", prompt: "ค้นข้อมูล" }, { id: "b", prompt: "ค้นอีก" }], web_search, ...extra,
  });
  const withSources = (r: Sent) => ({
    type: "succeeded",
    message: {
      id: `msg_${r.custom_id}`, type: "message", role: "assistant", model: r.params.model,
      content: [
        { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "q" }, caller: { type: "direct" } },
        { type: "text", text: "คำตอบ", citations: [
          { type: "web_search_result_location", url: "https://example.test/a", title: "A", cited_text: "x", encrypted_index: "e" },
          { type: "web_search_result_location", url: "https://example.test/a", title: "A", cited_text: "y", encrypted_index: "e" },
          { type: "web_search_result_location", url: "javascript:alert(1)", title: "bad", cited_text: "z", encrypted_index: "e" },
        ] },
      ],
      stop_reason: "end_turn", stop_sequence: null,
      usage: { input_tokens: 1000, output_tokens: 400, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 } },
    },
  });

  it("sends a capped search tool, bills searches at full price, keeps cited sources", async () => {
    const { id, estimate } = await approvedJob(searchOrder({ max_uses: 3, allowed_domains: ["example.test"] }));
    // worst case per item includes 3 searches at $0.01 each, not discounted
    expect(estimate.max_micro).toBeGreaterThan(2 * 3 * 10_000);
    const fake = fakeBatches(withSources);
    const svc = services(fake.fetch);
    await startJob(svc.runner, id);
    expect(fake.state.submitted[0]?.params).toMatchObject({
      model: "claude-sonnet-5-5",
      tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 3, allowed_domains: ["example.test"] }],
    });
    fake.state.ended = true;
    await tick(svc.runner);
    const job = await getJob(db, id);
    // per item: (1000 x $3 + 400 x $15) / 2 = 4,500 tokens + 2 searches x 10,000 = 24,500
    expect(job).toMatchObject({ status: "succeeded", spent_micro: 49_000, reserved_micro: 0 });
    expect(job.spent_micro).toBeLessThanOrEqual(estimate.max_micro);
    const rows = await db.prepare("SELECT web_searches, cost_micro FROM ledger WHERE job_id = ?").bind(id).all();
    expect(rows.results).toEqual([{ web_searches: 2, cost_micro: 24_500 }, { web_searches: 2, cost_micro: 24_500 }]);
    const one = await readTool.run({ job_id: id, item_id: "a" }, toolDeps(svc), MCP);
    expect(one).toMatchObject({ text: "คำตอบ", sources: ["https://example.test/a"] });
  });

  it("uses the basic search tool on haiku and refuses searches that could cross its price tier", async () => {
    const pricing = { ...PRICING, models: { ...PRICING.models, haiku: { ...PRICING.models.haiku!, max_prompt_tokens: 100_000, long_prompt_multiplier: 5 } } };
    const registry = buildRegistry();
    const type = registry.get("prompt.batch")!;
    const ok = validateOrder(batchOrder({ model: "haiku", web_search: { max_uses: 3 } }), registry, [REPO]).order!;
    expect(() => type.estimate(ok, { pricing })).not.toThrow();
    const tooMany = validateOrder(batchOrder({ model: "haiku", web_search: { max_uses: 5 } }), registry, [REPO]).order!;
    expect(() => type.estimate(tooMany, { pricing })).toThrow(/lower params.web_search.max_uses/);
  });

  it("validates the web_search option", () => {
    const registry = buildRegistry();
    const fields = (w: unknown) => validateOrder(batchOrder({ web_search: w }), registry, [REPO]).errors.map((e) => e.field).sort();
    expect(fields({ max_uses: 0 })).toEqual(["params.web_search.max_uses"]);
    expect(fields({ max_uses: 11 })).toEqual(["params.web_search.max_uses"]);
    expect(fields({ max_uses: 2, allowed_domains: ["a.test"], blocked_domains: ["b.test"] })).toEqual(["params.web_search"]);
    expect(fields({ max_uses: 2, allowed_domains: ["http://a.test/x"] })).toEqual(["params.web_search.allowed_domains"]);
    expect(fields({ max_uses: 2, user_location: {} })).toEqual(["params.web_search.user_location"]);
    expect(fields({ max_uses: 2 })).toEqual([]);
  });

  it("the gateway refuses search without a per-request cap, above the cap, or for callers not allowed to search", async () => {
    const job = await running(1_000_000);
    const fake = fakeBatches();
    const mgr = services(fake.fetch).batches;
    const req = (tool: Record<string, unknown>) => [{ custom_id: "a", params: { model: "haiku", max_tokens: 10, messages: [{ role: "user", content: "x" }], tools: [tool] } }];
    await expect(mgr.submit(job.id, "s", req({ type: "web_search_20250305", name: "web_search" }), { maxSearches: 10 })).rejects.toMatchObject({ code: "invalid" });
    await expect(mgr.submit(job.id, "s", req({ type: "web_search_20250305", name: "web_search", max_uses: 11 }), { maxSearches: 10 })).rejects.toMatchObject({ code: "invalid" });
    await expect(mgr.submit(job.id, "s", req({ type: "web_search_20250305", name: "web_search", max_uses: 1 }))).rejects.toMatchObject({ code: "invalid" });
    await expect(mgr.submit(job.id, "s", req({ type: "web_fetch_20260209", name: "web_fetch" }), { maxSearches: 10 })).rejects.toMatchObject({ code: "invalid" });
    expect(fake.calls).toHaveLength(0);
  });

  it("prices haiku at its higher tier when a prompt does cross the threshold", async () => {
    const { costMicro } = await import("../src/core/estimator");
    const pricing = { ...PRICING, models: { ...PRICING.models, haiku: { ...PRICING.models.haiku!, max_prompt_tokens: 100_000, long_prompt_multiplier: 5 } } };
    const usage = (input_tokens: number) => ({ input_tokens, output_tokens: 0, cache_write_tokens: 0, cache_read_tokens: 0 });
    expect(costMicro(pricing, "haiku", usage(100_000))).toBe(100_000);
    expect(costMicro(pricing, "haiku", usage(100_001))).toBe(500_005);
  });
});
