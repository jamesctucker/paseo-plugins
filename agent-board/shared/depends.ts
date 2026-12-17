import type { BoardCard } from "./settings";

/** Board-local dependency lookups; archiving a blocker marks its work done. */

export function blockers(card: BoardCard, cards: readonly BoardCard[]): BoardCard[] {
  const resolved: BoardCard[] = [];
  for (const id of card.dependsOn ?? []) {
    const blocker = cards.find((candidate) => candidate.id === id);
    if (blocker) resolved.push(blocker);
  }
  return resolved;
}

export function dependents(cardId: string, cards: readonly BoardCard[]): BoardCard[] {
  return cards.filter((card) => !card.archivedAt && (card.dependsOn ?? []).includes(cardId));
}

export function blockedByLive(card: BoardCard, cards: readonly BoardCard[]): BoardCard[] {
  return blockers(card, cards).filter((blocker) => !blocker.archivedAt);
}

export function handoffSources(card: BoardCard, cards: readonly BoardCard[]) {
  const linked = blockers(card, cards);
  if (linked.some((blocker) => !blocker.archivedAt)) return [];

  return linked.flatMap((blocker) => {
    const lastRun = blocker.runs[blocker.runs.length - 1];
    return lastRun ? [{ agentId: lastRun.agentId, workspaceId: lastRun.workspaceId, card: blocker }] : [];
  });
}

export function handoffReady(card: BoardCard, cards: readonly BoardCard[]): boolean {
  return handoffSources(card, cards).length > 0;
}
