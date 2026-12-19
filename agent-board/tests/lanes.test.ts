import { describe, expect, it } from "vitest";
import { focusRun, isDismissed, laneCounts, laneOf, linkedAgentIds, visibleLane, type LaneAgent } from "../shared/lanes";

function agent(overrides: Partial<LaneAgent> & { id: string }): LaneAgent {
  return {
    status: "idle",
    requiresAttention: false,
    attentionReason: null,
    updatedAt: "2026-11-05T10:00:00.000Z",
    ...overrides,
  };
}

const cardWithRun = (agentId: string) => ({ runs: [{ agentId, workspaceId: "w", startedAt: "2026-11-05T09:00:00.000Z" }] });

describe("laneOf", () => {
  it("puts a permission wait in needsYou even while running", () => {
    expect(laneOf(agent({ id: "a", status: "running", requiresAttention: true, attentionReason: "permission" }))).toBe(
      "needsYou",
    );
  });

  it("puts running and initializing agents in running", () => {
    expect(laneOf(agent({ id: "a", status: "running" }))).toBe("running");
    expect(laneOf(agent({ id: "a", status: "initializing" }))).toBe("running");
  });

  it("puts remaining attention flags in review", () => {
    expect(laneOf(agent({ id: "a", requiresAttention: true, attentionReason: "finished" }))).toBe("review");
    expect(laneOf(agent({ id: "a", requiresAttention: true, attentionReason: "error" }))).toBe("review");
  });

  it("ignores quiet agents", () => {
    expect(laneOf(agent({ id: "a", status: "idle" }))).toBeNull();
    expect(laneOf(agent({ id: "a", status: "closed" }))).toBeNull();
  });
});

describe("focusRun", () => {
  it("opens a blocked run before a running one and keeps the running one ahead of a newer result", () => {
    const runs = [{ agentId: "blocked" }, { agentId: "running" }, { agentId: "done" }];
    const agents = new Map([
      ["blocked", agent({ id: "blocked", attentionReason: "permission", requiresAttention: true })],
      ["running", agent({ id: "running", status: "running" })],
      ["done", agent({ id: "done", attentionReason: "finished", requiresAttention: true, updatedAt: "t" })],
    ]);
    expect(focusRun(runs, agents, {})?.run).toBe(runs[0]);
    agents.delete("blocked");
    expect(focusRun(runs, agents, {})?.run).toBe(runs[1]);
    agents.delete("running");
    expect(focusRun(runs, agents, { done: "t" })).toBeNull();
  });

  it("leaves an accepted finished run out of the focus", () => {
    const runs = [{ agentId: "done", acceptedAt: "t" }];
    const agents = new Map([["done", agent({ id: "done", attentionReason: "finished", requiresAttention: true })]]);
    expect(focusRun(runs, agents, {})).toBeNull();
  });
});

describe("visibleLane", () => {
  it("keeps the two-argument form's existing review and dismissal behavior", () => {
    const done = agent({ id: "done", requiresAttention: true, attentionReason: "finished" });
    expect(visibleLane(done, {})).toBe("review");
    expect(visibleLane(done, { done: done.updatedAt })).toBeNull();
    expect(visibleLane(agent({ id: "running", status: "running" }), {})).toBe("running");
  });
});

describe("linkedAgentIds", () => {
  it("links every run on live cards", () => {
    const cards = [
      { runs: [{ agentId: "old", workspaceId: "w", startedAt: "s" }, { agentId: "new", workspaceId: "w", startedAt: "s2" }] },
      { runs: [] },
    ];
    expect([...linkedAgentIds([...cards, { ...cardWithRun("gone"), archivedAt: "yesterday" }])]).toEqual(["old", "new"]);
  });
});

describe("laneCounts", () => {
  it("counts board-linked agents per lane and skips everything else", () => {
    const agents = new Map([
      ["a", agent({ id: "a", status: "running", requiresAttention: true, attentionReason: "permission" })],
      ["b", agent({ id: "b", status: "running" })],
      ["c", agent({ id: "c", requiresAttention: true, attentionReason: "finished" })],
      ["unlinked", agent({ id: "unlinked", status: "running" })],
    ]);
    const cards = [cardWithRun("a"), cardWithRun("b"), cardWithRun("c")];
    expect(laneCounts(cards, agents)).toEqual({ needsYou: 1, running: 1, review: 1 });
  });

  it("keeps earlier blocked runs visible and counts duplicate links and dismissals once", () => {
    const blocked = agent({ id: "a", attentionReason: "permission", requiresAttention: true });
    const done = agent({ id: "b", attentionReason: "finished", requiresAttention: true });
    const agents = new Map([["a", blocked], ["b", done]]);
    const cards = [{ runs: [{ agentId: "a" }, { agentId: "b" }] }, cardWithRun("b")];
    expect(laneCounts(cards, agents, { b: done.updatedAt })).toEqual({ needsYou: 1, running: 0, review: 0 });
    expect(laneCounts(cards, agents)).toEqual({ needsYou: 1, running: 0, review: 1 });
  });

  it("hides accepted review attention without hiding running or permission-blocked runs", () => {
    const agents = new Map([
      ["done", agent({ id: "done", attentionReason: "finished", requiresAttention: true })],
      ["running", agent({ id: "running", status: "running" })],
      ["blocked", agent({ id: "blocked", attentionReason: "permission", requiresAttention: true })],
    ]);
    const cards = [
      {
        runs: [
          { agentId: "done", acceptedAt: "t" },
          { agentId: "running", acceptedAt: "t" },
          { agentId: "blocked", acceptedAt: "t" },
        ],
      },
    ];
    expect(laneCounts(cards, agents)).toEqual({ needsYou: 1, running: 1, review: 0 });
  });

  it("returns zeros when nothing is linked or live", () => {
    expect(laneCounts([], new Map())).toEqual({ needsYou: 0, running: 0, review: 0 });
  });
});

describe("isDismissed", () => {
  it("hides the attention state that was dismissed, no other", () => {
    const a = agent({ id: "a", updatedAt: "t1" });
    expect(isDismissed(a, { a: "t1" })).toBe(true);
    expect(isDismissed(a, { a: "t0" })).toBe(false);
    expect(isDismissed(agent({ id: "b" }), { a: "t1" })).toBe(false);
  });

  it("treats a missing stamp as not dismissed", () => {
    expect(isDismissed(agent({ id: "a" }), {})).toBe(false);
  });
});

describe("pending requests", () => {
  it("surfaces a question without a permission flag and restores Running when it clears", () => {
    const asking = agent({ id: "a", status: "running", pendingPermissions: [{ id: "q", kind: "question" }] });
    expect(laneOf(asking)).toBe("needsYou");
    expect(laneOf({ ...asking, pendingPermissions: [] })).toBe("running");
  });
});
