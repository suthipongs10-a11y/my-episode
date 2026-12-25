import pricingJson from "../../config/pricing.json";
import { BatchManager } from "./claude/batch";
import { ClaudeGateway, MAX_SEARCHES_PER_REQUEST, type GatewayDeps } from "./claude/client";
import { revokeJobTokens } from "./claude/tokens";
import { getSettings, parseHardCapMicro } from "./core/budget";
import type { Pricing } from "./core/estimator";
import { checkpoint, type JobRow } from "./core/jobs";
import type { Estimate, ExternalService, JobContext, JobType, Registry } from "./core/registry";
import type { RunnerDeps } from "./core/runner";
import type { Env } from "./env";
import { GitHubConnector } from "./github/client";
import { screenshotHtml } from "./browser/screenshot";
import { buildRegistry } from "./jobtypes";
import { MeshyGateway, parseCreditCap } from "./meshy/client";
import { GeminiGateway } from "./gemini/client";
import { CartesiaGateway } from "./cartesia/client";
import { parseCap, parseUsdCap } from "./meter/ledger";
import { WebFetcher } from "./web/fetcher";
import { PageSpeedGateway } from "./pagespeed/client";
import { notifyFinished, recallOrigin } from "./notify/email";

/** Wiring: turns the Worker's bindings into the services core is given. */

export interface Services {
  env: Env;
  db: D1Database;
  registry: Registry;
  pricing: Pricing;
  gateway: ClaudeGateway;
  batches: BatchManager;
  meshy: MeshyGateway;
  gemini: GeminiGateway;
  cartesia: CartesiaGateway;
  now: () => number;
  fetch: typeof fetch;
  runner: RunnerDeps;
  makeContext(job: JobRow, type: JobType): Promise<JobContext>;
}

export interface Overrides {
  fetch?: typeof fetch;
  now?: () => number;
  pricing?: Pricing;
  registry?: Registry;
  /** Pause between screenshots; tests set 0. */
  shotSpacingMs?: number;
}

