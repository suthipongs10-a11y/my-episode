import { ForgeError, forbidden, invalid } from "../core/errors";
import { JOB_ID_RE } from "../core/jobs";
import type { FileWrite, WriteResult } from "../core/registry";

/**
 * GitHub connector. Reads from allowed repos; writes only to `forge/<job_id>`
 * branches and only under the calling job type's allowedPaths (CLAUDE.md rule 4).
 * The policy checks are plain functions so they can be tested without a network.
 */

export const BRANCH_PREFIX = "forge/";
const MAX_FILES = 200;
const MAX_FILE_BYTES = 1_000_000;
/**
 * Binary files (pictures, audio, models) may be larger than text files. The
 * blob API takes base64 inside JSON, so a file costs about 4x its size in
 * memory while it goes up; 10 MB keeps that well inside a Worker's 128 MB.
 */
export const MAX_BINARY_BYTES = 10_000_000;

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function assertRepoAllowed(repo: string, allowedRepos: readonly string[]): void {
  if (!allowedRepos.some((r) => r.toLowerCase() === repo.toLowerCase())) {
    throw forbidden(`repo ${repo} is not in the allowed list`);
  }
}

export function branchForJob(jobId: string): string {
  if (!JOB_ID_RE.test(jobId)) throw invalid("invalid job id");
  return `${BRANCH_PREFIX}${jobId}`;
}

export function assertForgeBranch(branch: string): void {
  if (!branch.startsWith(BRANCH_PREFIX) || !JOB_ID_RE.test(branch.slice(BRANCH_PREFIX.length))) {
    throw forbidden(`Forge may only write to branches named ${BRANCH_PREFIX}<job_id>`);
  }
}

/** Rejects anything that is not a plain relative path under one of the allowed prefixes. */
export function assertWritablePath(path: string, allowedPaths: readonly string[]): void {
  const segments = path.split("/");
  const plain =
    path.length > 0 &&
    path.length <= 300 &&
    !path.startsWith("/") &&
    !path.includes("\\") &&
    // eslint-disable-next-line no-control-regex
    !/[\u0000-\u001f\u007f]/.test(path) &&
    segments.every((s) => s !== "" && s !== "." && s !== ".." && !s.endsWith(" ") && s.toLowerCase() !== ".git");
  if (!plain) throw forbidden(`path "${path}" is not a plain relative path`);
  if (segments[0] === ".github") throw forbidden("Forge never writes workflow files");
  if (!allowedPaths.some((prefix) => prefix.endsWith("/") && path.startsWith(prefix))) {
    throw forbidden(`path "${path}" is outside the paths this job type may write (${allowedPaths.join(", ")})`);
  }
}

export interface GitHubDeps {
  token: string | undefined;
  apiUrl?: string;
  fetch?: typeof fetch;
  allowedRepos: readonly string[];
}

const DEFAULT_API = "https://api.github.com";

export class GitHubConnector {
  constructor(private readonly deps: GitHubDeps) {}

