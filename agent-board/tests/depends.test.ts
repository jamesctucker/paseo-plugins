import { describe, expect, it } from "vitest";
import { blockedByLive, blockers, dependents, handoffReady, handoffSources } from "../shared/depends";
import type { BoardCard, CardRun } from "../shared/settings";

function card(id: string, partial: Partial<BoardCard> = {}): BoardCard {
  return {
    id,
    source: "prompt",
    title: `Task ${id}`,
    body: "",
    day: "2026-12-17",
    createdAt: "2026-12-17T09:00:00.000Z",
    archivedAt: null,
    dependsOn: [],
    runs: [],
    ...partial,
  };
}

function run(agentId: string, workspaceId: string): CardRun {
  return { agentId, workspaceId, startedAt: "2026-12-17T10:00:00.000Z", acceptedAt: null };
}

const archivedAt = "2026-12-17T11:00:00.000Z";

describe("board dependencies", () => {
  it("resolves blockers in dependsOn order and drops missing ids", () => {
    const first = card("first");
    const second = card("second");
    const dependent = card("dependent", { dependsOn: ["second", "missing", "first"] });
    const cards = [first, dependent, second];

    expect(blockers(dependent, cards)).toEqual([second, first]);
    expect(blockedByLive(dependent, cards)).toEqual([second, first]);
  });

  it("returns live dependents in document order", () => {
    const first = card("first", { dependsOn: ["target"] });
    const archived = card("archived", { dependsOn: ["target"], archivedAt });
    const second = card("second", { dependsOn: ["target"] });
    const unrelated = card("unrelated");

    expect(dependents("target", [second, archived, unrelated, first])).toEqual([second, first]);
  });

  it("treats archived and missing blockers as done", () => {
    const archived = card("archived", { archivedAt });
    const dependent = card("dependent", { dependsOn: ["archived", "missing"] });

    expect(blockers(dependent, [dependent, archived])).toEqual([archived]);
    expect(blockedByLive(dependent, [dependent, archived])).toEqual([]);
  });

  it("stays blocked and cannot hand off while any blocker is live", () => {
    const archived = card("archived", { archivedAt, runs: [run("agent-done", "workspace-done")] });
    const live = card("live", { runs: [run("agent-live", "workspace-live")] });
    const dependent = card("dependent", { dependsOn: ["archived", "live"] });
    const cards = [archived, dependent, live];

    expect(blockedByLive(dependent, cards)).toEqual([live]);
    expect(handoffSources(dependent, cards)).toEqual([]);
    expect(handoffReady(dependent, cards)).toBe(false);
  });

  it("uses the last run of each archived blocker with a run in dependsOn order", () => {
    const first = card("first", {
      archivedAt,
      runs: [run("agent-first-old", "workspace-first-old"), run("agent-first-last", "workspace-first-last")],
    });
    const withoutRun = card("without-run", { archivedAt });
    const second = card("second", {
      archivedAt,
      runs: [run("agent-second-old", "workspace-second-old"), run("agent-second-last", "workspace-second-last")],
    });
    const dependent = card("dependent", { dependsOn: ["second", "without-run", "first"] });
    const cards = [first, dependent, second, withoutRun];

    expect(handoffSources(dependent, cards)).toEqual([
      { agentId: "agent-second-last", workspaceId: "workspace-second-last", card: second },
      { agentId: "agent-first-last", workspaceId: "workspace-first-last", card: first },
    ]);
    expect(handoffReady(dependent, cards)).toBe(true);
  });

  it("cannot hand off when no blocker has a run", () => {
    const archived = card("archived", { archivedAt });
    const dependent = card("dependent", { dependsOn: ["archived"] });

    expect(handoffSources(dependent, [dependent, archived])).toEqual([]);
    expect(handoffReady(dependent, [dependent, archived])).toBe(false);
  });

  it("is not handoff-ready without blockers", () => {
    const dependent = card("dependent");

    expect(handoffSources(dependent, [dependent])).toEqual([]);
    expect(handoffReady(dependent, [dependent])).toBe(false);
  });
});
