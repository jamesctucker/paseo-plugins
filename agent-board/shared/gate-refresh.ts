import type { ChainInfo, FreshStatus, PrGateRef } from "./gates";

const TTL = 2 * 60 * 1000;
const MAX_CHAIN_KEYS = 10;
const STATUS_BATCH_SIZE = 50;
const TRACKER_CONCURRENCY = 3;
const SOURCE_ORDER = ["Jira", "GitHub", "Linear"] as const;

export type GateSource = (typeof SOURCE_ORDER)[number];

export interface GateData {
  freshStatuses: Record<string, FreshStatus>;
  chains: ChainInfo[];
  reviewRequested: PrGateRef[];
  changesRequested: PrGateRef[];
  fetchedAt: number;
  staleSources: GateSource[];
}

export interface GateRefreshKeys {
  jira: readonly string[];
  linear: readonly string[];
  chains: readonly string[];
}

export interface GateFetchers {
  jiraStatuses(input: { keys: string[] }): Promise<{ statuses: Record<string, FreshStatus> }>;
  linearStatuses(input: { keys: string[] }): Promise<{ statuses: Record<string, FreshStatus> }>;
  linearChain(input: { key: string }): Promise<ChainInfo | null>;
  reviewGates(input: {}): Promise<{ reviewRequested: PrGateRef[]; changesRequested: PrGateRef[] }>;
}

export interface GateRefreshStore {
  getData(): GateData;
  subscribe(listener: () => void): () => void;
  invalidate(): void;
  /** Starts or joins the current refresh. Null means the cached data is fresh. */
  update(keys: GateRefreshKeys, fetchers: GateFetchers): Promise<void> | null;
}

interface Request {
  keys: GateRefreshKeys;
  fetchers: GateFetchers;
}

function normalizeKeys(keys: GateRefreshKeys): GateRefreshKeys {
  return {
    jira: [...new Set(keys.jira)],
    linear: [...new Set(keys.linear)],
    chains: [...new Set(keys.chains)].slice(0, MAX_CHAIN_KEYS),
  };
}

function signature(keys: GateRefreshKeys): string {
  return `${[...keys.jira].sort().join(",")}|${[...keys.linear].sort().join(",")}|${[...keys.chains].sort().join(",")}`;
}

function statusBatches(keys: readonly string[]): string[][] {
  const batches: string[][] = [];
  for (let index = 0; index < keys.length; index += STATUS_BATCH_SIZE) {
    batches.push(keys.slice(index, index + STATUS_BATCH_SIZE));
  }
  return batches;
}

function emptyData(): GateData {
  return {
    freshStatuses: {},
    chains: [],
    reviewRequested: [],
    changesRequested: [],
    fetchedAt: 0,
    staleSources: [],
  };
}

/** Cached values may outlive a failed read, but never the keys that asked for them. */
function prune(data: GateData, keys: GateRefreshKeys): GateData {
  const statusKeys = new Set([...keys.jira.map((key) => `jira:${key}`), ...keys.linear.map((key) => `linear:${key}`)]);
  const freshStatuses = Object.fromEntries(Object.entries(data.freshStatuses).filter(([key]) => statusKeys.has(key)));
  const chainKeys = new Set(keys.chains);
  const chains = data.chains.filter((chain) => chain.issues.some((issue) => chainKeys.has(issue.key)));
  if (Object.keys(freshStatuses).length === Object.keys(data.freshStatuses).length && chains.length === data.chains.length) return data;
  return { ...data, freshStatuses, chains };
}

function withStale(data: GateData, source: GateSource, stale: boolean): GateData {
  const sources = new Set(data.staleSources);
  if (stale) sources.add(source);
  else sources.delete(source);
  return { ...data, staleSources: SOURCE_ORDER.filter((name) => sources.has(name)) };
}

function mergeStatuses(
  data: GateData,
  source: "jira" | "linear",
  requestedKeys: readonly string[],
  statuses: Record<string, FreshStatus>,
  currentKeys: GateRefreshKeys,
): GateData {
  const current = new Set(source === "jira" ? currentKeys.jira : currentKeys.linear);
  const freshStatuses = { ...data.freshStatuses };
  // A successful read replaces its keys, including statuses omitted by the server.
  for (const key of requestedKeys) {
    if (current.has(key)) delete freshStatuses[`${source}:${key}`];
  }
  for (const [key, value] of Object.entries(statuses)) {
    if (current.has(key)) freshStatuses[`${source}:${key}`] = value;
  }
  return { ...data, freshStatuses };
}

