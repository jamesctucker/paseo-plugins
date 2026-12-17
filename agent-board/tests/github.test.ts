import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createGitHubAdapter, GitHubApiError, parseOriginRepo, resolvePrCheckout } from "../server/github";

const execFileAsync = promisify(execFile);

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
  } as unknown as Response;
}

const config = { token: "ghp_test" };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function prItem(overrides: Record<string, unknown> = {}) {
  return {
    number: 42,
    title: "Fix the pump",
    html_url: "https://github.com/acme/api/pull/42",
    state: "open",
    draft: false,
    repository_url: "https://api.github.com/repos/acme/api",
    ...overrides,
  };
}

describe("createGitHubAdapter", () => {
  it("requires a token up front", () => {
    expect(() => createGitHubAdapter({ token: "" })).toThrow(GitHubApiError);
  });

  it("lists assigned and authored open PRs, deduped and updated-first", async () => {
    const request = vi.fn(async (url: unknown) => {
      const q = decodeURIComponent(String(url));
      if (q.includes("assignee:@me")) {
        return jsonResponse({ items: [prItem({ number: 42, updated_at: "2026-11-04T10:00:00Z" })] });
      }
      return jsonResponse({
        items: [
          prItem({ number: 42, updated_at: "2026-11-04T10:00:00Z" }),
          prItem({ number: 7, title: "Authored", updated_at: "2026-11-05T10:00:00Z" }),
        ],
      });
    });
    const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
    const items = await adapter.listAssigned();
    const urls = request.mock.calls.map((call) => decodeURIComponent(String(call[0])));
    expect(urls.some((url) => url.includes("assignee:@me"))).toBe(true);
    expect(urls.some((url) => url.includes("author:@me"))).toBe(true);
    expect(urls.some((url) => url.includes("review-requested:@me"))).toBe(true);
    expect(items.map((item) => item.identifier)).toEqual(["acme/api#7", "acme/api#42"]);
    expect(items[1]).toMatchObject({
      title: "Fix the pump",
      status: "Open",
      url: "https://github.com/acme/api/pull/42",
      resourceType: "github-pr",
    });
  });

  it("marks drafts as Draft", async () => {
    const request = vi.fn(async () => jsonResponse({ items: [prItem({ draft: true })] }));
    const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
    const items = await adapter.listAssigned();
    expect(items[0].status).toBe("Draft");
  });

  it("resolves an exact owner/repo#n ref through the pulls endpoint", async () => {
    const request = vi.fn(async () =>
      jsonResponse({ ...prItem(), body: "The body." }),
    );
    const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
    const detail = await adapter.get("acme/api#42");
    const [url] = request.mock.calls[0] as unknown as [string];
    expect(String(url)).toContain("/repos/acme/api/pulls/42");
    expect(detail).toMatchObject({
      identifier: "acme/api#42",
      title: "Fix the pump",
      body: "The body.",
      status: "Open",
    });
  });

  it("scopes free-text search to pull requests", async () => {
    const request = vi.fn(async () => jsonResponse({ items: [prItem()] }));
    const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
    const items = await adapter.search("pump");
    const [url] = request.mock.calls[0] as unknown as [string];
    expect(decodeURIComponent(String(url))).toContain("pump type:pr");
    expect(items[0].identifier).toBe("acme/api#42");
  });

  it("rejects a get for a non-PR key", async () => {
    const adapter = createGitHubAdapter(config, vi.fn() as unknown as typeof fetch);
    await expect(adapter.get("PROJ-142")).rejects.toThrow(/not a pull request/i);
  });

  it("turns 401 into a token-config error", async () => {
    const adapter = createGitHubAdapter(config, vi.fn(async () => jsonResponse({}, 401)) as unknown as typeof fetch);
    await expect(adapter.listAssigned()).rejects.toThrow(/rejected the token/i);
  });

  it("reports unreachable hosts with the underlying cause", async () => {
    const request = vi.fn(async () => {
      throw new Error("getaddrinfo ENOTFOUND api.github.com");
    });
    const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
    await expect(adapter.listAssigned()).rejects.toThrow(
      "Could not reach GitHub: getaddrinfo ENOTFOUND api.github.com",
    );
  });

  it("uses abort signals and refuses redirects on searches and the scope probe", async () => {
    const request = vi.fn(async () => jsonResponse({ items: [] }));
    const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
    await adapter.listAssigned();
    expect(request).toHaveBeenCalledTimes(4);
    for (const call of request.mock.calls) {
      const init = (call as unknown as [string, RequestInit])[1];
      expect(init.redirect).toBe("error");
      expect(init.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("aborts a stalled request after the bounded timeout", async () => {
    vi.useFakeTimers();
    try {
      const request = vi.fn((_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        }),
      );
      const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
      const pending = adapter.search("pump");
      const rejection = expect(pending).rejects.toThrow(/timed out after 10 seconds/i);
      await vi.advanceTimersByTimeAsync(10_000);
      await rejection;
    } finally {
      vi.useRealTimers();
    }
  });

  it("turns an empty list from a public_repo-scoped token into a scope error", async () => {
    const request = vi.fn(async (url: unknown) =>
      String(url).includes("/user")
        ? jsonResponse({ login: "me" }, 200, { "x-oauth-scopes": "public_repo, user:email" })
        : jsonResponse({ items: [] }),
    );
    const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
    await expect(adapter.listAssigned()).rejects.toThrow(/repo scope/i);
  });

  it("keeps a genuine empty list empty for full-repo and fine-grained tokens", async () => {
    const headerSets: Record<string, string>[] = [{ "x-oauth-scopes": "repo, user:email" }, {}];
    for (const headers of headerSets) {
      const request = vi.fn(async () => jsonResponse({ items: [] }, 200, headers));
      const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
      expect(await adapter.listAssigned()).toEqual([]);
    }
  });
});

describe("outcome CI reads", () => {
  it("finds an open PR by its head branch and returns its head SHA", async () => {
    const request = vi.fn(async (_url: string) => jsonResponse([
      { ...prItem({ number: 42 }), head: { ref: "feature/outcome", sha: "abc123" } },
    ]));
    const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
    await expect(adapter.pullForBranch("acme/api", "feature/outcome")).resolves.toEqual({
      number: 42,
      headSha: "abc123",
      url: "https://github.com/acme/api/pull/42",
    });
    const url = decodeURIComponent(String(request.mock.calls[0][0]));
    expect(url).toContain("/repos/acme/api/pulls?state=open&head=acme:feature/outcome&per_page=100");
  });

  it("returns null when the branch has no open PR", async () => {
    const adapter = createGitHubAdapter(config, vi.fn(async () => jsonResponse([])) as unknown as typeof fetch);
    await expect(adapter.pullForBranch("acme/api", "no-pr")).resolves.toBeNull();
  });

  it("reads check runs and the combined commit status together", async () => {
    const request = vi.fn(async (url: string) => {
      if (url.includes("/check-runs")) {
        return jsonResponse({ check_runs: [{ name: "test", status: "completed", conclusion: "success" }] });
      }
      if (url.endsWith("/status?per_page=100")) {
        return jsonResponse({
          state: "pending",
          statuses: [{ context: "lint", state: "pending", description: "Running" }],
        });
      }
      throw new Error(`unexpected url: ${url}`);
    });
    const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
    await expect(adapter.checkRuns("acme/api", "abc123")).resolves.toEqual({
      runs: [{ name: "test", status: "completed", conclusion: "success" }],
      combined: {
        state: "pending",
        statuses: [{ context: "lint", state: "pending", description: "Running" }],
      },
    });
    expect(request).toHaveBeenCalledTimes(2);
    for (const call of request.mock.calls) expect(String(call[0])).toContain("/repos/acme/api/commits/abc123/");
  });
});

describe("reviewGates", () => {
  it("lists review-requested PRs and authored PRs with changes requested", async () => {
    const request = vi.fn(async (url: string) => {
      if ((url.includes("review-requested") || url.includes("review-requested%3A%40me"))) {
        return jsonResponse({ items: [prItem({ number: 7, title: "Please review" })] });
      }
      if (url.includes("author%3A%40me")) {
        return jsonResponse({ items: [prItem({ number: 3, title: "My wip" })] });
      }
      if (url.includes("/pulls/3/reviews")) {
        return jsonResponse([
          { user: { login: "sam" }, state: "CHANGES_REQUESTED", submitted_at: "2026-11-05T10:00:00Z" },
          { user: { login: "sam" }, state: "COMMENTED", submitted_at: "2026-11-04T10:00:00Z" },
        ]);
      }
      throw new Error(`unexpected url: ${url}`);
    });
    const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
    const gates = await adapter.reviewGates();
    expect(gates.reviewRequested).toEqual([
      { repo: "acme/api", number: 7, title: "Please review", url: "https://github.com/acme/api/pull/42" },
    ]);
    expect(gates.changesRequested).toEqual([
      { repo: "acme/api", number: 3, title: "My wip", url: "https://github.com/acme/api/pull/42" },
    ]);
  });

  it("an approval after changes clears the changes-requested gate", async () => {
    const request = vi.fn(async (url: string) => {
      if ((url.includes("review-requested") || url.includes("review-requested%3A%40me"))) return jsonResponse({ items: [] });
      if (url.includes("author%3A%40me")) return jsonResponse({ items: [prItem({ number: 3 })] });
      if (url.includes("/pulls/3/reviews")) {
        return jsonResponse([
          { user: { login: "sam" }, state: "CHANGES_REQUESTED", submitted_at: "2026-11-04T10:00:00Z" },
          { user: { login: "sam" }, state: "APPROVED", submitted_at: "2026-11-05T10:00:00Z" },
        ]);
      }
      throw new Error(`unexpected url: ${url}`);
    });
    const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
    const gates = await adapter.reviewGates();
    expect(gates.changesRequested).toEqual([]);
  });

  it("reads review decisions with at most three calls in flight", async () => {
    const authored = Array.from({ length: 8 }, (_, index) => prItem({ number: index + 1 }));
    let active = 0;
    let maximumActive = 0;
    let reviewCalls = 0;
    const request = vi.fn(async (url: string) => {
      if (url.includes("review-requested")) return jsonResponse({ items: [] });
      if (url.includes("author%3A%40me")) return jsonResponse({ items: authored });
      if (url.includes("/reviews")) {
        reviewCalls++;
        active++;
        maximumActive = Math.max(maximumActive, active);
        await new Promise((resolve) => setTimeout(resolve, 0));
        active--;
        return jsonResponse([]);
      }
      throw new Error(`unexpected url: ${url}`);
    });
    const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
    await adapter.reviewGates();
    expect(reviewCalls).toBe(8);
    expect(maximumActive).toBe(3);
  });

  it("propagates review decision failures instead of converting them to pending", async () => {
    const request = vi.fn(async (url: string) => {
      if (url.includes("review-requested")) return jsonResponse({ items: [] });
      if (url.includes("author%3A%40me")) return jsonResponse({ items: [prItem({ number: 3 })] });
      if (url.includes("/pulls/3/reviews")) return jsonResponse({}, 503);
      throw new Error(`unexpected url: ${url}`);
    });
    const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
    await expect(adapter.reviewGates()).rejects.toThrow("GitHub request failed with HTTP 503");
  });

  it("settles every decision worker before rejecting", async () => {
    const authored = Array.from({ length: 4 }, (_, index) => prItem({ number: index + 1 }));
    const second = deferred<Response>();
    const third = deferred<Response>();
    const unhandled = vi.fn();
    let decisionCalls = 0;
    let callsAtRejection = -1;
    process.on("unhandledRejection", unhandled);
    try {
      const request = vi.fn(async (url: string) => {
        if (url.includes("review-requested")) return jsonResponse({ items: [] });
        if (url.includes("author%3A%40me")) return jsonResponse({ items: authored });
        if (url.includes("/reviews")) {
          decisionCalls++;
          if (url.includes("/pulls/1/reviews")) return jsonResponse({}, 503);
          if (url.includes("/pulls/2/reviews")) return second.promise;
          if (url.includes("/pulls/3/reviews")) return third.promise;
          throw new Error(`decision read started after a failure: ${url}`);
        }
        throw new Error(`unexpected url: ${url}`);
      });
      const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
      const pending = adapter.reviewGates().catch((error) => {
        callsAtRejection = decisionCalls;
        throw error;
      });
      const rejection = expect(pending).rejects.toThrow("GitHub request failed with HTTP 503");

      await vi.waitFor(() => expect(decisionCalls).toBe(3));
      second.resolve(jsonResponse([]));
      // Pull 1 already failed, so the freed worker must not start pull 4.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(decisionCalls).toBe(3);
      third.resolve(jsonResponse({}, 503));
      await rejection;

      expect(callsAtRejection).toBe(decisionCalls);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(decisionCalls).toBe(3);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("includes review-requested PRs in the sheet listing", async () => {
    const request = vi.fn(async (url: string) => {
      if (url.includes("assignee")) return jsonResponse({ items: [prItem({ number: 1 })] });
      if (url.includes("author")) return jsonResponse({ items: [] });
      if ((url.includes("review-requested") || url.includes("review-requested%3A%40me"))) return jsonResponse({ items: [prItem({ number: 2, title: "Review me" })] });
      throw new Error(`unexpected url: ${url}`);
    });
    const adapter = createGitHubAdapter(config, request as unknown as typeof fetch);
    const items = await adapter.listAssigned();
    expect(items.map((item) => item.identifier)).toContain("acme/api#2");
  });
});

describe("resolvePrCheckout", () => {
  it("finds a work/ clone whose origin matches the PR repo", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "ab-root-"));
    try {
      const api = path.join(root, "work", "api");
      await fs.mkdir(api, { recursive: true });
      await execFileAsync("git", ["-C", api, "init", "--quiet"]);
      await execFileAsync("git", ["-C", api, "remote", "add", "origin", "https://github.com/acme/api.git"]);
      const found = await resolvePrCheckout("acme/api", [root]);
      expect(found).toBe(api);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("rejects a same-named clone of a different owner", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "ab-root-"));
    try {
      const api = path.join(root, "work", "api");
      await fs.mkdir(api, { recursive: true });
      await execFileAsync("git", ["-C", api, "init", "--quiet"]);
      await execFileAsync("git", ["-C", api, "remote", "add", "origin", "git@github.com:other/api.git"]);
      expect(await resolvePrCheckout("acme/api", [root])).toBeNull();
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("compares owner and name case-insensitively", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "ab-root-"));
    try {
      const api = path.join(root, "work", "api");
      await fs.mkdir(api, { recursive: true });
      await execFileAsync("git", ["-C", api, "init", "--quiet"]);
      await execFileAsync("git", ["-C", api, "remote", "add", "origin", "https://github.com/ACME/API.git"]);
      expect(await resolvePrCheckout("acme/api", [root])).toBe(api);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("returns null when no clone exists", async () => {
    expect(await resolvePrCheckout("acme/api", [])).toBeNull();
  });
});

describe("parseOriginRepo", () => {
  it("reads https and ssh remote urls", () => {
    expect(parseOriginRepo("https://github.com/acme/api.git")).toBe("acme/api");
    expect(parseOriginRepo("git@github.com:acme/api.git")).toBe("acme/api");
    expect(parseOriginRepo("ssh://git@github.com/acme/api.git")).toBe("acme/api");
  });

  it("returns null for remotes with no owner/name pair", () => {
    expect(parseOriginRepo("https://github.com")).toBeNull();
    expect(parseOriginRepo("")).toBeNull();
  });
});
