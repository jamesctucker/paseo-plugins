/**
 * Lane bucketing for board-linked agents, shared by the rail, the sidebar
 * counts, and tests. Three disjoint buckets, matched in order: a permission
 * wait outranks running, and both outrank a bare attention flag.
 */

export type Lane = "needsYou" | "running" | "review";

export interface LaneAgent {
  id: string;
  status: string;
  requiresAttention: boolean;
  attentionReason: string | null;
  updatedAt: string;
}

export function laneOf(agent: LaneAgent): Lane | null {
  if (agent.attentionReason === "permission") return "needsYou";
  if (agent.status === "running" || agent.status === "initializing") return "running";
  if (agent.requiresAttention) return "review";
  return null;
}

interface LinkedCard {
  archivedAt?: string | null;
  runs: readonly { agentId: string; acceptedAt?: string | null }[];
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

export function laneCounts(
  cards: readonly LinkedCard[],
  agents: ReadonlyMap<string, LaneAgent>,
  dismissed: Record<string, string> = {},
): Record<Lane, number> {
  const counts: Record<Lane, number> = { needsYou: 0, running: 0, review: 0 };
  for (const { card, index, agentId } of linkedRuns(cards)) {
    const agent = agents.get(agentId);
    if (!agent) continue;
    const lane = visibleLane(agent, dismissed, isAccepted(card.runs[index]));
    if (lane) counts[lane] += 1;
  }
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
