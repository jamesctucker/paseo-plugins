import type { RpcOutput } from "@getpaseo/plugin";
import { reviewOutcomeRpc } from "../shared/contracts";
import { dependents, handoffReady } from "../shared/depends";
import type { BoardCard, CardRun } from "../shared/settings";
import { isAccepted, pendingWorker, visibleLane } from "../shared/lanes";
import { recordAccept } from "../shared/undo";
import type { AgentEntry, DirectoryState } from "./agent-directory";
import { partitionRailRows } from "./rail";

export interface ReviewQueueRow {
  agent: AgentEntry;
  card: BoardCard;
  runNumber: number;
  run: CardRun;
}

export type ReviewOutcome = RpcOutput<typeof reviewOutcomeRpc>;

export interface SignalChip {
  text: string;
  tone: "danger" | "warning" | "success" | "neutral";
}

export function reviewQueue(
  cards: BoardCard[],
  agents: Map<string, AgentEntry>,
  dismissed: Record<string, string>,
): ReviewQueueRow[] {
  return partitionRailRows(cards, agents, dismissed).review
    .map(({ agent, card, runNumber }) => ({
      agent,
      card,
      runNumber,
      run: card.runs[runNumber - 1],
    }))
    .sort((a, b) => a.agent.updatedAt.localeCompare(b.agent.updatedAt));
}

export function acceptanceBlock(card: BoardCard, agents: Map<string, AgentEntry>, hostId: string) {
  for (const agent of agents.values()) {
    if (!agent.parentAgentId) continue;
    if (card.runs.some(run => pendingWorker(agent, run, agents, hostId))) {
      return "Resolve the worker request in Needs you before accepting this run.";
    }
  }
  return null;
}

/** Recheck the live directory on every settings conflict retry. */
export function acceptReview(
  cards: BoardCard[], row: ReviewQueueRow, { agents, offline }: DirectoryState,
  hostId: string, dismissed: Record<string, string>, stamp: string,
) {
  const card = cards.find(candidate => candidate.id === row.card.id);
  const target = agents.get(row.agent.id);
  if (offline || !card || !target || visibleLane(target, dismissed) !== "review") {
    throw new Error("Refresh Review before accepting this run.");
  }
  const block = acceptanceBlock(card, agents, hostId);
  if (block) throw new Error(block);
  return recordAccept(cards, { cardId: card.id, agentId: target.id }, stamp, agentId => {
    const run = card.runs.find(candidate => candidate.agentId === agentId);
    const agent = agents.get(agentId);
    if (!run || !agent) return false;
    return visibleLane(agent, dismissed, isAccepted(run)) !== null;
  });
}

export function nextSelection(
  previousRows: readonly ReviewQueueRow[],
  actedAgentId: string,
  currentRows: readonly ReviewQueueRow[],
): ReviewQueueRow | null {
  const actedRow = currentRows.find((row) => row.agent.id === actedAgentId);
  if (actedRow) return actedRow;

  const actedIndex = previousRows.findIndex((row) => row.agent.id === actedAgentId);
  if (actedIndex === -1) return null;

  const neighbor = previousRows[actedIndex + 1] ?? previousRows[actedIndex - 1];
  if (!neighbor) return null;
  return currentRows.find((row) => row.agent.id === neighbor.agent.id) ?? null;
}

export function progressLabel(index: number, total: number): string {
  return `${index + 1} of ${total}`;
}

export function handoffOffer(
  card: BoardCard,
  cards: readonly BoardCard[],
): { dependents: BoardCard[]; elided: boolean } | null {
  const eligible = dependents(card.id, cards).filter((dependent) => handoffReady(dependent, cards));
  if (eligible.length === 0) return null;
  return { dependents: eligible.slice(0, 3), elided: eligible.length > 3 };
}

export function signalChips(outcome: ReviewOutcome): SignalChip[] {
  const chips: SignalChip[] = [];
  if (outcome.decisions.length > 0) {
    const count = outcome.decisions.length;
    chips.push({ text: `${count} ${count === 1 ? "decision" : "decisions"}`, tone: "warning" });
  }
  if (outcome.ci?.state === "failing") chips.push({ text: "CI failing", tone: "danger" });
  else if (outcome.ci?.state === "pending") chips.push({ text: "CI pending", tone: "warning" });
  if (testsTone(outcome.tests) === "danger") chips.push({ text: "Tests failed", tone: "danger" });
  if (outcome.files && outcome.files.files.length > 0) {
    const additions = outcome.files.files.reduce((total, file) => total + file.additions, 0);
    const deletions = outcome.files.files.reduce((total, file) => total + file.deletions, 0);
    chips.push({ text: `+${additions} −${deletions}`, tone: "neutral" });
  }
  return chips.slice(0, 3);
}

export function testsTone(tests: string | null): "danger" | "success" | "neutral" {
  if (tests && /\bfailed\b/i.test(tests)) return "danger";
  if (tests && /\bpassed\b/i.test(tests)) return "success";
  return "neutral";
}

export function continuePrefill(decision: string): string {
  const flattened = decision.trim().replace(/\s+/g, " ").slice(0, 140);
  return `Re: “${flattened}” `;
}