function mergeChain(data: GateData, requestedKey: string, chain: ChainInfo | null, currentKeys: GateRefreshKeys): GateData {
  if (!currentKeys.chains.includes(requestedKey)) return data;
  const chains = data.chains.filter(
    (cached) => cached.projectId !== chain?.projectId && !cached.issues.some((issue) => issue.key === requestedKey),
  );
  if (chain?.issues.some((issue) => currentKeys.chains.includes(issue.key))) chains.push(chain);
  return { ...data, chains };
}

async function runLimited(tasks: (() => Promise<void>)[], limit: number): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (next < tasks.length) {
      const task = tasks[next++];
      await task();
    }
  });
  await Promise.all(workers);
}

export function createGateRefresh(ttl = TTL): GateRefreshStore {
  let data = emptyData();
  let inFlight: Promise<void> | null = null;
  let lastSignature = "";
  let latest: Request | null = null;
  let rerun = false;
  let refreshRequested = false;
  const listeners = new Set<() => void>();

  function emit() {
    for (const listener of listeners) listener();
  }

  function commit(source: GateSource, stale: boolean, update: (current: GateData) => GateData = (current) => current) {
    data = withStale(update(prune(data, latest!.keys)), source, stale);
    emit();
  }

  async function run(): Promise<void> {
    try {
      do {
        rerun = false;
        refreshRequested = false;
        const request = latest!;
        const { keys, fetchers } = request;
        lastSignature = signature(keys);
        const jobs: Promise<void>[] = [];

        let jiraFailed = false;
        const completeJira = (failed: boolean, update?: (current: GateData) => GateData) => {
          jiraFailed ||= failed;
          commit("Jira", jiraFailed, update);
        };
        const jiraTasks = statusBatches(keys.jira).map((batch) => async () => {
          try {
            const { statuses } = await fetchers.jiraStatuses({ keys: [...batch] });
            completeJira(false, (current) => mergeStatuses(current, "jira", batch, statuses, latest!.keys));
          } catch {
            completeJira(true);
          }
        });
        if (jiraTasks.length === 0) jiraTasks.push(async () => completeJira(false));
        jobs.push(runLimited(jiraTasks, TRACKER_CONCURRENCY));

        jobs.push(
          (async () => {
            try {
              const result = await fetchers.reviewGates({});
              commit("GitHub", false, (current) => ({
                ...current,
                reviewRequested: result.reviewRequested,
                changesRequested: result.changesRequested,
              }));
            } catch {
              commit("GitHub", true);
            }
          })(),
        );

        let linearFailed = false;
        const completeLinear = (failed: boolean, update?: (current: GateData) => GateData) => {
          linearFailed ||= failed;
          commit("Linear", linearFailed, update);
        };
        const linearTasks: (() => Promise<void>)[] = [];
        for (const batch of statusBatches(keys.linear)) {
          linearTasks.push(async () => {
            try {
              const { statuses } = await fetchers.linearStatuses({ keys: [...batch] });
              completeLinear(false, (current) => mergeStatuses(current, "linear", batch, statuses, latest!.keys));
            } catch {
              completeLinear(true);
            }
          });
        }
        for (const key of keys.chains) {
          linearTasks.push(async () => {
            try {
              const chain = await fetchers.linearChain({ key });
              completeLinear(false, (current) => mergeChain(current, key, chain, latest!.keys));
            } catch {
              completeLinear(true);
            }
          });
        }
        if (linearTasks.length === 0) linearTasks.push(async () => completeLinear(false));
        // Statuses and chain reads share one pool so a large board cannot fan out unbounded RPCs.
        jobs.push(runLimited(linearTasks, TRACKER_CONCURRENCY));

        await Promise.all(jobs);
        data = { ...prune(data, latest!.keys), fetchedAt: Date.now() };
        emit();
      } while (rerun);
    } finally {
      inFlight = null;
    }
  }

  return {
    getData: () => data,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    invalidate() {
      refreshRequested = true;
      data = { ...data, fetchedAt: 0 };
      emit();
    },
    update(inputKeys, fetchers) {
      const keys = normalizeKeys(inputKeys);
      latest = { keys, fetchers };
      const pruned = prune(data, keys);
      if (pruned !== data) {
        data = pruned;
        emit();
      }
      const changed = signature(keys) !== lastSignature;
      if (inFlight) {
        if (changed || refreshRequested) rerun = true;
        return inFlight;
      }
      if (!refreshRequested && !changed && Date.now() - data.fetchedAt <= ttl) return null;
      inFlight = run();
      return inFlight;
    },
  };
}
