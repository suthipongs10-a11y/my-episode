import { budgetSummary, getSettings, updateSettings, type Settings } from "../core/budget";
import type { Caller } from "../core/caller";
import { ForgeError, invalid, notFound } from "../core/errors";
import { pricingAgeDays, type Pricing } from "../core/estimator";
import { approve, cancel, countByStatus, getJob, listJobs, markRunning, propose, reject, releaseLease, STATUSES, type JobRow, type JobStatus } from "../core/jobs";
import { ceilMicro, usdToMicro } from "../core/money";
import { validateOrder } from "../core/order";
import {
  bangkokDate, createSchedule, deleteSchedule, getSchedule, listSchedules, runSchedule, setScheduleEnabled,
  type ScheduleRow, type SchedulerDeps,
} from "../core/schedules";
import { MESHY_CREDITS, type CatalogEntry } from "../meshy/client";
import { outputsKey, type Estimate, type FieldError, type JobOrder, type JobResult, type Registry } from "../core/registry";

/**
 * Owner API for the PWA. Every handler receives a Caller that api/auth.ts has
 * already verified as the owner; approve() is called with that caller and
 * nothing else in the Worker can produce one.
 */

export interface ApiDeps {
  db: D1Database;
  registry: Registry;
  pricing: Pricing;
  monthlyHardCapMicro: number;
  results: R2Bucket;
  notifyStatus(): Promise<unknown>;
  now: () => number;
  /** Starts an approved job without holding up the response. */
  startInBackground(jobId: string): void;
  /**
   * Prepares the planning job for the order page. This route proposes and
   * approves it as the owner; execute() then runs it and returns the draft.
   */
  scheduler: SchedulerDeps;
  /** The largest previous report a scheduled run carries, for worst-case pricing. */
  previousReportBytes: number;
  /** Meshy reads for the sprite page: the animation catalog, what is owned, and the month's credits. */
  sprites: {
    catalog(): Promise<CatalogEntry[]>;
    library(): Promise<Map<string, string>>;
    monthSpent(): Promise<number>;
    monthlyCap: number;
  };
  /**
   * Outside-service reads for the media pages: this month's spending against
   * each service's ceiling, and the voices a voice job can use. Optional so
   * tests that do not need them can leave them out.
   */
  media?: {
    usage(): Promise<{ service: string; unit: "credits" | "usd_micro"; spent: number; cap: number }[]>;
    voices(language: string): Promise<unknown[]>;
  };
  preparePlan(request: unknown): Promise<{ order: JobOrder; estimate: Estimate; capMicro: number; execute(jobId: string): Promise<unknown> }>;
}

/** Checks an order the owner edited in the app, exactly as an MCP order is checked. */
async function checkOwnerOrder(
  deps: ApiDeps,
  input: unknown,
): Promise<{ order: JobOrder | null; estimate: Estimate | null; errors: FieldError[]; defaultCapMicro: number }> {
  const settings = await getSettings(deps.db);
  const o = (typeof input === "object" && input !== null ? { ...(input as Record<string, unknown>) } : input) as Record<string, unknown>;
  // The app always files the order under its own name and lets the ceiling be set at run time.
  if (typeof o === "object" && o !== null) {
    o.requested_by = "forge-app";
    if (o.max_cost_usd === undefined) o.max_cost_usd = 0;
  }
  const { order, errors } = validateOrder(o, deps.registry, settings.allowed_repos, { owner: true });
  if (!order) return { order: null, estimate: null, errors, defaultCapMicro: 0 };
  try {
    const estimate = (deps.registry.get(order.type) as NonNullable<ReturnType<Registry["get"]>>).estimate(order, { pricing: deps.pricing });
    return { order, estimate, errors: [], defaultCapMicro: ceilMicro(estimate.max_micro * settings.cap_multiplier) };
  } catch (e) {
    if (e instanceof ForgeError) {
      const fields = Array.isArray(e.details) ? (e.details as FieldError[]) : [{ field: "", message: e.message }];
      return { order: null, estimate: null, errors: fields.map((f) => ({ ...f, message: f.field === "" ? f.message : `${f.message}: ${e.message}` })), defaultCapMicro: 0 };
    }
    throw e;
  }
}

