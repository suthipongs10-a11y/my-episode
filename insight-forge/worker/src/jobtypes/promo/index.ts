import { ForgeError } from "../../core/errors";
import type { JobRow } from "../../core/jobs";
import { outputsKey, type BatchRequest, type Estimate, type FileWrite, type JobContext, type JobOrder, type JobOutputs, type JobResult, type JobStep, type JobType } from "../../core/registry";
import { batchEngine, SUMMARY_ID } from "../prompt_batch";
import { headlineOf } from "../seo/outputs";
import {
  CALENDAR_DAYS, CHANNELS, checkParams, DEFAULT_CALENDAR_DAYS, DEFAULT_CHANNELS, DEFAULT_DELIVERABLES, DEFAULT_LANGUAGES, DEFAULT_REGIONS, DEFAULT_VIDEO_COUNT,
  DELIVERABLES, DEPTHS, LANGUAGES, LIMITS, PLATFORMS, REGIONS, STORES, type PromoParams,
} from "./params";
import {
  buildPassA, buildPassB, contextFromBytes, needsResearch, researchIds, researchItems, widestPassB, writingItems, writingTokenMap, type ContextFile, type ResearchNote,
} from "./prompts";

export const PROMO_TYPE_ID = "promo.kit";
export { buildPassA, buildPassB, researchItems, writingItems, widestPassB } from "./prompts";
export { checkParams } from "./params";

const key = (jobId: string, name: string) => `results/${jobId}/${name}`;
/** The repo files, read once in the first tick: the source of truth for every later tick. */
const CONTEXT = "context.json";
/** Pass A's answers, kept apart because pass B's engine overwrites outputs.json. */
const RESEARCH = "research-outputs.json";
const PARAMS_B = "params-b.json";

type Phase = "start" | "research" | "writing";
type Submission = "research" | "writing" | "summary";

/**
 * The job's own state. The engine's state ({ stage, batch_id }) for the pass
 * that is running, and a marker saved just before each Claude batch is
 * submitted and cleared once its id is saved: a later tick that finds the
 * marker knows the invocation died in between and does not pay twice.
 */
interface State {
  v: 1;
  phase: Phase;
  engine?: unknown;
  submitting?: Submission;
  /** Ticks whose repo-file read failed for a reason that may pass (GitHub 5xx, rate limit). */
  reads?: number;
}

/** Ticks a passing repo-file error is retried before the job gives up. Nothing is paid before the files are read. */
const MAX_READS = 5;

const FRESH: State = { v: 1, phase: "start" };
const orderOf = (job: JobRow) => JSON.parse(job.order_json) as JobOrder;

function stateOf(job: JobRow): State {
  if (!job.state_json) return FRESH;
  const parsed = JSON.parse(job.state_json) as State | null;
  return parsed && typeof parsed === "object" && typeof parsed.phase === "string" ? parsed : FRESH;
}

/** The order's params, checked. Orders that reach start/onTick were validated, so a failure here is a bug. */
function paramsOf(order: JobOrder): PromoParams {
  const { params, errors } = checkParams(order.params);
  if (!params) throw new Error(`invalid promo.kit params: ${errors.map((e) => `${e.field} ${e.message}`).join("; ")}`);
  return params;
}

async function readJson<T>(ctx: JobContext, jobId: string, name: string): Promise<T | null> {
  const obj = await ctx.results.get(key(jobId, name));
  return obj ? ((await obj.json()) as T) : null;
}
const writeJson = (ctx: JobContext, jobId: string, name: string, value: unknown) => ctx.results.put(key(jobId, name), JSON.stringify(value));

const failStep = (error: string): JobStep => ({ finish: { status: "failed", error } });

const totalOf = (p: PromoParams) => researchItems(p).length + writingItems(p).length + 1;

type Priced = Omit<Estimate, "models"> & { models: string[] };
const NUMBERS = ["requests", "input_tokens", "output_tokens", "min_micro", "max_micro"] as const;

