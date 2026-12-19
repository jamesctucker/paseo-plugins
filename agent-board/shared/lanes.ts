/**
 * Lane bucketing for board-linked agents, shared by the rail, the sidebar
 * counts, and tests. Three disjoint buckets, matched in order: a pending
 * request outranks running, and both outrank a bare attention flag.
 */

export type Lane = "needsYou" | "running" | "review";

export interface LaneAgent {
  id: string;
  status: string;
  requiresAttention: boolean;
  attentionReason: string | null;
  updatedAt: string;
  parentServerId?: string | null;
  parentAgentId?: string | null;
  workspaceId?: string | null;
  pendingPermissions?: readonly { id: string; kind: string }[];
}

export function laneOf(agent: LaneAgent): Lane | null {
  if (agent.status !== "closed" && (agent.pendingPermissions?.length || agent.attentionReason === "permission")) return "needsYou";
  if (agent.status === "running" || agent.status === "initializing") return "running";
  if (agent.requiresAttention) return "review";
  return null;
}

interface LinkedCard {
  archivedAt?: string | null;
  runs: readonly { agentId: string; workspaceId?: string; acceptedAt?: string | null }[];
}

export function* linkedRuns<C extends LinkedCard>(cards: readonly C[]) {
  const seen = new Set<string>();
  for (const card of cards) {
    if (card.archivedAt) continue;
    for (const [index, { agentId }] of card.runs.entries()) {
      if (seen.has(agentId)) continue;
      seen.add(agentId);
      yield { card, index, agentId };
    }
  }
}

export function linkedAgentIds(cards: readonly LinkedCard[]): Set<string> {
  return new Set(Array.from(linkedRuns(cards), ({ agentId }) => agentId));
}

export function isAccepted(run: { acceptedAt?: string | null }): boolean {
  return Boolean(run.acceptedAt);
}

export function visibleLane(agent: LaneAgent, dismissed: Record<string, string>, accepted = false): Lane | null {
  const lane = laneOf(agent);
  return lane === "review" && (accepted || isDismissed(agent, dismissed)) ? null : lane;
}

/** One chip per card. Prefer a blocked run, then live work, then the newest review. */
export function focusRun<R extends { agentId: string; acceptedAt?: string | null }, A extends LaneAgent>(
  runs: readonly R[],
  agents: ReadonlyMap<string, A>,
  dismissed: Record<string, string>,
) {
  let best: { run: R; agent: A; lane: Lane } | null = null;
  for (let index = runs.length - 1; index >= 0; index--) {
    const run = runs[index];
    const agent = agents.get(run.agentId);
    if (!agent) continue;
    const lane = visibleLane(agent, dismissed, isAccepted(run));
    if (!lane) continue;
    if (lane === "needsYou") return { run, agent, lane };
    if (!best || (lane === "running" && best.lane === "review")) best = { run, agent, lane };
  }
  return best;
}

export function matchesWorker(agent: LaneAgent, run: { agentId: string }, hostId?: string) {
  if (!agent.workspaceId || agent.parentAgentId !== run.agentId) return false;
  return !agent.parentServerId || agent.parentServerId === hostId;
}

export function pendingWorker(
  agent: LaneAgent, run: LinkedCard["runs"][number], agents: ReadonlyMap<string, LaneAgent>, hostId?: string,
) {
  if (!matchesWorker(agent, run, hostId) || laneOf(agent) !== "needsYou") return false;
  return Boolean(run.workspaceId) && agents.get(run.agentId)?.workspaceId === run.workspaceId;
}

/** Workers contribute only requests. An explicit run link always owns the agent. */
export function* laneRows<C extends LinkedCard, A extends LaneAgent>(
  cards: readonly C[],
  agents: ReadonlyMap<string, A>,
  dismissed: Record<string, string>,
  hostId?: string,
) {
  const links = new Map(Array.from(linkedRuns(cards), link => [link.agentId, link]));
  for (const { card, index, agentId } of links.values()) {
    const agent = agents.get(agentId);
    if (!agent) continue;
    const run = card.runs[index];
    const lane = visibleLane(agent, dismissed, isAccepted(run));
    if (lane) yield { card, index, agent, lane };
  }
  for (const agent of agents.values()) {
    if (!agent.parentAgentId || links.has(agent.id)) continue;
    const link = links.get(agent.parentAgentId);
    if (!link || !pendingWorker(agent, link.card.runs[link.index], agents, hostId)) continue;
    yield { card: link.card, index: link.index, agent, lane: "needsYou" as const };
  }
}

export function laneCounts(
  cards: readonly LinkedCard[],
  agents: ReadonlyMap<string, LaneAgent>,
  dismissed: Record<string, string> = {},
  hostId?: string,
): Record<Lane, number> {
  const counts: Record<Lane, number> = { needsYou: 0, running: 0, review: 0 };
  for (const { lane } of laneRows(cards, agents, dismissed, hostId)) counts[lane] += 1;
  return counts;
}

/**
 * A dismissed attention stays hidden until the agent's updatedAt moves past
 * the stamp recorded at dismissal — any later activity makes it reappear.
 */
export function isDismissed(agent: LaneAgent, dismissed: Readonly<Record<string, string>>): boolean {
  const stamp = dismissed[agent.id];
  return stamp !== undefined && stamp === agent.updatedAt;
}
