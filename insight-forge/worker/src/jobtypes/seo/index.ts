import type { PageSpeedResult } from "../../pagespeed/port";
import type { Estimate, FileWrite, JobContext, JobOrder, JobOutputs, JobResult, JobStep, JobType } from "../../core/registry";
import { outputsKey } from "../../core/registry";
import type { JobRow } from "../../core/jobs";
import { batchEngine, SUMMARY_ID } from "../prompt_batch";
import { analyse, crawlStep, newCrawl, type Budget, type CrawlState } from "./crawl";
import { asMarkdown, crawlDataMarkdown, headlineOf } from "./outputs";
import { MAX_COMPETITORS, MAX_BUSINESS_CHARS, MAX_KEYWORDS, MAX_KEYWORD_CHARS, MAX_PAGES_LIMIT, DEFAULT_PAGES, normalize, validateParams, type SeoParams } from "./params";
import { buildPassA, buildPassB, RESEARCH_IDS, sourceFrom, widestAnalysis, widestSource, type AnalysisItem, type PsiRun } from "./prompts";
import { MAX_CALLS_PER_JOB } from "../../pagespeed/client";

export const SEO_TYPE_ID = "seo.audit";

/**
 * Each tick: at most this many requests to the audited site, and no new work
 * after this long. A cron invocation ticks every running job one after another
 * within 15 minutes, so one audit must leave room for the others; work already
 * started may run on past this by its own timeout (a page fetch 15 s, a
 * PageSpeed run 60 s).
 */
export const TICK_FETCHES = 15;
export const TICK_MS = 3 * 60_000;

const key = (jobId: string, name: string) => `results/${jobId}/${name}`;
const CRAWL = "crawl.json";
const PSI = "pagespeed.json";
/** How many PageSpeed calls the job has started, written before each call. */
const PSI_CALLS = "pagespeed-calls.json";
const PARAMS_A = "params-a.json";
const PARAMS_B = "params-b.json";
const ANALYSIS = "analysis-outputs.json";

type Phase = "crawl" | "pagespeed" | "analysis" | "research";
type Submission = "analysis" | "research" | "report";

/**
 * All the job's own state: small. The crawl, PageSpeed results and batch
 * params live in R2, which is the source of truth before the first batch: a
 * job whose state was never saved starts again at "crawl" and picks up
 * whatever R2 already holds.
 */
interface State {
  v: 1;
  phase: Phase;
  /** The batch engine's own state for the pass that is running. */
  engine?: unknown;
  /**
   * Set (and checkpointed) just before a Claude batch is submitted and cleared
   * once its id is saved. Seen on a later tick, it means the invocation died
   * in between: the batch may exist and be paid for, so the job stops instead
   * of submitting it again.
   */
  submitting?: Submission;
}

const FRESH: State = { v: 1, phase: "crawl" };
const orderOf = (job: JobRow) => JSON.parse(job.order_json) as JobOrder;

/** The saved state, or a fresh one when start() never got to save it. */
function stateOf(job: JobRow): State {
  if (!job.state_json) return FRESH;
  const parsed = JSON.parse(job.state_json) as State | null;
  return parsed && typeof parsed === "object" && typeof parsed.phase === "string" ? parsed : FRESH;
}

async function readJson<T>(ctx: JobContext, jobId: string, name: string): Promise<T | null> {
  const obj = await ctx.results.get(key(jobId, name));
  return obj ? ((await obj.json()) as T) : null;
}
const writeJson = (ctx: JobContext, jobId: string, name: string, value: unknown) => ctx.results.put(key(jobId, name), JSON.stringify(value));

/** The two Claude passes, priced at their widest. The crawl and PageSpeed cost no Claude money. */
function estimateFor(order: JobOrder, ctx: { pricing: JobContext["pricing"] }): Estimate {
  const p = normalize(order);
  const src = widestSource(p);
  const a = batchEngine.estimate(order, buildPassA(src), ctx);
  const b = batchEngine.estimate(order, buildPassB(src, widestAnalysis(src)), ctx);
  return {
    requests: a.requests + b.requests,
    input_tokens: a.input_tokens + b.input_tokens,
    output_tokens: a.output_tokens + b.output_tokens,
    models: [...new Set([...a.models, ...b.models])],
    min_micro: a.min_micro + b.min_micro,
    max_micro: a.max_micro + b.max_micro,
  };
}