function combine(parts: Priced[], sign: (i: number) => 1 | -1 = () => 1): Priced {
  const out: Priced = { requests: 0, input_tokens: 0, output_tokens: 0, models: [], min_micro: 0, max_micro: 0 };
  parts.forEach((e, i) => {
    for (const k of NUMBERS) out[k] += sign(i) * e[k];
  });
  out.models = [...new Set(parts.flatMap((e) => e.models))];
  return out;
}

/**
 * Pass B priced the way it is sent: each piece at its own max_tokens (the
 * engine prices one max_tokens per call, so pieces are priced in groups that
 * share one), plus the launch plan, which is what the engine adds for the
 * summary on top of the same items.
 */
function estimatePassB(order: JobOrder, params: Record<string, unknown>, tokens: Map<string, number>, ctx: { pricing: JobContext["pricing"] }): Priced {
  const { summary: _plan, ...plain } = params;
  const items = params.items as { id: string; prompt: string }[];
  const groups = new Map<number, typeof items>();
  for (const it of items) {
    const t = tokens.get(it.id);
    if (t === undefined) throw new Error(`no max_tokens for promo.kit piece ${it.id}`);
    groups.set(t, [...(groups.get(t) ?? []), it]);
  }
  const pieces = [...groups].map(([max_tokens, group]) => batchEngine.estimate(order, { ...plain, max_tokens, items: group }, ctx));
  const withPlan = batchEngine.estimate(order, params, ctx);
  const withoutPlan = batchEngine.estimate(order, plain, ctx);
  const plan = combine([withPlan, withoutPlan], (i) => (i === 0 ? 1 : -1));
  return combine([...pieces, { ...plan, models: withPlan.models }]);
}

/** Both passes, pass B at its widest. Exact: the gateway reserves the same bounds. */
function estimateFor(order: JobOrder, ctx: { pricing: JobContext["pricing"] }): Estimate {
  const p = paramsOf(order);
  const parts = [...(needsResearch(p) ? [batchEngine.estimate(order, buildPassA(p), ctx)] : []), estimatePassB(order, widestPassB(p), writingTokenMap(p), ctx)];
  return combine(parts);
}

/**
 * Each writing request with its own piece's max_tokens (the engine sends one
 * for all). Requests that are not pieces, such as the launch plan, pass as they are.
 */
export function withPieceTokens(requests: BatchRequest[], tokens: Map<string, number>): BatchRequest[] {
  return requests.map((r) => {
    const t = tokens.get(r.custom_id);
    return t === undefined ? r : { ...r, params: { ...r.params, max_tokens: t } };
  });
}

/**
 * A context whose batch submissions are checkpoint-safe (marker before, batch
 * id right after), and whose writing requests carry their own max_tokens.
 */
function guardSubmits(ctx: JobContext, base: State, label: Submission, tokens?: Map<string, number>): JobContext {
  const submitBatch: JobContext["claude"]["submitBatch"] = async (stage, input) => {
    const requests = tokens ? withPieceTokens(input, tokens) : input;
    await ctx.checkpoint({ state: { ...base, submitting: label } });
    const r = await ctx.claude.submitBatch(stage, requests);
    const { submitting: _done, ...rest } = base;
    await ctx.checkpoint({ state: { ...rest, engine: { stage, batch_id: r.batchId } }, progress: { done: 0, total: requests.length, note: `${label} batch submitted` } });
    return r;
  };
  return { ...ctx, claude: { ...ctx.claude, submitBatch } };
}

/**
 * The repo files the order names, read from its repo@ref once and kept in R2.
 * Read in a tick, never in start(): start() runs in the approving request's
 * waitUntil, which may be cut off.
 */
type Loaded = { files: ContextFile[] } | { error: string } | { retry: string };

/**
 * A read error that will not pass by waiting: the path is missing or not a
 * file, or the file is past what GitHub serves (10 MB). Anything else (GitHub
 * 5xx, a rate limit, a network error) is retried on a later tick.
 */
