import { z } from "zod";
import type { BoardCard } from "../shared/settings";
import { laneOf, matchesWorker } from "../shared/lanes";
import type { AgentEntry, PermissionRequestLite } from "./agent-directory";

const questionInput = z.object({
  questions: z.array(z.object({
    question: z.string().trim().min(1),
    header: z.string(),
    options: z.array(z.object({ label: z.string() })),
  })).min(1),
});

/** A provider title is not a prompt. Use the full structured input in the live snapshot. */
function prompts(request: PermissionRequestLite) {
  if (request.kind !== "question" || !request.id) return [];
  return questionInput.safeParse(request.input).data?.questions ?? [];
}

export function requestPreview(requests: PermissionRequestLite[]): string[] {
  const question = requests.find(request => request.kind === "question");
  const other = requests.find(request => request.kind !== "question");
  const prompt = question && prompts(question)[0]?.question;
  const context = other?.title || other?.name;
  const lines = [];
  if (prompt) lines.push(other ? `Question · ${prompt}` : prompt);
  if (context && other) {
    const label = reason(other) === "permission" ? "Permission" : "Request";
    lines.push(question ? `${label} · ${context}` : context);
  }
  return lines;
}

function reason(request: PermissionRequestLite) {
  if (request.kind === "question") return prompts(request).length > 1 ? "question set" : "question";
  if (["tool", "mode", "plan"].includes(request.kind)) return "permission";
  return "request";
}

function quantity(n: number, name: string) {
  return `${n} ${name}${n === 1 ? "" : "s"}`;
}

export function needsBreakdown(agents: number, gates: number) {
  return `${quantity(agents, "agent")} + ${quantity(gates, "gate")}`;
}

export function requestSummary(groups: PermissionRequestLite[][]) {
  const counts = new Map<string, number>();
  for (const requests of groups) {
    const reasons = new Map(requests.map(request => [request.id, reason(request)]));
    if (!reasons.size) reasons.set("", "permission");
    for (const label of reasons.values()) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return Array.from(counts, ([name, n]) => quantity(n, name)).join(" · ");
}

export interface RequestRow {
  card: BoardCard;
  agent: AgentEntry;
  runNumber: number;
}

export function runLabel({ card, runNumber, agent }: RequestRow) {
  const run = `Run ${runNumber}`;
  if (agent.id === card.runs[runNumber - 1].agentId) return run;
  return `${run} · Worker · ${agent.title || agent.id}`;
}

/** Pin the selection to this request set, including revisions under an unchanged ID. */
export function requestKey(hostId: string, { card, agent, runNumber }: RequestRow) {
  return JSON.stringify([
    hostId, card.id, runNumber, card.runs[runNumber - 1], agent.id, agent.parentAgentId, agent.parentServerId, agent.activeTurnId,
    agent.workspaceId, agent.status, agent.pendingPermissions,
  ]);
}

function verifiedLink(hostId: string, { card, agent, runNumber }: RequestRow) {
  const run = card.runs[runNumber - 1];
  if (!agent.id || !run?.workspaceId || card.archivedAt) return false;
  if (run.agentId === agent.id) return run.workspaceId === agent.workspaceId;
  return matchesWorker(agent, run, hostId);
}

export function requestRoute(hostId: string, row: RequestRow, supportsChat: boolean, offline: boolean) {
  if (offline || !hostId || !verifiedLink(hostId, row) || laneOf(row.agent) !== "needsYou") return null;
  return supportsChat && questionsOnly(row.agent) ? "chat" : "agent";
}

function questionsOnly(agent: AgentEntry) {
  return agent.status !== "error" && agent.pendingPermissions.length > 0 &&
    agent.pendingPermissions.every(request => prompts(request).length > 0);
}
