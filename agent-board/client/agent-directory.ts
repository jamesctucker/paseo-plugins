import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useHosts, usePaseo } from "@getpaseo/plugin/client";
import { AGENT_PAGE_LIMIT, createSnapshotLander, type AgentPage, type AgentPageRequest } from "./agent-pages";

/**
 * Live agent directory for the rail, card chips, and the sidebar counts. One
 * subscription per host shared by every consumer: the sidebar item is
 * always mounted, so the directory stays warm and the board paints live data
 * on the first frame. When the last consumer unmounts, the subscription
 * lingers 30 seconds before releasing, so reopening the board is instant.
 */

/** Structural slice of the protocol's AgentPermissionRequest; no import. */
export interface PermissionRequestLite {
  id: string;
  kind: string;
  input?: unknown;
  name?: string;
  title?: string;
}

export interface AgentEntry {
  id: string;
  status: "initializing" | "idle" | "running" | "error" | "closed";
  title: string | null;
  requiresAttention: boolean;
  attentionReason: "finished" | "error" | "permission" | null;
  lastError: string | null;
  pendingPermissions: PermissionRequestLite[];
  updatedAt: string;
  // Carried for linking agents the board didn't start: a run needs the
  // workspace, and subagents are filtered out of link offers.
  workspaceId: string | null;
  createdAt: string;
  parentAgentId: string | null;
  parentServerId?: string | null;
  activeTurnId?: string | null;
}

interface DirectoryAgent {
  id: string;
  status: AgentEntry["status"];
  title?: string | null;
  requiresAttention?: boolean;
  attentionReason?: AgentEntry["attentionReason"];
  lastError?: string | null;
  pendingPermissions?: PermissionRequestLite[];
  updatedAt: string;
  archivedAt?: string | null;
  workspaceId?: string | null;
  createdAt?: string;
  activeTurn?: { turnId: string } | null;
  labels?: Record<string, string>;
}

export interface DirectoryState {
  agents: Map<string, AgentEntry>;
  offline: boolean;
}

const EMPTY: DirectoryState = { agents: new Map(), offline: false };

// The protocol omits the parent server label for local delegation.
function parentAddress(labels: DirectoryAgent["labels"]) {
  return {
    parentAgentId: labels?.["paseo.parent-agent-id"]?.trim() || null,
    parentServerId: labels?.["paseo.parent-server-id"]?.trim() || null,
  };
}

function toEntry(agent: DirectoryAgent): AgentEntry {
  return {
    id: agent.id,
    status: agent.status,
    title: agent.title ?? null,
    requiresAttention: agent.requiresAttention ?? false,
    attentionReason: agent.attentionReason ?? null,
    lastError: agent.lastError ?? null,
    pendingPermissions: agent.pendingPermissions ?? [],
    updatedAt: agent.updatedAt,
    workspaceId: agent.workspaceId ?? null,
    createdAt: agent.createdAt ?? agent.updatedAt,
    activeTurnId: agent.activeTurn?.turnId ?? null,
    ...parentAddress(agent.labels),
  };
}

interface DirectoryHost {
  agents: {
    list(input: AgentPageRequest | { subscribe: {}; page: { limit: number } }): Promise<{
      entries: AgentPage<DirectoryAgent>["entries"];
      subscription?: {
        release(): void;
        subscribe(observer: {
          snapshot(page: AgentPage<DirectoryAgent>): void;
          update(message: unknown): void;
          error(): void;
        }): void;
      };
    }>;
  };
}

function applyUpdate(agents: Map<string, AgentEntry>, message: any) {
  if (message.type !== "agent_update") return agents;
  const update = message.payload;
  const next = new Map(agents);
  if (update.kind === "upsert") {
    const agent = update.agent;
    if (agent.archivedAt) next.delete(agent.id);
    else next.set(agent.id, toEntry(agent));
  } else if (update.agentId) next.delete(update.agentId);
  return next;
}