function permanent(e: unknown): boolean {
  const message = e instanceof Error ? e.message : String(e);
  return /returned 404\b/.test(message) || /is not a readable file/.test(message) || (e instanceof ForgeError && e.code === "invalid");
}

async function loadContext(job: JobRow, ctx: JobContext, p: PromoParams): Promise<Loaded> {
  if (p.context_paths.length === 0) return { files: [] };
  const stored = await readJson<ContextFile[]>(ctx, job.id, CONTEXT);
  if (stored) return { files: stored };
  const files: ContextFile[] = [];
  for (const path of p.context_paths) {
    try {
      // Bytes, not readFile: files over 1 MB come back from the contents API
      // without content, and only the first 40,000 characters are kept anyway.
      files.push({ path, text: contextFromBytes(await ctx.github.readFileBytes(path)) });
    } catch (e) {
      const why = e instanceof Error ? e.message.slice(0, 200) : "unreadable";
      if (!permanent(e)) return { retry: `${path}: ${why}` };
      return { error: `The context file ${path} could not be read from ${job.repo}@${job.ref} (${why}). The job stopped before any paid call; fix params.context_paths and order again.` };
    }
  }
  await writeJson(ctx, job.id, CONTEXT, files);
  return { files };
}

const usable = (status: string) => status === "ok" || status === "truncated" || status === "paused";

function notesFrom(outputs: JobOutputs | null): Map<string, ResearchNote> {
  return new Map(
    (outputs?.items ?? []).map((i) => [i.id, { id: i.id, status: i.status, text: usable(i.status) ? i.text : "", sources: i.sources ?? [] }]),
  );
}

/** First tick: read the repo files, then submit pass A, or pass B straight away when there is nothing to research. */
async function begin(job: JobRow, ctx: JobContext, p: PromoParams, st: State): Promise<JobStep> {
  const loaded = await loadContext(job, ctx, p);
  if ("error" in loaded) return failStep(loaded.error);
  if ("retry" in loaded) {
    const reads = (st.reads ?? 0) + 1;
    if (reads >= MAX_READS) {
      return failStep(`The context files could not be read from ${job.repo}@${job.ref} after ${reads} tries (${loaded.retry}). The job stopped before any paid call; order the kit again.`);
    }
    return { progress: { done: 0, total: totalOf(p), note: `could not read the repo files yet, will retry: ${loaded.retry}`.slice(0, 300) }, state: { ...FRESH, reads } };
  }
  if (!needsResearch(p)) return startWriting(job, ctx, p);
  const base: State = { v: 1, phase: "research" };
  const step = await batchEngine.start(job, buildPassA(p), guardSubmits(ctx, base, "research"));
  return { progress: { done: 0, total: totalOf(p), note: "researching competitors, keywords and creators" }, state: { ...base, engine: step.state } };
}

/** Pass A is done (or not needed): keep its answers and submit the writing pass, whose summary is the launch plan. */
async function startWriting(job: JobRow, ctx: JobContext, p: PromoParams): Promise<JobStep> {
  let research: JobOutputs = { items: [] };
  if (needsResearch(p)) {
    const outputs = (await (await ctx.results.get(outputsKey(job.id)))?.json()) as JobOutputs | null;
    if (!outputs) return failStep("the research answers were lost before the writing started");
    research = outputs;
    await writeJson(ctx, job.id, RESEARCH, research);
    // The research was paid for: save progress, and stop here if the job was cancelled meanwhile.
    await ctx.checkpoint({ progress: { done: researchItems(p).length, total: totalOf(p), note: "research done" } });
  }
  const files = p.context_paths.length > 0 ? await readJson<ContextFile[]>(ctx, job.id, CONTEXT) : [];
  if (!files) return failStep("the context files were lost before the writing started");
  const params = buildPassB(p, files, notesFrom(research));
  await writeJson(ctx, job.id, PARAMS_B, params);
  const base: State = { v: 1, phase: "writing" };
  const step = await batchEngine.start(job, params, guardSubmits(ctx, base, "writing", writingTokenMap(p)));
  return { progress: { done: researchItems(p).length, total: totalOf(p), note: "writing the promotion pieces" }, state: { ...base, engine: step.state } };
}

