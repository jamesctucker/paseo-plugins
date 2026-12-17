import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { reviewOutcomeRpc } from "../shared/contracts";
import { inferOutcome, parseHandoff } from "../shared/handoff";
import {
  createGitHubAdapter,
  parseOriginRepo,
  type GitHubCheckState,
  type GitHubPullOutcome,
} from "./github";

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 5_000;
const CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 200;
const MAX_FILES = 200;
const MAX_CHECKS = 20;

type ReviewOutcome = RpcOutput<typeof reviewOutcomeRpc>;
type ReviewFiles = NonNullable<ReviewOutcome["files"]>;
type ChangedFile = ReviewFiles["files"][number];
type ReviewCi = NonNullable<ReviewOutcome["ci"]>;

export type ReviewExecFile = (
  file: string,
  args: string[],
  options: { timeout: number },
) => Promise<{ stdout: string }>;

interface ReviewAgentHandle {
  refresh(): Promise<unknown>;
  current(): { cwd: string; updatedAt: string } | null;
  timeline: {
    refetch(options: { direction: "tail"; limit: number }): Promise<{
      entries: Array<{ item: { type: string; text?: string } }>;
      agent?: { cwd: string; updatedAt: string } | null;
    }>;
  };
}

export interface ReviewOutcomeContext {
  paseo: {
    agents: {
      ref(agentId: string): ReviewAgentHandle;
    };
  };
}

export interface ReviewOutcomeDeps {
  execFile?: ReviewExecFile;
  readGitHubToken?: () => Promise<string>;
  createAdapter?: (token: string) => Pick<ReturnType<typeof createGitHubAdapter>, "pullForBranch" | "checkRuns">;
  now?: () => number;
}

const defaultExecFile: ReviewExecFile = async (file, args, options) => {
  const result = await execFileAsync(file, args, { ...options, encoding: "utf8" });
  return { stdout: result.stdout };
};

function emptyOutcome(fetchedAt: string): ReviewOutcome {
  return { summary: "", tests: null, decisions: [], handoff: false, files: null, ci: null, fetchedAt };
}

function parseNumstat(text: string): Array<{ additions: number; deletions: number }> {
  return text.split("\n").filter(Boolean).map((line) => {
    const [additions, deletions] = line.split("\t");
    return {
      additions: additions === "-" ? 0 : Number(additions),
      deletions: deletions === "-" ? 0 : Number(deletions),
    };
  });
}

function parseNameStatus(text: string): Array<Pick<ChangedFile, "path" | "status">> {
  return text.split("\n").filter(Boolean).flatMap((line) => {
    const parts = line.split("\t");
    const code = parts[0][0];
    if (!["A", "M", "D", "R", "C"].includes(code)) return [];
    return [{
      path: code === "R" || code === "C" ? parts[2] : parts[1],
      status: code === "A" ? "added" as const : code === "D" ? "deleted" as const : "modified" as const,
    }];
  });
}

// Porcelain -z never quotes a path, so spaces and Unicode survive unmarked.
function parseUntracked(status: string): ChangedFile[] {
  return status.split("\0").flatMap((entry) => entry.startsWith("?? ")
    ? [{ path: entry.slice(3), status: "added" as const, additions: 0, deletions: 0 }]
    : []);
}

function githubOriginRepo(remote: string): string | null {
  const githubHost = /^(?:[^/@\s]+@github\.com:|(?:https?|ssh|git):\/\/(?:[^/@\s]+@)?github\.com(?::\d+)?[/:])/i;
  return githubHost.test(remote.trim()) ? parseOriginRepo(remote) : null;
}

function runCheckState(run: GitHubCheckState["runs"][number]): ReviewCi["checks"][number]["state"] {
  if (run.status !== "completed") return "pending";
  if (run.conclusion === "success") return "pass";
  if (run.conclusion === "skipped" || run.conclusion === "neutral") return "skip";
  return "fail";
}

function commitCheckState(state: string): ReviewCi["checks"][number]["state"] {
  if (state === "success") return "pass";
  if (state === "pending") return "pending";
  if (state === "failure" || state === "error") return "fail";
  return "skip";
}

function toCi(pull: GitHubPullOutcome, result: GitHubCheckState): ReviewCi {
  const hasChecks = result.runs.length > 0 || result.combined.statuses.length > 0;
  const failed = result.runs.some((run) => ["failure", "cancelled", "timed_out"].includes(run.conclusion ?? ""))
    || result.combined.statuses.some((status) => status.state === "failure" || status.state === "error");
  const pending = result.runs.some((run) => run.status !== "completed")
    || result.combined.state === "pending"
    || result.combined.statuses.some((status) => status.state === "pending");
  const successful = result.runs.some((run) => run.conclusion === "success")
    || result.combined.state === "success"
    || result.combined.statuses.some((status) => status.state === "success");
  const state = !hasChecks ? "none" : failed ? "failing" : pending ? "pending" : successful ? "passing" : "none";
  const checks = [
    ...result.runs.map((run) => ({
      name: run.name,
      state: runCheckState(run),
      detail: run.conclusion ?? run.status,
    })),
    ...result.combined.statuses.map((status) => ({
      name: status.context,
      state: commitCheckState(status.state),
      detail: status.description ?? status.state,
    })),
  ].slice(0, MAX_CHECKS);
  return { state, url: pull.url, checks };
}

