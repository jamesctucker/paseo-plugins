import { describe, expect, it, vi } from "vitest";
import { createReviewOutcome, type ReviewExecFile } from "../server/review";
import type { GitHubCheckState } from "../server/github";

const NOW = Date.UTC(2026, 0, 1, 12);
const NON_REPO = {
  "rev-parse --git-dir": new Error("fatal: not a git repository"),
  "rev-parse --git-common-dir": new Error("fatal: not a git repository"),
};

type TimelineItem = { type: string; text?: string };

function fakePaseo(options: { entries?: TimelineItem[]; timelineError?: Error; updatedAt?: string; closed?: boolean } = {}) {
  const snapshot = { cwd: "/checkout", updatedAt: options.updatedAt ?? "update-1", status: "idle" };
  const refetch = vi.fn(async () => {
    if (options.timelineError) throw options.timelineError;
    return {
      entries: (options.entries ?? []).map((item) => ({ provider: "test", item })),
      ...(options.closed ? { agent: { ...snapshot, status: "closed" } } : {}),
    };
  });
  const refresh = vi.fn(async () => {
    if (options.closed) throw new Error("agent is closed");
    return {};
  });
  const current = vi.fn(() => snapshot);
  const ref = vi.fn(() => ({ refresh, current, timeline: { refetch } }));
  return { context: { paseo: { agents: { ref } } }, snapshot, refetch, refresh };
}

function fakeExec(responses: Record<string, string | Error>) {
  const execFile = vi.fn<ReviewExecFile>(async (_file, args, options) => {
    expect(options).toEqual({ timeout: 5_000 });
    const command = args.slice(2).join(" ");
    const response = responses[command];
    if (response === undefined) throw new Error(`Unexpected git command: ${command}`);
    if (response instanceof Error) throw response;
    return { stdout: response };
  });
  return execFile;
}

function fakeAdapter(checks: GitHubCheckState) {
  return {
    pullForBranch: vi.fn(async (_repo: string, _branch: string) => ({
      number: 42,
      headSha: "abc123",
      url: "https://github.com/acme/api/pull/42",
    })),
    checkRuns: vi.fn(async (_repo: string, _sha: string) => checks),
  };
}

const WORKTREE_GIT = {
  "rev-parse --git-dir": "/main/.git/worktrees/agent\n",
  "rev-parse --git-common-dir": "/main/.git\n",
  "symbolic-ref --short refs/remotes/origin/HEAD": "origin/main\n",
  "merge-base HEAD origin/main": "base1\n",
  "rev-list --count base1..HEAD": "2\n",
  "diff --numstat base1": "3\t1\tsrc/review.ts\n-\t-\tassets/icon.png\n",
  "diff --name-status base1": "M\tsrc/review.ts\nA\tassets/icon.png\n",
  "status --porcelain=v1 -z": " M src/review.ts\0?? notes with space.md\0",
  "remote get-url origin": "git@github.com:acme/api.git\n",
  "symbolic-ref --short HEAD": "feature/outcome\n",
};