type Item = JobOutputs["items"][number];
const missing = (id: string, note: string): Item => ({ id, status: "missing", text: "", note });

interface Kit {
  outputs: JobOutputs;
  plan: Item;
  pieces: Item[];
  notes: Item[];
}

/**
 * The kit's outputs.json: the launch plan first, then the writing pieces
 * (deliverable order, then language order), then the research notes, every
 * text as Markdown, and a placeholder saying why for anything not there.
 * Safe to run again: each piece is picked by id from its own store. Research
 * is read from its own copy, or, when the job stopped before that copy was
 * made, from outputs.json, where pass A left it.
 */
async function mergeKit(job: JobRow, ctx: JobContext, p: PromoParams, why: { plan: string; piece: string; note: string }): Promise<Kit | null> {
  const kept = await readJson<JobOutputs>(ctx, job.id, RESEARCH);
  const current = (await (await ctx.results.get(outputsKey(job.id)))?.json()) as JobOutputs | null;
  if (!kept && !current) return null;
  const research = kept ?? current ?? { items: [] };
  const written = current ?? { items: [] };
  const pick = (from: JobOutputs, id: string) => from.items.find((i) => i.id === id && (i.status !== "missing" || i.text !== ""));
  const plan = pick(written, SUMMARY_ID) ?? missing(SUMMARY_ID, why.plan);
  const pieces = writingItems(p).map((w) => pick(written, w.id) ?? missing(w.id, why.piece));
  const notes = researchIds(p).map((id) => pick(research, id) ?? missing(id, why.note));
  const outputs: JobOutputs = { items: [plan, ...pieces, ...notes].map((i) => (i.text !== "" ? { ...i, format: "markdown" as const } : i)) };
  await ctx.results.put(outputsKey(job.id), JSON.stringify(outputs));
  return { outputs, plan, pieces, notes };
}

/**
 * The job is stopping without finishing (cancelled, a ceiling, an error):
 * whatever was paid for still lands in outputs.json, research included, which
 * otherwise sits only in its own copy that forge_read_output does not read.
 * Never throws: the stop itself is what the caller reports.
 */
async function mergeOnStop(job: JobRow, ctx: JobContext, reason: string): Promise<void> {
  try {
    const p = paramsOf(orderOf(job));
    if (stateOf(job).phase === "start") return; // nothing was paid for yet
    const stopped = `the job stopped before this was written (${reason.slice(0, 200)})`;
    await mergeKit(job, ctx, p, { plan: stopped, piece: stopped, note: stopped });
  } catch {
    // Best effort: the outputs keep what the engine last stored.
  }
}

/** Pass B is done: merge the kit, then commit it when asked. */
async function finishKit(job: JobRow, ctx: JobContext, p: PromoParams, writingFailed: string | null): Promise<JobStep> {
  const order = orderOf(job);
  const kit = await mergeKit(job, ctx, p, {
    plan: writingFailed ?? "the launch plan could not be written; read the pieces",
    piece: "no result came back for this piece",
    note: "no result came back for this research item",
  });
  if (!kit) return failStep(writingFailed ?? "the written pieces were lost");
  const { outputs, plan, pieces, notes } = kit;

  const answered = pieces.filter((i) => i.text !== "").length;
  const clean = pieces.filter((i) => i.status === "ok").length;
  if (answered === 0) return failStep(writingFailed ?? "no promotion piece was written");
  const headline = headlineOf(plan.text);
  const result: JobResult = {
    summary: [
      `Promotion kit for ${p.game.name}.`,
      headline ? `Launch plan: ${headline}` : "The launch plan could not be written; read the pieces.",
      `${clean} of ${pieces.length} pieces written cleanly${answered > clean ? ` (${answered - clean} flagged)` : ""}; ${notes.filter((i) => i.text !== "").length} of ${notes.length} research items answered.`,
      `Read the plan with forge_read_output (item ${SUMMARY_ID}).`,
    ].join(" ").slice(0, 1500),
    files: [],
  };
  if (p.save_to_repo) {
    const files: FileWrite[] = [
      ...outputs.items.filter((i) => i.text !== "").map((i) => ({
        path: `forge/outputs/${job.id}/${i.id === SUMMARY_ID ? "summary" : i.id}.md`,
        content: `${i.text}\n${i.sources && i.sources.length > 0 ? `\n## Sources\n\n${i.sources.map((u) => `- ${u}`).join("\n")}\n` : ""}`,
      })),
      { path: `forge/jobs/${job.id}.json`, content: `${JSON.stringify(order, null, 2)}\n` },
    ];
    const w = await ctx.github.writeFiles(files, `forge: promotion kit ${job.id}`, { title: `Forge: ${job.title}`.slice(0, 200), body: `Job \`${job.id}\`. ${result.summary}` });
    result.branch = w.branch;
    result.pr_url = w.pr_url;
    result.files = w.files;
  }
  return { progress: { done: totalOf(p), total: totalOf(p), note: "done" }, finish: { status: "succeeded", result } };
}