function open(paseo: DirectoryHost, publish: (state: DirectoryState) => void, failed: () => void) {
  let stopped = false;
  let release: (() => void) | undefined;
  let state: DirectoryState | undefined;
  function land(next: DirectoryState) {
    if (stopped) return;
    state = next;
    publish(state);
  }
  function stop() {
    stopped = true;
    release?.();
  }
  function offline() {
    if (stopped) return;
    stop();
    failed();
  }
  const lander = createSnapshotLander<DirectoryAgent>({
    replace(entries) {
      const agents = new Map<string, AgentEntry>();
      for (const { agent } of entries) {
        if (!agent.archivedAt) agents.set(agent.id, toEntry(agent));
      }
      land({ agents, offline: false });
    },
    update(message) {
      if (state && !stopped) land({ ...state, agents: applyUpdate(state.agents, message) });
    },
  });
  paseo.agents.list({ subscribe: {}, page: { limit: AGENT_PAGE_LIMIT } })
    .then(({ subscription }) => {
      if (!subscription) return offline();
      if (stopped) return subscription.release();
      release = () => void subscription.release();
      subscription.subscribe({
        snapshot(page) {
          if (!stopped) lander.snapshot(page, input => stopped ? Promise.resolve({ entries: [] }) : paseo.agents.list(input));
        },
        update: lander.update,
        error: offline,
      });
    }).catch(offline);
  return stop;
}

function createDirectory(paseo: DirectoryHost) {
  let state = EMPTY;
  let online = true;
  let release: (() => void) | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let linger: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  function publish(next: DirectoryState) {
    state = next;
    for (const listener of listeners) listener();
  }
  function failed() {
    release = undefined;
    publish({ ...state, offline: true });
    if (listeners.size) retry = setTimeout(connect, 5_000);
  }
  function connect() {
    clearTimeout(retry);
    if (online && listeners.size) release ??= open(paseo, publish, failed);
  }
  // The transport can drop the subscription snapshot without notifying its error observer.
  function setOnline(connected: boolean) {
    if (online === connected) return;
    online = connected;
    if (online) return connect();
    clearTimeout(retry);
    release?.();
    release = undefined;
    publish({ ...state, offline: true });
  }
  function subscribe(listener: () => void) {
    clearTimeout(linger);
    listeners.add(listener);
    if (listeners.size === 1) connect();
    return () => {
      listeners.delete(listener);
      if (listeners.size) return;
      clearTimeout(retry);
      linger = setTimeout(() => {
        release?.();
        release = undefined;
        state = EMPTY;
      }, 30_000);
    };
  }
  return { subscribe, setOnline, snapshot: () => state };
}

const directories = new WeakMap<DirectoryHost, ReturnType<typeof createDirectory>>();

export function directoryFor(paseo: DirectoryHost) {
  let directory = directories.get(paseo);
  if (!directory) {
    directory = createDirectory(paseo);
    directories.set(paseo, directory);
  }
  return directory;
}

export function useAgentDirectory(hostId?: string): DirectoryState {
  const directory = directoryFor(usePaseo());
  const online = useHosts().some(host => host.serverId === hostId && host.status === "online");
  useLayoutEffect(() => {
    if (hostId) directory.setOnline(online);
  }, [directory, hostId, online]);
  const state = useSyncExternalStore(directory.subscribe, directory.snapshot);
  return hostId && !online ? { ...state, offline: true } : state;
}

/**
 * Workspace id → title, for matching agents whose workspace (not the agent)
 * names a card. Refetches whenever an agent shows up in a workspace this map
 * hasn't seen, which covers new workspaces without a second live feed.
 */
export function useWorkspaceTitles(
  agents: ReadonlyMap<string, AgentEntry>,
  /** Workspaces to resolve beyond the live agents', e.g. an archived run's. */
  extraIds: readonly string[] = [],
): ReadonlyMap<string, string> {
  const paseo = usePaseo();
  const [titles, setTitles] = useState<ReadonlyMap<string, string>>(new Map());
  const wanted = [...[...agents.values()].map((agent) => agent.workspaceId), ...extraIds].filter(
    (id): id is string => Boolean(id),
  );
  const unseen = wanted.some((id) => !titles.has(id));
  useEffect(() => {
    if (!unseen) return;
    let cancelled = false;
    paseo.workspaces
      .list()
      .then(({ entries }) => {
        if (cancelled) return;
        const next = new Map<string, string>();
        for (const workspace of entries) next.set(workspace.id, workspace.title ?? workspace.name);
        // A workspace that's gone would refetch forever; pin it to "".
        for (const id of wanted) if (!next.has(id)) next.set(id, "");
        setTitles(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // wanted is read at resolve time; unseen is the trigger
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paseo, unseen]);
  return titles;
}

/** Re-render on an interval so elapsed labels tick without manual refresh. */
export function useTicker(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
