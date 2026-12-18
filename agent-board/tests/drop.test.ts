import { describe, expect, it } from "vitest";
import { applyDrop, planDrop } from "../shared/drop";
import { buildGroups } from "../shared/groups";
import type { BoardCard } from "../shared/settings";
import { columnCards } from "../shared/week";

const today = "2026-12-18";
const tomorrow = "2026-12-19";

function card(id: string, day: string | null = today, jiraKey?: string): BoardCard {
  return {
    id, day, title: id, body: "", source: jiraKey ? "jira" : "prompt",
    ...(jiraKey ? { jiraKey } : {}),
    createdAt: "2026-12-18T12:00:00Z", archivedAt: null, runs: [],
  };
}

function rows(cards: BoardCard[], day: string | null = today) {
  return buildGroups(columnCards(cards, day)).flatMap((group) => group.cards);
}

const a = card("a");
const b = card("b");
const c = card("c");
const d = card("d", tomorrow);
const e = card("e", tomorrow);
const one = card("one", today, "OPS-1");
const two = card("two", today, "OPS-1");
const other = card("other", tomorrow, "OPS-1");
const done = { ...card("done"), archivedAt: "2026-12-18T13:00:00Z" };

function drag(cards: BoardCard[], moving: BoardCard, gap: number, day: string | null = today) {
  const { drop } = planDrop(moving, day, rows(cards, day), gap);
  if (!drop) throw new Error("Expected a move");
  return applyDrop(cards, drop);
}

describe("card drops", () => {
  it("moves to the start, between cards, and to the end without shifting hidden slots", () => {
    const cards = [a, done, b, d, c];
    expect(drag(cards, c, 0)).toEqual([c, done, a, d, b]);
    expect(drag(cards, a, 2)).toEqual([b, done, a, d, c]);
    expect(drag(cards, a, 3)).toEqual([b, done, c, d, a]);
  });

  it("ignores both edges of the dragged row", () => {
    expect(planDrop(b, today, [a, b, c], 1).drop).toBeNull();
    expect(planDrop(b, today, [a, b, c], 2).drop).toBeNull();
  });

  it("inserts at the indicated gap in another day and accepts an empty backlog", () => {
    const result = drag([a, b, d, e], b, 1, tomorrow);
    expect(rows(result, tomorrow)).toEqual([d, { ...b, day: tomorrow }, e]);
    expect(rows(result)).toEqual([a]);
    expect(rows(drag(result, a, 0, null), null)).toEqual([{ ...a, day: null }]);
  });

  it("keeps an issue in place when its first task moves below a nonadjacent sibling", () => {
    expect(drag([one, a, two, b], one, 2)).toEqual([two, one, a, b]);
  });

  it("moves only this day's group past other issues and never splits the destination group", () => {
    expect(drag([one, a, other, two, b], two, 4)).toEqual([a, b, other, one, two]);
    expect(drag([one, two, a], a, 1)).toEqual([a, one, two]);
  });

  it("moves one task between days and snaps to its new siblings", () => {
    const result = drag([one, two, d, other, e], two, 0, tomorrow);
    expect(rows(result)).toEqual([one]);
    expect(rows(result, tomorrow)).toEqual([d, { ...two, day: tomorrow }, other, e]);
  });

  it("rebases by id, preserves edits and ignores stale moves", () => {
    const { drop } = planDrop(a, tomorrow, [d, e], 1);
    if (!drop) throw new Error("Expected a move");
    const edited = { ...a, title: "Edited" };
    expect(rows(applyDrop([edited, e, d], drop), tomorrow)[0]).toEqual({ ...edited, day: tomorrow });
    for (const current of [[a, d], [a, { ...e, day: null }], [{ ...a, day: null }, e], [{ ...a, archivedAt: done.archivedAt }, e]]) {
      expect(applyDrop(current, drop)).toBe(current);
    }
  });
});