async function tickJob(job: JobRow, ctx: JobContext): Promise<JobStep> {
  const p = paramsOf(orderOf(job));
  const st = stateOf(job);
  if (st.submitting) {
    return failStep(
      `The ${st.submitting} batch was being submitted to Claude when the Worker was stopped, before its id was saved. The job stops here rather than risk paying for the same batch twice; a batch that was recorded before the stop is cancelled and settled automatically. Order the kit again to retry.`,
    );
  }
  if (st.engine === undefined) {
    // A pass is always saved together with its batch: never guess, stop.
    if (st.phase !== "start") return failStep(`the ${st.phase} batch was lost from the job state`);
    return begin(job, ctx, p, st);
  }

  const params = st.phase === "research" ? buildPassA(p) : await readJson<Record<string, unknown>>(ctx, job.id, PARAMS_B);
  if (!params) return failStep("the stored writing params were lost");
  const step = await batchEngine.onTick({ ...job, state_json: JSON.stringify(st.engine) }, params, guardSubmits(ctx, st, "summary"));
  if (!step.finish) {
    const before = st.phase === "writing" ? researchItems(p).length : 0;
    const progress = { done: before + (step.progress?.done ?? 0), total: totalOf(p), note: step.progress?.note };
    return { progress, ...(step.state !== undefined ? { state: { ...st, engine: step.state } } : {}) };
  }
  // Pass A ended, even with every item failed: the writing still works from the game data.
  if (st.phase === "research") return startWriting(job, ctx, p);
  return finishKit(job, ctx, p, step.finish.status === "failed" ? step.finish.error : null);
}

const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code;

