import { z } from "zod";
import type { BoardCard, BoardValues } from "./settings";

export const reminderSchema = z.object({
  kind: z.literal("reminders"),
  id: z.string().min(1),
  list: z.string(),
  title: z.string(),
  notes: z.string().optional(),
  dueDate: z.string().optional(),
});

export const projectSchema = z.object({
  kind: z.literal("markdown"),
  workspaceId: z.string(),
  path: z.string(),
  project: z.string(),
  priority: z.string().optional(),
  title: z.string().min(1),
});
export type ProjectAction = z.infer<typeof projectSchema>;
export const referenceSchema = z.discriminatedUnion("kind", [reminderSchema, projectSchema]);
export type Reference = z.infer<typeof referenceSchema>;

export function referenceKey(ref: Reference): string {
  if (ref.kind === "reminders") return "reminders:" + ref.id;
  const action = ref.title.normalize("NFC").trim().replace(/\s+/g, " ");
  return JSON.stringify([ref.kind, ref.workspaceId, ref.path, action]);
}

export function importedCards(cards: BoardCard[]) {
  const result = new Map<string, BoardCard>();
  for (const card of cards) {
    for (const ref of card.references ?? []) {
      const key = referenceKey(ref);
      if (!result.has(key) || !card.archivedAt) result.set(key, card);
    }
  }
  return result;
}

export interface ImportDraft {
  reference: Reference;
  cardId: string;
  title: string;
  createdAt: string;
  attach?: boolean;
}

// Rebuild the index on each retry. Another client may have just captured the same item.
export function importItems(board: BoardValues, drafts: ImportDraft[]): BoardValues {
  const seen = importedCards(board.cards);
  const cards = board.cards.slice();
  for (const { reference, cardId, title, createdAt, attach } of drafts) {
    if (!board.selectedIntegrations.includes(reference.kind)) throw new Error("Integration removed. Reopen Apps.");
    const key = referenceKey(reference);
    const existing = seen.get(key);
    if (existing && !existing.archivedAt) continue;
    if (attach) {
      const i = cards.findIndex((c) => c.id === cardId && !c.archivedAt);
      if (i < 0) throw new Error("That card is no longer active. Choose another card.");
      cards[i] = { ...cards[i], references: [...(cards[i].references ?? []), reference] };
      seen.set(key, cards[i]);
    } else {
      const card: BoardCard = {
        id: cardId,
        source: "prompt",
        title,
        body: "",
        createdAt,
        day: null,
        archivedAt: null,
        runs: [],
        references: [reference],
        imported: true,
      };
      cards.push(card);
      seen.set(key, card);
    }
  }
  return { ...board, cards };
}