/** Home page plus the most linked-to other page, for the four PageSpeed runs. */
function pageSpeedTargets(crawl: CrawlState): string[] {
  const home = crawl.pages[0];
  if (!home) return [];
  const inbound = new Map<string, number>();
  for (const pg of crawl.pages) for (const l of pg.internal_links) inbound.set(l, (inbound.get(l) ?? 0) + 1);
  const other = crawl.pages
    .slice(1)
    .map((pg) => ({ url: pg.final_url, n: inbound.get(pg.final_url) ?? 0 }))
    .sort((x, y) => y.n - x.n)[0];
  return [home.final_url, ...(other ? [other.url] : [])];
}

async function loadPsi(ctx: JobContext, jobId: string): Promise<PsiRun[]> {
  return (await readJson<PsiRun[]>(ctx, jobId, PSI)) ?? [];
}

function failStep(error: string): JobStep {
  return { finish: { status: "failed", error } };
}

/**
 * A context whose Claude batch submissions are checkpoint-safe: the marker is
 * saved before the submission, and the engine's new state (with the batch id)
 * right after it, before anything else can go wrong. `base` is the job state
 * the submission belongs to. The engine keeps { stage, batch_id }, with the
 * stage it passes to submitBatch.
 */
function guardSubmits(ctx: JobContext, base: State, label: Submission): JobContext {
  const submitBatch: JobContext["claude"]["submitBatch"] = async (stage, requests) => {
    await ctx.checkpoint({ state: { ...base, submitting: label } });
    const r = await ctx.claude.submitBatch(stage, requests);
    const { submitting: _done, ...rest } = base;
    await ctx.checkpoint({ state: { ...rest, engine: { stage, batch_id: r.batchId } }, progress: { done: 0, total: requests.length, note: `${label} batch submitted` } });
    return r;
  };
  return { ...ctx, claude: { ...ctx.claude, submitBatch } };
}

/**
 * Runs whatever PageSpeed measurements are still missing, saving each result
 * as it comes. The call count is written to R2 before each call, so the cap of
 * MAX_CALLS_PER_JOB holds across invocations and a call cut off mid-way still
 * counts. Returns false when the tick ran out of time first.
 */
async function runPageSpeed(job: JobRow, ctx: JobContext, crawl: CrawlState, deadline: number): Promise<{ done: boolean; runs: number }> {
  const runs = await loadPsi(ctx, job.id);
  let calls = Math.max((await readJson<{ calls: number }>(ctx, job.id, PSI_CALLS))?.calls ?? 0, runs.length);
  for (const url of pageSpeedTargets(crawl)) {
    for (const strategy of ["mobile", "desktop"] as const) {
      if (runs.some((r) => r.url === url && r.strategy === strategy)) continue;
      if (Date.now() >= deadline) return { done: false, runs: runs.length };
      let result: PageSpeedResult;
      if (calls >= MAX_CALLS_PER_JOB) {
        result = { ok: false, reason: `at most ${MAX_CALLS_PER_JOB} PageSpeed calls per job` };
      } else {
        calls++;
        await writeJson(ctx, job.id, PSI_CALLS, { calls });
        try {
          result = await ctx.pagespeed.run(url, strategy, { priorCalls: calls - 1 });
        } catch (e) {
          result = { ok: false, reason: e instanceof Error ? e.message.slice(0, 120) : "PageSpeed failed" };
        }
      }
      runs.push({ url, strategy, result });
      await writeJson(ctx, job.id, PSI, runs);
    }
  }
  return { done: true, runs: runs.length };
}