export const promoJobType: JobType = {
  id: PROMO_TYPE_ID,

  describe() {
    const list = (values: readonly (string | number)[]) => ({ type: "array", uniqueItems: true, items: { enum: [...values] } });
    return {
      summary:
        "Game promotion kit, written with Claude only, in two Batch passes. Pass A researches with web search: 5 to 8 similar games and their positioning, store keywords per language (when store_listing or ad_copy is chosen), and creators, media and communities per region (when creator_outreach is chosen). Pass B writes each chosen piece natively in each language: store listings within each store's character limits, press kit, social media calendar, short vertical-video scripts, ad copy for Meta, Google and TikTok, a launch trailer script, community posts, and a creator outreach list with DM and email templates. Finally a Thai launch plan (positioning, 8 weeks before to 4 weeks after launch, checklist, how to use each piece, what to measure). The estimate is an exact worst case. Read the plan with forge_read_output item _summary, pieces by id (e.g. store_listing-th). Repo files in context_paths are read as data.",
      params_schema: {
        type: "object",
        additionalProperties: false,
        required: ["game"],
        properties: {
          game: {
            type: "object",
            additionalProperties: false,
            required: ["name", "pitch"],
            properties: {
              name: { type: "string", minLength: 1, maxLength: LIMITS.name },
              pitch: { type: "string", minLength: 1, maxLength: LIMITS.pitch, description: "What the game is: setting and story, core loop, what makes it special." },
              genre: { type: "string", maxLength: LIMITS.genre },
              features: { type: "array", maxItems: LIMITS.features, items: { type: "string", minLength: 1, maxLength: LIMITS.feature } },
              audience: { type: "string", maxLength: LIMITS.audience },
              platforms: { ...list(PLATFORMS), minItems: 1, description: "Default mobile." },
              business_model: { type: "string", maxLength: LIMITS.business_model, description: "e.g. free-to-play with cosmetics, premium $9.99." },
              release: { type: "string", maxLength: LIMITS.release, description: "Release date or window, if known." },
              links: { type: "array", maxItems: LIMITS.links, items: { type: "string", format: "uri", maxLength: LIMITS.link }, description: "http(s) links, given to the writers as text; never fetched." },
              tone: { type: "string", maxLength: LIMITS.tone, description: "Brand voice." },
            },
          },
          context_paths: { type: "array", maxItems: LIMITS.context_paths, items: { type: "string", maxLength: LIMITS.context_path }, description: "Relative paths of up to 3 text files in the order's repo (design doc, lore), read at run time, each cut to 40,000 characters, given to the writers as data. A missing file fails the job before any paid call." },
          languages: { ...list(LANGUAGES), minItems: 1, maxItems: LIMITS.languages, default: DEFAULT_LANGUAGES, description: "The first is the primary language (trailer script and creator outreach use it)." },
          deliverables: { ...list(DELIVERABLES), minItems: 1, default: DEFAULT_DELIVERABLES },
          stores: { ...list(STORES), minItems: 1, description: "Default from platforms: mobile gives google_play and app_store, pc gives steam, web gives web." },
          channels: { ...list(CHANNELS), minItems: 1, default: DEFAULT_CHANNELS },
          calendar_days: { type: "integer", enum: [...CALENDAR_DAYS], default: DEFAULT_CALENDAR_DAYS },
          video_count: { type: "integer", minimum: LIMITS.video_min, maximum: LIMITS.video_max, default: DEFAULT_VIDEO_COUNT },
          regions: { ...list(REGIONS), minItems: 1, maxItems: LIMITS.regions, default: DEFAULT_REGIONS, description: "Markets for research and creator outreach." },
          research: { type: "boolean", default: true, description: "Research competitors and keywords first. Creator research runs whenever creator_outreach is chosen." },
          depth: { type: "string", enum: [...DEPTHS], default: "standard", description: "deep: more web searches per research item and a stronger model writes the launch plan." },
          save_to_repo: { type: "boolean", description: "Also commit every piece to forge/outputs/<job_id>/ on branch forge/<job_id> and open a PR." },
        },
      },
    };
  },

  validate(order) {
    return checkParams(order.params).errors;
  },

  estimate: estimateFor,

  allowedPaths: ["forge/outputs/", "forge/jobs/"],

  // No outside call here: start() runs inside the approving request's
  // waitUntil, which Cloudflare may cut off about 30 s after the response.
  // The repo files and every paid call come in onTick.
  async start(job): Promise<JobStep> {
    const p = paramsOf(orderOf(job));
    return { progress: { done: 0, total: totalOf(p), note: "queued: work starts within a few minutes" }, state: FRESH };
  },

  async onTick(job, ctx): Promise<JobStep> {
    try {
      return await tickJob(job, ctx);
    } catch (e) {
      // Cancelled, stopped at a ceiling, or failed while the step ran: keep
      // what was paid for readable, then stop. Nothing more is paid for.
      const code = codeOf(e);
      await mergeOnStop(job, ctx, code === "job_not_running" ? "cancelled or stopped" : e instanceof Error ? e.message : String(e));
      if (code === "job_not_running") return {};
      throw e;
    }
  },

  async onCallback(): Promise<JobStep> {
    return {};
  },

  async summarize(job) {
    return job.result_json ? (JSON.parse(job.result_json) as JobResult).summary : "";
  },
};
