import { describe, expect, it } from "vitest";
import { signCallback, verifyCallback, CALLBACK_MAX_SKEW_MS } from "../src/github/callback";
import { assertForgeBranch, assertRepoAllowed, assertWritablePath, GitHubConnector } from "../src/github/client";
import { fakeFetch, REPO, T0 } from "./helpers";

const JOB = "j20261201-0123456789";

function github(allowedRepos = [REPO]) {
  const fake = fakeFetch(({ url, method }) => {
    const path = new URL(url).pathname;
    if (method === "GET" && path.includes("/git/ref/heads/forge/")) return Response.json({ message: "Not Found" }, { status: 404 });
    if (method === "GET" && path.includes("/commits/")) return Response.json({ sha: "base000", commit: { tree: { sha: "tree000" } } });
    if (method === "POST" && path.endsWith("/git/trees")) return Response.json({ sha: "tree111" }, { status: 201 });
    if (method === "POST" && path.endsWith("/git/commits")) return Response.json({ sha: "commit111" }, { status: 201 });
    if (method === "POST" && path.endsWith("/git/refs")) return Response.json({ ref: "ok" }, { status: 201 });
    if (method === "POST" && path.endsWith("/pulls")) return Response.json({ html_url: "https://github.test/pr/1" }, { status: 201 });
    if (method === "POST" && path.endsWith("/dispatches")) return new Response(null, { status: 204 });
    if (method === "GET" && path.includes("/contents/")) return Response.json({ type: "file", encoding: "base64", content: btoa("hello") });
    return Response.json({ message: "unexpected" }, { status: 500 });
  });
  return { gh: new GitHubConnector({ token: "ghp_test_not_a_real_token", fetch: fake.fetch, allowedRepos }), calls: fake.calls };
}

const write = (gh: GitHubConnector, over: Partial<Parameters<GitHubConnector["writeFiles"]>[0]> = {}) =>
  gh.writeFiles({
    repo: REPO, baseRef: "main", jobId: JOB, allowedPaths: ["forge/", "src/data/"],
    files: [{ path: "forge/echo/x.txt", content: "hi" }], message: "forge: test", ...over,
  });

describe("path policy", () => {
  it("accepts plain paths under an allowed prefix", () => {
    expect(() => assertWritablePath("forge/reports/a.md", ["forge/"])).not.toThrow();
    expect(() => assertWritablePath("src/data/events/e1.json", ["src/data/", "forge/"])).not.toThrow();
  });

  it.each([
    "src/engine/core.ts", "forge", "forge/../src/main.ts", "../forge/x", "/forge/x", "forge//x", "forge/./x",
    "forge\\..\\src\\x", "forgery/x.txt", "src/database/x", ".github/workflows/ci.yml", "forge/.git/config",
    "forge/a\u0000b", "", "FORGE/x.txt", "forge/x /y",
  ])("refuses %j", (path) => {
    expect(() => assertWritablePath(path, ["forge/", "src/data/"])).toThrow();
  });

  it("refuses workflow files even if a job type were to list them", () => {
    expect(() => assertWritablePath(".github/workflows/x.yml", [".github/"])).toThrow(/workflow/);
  });

  it("only forge/<job_id> branches are writable", () => {
    expect(() => assertForgeBranch(`forge/${JOB}`)).not.toThrow();
    for (const b of ["main", "forge", "forge/", "forge/main", "feature/forge/x", `refs/heads/forge/${JOB}`, `forge/${JOB}/../main`]) {
      expect(() => assertForgeBranch(b)).toThrow();
    }
  });

  it("repos must be on the allow-list", () => {
    expect(() => assertRepoAllowed("Owner/Wuxia-Game", [REPO])).not.toThrow();
    expect(() => assertRepoAllowed("owner/other", [REPO])).toThrow();
    expect(() => assertRepoAllowed(REPO, [])).toThrow();
  });
});

