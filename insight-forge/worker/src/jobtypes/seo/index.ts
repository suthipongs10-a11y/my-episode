import type { PageSpeedResult } from "../../pagespeed/port";
import type { Estimate, FileWrite, JobContext, JobOrder, JobOutputs, JobResult, JobStep, JobType } from "../../core/registry";
import { outputsKey } from "../../core/registry";
import type { JobRow } from "../../core/jobs";
import { batchEngine, SUMMARY_ID } from "../prompt_batch";
import { analyse, crawlStep, newCrawl, type Budget, type CrawlState } from "./crawl";
import { asMarkdown, crawlDataMarkdown, headlineOf } from "./outputs";
import { MAX_COMPETITORS, MAX_BUSINESS_CHARS, MAX_KEYWORDS, MAX_KEYWORD_CHARS, MAX_PAGES_LIMIT, DEFAULT_PAGES, normalize, validateParams, type SeoParams } from "./params";
import { buildPassA, buildPassB, sourceFrom, widestAnalysis, widestSource, type AnalysisItem, type PsiRun } from "./prompts";

export const SEO_TYPE_ID = "seo.audit";

/** Each tick: at most this many requests to the audited site, and no new work after this long. */
export const TICK_FETCHES = 15;
export const TICK_MS = 8 * 60_000;

const key = (jobId: string, name: string) => `results/${jobId}/${name}`;
const CRAWL = "crawl.json";
const PSI = "pagespeed.json";
const PARAMS_A = "params-a.json";
const PARAMS_B = "params-b.json";
const ANALYSIS = "analysis-outputs.json";

type Phase = "crawl" | "pagespeed" | "analysis" | "research";

/** All the job's own state: small. The crawl itself lives in R2. */
interface State {
  v: 1;
  phase: Phase;
  /** The batch engine's own state for the pass that is running. */
  engine?: unknown;
}

const orderOf = (job: JobRow) => JSON.parse(job.order_json) as JobOrder;
const stateOf = (job: JobRow): State => (job.state_json ? (JSON.parse(job.state_json) as State) : { v: 1, phase: "crawl" });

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

/** Runs the crawl, then PageSpeed, then hands over to the batch engine, as far as this tick's budget allows. */
async function advance(job: JobRow, ctx: JobContext): Promise<JobStep> {
  const order = orderOf(job);
  const p = normalize(order);
  let st = stateOf(job);
  const budget: Budget = { fetches: TICK_FETCHES, deadline: Date.now() + TICK_MS };

  if (st.phase === "crawl") {
    const crawl = (await readJson<CrawlState>(ctx, job.id, CRAWL)) ?? newCrawl(p.url, p.max_pages);
    await crawlStep(crawl, ctx.web, budget);
    await writeJson(ctx, job.id, CRAWL, crawl);
    if (crawl.stage !== "done") {
      return { progress: { done: crawl.pages.length, total: crawl.max_pages, note: `crawling: ${crawl.pages.length} pages` }, state: st };
    }
    if (crawl.pages.length === 0) {
      return failStep(`No HTML page could be crawled from ${crawl.start_url}. ${crawl.notes.join(" ")}`.trim());
    }
    st = { ...st, phase: p.pagespeed ? "pagespeed" : "analysis" };
  }

  if (st.phase === "pagespeed") {
    if (budget.fetches < 4 || Date.now() >= budget.deadline) {
      return { progress: { done: 0, total: 1, note: "waiting to run PageSpeed" }, state: st };
    }
    const crawl = (await readJson<CrawlState>(ctx, job.id, CRAWL))!;
    const runs: PsiRun[] = [];
    for (const url of pageSpeedTargets(crawl)) {
      for (const strategy of ["mobile", "desktop"] as const) {
        let result: PageSpeedResult;
        try {
          result = await ctx.pagespeed.run(url, strategy);
        } catch (e) {
          result = { ok: false, reason: e instanceof Error ? e.message.slice(0, 120) : "PageSpeed failed" };
        }
        runs.push({ url, strategy, result });
        budget.fetches--;
      }
    }
    await writeJson(ctx, job.id, PSI, runs);
    st = { ...st, phase: "analysis" };
  }

  if (st.phase === "analysis" && st.engine === undefined) {
    const crawl = (await readJson<CrawlState>(ctx, job.id, CRAWL))!;
    const params = buildPassA(sourceFrom(p, crawl, await loadPsi(ctx, job.id)));
    await writeJson(ctx, job.id, PARAMS_A, params);
    const step = await batchEngine.start(job, params, ctx);
    return { progress: step.progress, state: { ...st, engine: step.state } };
  }
  return { state: st };
}