async function scheduleView(db: D1Database, s: ScheduleRow) {
  const order = JSON.parse(s.order_json) as JobOrder;
  let lastStatus: string | null = null;
  if (s.last_job_id) {
    try {
      lastStatus = (await getJob(db, s.last_job_id)).status;
    } catch {
      lastStatus = null;
    }
  }
  return {
    id: s.id, name: s.name, hour: s.hour, cap_micro: s.cap_micro, enabled: s.enabled === 1,
    type: order.type, title: order.title,
    last_job_id: s.last_job_id, last_job_status: lastStatus, last_run_at: s.last_run_at, last_error: s.last_error,
    next_run_at: s.next_run_at, created_at: s.created_at,
  };
}

function jobView(job: JobRow, registry: Registry) {
  const type = registry.get(job.type);
  const order = JSON.parse(job.order_json) as JobOrder;
  return {
    id: job.id,
    type: job.type,
    title: job.title,
    status: job.status,
    requested_by: job.requested_by,
    repo: job.repo,
    ref: job.ref,
    params: order.params,
    estimate: JSON.parse(job.estimate_json) as unknown,
    est_min_micro: job.est_min_micro,
    est_max_micro: job.est_max_micro,
    requested_cap_micro: job.requested_cap_micro,
    cap_micro: job.cap_micro,
    spent_micro: job.spent_micro,
    progress: job.progress_json ? (JSON.parse(job.progress_json) as unknown) : null,
    result: job.result_json ? (JSON.parse(job.result_json) as JobResult) : null,
    error: job.error,
    writes_to: type?.allowedPaths ?? [],
    branch: `forge/${job.id}`,
    proposed_at: job.proposed_at,
    approved_at: job.approved_at,
    started_at: job.started_at,
    finished_at: job.finished_at,
  };
}

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const UPLOAD_TYPES: Record<string, "png" | "jpg" | "webp"> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const CATALOG_KEY = "library/catalog.json";
const CATALOG_TTL_MS = 24 * 3600 * 1000;
/** The only stored files the app may read back by key. */
const FILE_KEYS = [
  { re: /^uploads\/[0-9a-f-]{36}\.(png|jpg|webp)$/, type: "application/octet-stream" },
  { re: /^results\/j\d{8}-[0-9a-f]{10}\/(character\.glb|sprite\.json)$/, type: "application/octet-stream" },
  { re: /^library\/anims\/[a-z0-9]{1,12}\.glb$/, type: "model/gltf-binary" },
  // Media job outputs: pictures, voice lines, 3D models and their thumbnails.
  { re: /^results\/j\d{8}-[0-9a-f]{10}\/(images|audio|models)\/[a-z0-9][a-z0-9_-]{0,39}(-\d{1,2})?\.(png|jpg|webp|mp3|wav|glb)$/, type: "application/octet-stream" },
];

