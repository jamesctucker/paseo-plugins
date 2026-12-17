import { useSyncExternalStore } from "react";
import type { RpcOutput } from "@getpaseo/plugin";
import { reviewOutcomeRpc } from "../shared/contracts";
import type { AgentEntry } from "./agent-directory";

const TTL_MS = 60_000;

export type ReviewOutcome = RpcOutput<typeof reviewOutcomeRpc>;
export type ReviewOutcomeStatus = "loading" | "ready" | "error";
export type ReviewOutcomeFetch = (input: { agentId: string }) => Promise<ReviewOutcome>;

export interface ReviewOutcomeEntry {
  key: string;
  status: ReviewOutcomeStatus;
  outcome?: ReviewOutcome;
  fetchedAt: number;
}

export interface ReviewOutcomeSnapshot {
  status: ReviewOutcomeStatus;
  outcome: ReviewOutcome | undefined;
}

export interface ReviewOutcomeSchedulerOptions {
  now?: () => number;
  ttlMs?: number;
  store?: Map<string, ReviewOutcomeEntry>;
}

export interface ReviewOutcomeScheduler {
  provide(fetchOutcome: ReviewOutcomeFetch): void;
  sync(agents: readonly AgentEntry[], selectedAgentId: string | null): void;
  retry(agent: AgentEntry): void;
  getSnapshot(agent: AgentEntry | null): ReviewOutcomeSnapshot;
  subscribe(listener: () => void): () => void;
}

interface InFlight {
  agentId: string;
  key: string;
  generation: number;
}

const LOADING: ReviewOutcomeSnapshot = { status: "loading", outcome: undefined };
const ERROR: ReviewOutcomeSnapshot = { status: "error", outcome: undefined };

