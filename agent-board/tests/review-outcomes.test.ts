import { describe, expect, it, vi } from "vitest";
import {
  createReviewOutcomeScheduler,
  type ReviewOutcome,
  type ReviewOutcomeEntry,
  type ReviewOutcomeFetch,
} from "../client/review-outcomes";
import type { AgentEntry } from "../client/agent-directory";

function agent(id: string, updatedAt = `${id}-1`): AgentEntry {
  return {
    id,
    status: "closed",
    title: id,
    requiresAttention: false,
    attentionReason: null,
    lastError: null,
    pendingPermissions: [],
    updatedAt,
    workspaceId: null,
    createdAt: updatedAt,
    parentAgentId: null,
  };
}

function outcome(summary: string): ReviewOutcome {
  return {
    summary,
    tests: null,
    decisions: [],
    handoff: false,
    files: null,
    ci: null,
    fetchedAt: "2026-12-17T00:00:00.000Z",
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function controlledFetch() {
  const pending: Array<{ agentId: string; request: ReturnType<typeof deferred<ReviewOutcome>> }> = [];
  const fetch = vi.fn<ReviewOutcomeFetch>(({ agentId }) => {
    const request = deferred<ReviewOutcome>();
    pending.push({ agentId, request });
    return request.promise;
  });
  return { fetch, pending };
}

async function flush() {
  for (let index = 0; index < 8; index++) await Promise.resolve();
}

describe("review outcome scheduler", () => {
  it("fetches one at a time with the latest selected agent first", async () => {
    const { fetch, pending } = controlledFetch();
    const scheduler = createReviewOutcomeScheduler({ now: () => 1_000 });
    const agents = [agent("a"), agent("b"), agent("c")];
    scheduler.provide(fetch);

    scheduler.sync(agents, "b");
    scheduler.sync(agents, "b");
    expect(fetch.mock.calls.map(([input]) => input.agentId)).toEqual(["b"]);

    scheduler.sync(agents, "c");
    expect(fetch).toHaveBeenCalledTimes(1);

    pending[0].request.resolve(outcome("b"));
    await flush();
    expect(fetch.mock.calls.map(([input]) => input.agentId)).toEqual(["b", "c"]);

    pending[1].request.resolve(outcome("c"));
    await flush();
    expect(fetch.mock.calls.map(([input]) => input.agentId)).toEqual(["b", "c", "a"]);

    pending[2].request.resolve(outcome("a"));
    await flush();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(scheduler.getSnapshot(agents[0])).toEqual({ status: "ready", outcome: outcome("a") });
  });

  it("skips fresh entries until 60 seconds and invalidates a changed updatedAt", async () => {
    let now = 1_000;
    const store = new Map<string, ReviewOutcomeEntry>();
    const fetch = vi.fn<ReviewOutcomeFetch>(async ({ agentId }) => outcome(agentId));
    const scheduler = createReviewOutcomeScheduler({ now: () => now, store });
    const original = agent("a");
    scheduler.provide(fetch);
    scheduler.sync([original], original.id);
    await flush();

    const ready = scheduler.getSnapshot(original);
    expect(ready.status).toBe("ready");
    scheduler.provide(fetch);
    scheduler.sync([original], original.id);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(scheduler.getSnapshot(original)).toBe(ready);

    now += 59_999;
    scheduler.sync([original], original.id);
    expect(fetch).toHaveBeenCalledTimes(1);

    now += 1;
    scheduler.sync([original], original.id);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);

    const changed = agent("a", "a-2");
    expect(scheduler.getSnapshot(changed)).toEqual({ status: "loading", outcome: undefined });
    scheduler.sync([changed], changed.id);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(store.get("a")).toMatchObject({ key: "a-2", status: "ready", fetchedAt: now });
  });

  it("retries errors only after the TTL unless explicitly retried", async () => {
    let now = 5_000;
    const store = new Map<string, ReviewOutcomeEntry>();
    const fetch = vi.fn<ReviewOutcomeFetch>()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockRejectedValueOnce(new Error("still unavailable"))
      .mockResolvedValueOnce(outcome("recovered"));
    const scheduler = createReviewOutcomeScheduler({ now: () => now, store });
    const selected = agent("a");
    scheduler.provide(fetch);
    scheduler.sync([selected], selected.id);
    await flush();

    expect(scheduler.getSnapshot(selected)).toEqual({ status: "error", outcome: undefined });
    expect(store.get("a")?.fetchedAt).toBe(now);
    now += 59_999;
    scheduler.sync([selected], selected.id);
    expect(fetch).toHaveBeenCalledTimes(1);

    now += 1;
    scheduler.sync([selected], selected.id);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(scheduler.getSnapshot(selected).status).toBe("error");

    scheduler.retry(selected);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(scheduler.getSnapshot(selected)).toEqual({ status: "ready", outcome: outcome("recovered") });
  });

  it("does not duplicate an explicit retry already in flight", async () => {
    const pending = deferred<ReviewOutcome>();
    const fetch = vi.fn<ReviewOutcomeFetch>()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockReturnValueOnce(pending.promise);
    const scheduler = createReviewOutcomeScheduler();
    const selected = agent("a");
    scheduler.provide(fetch);
    scheduler.sync([selected], selected.id);
    await flush();

    scheduler.retry(selected);
    scheduler.retry(selected);
    scheduler.sync([selected], selected.id);
    expect(fetch).toHaveBeenCalledTimes(2);

    pending.resolve(outcome("retried"));
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(scheduler.getSnapshot(selected).status).toBe("ready");
  });

  it("discards an in-flight result when updatedAt changes", async () => {
    const { fetch, pending } = controlledFetch();
    const scheduler = createReviewOutcomeScheduler();
    const original = agent("a", "old");
    const changed = agent("a", "new");
    scheduler.provide(fetch);
    scheduler.sync([original], original.id);

    scheduler.sync([changed], changed.id);
    expect(fetch).toHaveBeenCalledTimes(1);
    pending[0].request.resolve(outcome("stale"));
    await flush();

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(scheduler.getSnapshot(changed)).toEqual({ status: "loading", outcome: undefined });
    pending[1].request.resolve(outcome("current"));
    await flush();
    expect(scheduler.getSnapshot(changed)).toEqual({ status: "ready", outcome: outcome("current") });
  });

  it("resets for a new provider and ignores the old provider's response", async () => {
    const oldProvider = controlledFetch();
    const newProvider = controlledFetch();
    const scheduler = createReviewOutcomeScheduler();
    const selected = agent("a");
    scheduler.provide(oldProvider.fetch);
    scheduler.sync([selected], selected.id);
    scheduler.provide(oldProvider.fetch);
    expect(oldProvider.fetch).toHaveBeenCalledTimes(1);

    scheduler.provide(newProvider.fetch);
    expect(scheduler.getSnapshot(selected)).toEqual({ status: "loading", outcome: undefined });
    scheduler.sync([selected], selected.id);
    expect(newProvider.fetch).not.toHaveBeenCalled();

    oldProvider.pending[0].request.resolve(outcome("old host"));
    await flush();
    expect(newProvider.fetch).toHaveBeenCalledTimes(1);
    expect(scheduler.getSnapshot(selected)).toEqual({ status: "loading", outcome: undefined });

    newProvider.pending[0].request.resolve(outcome("new host"));
    await flush();
    expect(scheduler.getSnapshot(selected)).toEqual({ status: "ready", outcome: outcome("new host") });
  });

  it("clears a cached outcome when the provider changes", async () => {
    const first = vi.fn<ReviewOutcomeFetch>(async () => outcome("first"));
    const second = vi.fn<ReviewOutcomeFetch>(async () => outcome("second"));
    const scheduler = createReviewOutcomeScheduler();
    const selected = agent("a");
    scheduler.provide(first);
    scheduler.sync([selected], selected.id);
    await flush();
    expect(scheduler.getSnapshot(selected).outcome).toEqual(outcome("first"));

    scheduler.provide(second);
    expect(scheduler.getSnapshot(selected)).toEqual({ status: "loading", outcome: undefined });
    scheduler.sync([selected], selected.id);
    await flush();
    expect(scheduler.getSnapshot(selected).outcome).toEqual(outcome("second"));
  });

  it("stops queued fetches when the desired queue is released", async () => {
    const { fetch, pending } = controlledFetch();
    const scheduler = createReviewOutcomeScheduler();
    scheduler.provide(fetch);
    scheduler.sync([agent("a"), agent("b")], "a");

    scheduler.sync([], null);
    pending[0].request.resolve(outcome("a"));
    await flush();

    expect(fetch.mock.calls.map(([input]) => input.agentId)).toEqual(["a"]);
    expect(scheduler.getSnapshot(agent("a")).status).toBe("ready");
  });

  it("keeps the last ready outcome during revalidation and after a failed refresh", async () => {
    let now = 1_000;
    const refresh = deferred<ReviewOutcome>();
    const fetch = vi.fn<ReviewOutcomeFetch>()
      .mockResolvedValueOnce(outcome("cached"))
      .mockReturnValueOnce(refresh.promise);
    const scheduler = createReviewOutcomeScheduler({ now: () => now });
    const selected = agent("a");
    scheduler.provide(fetch);
    scheduler.sync([selected], selected.id);
    await flush();

    now += 60_000;
    scheduler.sync([selected], selected.id);
    expect(scheduler.getSnapshot(selected)).toEqual({ status: "loading", outcome: outcome("cached") });
    refresh.reject(new Error("offline"));
    await flush();
    expect(scheduler.getSnapshot(selected)).toEqual({ status: "error", outcome: outcome("cached") });
  });

  it("returns stable snapshots for missing agents and unchanged entries", async () => {
    const fetch = vi.fn<ReviewOutcomeFetch>(async () => outcome("ready"));
    const scheduler = createReviewOutcomeScheduler();
    const selected = agent("a");

    expect(scheduler.getSnapshot(null)).toBe(scheduler.getSnapshot(null));
    expect(scheduler.getSnapshot(selected)).toBe(scheduler.getSnapshot({ ...selected }));
    scheduler.provide(fetch);
    scheduler.sync([selected], selected.id);
    await flush();

    const ready = scheduler.getSnapshot(selected);
    expect(scheduler.getSnapshot({ ...selected })).toBe(ready);
    expect(scheduler.getSnapshot(selected)).toBe(ready);
  });
});