export function buildServices(env: Env, overrides: Overrides = {}, origin = env.PWA_ORIGIN ?? ""): Services {
  const now = overrides.now ?? (() => Date.now());
  const fetchImpl = overrides.fetch ?? ((input, init) => fetch(input, init));
  const pricing = overrides.pricing ?? (pricingJson as Pricing);
  const registry = overrides.registry ?? buildRegistry();
  const db = env.DB;
  const gatewayDeps: GatewayDeps = {
    db,
    pricing,
    monthlyHardCapMicro: parseHardCapMicro(env.MONTHLY_HARD_CAP_USD),
    apiKey: env.ANTHROPIC_API_KEY,
    baseURL: env.ANTHROPIC_BASE_URL || undefined,
    fetch: overrides.fetch,
    now,
  };
  const gateway = new ClaudeGateway(gatewayDeps);
  const batches = new BatchManager(gatewayDeps);
  const meshy = new MeshyGateway({
    db,
    apiKey: env.MESHY_API_KEY,
    monthlyCapCredits: parseCreditCap(env.MESHY_MONTHLY_CREDIT_CAP),
    fetch: fetchImpl,
    now,
    baseURL: env.MESHY_BASE_URL || undefined,
  });
  const gemini = new GeminiGateway({
    db,
    apiKey: env.GEMINI_API_KEY,
    monthlyCapMicro: parseUsdCap(env.GEMINI_MONTHLY_CAP_USD),
    fetch: fetchImpl,
    now,
    baseURL: env.GEMINI_BASE_URL || undefined,
  });
  const cartesia = new CartesiaGateway({
    db,
    apiKey: env.CARTESIA_API_KEY,
    monthlyCapCredits: parseCap(env.CARTESIA_MONTHLY_CREDIT_CAP, 1_000_000_000),
    fetch: fetchImpl,
    now,
    baseURL: env.CARTESIA_BASE_URL || undefined,
  });
  const web = new WebFetcher(fetchImpl);
  const pagespeed = new PageSpeedGateway({ apiKey: env.PAGESPEED_API_KEY, fetch: fetchImpl, baseURL: env.PAGESPEED_BASE_URL || undefined });

  const makeContext = async (job: JobRow, type: JobType): Promise<JobContext> => {
    const settings = await getSettings(db);
    const github = new GitHubConnector({
      token: env.GITHUB_TOKEN,
      apiUrl: env.GITHUB_API_URL || undefined,
      fetch: fetchImpl,
      allowedRepos: settings.allowed_repos,
    });
    return {
      now: now(),
      pricing,
      results: env.RESULTS,
      // Each job sees GitHub and Claude already pinned to its own repo, ref,
      // branch, writable paths and budget.
      github: {
        readFile: (path) => github.readFile(job.repo, path, job.ref),
        readFileBytes: (path, maxBytes) => github.readFileBytes(job.repo, path, job.ref, maxBytes),
        listDir: (path) => github.listDir(job.repo, path, job.ref),
        writeFiles: (files, message, pr) =>
          github.writeFiles({ repo: job.repo, baseRef: job.ref, jobId: job.id, allowedPaths: type.allowedPaths, files, message, pr }),
        dispatchWorkflow: (workflow, inputs) => github.dispatchWorkflow(job.repo, workflow, job.ref, inputs),
      },
      meshy: {
        create: (kind, body, credits) => meshy.create(job.id, creditCapOf(job), kind, body, credits),
        createTask: (kind, body, credits) => meshy.createTask(job.id, creditCapOf(job), kind, body, credits),
        getTask: (taskId) => meshy.getTask(taskId),
        get: (kind, taskId) => meshy.get(kind, taskId),
        download: (url, maxBytes) => meshy.download(url, maxBytes),
        spent: () => meshy.jobSpent(job.id),
        library: () => meshy.library(),
        addToLibrary: (entry) => meshy.addToLibrary(job.id, entry),
      },
      gemini: gemini.forJob(job.id, externalCapOf(job, "gemini")),
      cartesia: cartesia.forJob(job.id, externalCapOf(job, "cartesia")),
      checkpoint: (step) => checkpoint(db, job.id, step.progress, step.state, now()),
      web: { get: (url, opts) => web.get(url, opts) },
      pagespeed: pagespeed.forJob(job.id),
      browser: { screenshot: (html) => screenshotHtml(env.BROWSER, html), spacingMs: overrides.shotSpacingMs ?? 11_000 },
      claude: {
        // Job types may use web search; the per-job proxy (claude/proxy.ts) may not.
        messages: (params) => gateway.messages(job.id, params, { maxSearches: MAX_SEARCHES_PER_REQUEST }),
        submitBatch: (stage, requests) => batches.submit(job.id, stage, requests, { maxSearches: MAX_SEARCHES_PER_REQUEST }),
        pollBatch: (batchId) => batches.poll(job.id, batchId),
        collectBatch: (batchId) => batches.collect(job.id, batchId),
      },
    };
  };

  const runner: RunnerDeps = {
    db,
    registry,
    now,
    makeContext,
    onFinished: async (job) => {
      await revokeJobTokens(db, job.id, now());
      await notifyFinished(env, job, origin || (await recallOrigin(db)));
    },
  };
  return { env, db, registry, pricing, gateway, batches, meshy, gemini, cartesia, now, fetch: fetchImpl, runner, makeContext };
}

/**
 * A job's ceiling with an outside service: the worst case in its approved
 * estimate (estimate.external), computed by the job type from validated params
 * when the job was proposed. 0 when the estimate names no such service.
 */
export function externalCapOf(job: JobRow, service: ExternalService): number {
  const est = JSON.parse(job.estimate_json) as Estimate;
  const entry = (est.external ?? []).find((e) => e.service === service);
  return entry && Number.isInteger(entry.amount) && entry.amount > 0 ? entry.amount : 0;
}

/** A job's Meshy credit cap: its estimate's Meshy entry, lowered further by params.max_credits when set. */
function creditCapOf(job: JobRow): number {
  // Jobs proposed before estimate.external existed stored { credits: N }.
  const legacy = (JSON.parse(job.estimate_json) as { credits?: unknown }).credits;
  const fromEstimate = externalCapOf(job, "meshy") || (typeof legacy === "number" && Number.isInteger(legacy) && legacy > 0 ? legacy : 0);
  const v = (JSON.parse(job.order_json) as { params?: { max_credits?: unknown } }).params?.max_credits;
  return typeof v === "number" && Number.isInteger(v) && v > 0 ? Math.min(v, fromEstimate) : fromEstimate;
}
