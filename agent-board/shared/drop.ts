import { buildGroups, cardKey } from "./groups";
import type { BoardCard } from "./settings";
import { columnCards } from "./week";

type Day = string | null;

export interface CardDrop {
  from: Day;
  day: Day;
  ids: string[];
  before: string | null;
}

/** Turn a gap in rendered rows into a stable insertion anchor. */
export function planDrop(moving: BoardCard, day: Day, rows: BoardCard[], gap: number) {
  const key = cardKey(moving);
  const siblings = key === null ? [] : rows.filter((row) => cardKey(row) === key);
  const first = rows.indexOf(siblings[0]);
  const end = first + siblings.length;
  let unit = [moving];
  if (siblings.length && moving.day !== day) {
    // A task arriving from another column must join its issue here.
    gap = Math.max(first, Math.min(gap, end));
  } else if (siblings.length && (gap < first || gap > end)) {
    unit = siblings;
  }

  // A different issue cannot be split. Snap to its nearer edge.
  const target = rows[gap];
  const other = target && cardKey(target);
  if (other && other !== key) {
    let start = gap;
    let stop = gap + 1;
    while (start > 0 && cardKey(rows[start - 1]) === other) start--;
    while (stop < rows.length && cardKey(rows[stop]) === other) stop++;
    gap = gap - start <= stop - gap ? start : stop;
  }

  const origin = rows.findIndex((row) => row.id === unit[0].id);
  const unchanged = origin >= 0 && gap >= origin && gap <= origin + unit.length;
  const drop: CardDrop | null = unchanged ? null : {
    from: moving.day, day, ids: unit.map((card) => card.id), before: rows[gap]?.id ?? null,
  };
  return { gap, drop };
}

/** Rebase on current card data. A vanished anchor or already moved task cancels the drop. */
export function applyDrop(cards: BoardCard[], { from, day, ids, before }: CardDrop): BoardCard[] {
  const moving = cards.filter((card) => !card.archivedAt && card.day === from && ids.includes(card.id));
  if (moving.length !== ids.length) return cards;
  const rows = buildGroups(columnCards(cards, day)).flatMap((group) => group.cards).filter((row) => !ids.includes(row.id));
  const index = before === null ? rows.length : rows.findIndex((row) => row.id === before);
  if (index < 0) return cards;
  rows.splice(index, 0, ...moving.map((card) => ({ ...card, day })));

  // Refill just the affected slots in display order. Otherwise moving the
  // first of two nonadjacent siblings can also move their entire issue.
  let i = 0;
  return cards.map((card) => !card.archivedAt && (card.day === day || ids.includes(card.id)) ? rows[i++] : card);
}
