import pricingJson from "../../config/pricing.json";
import { BatchManager } from "./claude/batch";
import { ClaudeGateway, MAX_SEARCHES_PER_REQUEST, type GatewayDeps } from "./claude/client";
import { revokeJobTokens } from "./claude/tokens";
import { getSettings, parseHardCapMicro } from "./core/budget";
import type { Pricing } from "./core/estimator";
import type { JobRow } from "./core/jobs";
import type { JobContext, JobType, Registry } from "./core/registry";
import type { RunnerDeps } from "./core/runner";
import type { Env } from "./env";
import { GitHubConnector } from "./github/client";
import { screenshotHtml } from "./browser/screenshot";
import { buildRegistry } from "./jobtypes";
import { notifyFinished, recallOrigin } from "./notify/email";

/** Wiring: turns the Worker's bindings into the services core is given. */

export interface Services {
  env: Env;
  db: D1Database;
  registry: Registry;
  pricing: Pricing;
  gateway: ClaudeGateway;
  batches: BatchManager;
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
        listDir: (path) => github.listDir(job.repo, path, job.ref),
        writeFiles: (files, message, pr) =>
          github.writeFiles({ repo: job.repo, baseRef: job.ref, jobId: job.id, allowedPaths: type.allowedPaths, files, message, pr }),
        dispatchWorkflow: (workflow, inputs) => github.dispatchWorkflow(job.repo, workflow, job.ref, inputs),
      },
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
  return { env, db, registry, pricing, gateway, batches, now, fetch: fetchImpl, runner, makeContext };
}