describe("createReviewOutcome", () => {
  it("returns a handoff, branch files, untracked files, and passing CI", async () => {
    const handoff = [
      "Work is complete.",
      "HANDOFF",
      "Summary: Added outcome review.",
      "Tests: npm test — 24 passed",
      "Decisions:",
      "- Keep the cache in memory?",
    ].join("\n");
    const paseo = fakePaseo({ entries: [
      { type: "assistant_message", text: "An earlier answer" },
      { type: "assistant_message", text: handoff },
      { type: "reasoning", text: "Done" },
    ] });
    const checks: GitHubCheckState = {
      runs: [
        { name: "test", status: "completed", conclusion: "success" },
        { name: "docs", status: "completed", conclusion: "skipped" },
      ],
      combined: {
        state: "success",
        statuses: [{ context: "lint", state: "success", description: null }],
      },
    };
    const adapter = fakeAdapter(checks);
    const createAdapter = vi.fn((_token: string) => adapter);
    const review = createReviewOutcome({
      execFile: fakeExec(WORKTREE_GIT),
      readGitHubToken: async () => "secret",
      createAdapter,
      now: () => NOW,
    });

    const result = await review({ agentId: "agent-1" }, paseo.context);
    expect(result).toEqual({
      summary: "Added outcome review.",
      tests: "npm test — 24 passed",
      decisions: [{ text: "Keep the cache in memory?", source: "handoff" }],
      handoff: true,
      files: {
        files: [
          { path: "src/review.ts", status: "modified", additions: 3, deletions: 1 },
          { path: "assets/icon.png", status: "added", additions: 0, deletions: 0 },
          { path: "notes with space.md", status: "added", additions: 0, deletions: 0 },
        ],
        commitsAhead: 2,
        uncommitted: true,
        scope: "branch",
        truncated: false,
      },
      ci: {
        state: "passing",
        url: "https://github.com/acme/api/pull/42",
        checks: [
          { name: "test", state: "pass", detail: "success" },
          { name: "docs", state: "skip", detail: "skipped" },
          { name: "lint", state: "pass", detail: "success" },
        ],
      },
      fetchedAt: new Date(NOW).toISOString(),
    });
    expect(paseo.refetch).toHaveBeenCalledWith({ direction: "tail", limit: 20 });
    expect(createAdapter).toHaveBeenCalledWith("secret");
    expect(adapter.pullForBranch).toHaveBeenCalledWith("acme/api", "feature/outcome");
    expect(adapter.checkRuns).toHaveBeenCalledWith("acme/api", "abc123");
  });

  it("uses inferred values when the final message has no marker", async () => {
    const paseo = fakePaseo({ entries: [{ type: "assistant_message", text:
      "Implemented fallback parsing.\n\n12 passed in the suite\nShould I keep this cache?",
    }] });
    const review = createReviewOutcome({ execFile: fakeExec(NON_REPO), now: () => NOW });
    const result = await review({ agentId: "agent-1" }, paseo.context);
    expect(result).toMatchObject({
      summary: "Implemented fallback parsing.",
      tests: "12 passed in the suite",
      decisions: [{ text: "Should I keep this cache?", source: "inferred" }],
      handoff: false,
      files: { files: [], commitsAhead: 0, uncommitted: false, scope: "none", truncated: false },
      ci: null,
    });
  });

  it("returns an empty summary for an errored agent with no final message", async () => {
    const paseo = fakePaseo({ entries: [{ type: "error", text: "Provider failed" }, { type: "tool_call" }] });
    paseo.snapshot.status = "error";
    const review = createReviewOutcome({ execFile: fakeExec(NON_REPO) });
    const result = await review({ agentId: "agent-1" }, paseo.context);
    expect(result.summary).toBe("");
    expect(result.tests).toBeNull();
    expect(result.decisions).toEqual([]);
    expect(result.handoff).toBe(false);
    expect(result.files?.scope).toBe("none");
  });

  it("degrades a timeline failure without losing git results", async () => {
    const paseo = fakePaseo({ timelineError: new Error("timeline unavailable") });
    const review = createReviewOutcome({ execFile: fakeExec({
      "rev-parse --git-dir": ".git",
      "rev-parse --git-common-dir": ".git",
      "diff --numstat HEAD": "",
      "diff --name-status HEAD": "",
      "status --porcelain=v1 -z": "",
    }) });
    const result = await review({ agentId: "agent-1" }, paseo.context);
    expect(result.summary).toBe("");
    expect(result.files?.scope).toBe("uncommitted");
  });

  it("uses HEAD for a plain checkout and maps renames, copies, and deletions", async () => {
    const paseo = fakePaseo();
    const review = createReviewOutcome({ execFile: fakeExec({
      "rev-parse --git-dir": ".git",
      "rev-parse --git-common-dir": ".git",
      "diff --numstat HEAD": "2\t1\told.ts\n0\t0\tcopy.ts\n4\t2\tgone.ts",
      "diff --name-status HEAD": "R100\told.ts\tnew.ts\nC100\tsource.ts\tcopy.ts\nD\tgone.ts",
      "status --porcelain=v1 -z": "",
    }) });
    const result = await review({ agentId: "agent-1" }, paseo.context);
    expect(result.files).toEqual({
      files: [
        { path: "new.ts", status: "modified", additions: 2, deletions: 1 },
        { path: "copy.ts", status: "modified", additions: 0, deletions: 0 },
        { path: "gone.ts", status: "deleted", additions: 4, deletions: 2 },
      ],
      commitsAhead: 0,
      uncommitted: false,
      scope: "uncommitted",
      truncated: false,
    });
  });

  it("falls back to the first resolvable default branch in a worktree", async () => {
    const paseo = fakePaseo();
    const execFile = fakeExec({
      ...WORKTREE_GIT,
      "symbolic-ref --short refs/remotes/origin/HEAD": new Error("no origin HEAD"),
      "rev-parse --verify origin/main": new Error("missing"),
      "rev-parse --verify origin/master": "master-sha",
      "merge-base HEAD origin/master": "base2",
      "rev-list --count base2..HEAD": "1",
      "diff --numstat base2": "",
      "diff --name-status base2": "",
    });
    const review = createReviewOutcome({ execFile });
    const result = await review({ agentId: "agent-1" }, paseo.context);
    expect(result.files).toMatchObject({ scope: "branch", commitsAhead: 1 });
  });

  it("reads a closed agent's outcome from its last page", async () => {
    const paseo = fakePaseo({ closed: true, entries: [{ type: "assistant_message", text: "Finished before closing." }] });
    const review = createReviewOutcome({ execFile: fakeExec(NON_REPO) });
    const result = await review({ agentId: "agent-1" }, paseo.context);
    expect(result.summary).toBe("Finished before closing.");
    expect(result.files).toMatchObject({ scope: "none" });
  });

  it("keeps an untracked path with spaces unquoted", async () => {
    const paseo = fakePaseo();
    const review = createReviewOutcome({ execFile: fakeExec(WORKTREE_GIT) });
    const result = await review({ agentId: "agent-1" }, paseo.context);
    expect(result.files?.files.map((file) => file.path)).toContain("notes with space.md");
  });

  it("degrades a git failure to files null", async () => {
    const paseo = fakePaseo();
    const review = createReviewOutcome({ execFile: fakeExec({
      "rev-parse --git-dir": ".git",
      "rev-parse --git-common-dir": ".git",
      "diff --numstat HEAD": new Error("git timed out"),
      "diff --name-status HEAD": "",
      "status --porcelain=v1 -z": "",
    }) });
    const result = await review({ agentId: "agent-1" }, paseo.context);
    expect(result.files).toBeNull();
  });

  it("caps file output at 200 and reports truncation", async () => {
    const paseo = fakePaseo();
    const untracked = Array.from({ length: 205 }, (_, index) => `?? file-${index}.ts`).join("\0");
    const review = createReviewOutcome({ execFile: fakeExec({
      "rev-parse --git-dir": ".git",
      "rev-parse --git-common-dir": ".git",
      "diff --numstat HEAD": "",
      "diff --name-status HEAD": "",
      "status --porcelain=v1 -z": untracked,
    }) });
    const result = await review({ agentId: "agent-1" }, paseo.context);
    expect(result.files?.files).toHaveLength(200);
    expect(result.files?.truncated).toBe(true);
    expect(result.files?.uncommitted).toBe(true);
  });

  it("returns ci null without a credential and never constructs an adapter", async () => {
    const paseo = fakePaseo();
    const createAdapter = vi.fn((_token: string) => fakeAdapter({ runs: [], combined: { state: "pending", statuses: [] } }));
    const review = createReviewOutcome({
      execFile: fakeExec(NON_REPO),
      readGitHubToken: async () => "",
      createAdapter,
    });
    const result = await review({ agentId: "agent-1" }, paseo.context);
    expect(result.ci).toBeNull();
    expect(createAdapter).not.toHaveBeenCalled();
  });

  it("prioritizes failing checks and caps check output at 20", async () => {
    const paseo = fakePaseo();
    const checks: GitHubCheckState = {
      runs: Array.from({ length: 25 }, (_, index) => ({
        name: `check-${index}`,
        status: index === 0 ? "in_progress" : "completed",
        conclusion: index === 24 ? "timed_out" : index === 0 ? null : "success",
      })),
      combined: { state: "pending", statuses: [] },
    };
    const review = createReviewOutcome({
      execFile: fakeExec(WORKTREE_GIT),
      readGitHubToken: async () => "secret",
      createAdapter: () => fakeAdapter(checks),
    });
    const result = await review({ agentId: "agent-1" }, paseo.context);
    expect(result.ci?.state).toBe("failing");
    expect(result.ci?.checks).toHaveLength(20);
    expect(result.ci?.checks[0].state).toBe("pending");
  });

  it("reports pending CI and none for a commit with no checks", async () => {
    const pending = createReviewOutcome({
      execFile: fakeExec(WORKTREE_GIT),
      readGitHubToken: async () => "secret",
      createAdapter: () => fakeAdapter({
        runs: [{ name: "test", status: "in_progress", conclusion: null }],
        combined: { state: "pending", statuses: [] },
      }),
    });
    const pendingResult = await pending({ agentId: "pending" }, fakePaseo().context);
    expect(pendingResult.ci?.state).toBe("pending");

    const empty = createReviewOutcome({
      execFile: fakeExec(WORKTREE_GIT),
      readGitHubToken: async () => "secret",
      createAdapter: () => fakeAdapter({ runs: [], combined: { state: "pending", statuses: [] } }),
    });
    const emptyResult = await empty({ agentId: "empty" }, fakePaseo().context);
    expect(emptyResult.ci).toEqual({
      state: "none",
      url: "https://github.com/acme/api/pull/42",
      checks: [],
    });
  });

  it("caches for 60 seconds and recomputes on expiry or updatedAt changes", async () => {
    let timestamp = NOW;
    const paseo = fakePaseo({ entries: [{ type: "assistant_message", text: "HANDOFF\nSummary: Done.\nTests: not run\nDecisions: none" }] });
    const execFile = fakeExec(NON_REPO);
    const review = createReviewOutcome({ execFile, now: () => timestamp });

    const first = await review({ agentId: "agent-1" }, paseo.context);
    const hit = await review({ agentId: "agent-1" }, paseo.context);
    expect(hit).toBe(first);
    expect(paseo.refresh).toHaveBeenCalledTimes(2);
    expect(paseo.refetch).toHaveBeenCalledTimes(1);
    expect(execFile).toHaveBeenCalledTimes(2);

    timestamp += 60_000;
    await review({ agentId: "agent-1" }, paseo.context);
    expect(paseo.refetch).toHaveBeenCalledTimes(2);
    expect(execFile).toHaveBeenCalledTimes(4);

    paseo.snapshot.updatedAt = "update-2";
    timestamp += 1_000;
    await review({ agentId: "agent-1" }, paseo.context);
    expect(paseo.refetch).toHaveBeenCalledTimes(3);
    expect(execFile).toHaveBeenCalledTimes(6);
  });
});