  private async api<T>(method: string, repo: string, path: string, body?: unknown, okStatuses: number[] = [200, 201]): Promise<T> {
    assertRepoAllowed(repo, this.deps.allowedRepos);
    if (!this.deps.token) throw new ForgeError("not_configured", "GITHUB_TOKEN is not set on the Worker", 503);
    const res = await (this.deps.fetch ?? fetch)(`${this.deps.apiUrl ?? DEFAULT_API}/repos/${repo}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.deps.token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "insight-forge",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!okStatuses.includes(res.status)) {
      // Status and route only: response bodies and headers stay out of errors.
      throw new ForgeError("github_error", `GitHub ${method} ${path.split("?")[0]} returned ${res.status}`, 502);
    }
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  private static encodePath(path: string): string {
    return path.split("/").map(encodeURIComponent).join("/");
  }

  async readFile(repo: string, path: string, ref: string): Promise<string> {
    const data = await this.api<{ type?: string; content?: string; encoding?: string }>(
      "GET", repo, `/contents/${GitHubConnector.encodePath(path)}?ref=${encodeURIComponent(ref)}`,
    );
    if (data.type !== "file" || data.encoding !== "base64" || typeof data.content !== "string") {
      throw new ForgeError("github_error", `${path} is not a readable file`, 502);
    }
    const bytes = Uint8Array.from(atob(data.content.replace(/\s/g, "")), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  /** Reads a binary file; maxBytes (at most MAX_BINARY_BYTES) is checked against the size GitHub reports before any content is fetched. */
  async readFileBytes(repo: string, path: string, ref: string, maxBytes = MAX_BINARY_BYTES): Promise<Uint8Array> {
    const limit = Math.min(maxBytes, MAX_BINARY_BYTES);
    const data = await this.api<{ type?: string; content?: string; encoding?: string; sha?: string; size?: number }>(
      "GET", repo, `/contents/${GitHubConnector.encodePath(path)}?ref=${encodeURIComponent(ref)}`,
    );
    if (data.type !== "file") throw new ForgeError("github_error", `${path} is not a readable file`, 502);
    if (typeof data.size !== "number" || data.size > limit) throw invalid(`${path} is larger than ${limit} bytes`);
    if (data.encoding === "base64" && typeof data.content === "string" && data.content !== "") return fromBase64(data.content);
    // Files over 1 MB come back without content; fetch the blob by its sha.
    if (typeof data.sha !== "string" || !/^[0-9a-f]{40}$/.test(data.sha)) throw new ForgeError("github_error", `${path} is not a readable file`, 502);
    const blob = await this.api<{ content?: string; encoding?: string }>("GET", repo, `/git/blobs/${data.sha}`);
    if (blob.encoding !== "base64" || typeof blob.content !== "string") throw new ForgeError("github_error", `${path} is not a readable file`, 502);
    return fromBase64(blob.content);
  }

  async listDir(repo: string, path: string, ref: string): Promise<string[]> {
    const data = await this.api<unknown>("GET", repo, `/contents/${GitHubConnector.encodePath(path)}?ref=${encodeURIComponent(ref)}`);
    if (!Array.isArray(data)) throw new ForgeError("github_error", `${path} is not a directory`, 502);
    return data.map((e) => (e as { path: string }).path);
  }

  /**
   * Writes all files in one commit on `forge/<jobId>`, branching from `baseRef`
   * the first time, and optionally opens a PR into `baseRef`.
   */
  async writeFiles(input: {
    repo: string;
    baseRef: string;
    jobId: string;
    allowedPaths: readonly string[];
    files: FileWrite[];
    message: string;
    pr?: { title: string; body: string };
  }): Promise<WriteResult> {
    const { repo, files } = input;
    assertRepoAllowed(repo, this.deps.allowedRepos);
    const branch = branchForJob(input.jobId);
    assertForgeBranch(branch);
    if (files.length === 0 || files.length > MAX_FILES) throw invalid(`a commit must contain 1 to ${MAX_FILES} files`);
    const seen = new Set<string>();
    for (const f of files) {
      assertWritablePath(f.path, input.allowedPaths);
      if (seen.has(f.path)) throw invalid(`duplicate path ${f.path}`);
      seen.add(f.path);
      if (f.bytes !== undefined) {
        if (f.bytes.byteLength > MAX_BINARY_BYTES) throw invalid(`${f.path} is larger than ${MAX_BINARY_BYTES} bytes`);
      } else if (f.load !== undefined) {
        if (!Number.isInteger(f.size) || f.size < 0 || f.size > MAX_BINARY_BYTES) throw invalid(`${f.path} is larger than ${MAX_BINARY_BYTES} bytes`);
      } else if (new TextEncoder().encode(f.content).byteLength > MAX_FILE_BYTES) {
        throw invalid(`${f.path} is larger than ${MAX_FILE_BYTES} bytes`);
      }
    }

    // Continue on the job branch if it exists, otherwise branch from the base ref.
    const existing = await this.api<{ object: { sha: string } } | undefined>(
      "GET", repo, `/git/ref/heads/${GitHubConnector.encodePath(branch)}`, undefined, [200, 404],
    );
    const existingSha = existing && "object" in existing ? existing.object.sha : null;
    const parent = await this.api<{ sha: string; commit: { tree: { sha: string } } }>(
      "GET", repo, `/commits/${encodeURIComponent(existingSha ?? input.baseRef)}`,
    );
    // Binary files go up as base64 blobs first, one at a time (a lazily loaded
    // file is read only when its turn comes and dropped after); text goes
    // inline in the tree.
    const entries = [];
    for (const f of files) {
      if (f.bytes !== undefined || f.load !== undefined) {
        const bytes = f.bytes ?? (await f.load!());
        if (bytes.byteLength > MAX_BINARY_BYTES) throw invalid(`${f.path} is larger than ${MAX_BINARY_BYTES} bytes`);
        const blob = await this.api<{ sha: string }>("POST", repo, "/git/blobs", { content: toBase64(bytes), encoding: "base64" }, [201]);
        entries.push({ path: f.path, mode: "100644", type: "blob", sha: blob.sha });
      } else {
        entries.push({ path: f.path, mode: "100644", type: "blob", content: f.content });
      }
    }
    const tree = await this.api<{ sha: string }>("POST", repo, "/git/trees", { base_tree: parent.commit.tree.sha, tree: entries });
    const commit = await this.api<{ sha: string }>("POST", repo, "/git/commits", {
      message: input.message.slice(0, 500),
      tree: tree.sha,
      parents: [parent.sha],
    });
    if (existingSha) {
      await this.api("PATCH", repo, `/git/refs/heads/${GitHubConnector.encodePath(branch)}`, { sha: commit.sha, force: false });
    } else {
      await this.api("POST", repo, "/git/refs", { ref: `refs/heads/${branch}`, sha: commit.sha });
    }

    let prUrl: string | null = null;
    if (input.pr) {
      const pr = await this.api<{ html_url?: string }>(
        "POST", repo, "/pulls",
        { title: input.pr.title.slice(0, 200), body: input.pr.body, head: branch, base: input.baseRef },
        [201, 422], // 422: a PR for this branch already exists
      );
      prUrl = pr.html_url ?? null;
    }
    return { branch, commit: commit.sha, pr_url: prUrl, files: files.map((f) => f.path) };
  }

  async dispatchWorkflow(repo: string, workflow: string, ref: string, inputs: Record<string, string>): Promise<void> {
    if (!/^[A-Za-z0-9._-]+\.ya?ml$/.test(workflow)) throw invalid("workflow must be a file name such as forge-playtest.yml");
    await this.api("POST", repo, `/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, { ref, inputs }, [204]);
  }
}
