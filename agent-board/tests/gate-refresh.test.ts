import { describe, expect, it, vi } from "vitest";
import { createGateRefresh, type GateFetchers, type GateRefreshKeys } from "../shared/gate-refresh";
import type { ChainInfo, PrGateRef } from "../shared/gates";

const NO_KEYS: GateRefreshKeys = { jira: [], linear: [], chains: [] };
type ReviewGatesResult = { reviewRequested: PrGateRef[]; changesRequested: PrGateRef[] };
const NO_PRS: ReviewGatesResult = { reviewRequested: [], changesRequested: [] };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush() {
  for (let index = 0; index < 6; index++) await Promise.resolve();
}

function chain(key: string, projectName = "Website"): ChainInfo {
  return {
    projectId: `project-${key}`,
    projectName,
    issues: [{ key, title: key, url: "https://linear.app/x", status: "Todo", done: false, route: null, blockedBy: [] }],
  };
}

function pr(number: number): PrGateRef {
  return { repo: "acme/api", number, title: `PR ${number}`, url: `https://x/${number}` };
}

function fetchers(overrides: Partial<GateFetchers> = {}): GateFetchers {
  return {
    jiraStatuses: async ({ keys }) => ({
      statuses: Object.fromEntries(keys.map((key) => [key, { status: "In Progress", done: false }])),
    }),
    linearStatuses: async ({ keys }) => ({
      statuses: Object.fromEntries(keys.map((key) => [key, { status: "In Progress", done: false }])),
    }),
    linearChain: async ({ key }) => chain(key),
    reviewGates: async () => NO_PRS,
    ...overrides,
  };
}

describe("gate refresh", () => {
  it("clears the previous chain when an issue leaves its project", async () => {
    const store = createGateRefresh();
    const keys = { jira: [], linear: [], chains: ["OPS-2"] };
    await store.update(keys, fetchers());
    store.invalidate();
    await store.update(keys, fetchers({ linearChain: async () => null }));
    expect(store.getData().chains).toEqual([]);
    expect(store.getData().staleSources).toEqual([]);
  });

  it("publishes each source before slower sources finish", async () => {
    const github = deferred<typeof NO_PRS>();
    const store = createGateRefresh();
    const pending = store.update(
      { jira: ["OPS-1"], linear: [], chains: [] },
      fetchers({ reviewGates: () => github.promise }),
    );

    await flush();
    expect(store.getData().freshStatuses["jira:OPS-1"]).toEqual({ status: "In Progress", done: false });
    expect(store.getData().fetchedAt).toBe(0);

    github.resolve({ reviewRequested: [pr(1)], changesRequested: [] });
    await pending;
    expect(store.getData().reviewRequested).toEqual([pr(1)]);
    expect(store.getData().staleSources).toEqual([]);
  });

  it("retains last good values on errors and recovers on a later success", async () => {
    const store = createGateRefresh();
    const keys = { jira: ["OPS-1"], linear: ["ENG-1"], chains: ["ENG-1"] };
    await store.update(keys, fetchers({ reviewGates: async () => ({ reviewRequested: [pr(1)], changesRequested: [pr(2)] }) }));

    store.invalidate();
    await store.update(
      keys,
      fetchers({
        jiraStatuses: async () => Promise.reject(new Error("Jira down")),
        linearStatuses: async () => Promise.reject(new Error("Linear down")),
        linearChain: async () => Promise.reject(new Error("Linear down")),
        reviewGates: async () => Promise.reject(new Error("GitHub down")),
      }),
    );
    expect(store.getData().freshStatuses).toEqual({
      "jira:OPS-1": { status: "In Progress", done: false },
      "linear:ENG-1": { status: "In Progress", done: false },
    });
    expect(store.getData().chains).toEqual([chain("ENG-1")]);
    expect(store.getData().reviewRequested).toEqual([pr(1)]);
    expect(store.getData().changesRequested).toEqual([pr(2)]);
    expect(store.getData().staleSources).toEqual(["Jira", "GitHub", "Linear"]);

    store.invalidate();
    await store.update(keys, fetchers());
    expect(store.getData().staleSources).toEqual([]);
    expect(store.getData().reviewRequested).toEqual([]);
  });

  it("prunes removed keys even when their source refresh fails", async () => {
    const store = createGateRefresh();
    await store.update(
      { jira: ["OPS-1", "OPS-2"], linear: ["ENG-1"], chains: ["ENG-1"] },
      fetchers({ reviewGates: async () => ({ reviewRequested: [pr(1)], changesRequested: [] }) }),
    );

    store.invalidate();
    await store.update(
      { jira: ["OPS-2"], linear: [], chains: [] },
      fetchers({
        jiraStatuses: async () => Promise.reject(new Error("Jira down")),
        reviewGates: async () => Promise.reject(new Error("GitHub down")),
      }),
    );
    expect(store.getData().freshStatuses).toEqual({ "jira:OPS-2": { status: "In Progress", done: false } });
    expect(store.getData().chains).toEqual([]);
    expect(store.getData().reviewRequested).toEqual([pr(1)]);
    expect(store.getData().staleSources).toEqual(["Jira", "GitHub"]);
  });

  it("coalesces consumers and repeated invalidations into one follow-up", async () => {
    const first = deferred<typeof NO_PRS>();
    const second = deferred<typeof NO_PRS>();
    const reviewGates = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const store = createGateRefresh();
    const request = fetchers({ reviewGates });
    const pending = store.update(NO_KEYS, request)!;

    expect(store.update(NO_KEYS, request)).toBe(pending);
    store.invalidate();
    store.invalidate();
    expect(store.update(NO_KEYS, request)).toBe(pending);
    expect(reviewGates).toHaveBeenCalledTimes(1);

    first.resolve(NO_PRS);
    await flush();
    expect(reviewGates).toHaveBeenCalledTimes(2);
    second.resolve(NO_PRS);
    await pending;
    expect(reviewGates).toHaveBeenCalledTimes(2);
  });

  it("bounds Linear chain fanout", async () => {
    const releases: (() => void)[] = [];
    let active = 0;
    let maxActive = 0;
    const linearChain = vi.fn(({ key }: { key: string }) => {
      active++;
      maxActive = Math.max(maxActive, active);
      return new Promise<ChainInfo>((resolve) => {
        releases.push(() => {
          active--;
          resolve(chain(key));
        });
      });
    });
    const store = createGateRefresh();
    const keys = Array.from({ length: 10 }, (_, index) => `ENG-${index + 1}`);
    const pending = store.update({ jira: [], linear: [], chains: keys }, fetchers({ linearChain }))!;

    await flush();
    expect(linearChain).toHaveBeenCalledTimes(3);
    for (let completed = 0; completed < keys.length; completed++) {
      const release = releases.shift();
      expect(release).toBeDefined();
      release!();
      await flush();
    }
    await pending;
    expect(linearChain).toHaveBeenCalledTimes(10);
    expect(maxActive).toBe(3);
  });

  it("keeps independent host stores isolated", async () => {
    const firstHost = createGateRefresh();
    const secondHost = createGateRefresh();
    await firstHost.update({ jira: ["OPS-1"], linear: [], chains: [] }, fetchers());
    expect(firstHost.getData().freshStatuses["jira:OPS-1"]).toBeDefined();
    expect(secondHost.getData().freshStatuses).toEqual({});
  });
});