/** One pass of the batch engine over its stored params. */
async function enginePass(job: JobRow, ctx: JobContext, st: State, paramsName: string): Promise<{ step: JobStep; st: State }> {
  const params = (await readJson<Record<string, unknown>>(ctx, job.id, paramsName))!;
  const step = await batchEngine.onTick({ ...job, state_json: JSON.stringify(st.engine) }, params, ctx);
  return { step, st: step.state !== undefined ? { ...st, engine: step.state } : st };
}

const textOf = (o: JobOutputs | null): AnalysisItem[] => (o?.items ?? []).filter((i) => i.text !== "").map((i) => ({ id: i.id, text: i.text }));

/** Pass A is done: keep its answers and start pass B, whose summary writes the report. */
async function startResearch(job: JobRow, ctx: JobContext, st: State): Promise<JobStep> {
  const p = normalize(orderOf(job));
  const outputs = (await (await ctx.results.get(outputsKey(job.id)))?.json()) as JobOutputs | null;
  if (!outputs) return failStep("the analysis answers were lost before the research started");
  await writeJson(ctx, job.id, ANALYSIS, outputs);
  const crawl = (await readJson<CrawlState>(ctx, job.id, CRAWL))!;
  const params = buildPassB(sourceFrom(p, crawl, await loadPsi(ctx, job.id)), textOf(outputs));
  await writeJson(ctx, job.id, PARAMS_B, params);
  const step = await batchEngine.start(job, params, ctx);
  return { progress: { ...step.progress!, note: "researching off-page opportunities" }, state: { ...st, phase: "research", engine: step.state } };
}

/** Pass B is done: put the report first, then the analysis, the research and the crawl data. */
async function finishAudit(job: JobRow, ctx: JobContext, researchFailed: string | null): Promise<JobStep> {
  const order = orderOf(job);
  const p = normalize(order);
  const crawl = (await readJson<CrawlState>(ctx, job.id, CRAWL))!;
  const psi = await loadPsi(ctx, job.id);
  const analysis = (await readJson<JobOutputs>(ctx, job.id, ANALYSIS)) ?? { items: [] };
  const second = researchFailed ? { items: [] as JobOutputs["items"] } : (((await (await ctx.results.get(outputsKey(job.id)))?.json()) as JobOutputs | null) ?? { items: [] });
  const report = second.items.find((i) => i.id === SUMMARY_ID);
  const research = second.items.filter((i) => i.id !== SUMMARY_ID);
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
  if (st.phase === "crawl" || st.phase === "pagespeed" || (st.phase === "analysis" && st.engine === undefined)) return advance(job, ctx);

  const run = await enginePass(job, ctx, st, st.phase === "analysis" ? PARAMS_A : PARAMS_B);
  if (!run.step.finish) return { progress: run.step.progress, ...(run.step.state !== undefined ? { state: run.st } : {}) };

  if (st.phase === "analysis") {
    return run.step.finish.status === "failed" ? run.step : startResearch(job, ctx, run.st);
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

  start: (job, ctx) => advance(job, ctx),
  onTick: (job, ctx) => tickJob(job, ctx),
  async onCallback(): Promise<JobStep> {
    return {};
  },
  async summarize(job) {
    return job.result_json ? (JSON.parse(job.result_json) as JobResult).summary : "";
  },
};

export type { SeoParams };