/**
 * Runs the crawl, then PageSpeed, then submits the first Claude batch, as far
 * as this tick's budget allows. Nothing before the submission is paid for, and
 * every piece of it is kept in R2, so a tick that is cut off loses at most the
 * pages it had fetched.
 */
async function advance(job: JobRow, ctx: JobContext, start: State): Promise<JobStep> {
  const p = normalize(orderOf(job));
  let st = start;
  const budget: Budget = { fetches: TICK_FETCHES, deadline: Date.now() + TICK_MS };
  let crawl = await readJson<CrawlState>(ctx, job.id, CRAWL);

  if (st.phase === "crawl" || !crawl) {
    crawl ??= newCrawl(p.url, p.max_pages);
    if (crawl.stage !== "done") {
      await crawlStep(crawl, ctx.web, budget);
      await writeJson(ctx, job.id, CRAWL, crawl);
    }
    if (crawl.stage !== "done") {
      return { progress: { done: crawl.pages.length, total: crawl.max_pages, note: `crawling: ${crawl.pages.length} pages` }, state: { ...st, phase: "crawl" } };
    }
    if (crawl.pages.length === 0) {
      return failStep(`No HTML page could be crawled from ${crawl.start_url}. ${crawl.notes.join(" ")}`.trim());
    }
    if (crawl.robots?.unreadable && crawl.pages.length <= 1) {
      // Nothing past the start page may be crawled: stop before any paid step.
      return failStep(`robots.txt could not be read (${crawl.robots.status ? `HTTP ${crawl.robots.status}` : "no answer"}), so the site counts as closed to crawlers and the audit stopped before any paid step. ${crawl.notes.join(" ")} Order the audit again once robots.txt answers.`.trim());
    }
    st = { ...st, phase: p.pagespeed ? "pagespeed" : "analysis" };
  }

  if (st.phase === "pagespeed") {
    const psi = await runPageSpeed(job, ctx, crawl, budget.deadline);
    if (!psi.done) return { progress: { done: psi.runs, total: 4, note: "measuring PageSpeed" }, state: st };
    st = { ...st, phase: "analysis" };
  }

  if (Date.now() >= budget.deadline) return { progress: { done: 0, total: 1, note: "waiting to start the analysis" }, state: st };
  const params = buildPassA(sourceFrom(p, crawl, await loadPsi(ctx, job.id)));
  await writeJson(ctx, job.id, PARAMS_A, params);
  const base: State = { v: 1, phase: "analysis" };
  const step = await batchEngine.start(job, params, guardSubmits(ctx, base, "analysis"));
  return { progress: step.progress, state: { ...base, engine: step.state } };
}

/** One pass of the batch engine over its stored params. */
async function enginePass(job: JobRow, ctx: JobContext, st: State, paramsName: string): Promise<{ step: JobStep; st: State }> {
  const params = await readJson<Record<string, unknown>>(ctx, job.id, paramsName);
  if (!params) return { step: failStep(`the stored batch params (${paramsName}) were lost`), st };
  const step = await batchEngine.onTick({ ...job, state_json: JSON.stringify(st.engine) }, params, guardSubmits(ctx, st, "report"));
  return { step, st: step.state !== undefined ? { ...st, engine: step.state } : st };
}

const textOf = (o: JobOutputs | null): AnalysisItem[] => (o?.items ?? []).filter((i) => i.text !== "").map((i) => ({ id: i.id, text: i.text }));

/** Pass A is done: keep its answers and start pass B, whose summary writes the report. */
async function startResearch(job: JobRow, ctx: JobContext): Promise<JobStep> {
  const p = normalize(orderOf(job));
  const outputs = (await (await ctx.results.get(outputsKey(job.id)))?.json()) as JobOutputs | null;
  if (!outputs) return failStep("the analysis answers were lost before the research started");
  await writeJson(ctx, job.id, ANALYSIS, outputs);
  const crawl = await readJson<CrawlState>(ctx, job.id, CRAWL);
  if (!crawl) return failStep("the crawl data was lost before the research started");
  const params = buildPassB(sourceFrom(p, crawl, await loadPsi(ctx, job.id)), textOf(outputs));
  await writeJson(ctx, job.id, PARAMS_B, params);
  const base: State = { v: 1, phase: "research" };
  const step = await batchEngine.start(job, params, guardSubmits(ctx, base, "research"));
  return { progress: { ...step.progress!, note: "researching off-page opportunities" }, state: { ...base, engine: step.state } };
}