function looksLike(b: Uint8Array, ext: "png" | "jpg" | "webp"): boolean {
  if (ext === "png") return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  if (ext === "jpg") return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  return String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP";
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text === "") return {};
  try {
    const v: unknown = JSON.parse(text);
    if (typeof v === "object" && v !== null && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw invalid("body must be a JSON object");
}

export async function handleApi(request: Request, path: string, owner: Caller, deps: ApiDeps): Promise<Response> {
  const { db, registry } = deps;
  const method = request.method;
  const now = deps.now();
  const url = new URL(request.url);

  if (method !== "GET") {
    // A custom header forces a CORS preflight, which this API never grants:
    // another site cannot drive the owner's session.
    if (request.headers.get("x-forge-request") !== "1") throw new ForgeError("forbidden", "missing X-Forge-Request header", 403);
  }

  if (method === "GET" && path === "/summary") {
    const [budget, counts, running, notify] = await Promise.all([
      budgetSummary(db, now, deps.monthlyHardCapMicro), countByStatus(db), listJobs(db, "running", 20), deps.notifyStatus(),
    ]);
    return Response.json({
      owner: owner.kind === "owner" ? owner.email : null,
      budget,
      counts,
      notify,
      running: running.map((j) => jobView(j, registry)),
      pricing: { updated_at: deps.pricing.updated_at, age_days: pricingAgeDays(deps.pricing, now) },
    });
  }

  if (method === "POST" && path === "/plan") {
    const body = await readJson(request);
    const plan = await deps.preparePlan(body.request);
    const job = await propose(db, { order: plan.order, estimate: plan.estimate, requestedCapMicro: plan.capMicro, defaultCapMicro: plan.capMicro }, owner, now);
    await approve(db, job.id, owner, now, plan.capMicro);
    await markRunning(db, job.id, now);
    try {
      return Response.json(await plan.execute(job.id));
    } finally {
      await releaseLease(db, job.id);
    }
  }

  if (method === "POST" && path === "/orders/estimate") {
    const body = await readJson(request);
    const checked = await checkOwnerOrder(deps, body.order);
    return Response.json({
      valid: checked.order !== null,
      errors: checked.errors,
      estimate: checked.estimate,
      default_cap_micro: checked.defaultCapMicro,
    });
  }

  if (method === "POST" && path === "/orders/run") {
    const body = await readJson(request);
    const checked = await checkOwnerOrder(deps, body.order);
    if (!checked.order || !checked.estimate) throw invalid("the order is not valid; fix the listed fields", checked.errors);
    let cap = checked.defaultCapMicro;
    if (body.cap_usd !== undefined) {
      const micro = usdToMicro(body.cap_usd);
      if (micro === null) throw invalid("cap_usd must be a non-negative number");
      cap = micro;
    }
    const order: JobOrder = { ...checked.order, max_cost_usd: cap / 1_000_000 };
    // The owner is both proposer and approver here: this route sits behind
    // Cloudflare Access like the approve route, and approve() checks the caller.
    const job = await propose(db, { order, estimate: checked.estimate, requestedCapMicro: cap, defaultCapMicro: cap }, owner, now);
    const approved = await approve(db, job.id, owner, now, cap);
    deps.startInBackground(approved.id);
    return Response.json({ job: jobView(approved, registry) });
  }

  if (path === "/schedules" && method === "GET") {
    const rows = await listSchedules(db);
    return Response.json({ schedules: await Promise.all(rows.map((r) => scheduleView(db, r))) });
  }

  if (path === "/schedules" && method === "POST") {
    const body = await readJson(request);
    const checked = await checkOwnerOrder(deps, body.order);
    if (!checked.order) throw invalid("the order is not valid; fix the listed fields", checked.errors);
    // Price the largest run this schedule can make: the order plus the most
    // run-time context (date, previous report) the scheduler adds.
    const widest = deps.scheduler.prepareOrder(checked.order, "x".repeat(deps.previousReportBytes), bangkokDate(now));
    const type = registry.get(widest.type);
    const worst = type ? type.estimate(widest, { pricing: deps.pricing }) : checked.estimate!;
    let cap = ceilMicro(worst.max_micro * (await getSettings(db)).cap_multiplier);
    if (body.cap_usd !== undefined) {
      const micro = usdToMicro(body.cap_usd);
      if (micro === null) throw invalid("cap_usd must be a non-negative number");
      cap = micro;
    }
    if (cap < worst.max_micro) {
      throw invalid(`เพดานต่อรอบต่ำกว่าราคาสูงสุดของหนึ่งรอบ ($${(worst.max_micro / 1e6).toFixed(4)}) รอบจะถูกข้ามทุกวัน`);
    }
    const hour = typeof body.hour === "number" ? body.hour : 7;
    const name = typeof body.name === "string" && body.name.trim() !== "" ? body.name : checked.order.title;
    const row = await createSchedule(db, { name, order: checked.order, hour, capMicro: cap }, owner, now);
    return Response.json({ schedule: await scheduleView(db, row), worst_case_micro: worst.max_micro });
  }

  const scheduleMatch = /^\/schedules\/([^/]+)\/(enable|disable|run|delete)$/.exec(path);
  if (scheduleMatch && method === "POST") {
    const id = scheduleMatch[1] as string;
    const action = scheduleMatch[2];
    if (action === "delete") {
      await deleteSchedule(db, id, owner, now);
      return Response.json({ ok: true });
    }
    if (action === "enable" || action === "disable") {
      return Response.json({ schedule: await scheduleView(db, await setScheduleEnabled(db, id, action === "enable", owner, now)) });
    }
    // Run now: the same path as the daily run, on the owner's request.
    const row = await getSchedule(db, id);
    if (row.enabled !== 1) throw invalid("เปิดรายงานนี้ก่อน แล้วค่อยสั่งรันทันที");
    const job = await runSchedule(deps.scheduler, row);
    if (job) deps.startInBackground(job.id);
    return Response.json({ schedule: await scheduleView(db, await getSchedule(db, id)), job_id: job?.id ?? null });
  }

  if (method === "GET" && path === "/jobs") {
    const status = url.searchParams.get("status");
    if (status !== null && !STATUSES.includes(status as JobStatus)) throw invalid("unknown status");
    const jobs = await listJobs(db, (status ?? undefined) as JobStatus | undefined, 50);
    return Response.json({ jobs: jobs.map((j) => jobView(j, registry)) });
  }

  const shotMatch = /^\/jobs\/(j\d{8}-[0-9a-f]{10})\/shots\/([a-z0-9][a-z0-9_-]{0,39}-r\d{1,2}\.jpg)$/.exec(path);
  if (method === "GET" && shotMatch) {
    const object = await deps.results.get(`results/${shotMatch[1]}/shots/${shotMatch[2]}`);
    if (!object) throw notFound("screenshot");
    return new Response(object.body, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=86400" } });
  }

  const outputsMatch = path.endsWith("/outputs") ? path.slice("/jobs/".length, -"/outputs".length) : null;
  if (method === "GET" && path.startsWith("/jobs/") && outputsMatch !== null && !outputsMatch.includes("/")) {
    const job = await getJob(db, outputsMatch);
    const object = await deps.results.get(outputsKey(job.id));
    return Response.json({ outputs: object ? ((await object.json()) as unknown) : null });
  }

  const jobMatch = /^\/jobs\/([^/]+)(?:\/(approve|reject|cancel))?$/.exec(path);
  if (jobMatch) {
    const id = jobMatch[1] as string;
    const action = jobMatch[2];
    if (method === "GET" && !action) return Response.json({ job: jobView(await getJob(db, id), registry) });
    if (method === "POST" && action === "approve") {
      const body = await readJson(request);
      let cap: number | undefined;
      if (body.cap_usd !== undefined) {
        const micro = usdToMicro(body.cap_usd);
        if (micro === null) throw invalid("cap_usd must be a non-negative number");
        cap = micro;
      }
      const job = await approve(db, id, owner, now, cap);
      deps.startInBackground(job.id);
      return Response.json({ job: jobView(job, registry) });
    }
    if (method === "POST" && action === "reject") return Response.json({ job: jobView(await reject(db, id, owner, now), registry) });
    if (method === "POST" && action === "cancel") return Response.json({ job: jobView(await cancel(db, id, owner, now), registry) });
  }

  if (path === "/settings") {
    if (method === "GET") {
      return Response.json({ settings: await getSettings(db), monthly_hard_cap_micro: deps.monthlyHardCapMicro, pricing: deps.pricing, pricing_age_days: pricingAgeDays(deps.pricing, now) });
    }
    if (method === "PUT") {
      const body = await readJson(request);
      const patch: Partial<Settings> = {};
      if (body.monthly_budget_usd !== undefined) {
        const micro = usdToMicro(body.monthly_budget_usd);
        if (micro === null) throw invalid("monthly_budget_usd must be a non-negative number");
        patch.monthly_budget_micro = micro;
      }
      if (body.allowed_repos !== undefined) patch.allowed_repos = body.allowed_repos as string[];
      if (body.kill_switch !== undefined) patch.kill_switch = body.kill_switch as boolean;
      if (body.cap_multiplier !== undefined) patch.cap_multiplier = body.cap_multiplier as number;
      return Response.json({ settings: await updateSettings(db, patch, owner, now, deps.monthlyHardCapMicro) });
    }
  }

  if (method === "POST" && path === "/uploads") {
    const type = (request.headers.get("content-type") ?? "").split(";")[0]!.trim();
    const ext = UPLOAD_TYPES[type];
    if (!ext) throw invalid("อัปโหลดได้เฉพาะ PNG, JPG หรือ WebP");
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) throw invalid("รูปต้องไม่เกิน 10 MB");
    if (!looksLike(bytes, ext)) throw invalid("ไฟล์ไม่ตรงกับชนิดรูปที่แจ้ง");
    const key = `uploads/${crypto.randomUUID()}.${ext}`;
    await deps.results.put(key, bytes, { httpMetadata: { contentType: type } });
    return Response.json({ key });
  }

  if (method === "GET" && path === "/sprites/catalog") {
    const cached = await deps.results.get(CATALOG_KEY);
    let entry = cached ? ((await cached.json()) as { fetched_at: number; actions: CatalogEntry[] }) : null;
    if (!entry || now - entry.fetched_at > CATALOG_TTL_MS) {
      try {
        entry = { fetched_at: now, actions: await deps.sprites.catalog() };
        await deps.results.put(CATALOG_KEY, JSON.stringify(entry));
      } catch (e) {
        if (!entry) throw e; // no copy at all: report the failure
      }
    }
    const [library, spent] = await Promise.all([deps.sprites.library(), deps.sprites.monthSpent()]);
    return Response.json({
      actions: entry.actions,
      owned: [...library.keys()],
      credits: MESHY_CREDITS,
      month: { spent, cap: deps.sprites.monthlyCap },
    });
  }

  if (method === "GET" && path === "/services/usage") {
    if (!deps.media) throw notFound("route");
    return Response.json({ services: await deps.media.usage() });
  }

  if (method === "GET" && path === "/voices") {
    if (!deps.media) throw notFound("route");
    const language = url.searchParams.get("language") ?? "th";
    if (!/^[a-z]{2}$/.test(language)) throw invalid("language must be a two-letter code such as th");
    // Voices change rarely and listing them is free, but keep a day's copy anyway.
    const cacheKey = `library/voices-${language}.json`;
    const cached = await deps.results.get(cacheKey);
    if (cached) {
      const entry = (await cached.json()) as { fetched_at: number; voices: unknown[] };
      if (now - entry.fetched_at < 86_400_000) return Response.json({ voices: entry.voices });
    }
    const voices = await deps.media.voices(language);
    await deps.results.put(cacheKey, JSON.stringify({ fetched_at: now, voices }), { httpMetadata: { contentType: "application/json" } });
    return Response.json({ voices });
  }

  if (method === "GET" && path.startsWith("/files/")) {
    const key = decodeURIComponent(path.slice("/files/".length));
    const kind = FILE_KEYS.find((f) => f.re.test(key));
    if (!kind) throw notFound("file");
    const object = await deps.results.get(key);
    if (!object) throw notFound("file");
    return new Response(object.body, { headers: { "content-type": object.httpMetadata?.contentType ?? kind.type, "cache-control": "private, max-age=86400" } });
  }

  throw notFound(`route ${method} /api${path}`);
}