export function createReviewOutcome(deps: ReviewOutcomeDeps = {}) {
  const execFile = deps.execFile ?? defaultExecFile;
  const readGitHubToken = deps.readGitHubToken ?? (async () => "");
  const createAdapter = deps.createAdapter ?? ((token: string) => createGitHubAdapter({ token }));
  const now = deps.now ?? Date.now;
  const cache = new Map<string, { updatedAt: string; expiresAt: number; outcome: ReviewOutcome }>();

  async function git(cwd: string, args: string[]): Promise<string> {
    const { stdout } = await execFile("git", ["-C", cwd, ...args], { timeout: GIT_TIMEOUT_MS });
    return stdout.trim();
  }

  /** The last thing the agent said, plus the agent record its page carries. */
  async function finalPage(agent: ReviewAgentHandle) {
    try {
      const page = await agent.timeline.refetch({ direction: "tail", limit: 20 });
      let message = "";
      for (const entry of page.entries) {
        if (entry.item.type === "assistant_message") message = entry.item.text ?? "";
      }
      return { message, agent: page.agent ?? null };
    } catch {
      return { message: "", agent: null };
    }
  }

  async function branchBase(cwd: string): Promise<string> {
    try {
      return await git(cwd, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
    } catch {
      for (const candidate of ["origin/main", "origin/master", "main", "master"]) {
        try {
          await git(cwd, ["rev-parse", "--verify", candidate]);
          return candidate;
        } catch {
          // A missing candidate is expected on repositories with another default branch.
        }
      }
      throw new Error("No default branch is available for the branch diff.");
    }
  }

  async function readFiles(cwd: string): Promise<ReviewFiles | null> {
    let gitDir: string;
    let commonDir: string;
    try {
      [gitDir, commonDir] = await Promise.all([
        git(cwd, ["rev-parse", "--git-dir"]),
        git(cwd, ["rev-parse", "--git-common-dir"]),
      ]);
    } catch (error) {
      if (error instanceof Error && /not a git repository/i.test(error.message)) {
        return { files: [], commitsAhead: 0, uncommitted: false, scope: "none", truncated: false };
      }
      return null;
    }

    try {
      let scope: "branch" | "uncommitted" = "uncommitted";
      let diffBase = "HEAD";
      let commitsAhead = 0;
      if (gitDir !== commonDir) {
        scope = "branch";
        const base = await branchBase(cwd);
        diffBase = await git(cwd, ["merge-base", "HEAD", base]);
        commitsAhead = Number(await git(cwd, ["rev-list", "--count", `${diffBase}..HEAD`]));
      }
      const [numstat, nameStatus, status] = await Promise.all([
        git(cwd, ["diff", "--numstat", diffBase]),
        git(cwd, ["diff", "--name-status", diffBase]),
        git(cwd, ["status", "--porcelain=v1", "-z"]),
      ]);
      const counts = parseNumstat(numstat);
      const changed = parseNameStatus(nameStatus).map((file, index) => ({
        ...file,
        additions: counts[index].additions,
        deletions: counts[index].deletions,
      }));
      const allFiles = [...changed, ...parseUntracked(status)];
      return {
        files: allFiles.slice(0, MAX_FILES),
        commitsAhead,
        uncommitted: status.length > 0,
        scope,
        truncated: allFiles.length > MAX_FILES,
      };
    } catch {
      return null;
    }
  }

  async function readCi(cwd: string): Promise<ReviewCi | null> {
    try {
      const token = await readGitHubToken();
      if (!token.trim()) return null;
      const [remote, branch] = await Promise.all([
        git(cwd, ["remote", "get-url", "origin"]),
        git(cwd, ["symbolic-ref", "--short", "HEAD"]),
      ]);
      const repo = githubOriginRepo(remote);
      if (!repo) return null;
      const adapter = createAdapter(token);
      const pull = await adapter.pullForBranch(repo, branch);
      if (!pull) return null;
      return toCi(pull, await adapter.checkRuns(repo, pull.headSha));
    } catch {
      // Credentials, remotes, PRs, and API reads are all optional review data.
      return null;
    }
  }

  return async function reviewOutcome(
    { agentId }: RpcInput<typeof reviewOutcomeRpc>,
    context: ReviewOutcomeContext,
  ): Promise<ReviewOutcome> {
    const timestamp = now();
    const agent = context.paseo.agents.ref(agentId);
    let snapshot = await agent.refresh().then(() => agent.current()).catch(() => null);
    let page: ReturnType<typeof finalPage> | null = null;
    // A closed agent no longer refreshes; its last page still names the workspace.
    if (!snapshot) {
      page = finalPage(agent);
      snapshot = (await page).agent;
    }
    if (!snapshot) return emptyOutcome(new Date(timestamp).toISOString());

    const cached = cache.get(agentId);
    if (cached && cached.updatedAt === snapshot.updatedAt && cached.expiresAt > timestamp) return cached.outcome;

    const [message, files, ci] = await Promise.all([
      page ? page.then((result) => result.message) : finalPage(agent).then((result) => result.message),
      readFiles(snapshot.cwd),
      readCi(snapshot.cwd),
    ]);
    const handoff = parseHandoff(message);
    const extracted = handoff ?? inferOutcome(message);
    const outcome: ReviewOutcome = {
      summary: extracted.summary,
      tests: extracted.tests,
      decisions: extracted.decisions.map((text) => ({ text, source: handoff ? "handoff" : "inferred" })),
      handoff: handoff !== null,
      files,
      ci,
      fetchedAt: new Date(timestamp).toISOString(),
    };
    cache.delete(agentId);
    cache.set(agentId, { updatedAt: snapshot.updatedAt, expiresAt: timestamp + CACHE_TTL_MS, outcome });
    if (cache.size > MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    return outcome;
  };
}
