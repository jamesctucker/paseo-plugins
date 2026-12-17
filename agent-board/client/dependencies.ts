import type { BoardCard } from "../shared/settings";

/** Adding blockerId to cardId must not make the card depend on itself. */
export function wouldCreateDependencyCycle(
  cardId: string,
  blockerId: string,
  cards: readonly BoardCard[],
): boolean {
  if (cardId === blockerId) return true;
  const byId = new Map(cards.map((card) => [card.id, card]));
  const seen = new Set<string>();
  const pending = [blockerId];

  for (let index = 0; index < pending.length; index += 1) {
    const id = pending[index];
    if (id === cardId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const blocker = byId.get(id);
    if (blocker) pending.push(...(blocker.dependsOn ?? []));
  }
  return false;
}
