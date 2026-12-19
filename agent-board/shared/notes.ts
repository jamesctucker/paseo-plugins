import { cardKey } from "./groups";
import type { BoardCard } from "./settings";

/**
 * The identity a note attaches to. A tracker card's note belongs to the issue
 * or PR (`cardKey`), so archiving today's card and re-adding the issue next
 * week brings the memo back — and sibling task cards under one issue share
 * the issue's single note. A prompt card has no durable identity, so its note
 * keys on the card id and dies with the card.
 */
export function noteKey(card: BoardCard): string {
  return cardKey(card) ?? card.id;
}


/** A late save must never overtake a newer edit, including a change back to the original text. */
export function createNoteWriter() {
  const pending = new Map<string, { text: string; result: Promise<string | null> }>();
  return {
    pending(key: string) {
      return pending.get(key)?.text;
    },
    write(key: string, text: string, save: (key: string, text: string) => Promise<string | null>) {
      const previous = pending.get(key);
      if (previous?.text === text) return previous.result;
      const result = (previous?.result ?? Promise.resolve()).then(() => save(key, text)).finally(() => {
        if (pending.get(key)?.result === result) pending.delete(key);
      });
      pending.set(key, { text, result });
      return result;
    },
  };
}
