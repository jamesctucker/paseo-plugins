import type { RpcOutput } from "@getpaseo/plugin";
import type { reviewOutcomeRpc } from "./contracts";
import { localDay } from "./day";
import { cardKey } from "./groups";
import type { BoardCard } from "./settings";
import { weekStart } from "./week";

export type ReviewOutcome = RpcOutput<typeof reviewOutcomeRpc>;

export interface RetroAgent {
  attentionReason: "finished" | "error" | "permission" | null;
}

export interface WeekRetro {
  finished: Array<{
    card: BoardCard;
    summaries: Array<{ agentId: string; summary: string; tests: string | null }>;
  }>;
  accepted: Array<{ card: BoardCard; agentId: string; runNumber: number; summary: string }>;
  openDecisions: Array<{ card: BoardCard; text: string }>;
  openCards: Array<{ card: BoardCard; day: string | null }>;
}

/** Local calendar boundaries keep the retrospective aligned with the board's week. */
function inWeek(value: string, start: string, now: Date): boolean {
  const date = new Date(value);
  return date.getTime() <= now.getTime() && weekStart(localDay(date)) === start;
}

function isFinished(agent: RetroAgent | undefined): boolean {
  return agent?.attentionReason === "finished" || agent?.attentionReason === "error";
}

/** Every outcome the screen can render, including runs no longer in the live directory. */
export function retroOutcomeAgentIds(
  cards: readonly BoardCard[],
  agents: ReadonlyMap<string, RetroAgent>,
  now: Date,
  start = weekStart(localDay(now)),
): string[] {
  const ids = new Set<string>();
  for (const card of cards) {
    const finishedCard = card.archivedAt !== null && inWeek(card.archivedAt, start, now);
    for (const run of card.runs) {
      const accepted = run.acceptedAt ? inWeek(run.acceptedAt, start, now) : false;
      if (finishedCard || accepted || (!run.acceptedAt && inWeek(run.startedAt, start, now) && isFinished(agents.get(run.agentId)))) ids.add(run.agentId);
    }
  }
  return [...ids];
}

export function buildRetro(
  cards: readonly BoardCard[],
  agents: ReadonlyMap<string, RetroAgent>,
  outcomes: ReadonlyMap<string, ReviewOutcome>,
  now: Date,
  start = weekStart(localDay(now)),
): WeekRetro {
  const finished: WeekRetro["finished"] = [];
  const accepted: WeekRetro["accepted"] = [];
  const openDecisions: WeekRetro["openDecisions"] = [];
  const openCards: WeekRetro["openCards"] = [];

  for (const card of cards) {
    if (card.archivedAt !== null && inWeek(card.archivedAt, start, now)) {
      finished.push({
        card,
        summaries: card.runs.map((run) => {
          const outcome = outcomes.get(run.agentId);
          return { agentId: run.agentId, summary: outcome?.summary ?? "", tests: outcome?.tests ?? null };
        }),
      });
    } else if (card.archivedAt === null && weekStart(card.day ?? localDay(now)) === start) {
      openCards.push({ card, day: card.day });
    }

    for (const [index, run] of card.runs.entries()) {
      if (run.acceptedAt && inWeek(run.acceptedAt, start, now)) {
        accepted.push({
          card,
          agentId: run.agentId,
          runNumber: index + 1,
          summary: outcomes.get(run.agentId)?.summary ?? "",
        });
        continue;
      }

      const agent = agents.get(run.agentId);
      if (run.acceptedAt || !inWeek(run.startedAt, start, now) || !isFinished(agent)) continue;
      for (const decision of outcomes.get(run.agentId)?.decisions ?? []) {
        openDecisions.push({ card, text: decision.text });
      }
    }
  }

  return { finished, accepted, openDecisions, openCards };
}

export function markdownRetro(retro: WeekRetro, start: string): string {
  const lines = [`# Week of ${start}`];
  const section = (title: string, entries: string[]) => {
    lines.push("", `## ${title}`, ...(entries.length > 0 ? entries : ["- None"]));
  };

  const finished: string[] = [];
  for (const item of retro.finished) {
    const prefix = `- ${item.card.title} (${cardKey(item.card) ?? "Prompt card"}) — `;
    if (item.summaries.length === 0) finished.push(prefix);
    for (const summary of item.summaries) {
      finished.push(`${prefix}${summary.summary}`);
      if (summary.tests) finished.push(`  Tests: ${summary.tests}`);
    }
  }
  section(`Finished (${retro.finished.length})`, finished);
  section(
    `Accepted runs (${retro.accepted.length})`,
    retro.accepted.map((item) => `- ${item.card.title} (Run ${item.runNumber}) — ${item.summary}`),
  );
  section(
    `Open decisions (${retro.openDecisions.length})`,
    retro.openDecisions.map((item) => `- ${item.text} (${item.card.title})`),
  );
  section(
    `Still on the board (${retro.openCards.length})`,
    retro.openCards.map((item) => `- ${item.card.title} (${item.day ?? "Backlog"})`),
  );
  return lines.join("\n");
}