const RESEARCH = new Set<string>(RESEARCH_IDS);

/**
 * Pass B is done: put the report first, then the analysis, the research and
 * the crawl data. Safe to run again (a tick cut off here is redone): every
 * piece is picked by id from its own stored source.
 */
async function finishAudit(job: JobRow, ctx: JobContext, researchFailed: string | null): Promise<JobStep> {
  const order = orderOf(job);
  const p = normalize(order);
  const crawl = await readJson<CrawlState>(ctx, job.id, CRAWL);
  if (!crawl) return failStep("the crawl data was lost before the report was assembled");
  const psi = await loadPsi(ctx, job.id);
  const analysis = (await readJson<JobOutputs>(ctx, job.id, ANALYSIS)) ?? { items: [] };
  const second = researchFailed ? { items: [] as JobOutputs["items"] } : (((await (await ctx.results.get(outputsKey(job.id)))?.json()) as JobOutputs | null) ?? { items: [] });
  const report = second.items.find((i) => i.id === SUMMARY_ID);
  const research = second.items.filter((i) => RESEARCH.has(i.id));
  const summaryItem = report ?? { id: SUMMARY_ID, status: "missing", text: "", note: researchFailed ?? "the report could not be written; read the analysis items" };
  const crawlItem = { id: "crawl-data", status: "ok", text: crawlDataMarkdown(crawl, psi, p.language) };
  const outputs: JobOutputs = { items: asMarkdown([summaryItem, ...analysis.items, ...research, crawlItem]) };
  await ctx.results.put(outputsKey(job.id), JSON.stringify(outputs));

  const facts = analyse(crawl);
  const answered = outputs.items.filter((i) => i.id !== SUMMARY_ID && i.id !== "crawl-data" && i.status === "ok").length;
  const headline = headlineOf(summaryItem.text);
  const flags = [
    summaryItem.text === "" ? "The final report could not be written; read the analysis items." : "",
    `${answered} analysis and research items answered.`,
    facts.broken_links.length ? `${facts.broken_links.length} broken internal links.` : "",
  ].filter(Boolean);
  const result: JobResult = {
    summary: `Crawled ${facts.pages_crawled} pages of ${facts.site_host}.${headline ? ` Report: ${headline}` : ""} ${flags.join(" ")} Read the report with forge_read_output (item ${SUMMARY_ID}).`.slice(0, 1500),
    files: [],
  };

  if (p.save_to_repo) {
    const base = `forge/seo/${job.id}`;
    const files: FileWrite[] = [
      ...outputs.items.filter((i) => i.text !== "").map((i) => ({
        path: `${base}/${i.id === SUMMARY_ID ? "report" : i.id}.md`,
        content: `${i.text}\n${i.sources && i.sources.length > 0 ? `\n## Sources\n\n${i.sources.map((u) => `- ${u}`).join("\n")}\n` : ""}`,
      })),
      { path: `${base}/order.json`, content: `${JSON.stringify(order, null, 2)}\n` },
    ];
    const written = await ctx.github.writeFiles(files, `forge: SEO audit ${job.id}`, { title: `Forge: ${job.title}`.slice(0, 200), body: `Job \`${job.id}\`. ${result.summary}` });
    result.branch = written.branch;
    result.pr_url = written.pr_url;
    result.files = written.files;
  }
  if (answered === 0) return failStep("no analysis or research item succeeded");
  return { progress: { done: 1, total: 1, note: "done" }, finish: { status: "succeeded", result } };
}