describe("connector", () => {
  it("writes several files in one commit on forge/<job_id> and opens a PR", async () => {
    const { gh, calls } = github();
    const out = await write(gh, {
      files: [{ path: "forge/echo/x.txt", content: "hi" }, { path: "src/data/events/e1.json", content: "{}" }],
      pr: { title: "t", body: "b" },
    });
    expect(out).toEqual({ branch: `forge/${JOB}`, commit: "commit111", pr_url: "https://github.test/pr/1", files: ["forge/echo/x.txt", "src/data/events/e1.json"] });
    const posts = calls.filter((c) => c.method === "POST").map((c) => new URL(c.url).pathname.replace(`/repos/${REPO}`, ""));
    expect(posts).toEqual(["/git/trees", "/git/commits", "/git/refs", "/pulls"]);
    expect(calls.find((c) => c.url.endsWith("/git/refs"))?.body).toEqual({ ref: `refs/heads/forge/${JOB}`, sha: "commit111" });
    expect(calls.find((c) => c.url.endsWith("/pulls"))?.body).toMatchObject({ head: `forge/${JOB}`, base: "main" });
    // Nothing ever updates the base branch.
    expect(calls.some((c) => c.method !== "GET" && /heads\/main/.test(c.url))).toBe(false);
  });

  it("makes no request at all when any path is outside allowedPaths", async () => {
    const { gh, calls } = github();
    await expect(write(gh, { files: [{ path: "forge/ok.txt", content: "a" }, { path: "src/engine/x.ts", content: "b" }] })).rejects.toMatchObject({ code: "forbidden" });
    await expect(write(gh, { allowedPaths: [] })).rejects.toMatchObject({ code: "forbidden" });
    expect(calls).toHaveLength(0);
  });

  it("makes no request for a repo off the allow-list, for reads or writes", async () => {
    const { gh, calls } = github(["owner/other"]);
    await expect(write(gh)).rejects.toMatchObject({ code: "forbidden" });
    await expect(gh.readFile(REPO, "README.md", "main")).rejects.toMatchObject({ code: "forbidden" });
    await expect(gh.dispatchWorkflow(REPO, "forge-playtest.yml", "main", {})).rejects.toMatchObject({ code: "forbidden" });
    expect(calls).toHaveLength(0);
  });

  it("cannot be pointed at a branch that is not forge/<job_id>", async () => {
    const { gh, calls } = github();
    for (const jobId of ["main", "../main", "", "j1"]) {
      await expect(write(gh, { jobId })).rejects.toBeDefined();
    }
    expect(calls).toHaveLength(0);
  });

  it("reads files and dispatches workflows with inputs", async () => {
    const { gh, calls } = github();
    expect(await gh.readFile(REPO, "docs/a b.md", "main")).toBe("hello");
    await gh.dispatchWorkflow(REPO, "forge-playtest.yml", "main", { job_id: JOB });
    expect(calls[0]?.url).toContain("/contents/docs/a%20b.md?ref=main");
    expect(calls[1]?.body).toEqual({ ref: "main", inputs: { job_id: JOB } });
    await expect(gh.dispatchWorkflow(REPO, "../../x", "main", {})).rejects.toMatchObject({ code: "invalid" });
  });

  it("keeps the token out of error messages", async () => {
    const fake = fakeFetch(() => Response.json({ message: "Bad credentials ghp_test_not_a_real_token" }, { status: 401 }));
    const gh = new GitHubConnector({ token: "ghp_test_not_a_real_token", fetch: fake.fetch, allowedRepos: [REPO] });
    const err = await gh.readFile(REPO, "x", "main").catch((e: Error) => e);
    expect((err as Error).message).not.toContain("ghp_");
  });
});

describe("signed callback", () => {
  const secret = "test-callback-secret-0123456789";
  const headers = (ts: number, sig: string) => new Headers({ "x-forge-timestamp": String(ts), "x-forge-signature": sig });

  it("accepts a correctly signed, fresh body and nothing else", async () => {
    const body = JSON.stringify({ ok: true });
    const sig = await signCallback(secret, T0, body);
    await expect(verifyCallback(secret, headers(T0, sig), body, T0)).resolves.toBeUndefined();
    await expect(verifyCallback(secret, headers(T0, sig), `${body} `, T0)).rejects.toMatchObject({ code: "unauthorized" });
    await expect(verifyCallback(secret, headers(T0, sig), body, T0 + CALLBACK_MAX_SKEW_MS + 1)).rejects.toMatchObject({ code: "unauthorized" });
    await expect(verifyCallback(secret, headers(T0 + 1, sig), body, T0)).rejects.toMatchObject({ code: "unauthorized" });
    await expect(verifyCallback(secret, headers(T0, "sha256=00"), body, T0)).rejects.toMatchObject({ code: "unauthorized" });
    await expect(verifyCallback(secret, new Headers(), body, T0)).rejects.toMatchObject({ code: "unauthorized" });
    await expect(verifyCallback(undefined, headers(T0, sig), body, T0)).rejects.toMatchObject({ code: "not_configured" });
  });
});