export function createReviewOutcomeScheduler(options: ReviewOutcomeSchedulerOptions = {}): ReviewOutcomeScheduler {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? TTL_MS;
  const store = options.store ?? new Map<string, ReviewOutcomeEntry>();
  const listeners = new Set<() => void>();
  const snapshots = new Map<string, { entry: ReviewOutcomeEntry; value: ReviewOutcomeSnapshot }>();
  const forcedRetries = new Map<string, string>();
  let desired: AgentEntry[] = [];
  let selectedAgentId: string | null = null;
  let fetchOutcome: ReviewOutcomeFetch | null = null;
  let generation = 0;
  let inFlight: InFlight | null = null;

  function emit() {
    for (const listener of listeners) listener();
  }

  function orderedAgents(): AgentEntry[] {
    const selected = desired.find((agent) => agent.id === selectedAgentId);
    return selected ? [selected, ...desired.filter((agent) => agent.id !== selected.id)] : desired;
  }

  function isCurrent(request: InFlight): boolean {
    if (request.generation !== generation) return false;
    const current = desired.find((agent) => agent.id === request.agentId);
    return !current || current.updatedAt === request.key;
  }

  function nextAgent(): AgentEntry | null {
    for (const agent of orderedAgents()) {
      const entry = store.get(agent.id);
      const forced = forcedRetries.get(agent.id) === agent.updatedAt;
      if (entry?.key === agent.updatedAt && !forced) {
        if (entry.status === "loading" || now() - entry.fetchedAt < ttlMs) continue;
      }
      return agent;
    }
    return null;
  }

  async function execute(request: InFlight, fetcher: ReviewOutcomeFetch): Promise<void> {
    try {
      let status: "ready" | "error" = "ready";
      let outcome: ReviewOutcome | undefined;
      try {
        outcome = await fetcher({ agentId: request.agentId });
      } catch {
        status = "error";
      }

      if (isCurrent(request)) {
        const previous = store.get(request.agentId);
        store.set(request.agentId, {
          key: request.key,
          status,
          outcome: status === "ready" ? outcome : previous?.key === request.key ? previous.outcome : undefined,
          fetchedAt: now(),
        });
        emit();
      }
    } finally {
      if (inFlight === request) inFlight = null;
      pump();
    }
  }

  function pump() {
    if (inFlight || !fetchOutcome) return;
    const agent = nextAgent();
    if (!agent) return;

    const request: InFlight = { agentId: agent.id, key: agent.updatedAt, generation };
    const fetcher = fetchOutcome;
    const previous = store.get(agent.id);
    inFlight = request;
    forcedRetries.delete(agent.id);
    store.set(agent.id, {
      key: agent.updatedAt,
      status: "loading",
      outcome: previous?.key === agent.updatedAt ? previous.outcome : undefined,
      fetchedAt: previous?.key === agent.updatedAt ? previous.fetchedAt : 0,
    });
    emit();

    // A subscriber can change the host or agent version synchronously.
    if (!isCurrent(request) || fetchOutcome !== fetcher) {
      if (inFlight === request) inFlight = null;
      pump();
      return;
    }
    // RPC failures become error entries; this also contains listener failures.
    void execute(request, fetcher).catch(() => {});
  }

  function invalidateChangedKeys() {
    let changed = false;
    for (const agent of desired) {
      const entry = store.get(agent.id);
      if (entry && entry.key !== agent.updatedAt) {
        store.delete(agent.id);
        changed = true;
      }
      if (forcedRetries.has(agent.id) && forcedRetries.get(agent.id) !== agent.updatedAt) {
        forcedRetries.delete(agent.id);
      }
    }
    if (changed) emit();
  }

  return {
    provide(nextFetcher) {
      if (fetchOutcome === nextFetcher) return;
      const replacingProvider = fetchOutcome !== null;
      fetchOutcome = nextFetcher;
      generation += 1;
      if (replacingProvider) {
        desired = [];
        selectedAgentId = null;
        forcedRetries.clear();
      }
      snapshots.clear();
      const hadEntries = store.size > 0;
      store.clear();
      if (hadEntries) emit();
      if (!replacingProvider) pump();
    },

    sync(agents, nextSelectedAgentId) {
      const byId = new Map<string, AgentEntry>();
      for (const agent of agents) byId.set(agent.id, agent);
      desired = [...byId.values()];
      selectedAgentId = nextSelectedAgentId;
      invalidateChangedKeys();
      pump();
    },

    retry(agent) {
      desired = [agent, ...desired.filter((candidate) => candidate.id !== agent.id)];
      invalidateChangedKeys();
      // The current request already represents this key; a changed key is
      // picked up as soon as that request settles.
      if (inFlight?.agentId === agent.id) return;
      forcedRetries.set(agent.id, agent.updatedAt);
      pump();
    },

    getSnapshot(agent) {
      if (!agent) return LOADING;
      const entry = store.get(agent.id);
      if (!entry || entry.key !== agent.updatedAt) return LOADING;
      if (entry.status === "loading" && !entry.outcome) return LOADING;
      if (entry.status === "error" && !entry.outcome) return ERROR;

      const cached = snapshots.get(agent.id);
      if (cached?.entry === entry) return cached.value;
      const value = { status: entry.status, outcome: entry.outcome };
      snapshots.set(agent.id, { entry, value });
      return value;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const store = new Map<string, ReviewOutcomeEntry>();
const scheduler = createReviewOutcomeScheduler({ store });

export function provideOutcomeFetch(fetchOutcome: ReviewOutcomeFetch): void {
  scheduler.provide(fetchOutcome);
}

export function syncReviewOutcomes(agents: readonly AgentEntry[], selectedAgentId: string | null): void {
  scheduler.sync(agents, selectedAgentId);
}

export function retryReviewOutcome(agent: AgentEntry): void {
  scheduler.retry(agent);
}

export function useReviewOutcome(agent: AgentEntry | null): ReviewOutcomeSnapshot {
  return useSyncExternalStore(scheduler.subscribe, () => scheduler.getSnapshot(agent));
}