async function tickJob(job: JobRow, ctx: JobContext): Promise<JobStep> {
  const st = stateOf(job);
  if (st.submitting) {
    return failStep(
      `The ${st.submitting} batch was being submitted to Claude when the Worker was stopped, before its id was saved. The job stops here rather than risk paying for the same batch twice; a batch that was recorded before the stop is cancelled and settled automatically. Order the audit again to retry.`,
    );
  }
  if (st.engine === undefined) {
    // The research pass is always saved together with its batch, so this
    // cannot be a pass that was never submitted: do not guess, stop.
    if (st.phase === "research") return failStep("the research batch was lost from the job state");
    return advance(job, ctx, st);
  }

  const run = await enginePass(job, ctx, st, st.phase === "analysis" ? PARAMS_A : PARAMS_B);
  if (!run.step.finish) return { progress: run.step.progress, ...(run.step.state !== undefined ? { state: run.st } : {}) };

  if (st.phase === "analysis") {
    return run.step.finish.status === "failed" ? run.step : startResearch(job, ctx);
  }
  // Pass B ended. If every research item failed, keep what pass A produced.
  return finishAudit(job, ctx, run.step.finish.status === "failed" ? run.step.finish.error : null);
}

export const seoJobType: JobType = {
  id: SEO_TYPE_ID,

  describe() {
    return {
      summary:
        "Audit a website's SEO. Crawls the site (same host, up to 50 pages, honouring robots.txt), reads sitemaps, measures PageSpeed (free), then has Claude write page-by-page on-page fixes, technical fixes, and researches off-page and backlink opportunities with web search. Returns one prioritised report (Markdown, item _summary first) plus the analysis items and a code-made crawl-data table. The competitors you name are only given to the researcher, never crawled. Takes about an hour or more (crawl in steps, then Batch API). Read items with forge_read_output.",
      params_schema: {
        type: "object",
        additionalProperties: false,
        required: ["url"],
        properties: {
          url: { type: "string", maxLength: 2000, description: "The site's start URL (a public http or https address with a domain name)." },
          max_pages: { type: "integer", minimum: 1, maximum: MAX_PAGES_LIMIT, default: DEFAULT_PAGES, description: "Most HTML pages to crawl. Drives the worst-case price." },
          business: { type: "string", maxLength: MAX_BUSINESS_CHARS, description: "What the site is: audience, location and market, goals. Improves the off-page and content research." },
          keywords: { type: "array", maxItems: MAX_KEYWORDS, items: { type: "string", minLength: 1, maxLength: MAX_KEYWORD_CHARS }, description: "Target keywords or phrases (Thai allowed)." },
          competitors: { type: "array", maxItems: MAX_COMPETITORS, items: { type: "string", maxLength: 2000 }, description: "Competitor domains or URLs. Never crawled; named to the researcher only." },
          language: { type: "string", enum: ["th", "en"], default: "th", description: "Language of the report." },
          pagespeed: { type: "boolean", default: true, description: "Measure Google PageSpeed Insights for the home page and one more page, on mobile and desktop (free)." },
          depth: { type: "string", enum: ["standard", "deep"], default: "standard", description: "deep: more web searches in the off-page research and a stronger model writes the report." },
          save_to_repo: { type: "boolean", description: "Also commit the report and items to forge/seo/<job_id>/ on branch forge/<job_id> and open a PR." },
        },
      },
    };
  },

  validate: validateParams,
  estimate: estimateFor,
  allowedPaths: ["forge/seo/"],

  // No outside call here: start() runs inside the approving request's
  // waitUntil, which Cloudflare may cut off about 30 s after the response.
  // The crawl, PageSpeed and every paid call happen in onTick.
  async start(job): Promise<JobStep> {
    const p = normalize(orderOf(job));
    return { progress: { done: 0, total: p.max_pages, note: "queued: the crawl starts within a few minutes" }, state: FRESH };
  },
  onTick: (job, ctx) => tickJob(job, ctx),
  async onCallback(): Promise<JobStep> {
    return {};
  },
  async summarize(job) {
    return job.result_json ? (JSON.parse(job.result_json) as JobResult).summary : "";
  },
};

export type { SeoParams };
