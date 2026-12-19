import { laneCounts } from "../shared/lanes";
import { describe, expect, it, vi } from "vitest";
import { partitionRailRows } from "../client/rail";
import type { AgentEntry } from "../client/agent-directory";
import {
  continuePrefill,
  acceptReview,
  acceptanceBlock,
  handoffOffer,
  nextSelection,
  progressLabel,
  reviewQueue,
  signalChips,
  testsTone,
  type ReviewOutcome,
  type ReviewQueueRow,
} from "../client/review-queue";
import type { BoardCard, CardRun } from "../shared/settings";

vi.mock("react-native", () => ({
  ActivityIndicator: () => null,
  Platform: { select: ({ default: font }: { default: string }) => font },
  Pressable: () => null,
  Text: () => null,
  View: () => null,
}));

vi.mock("@getpaseo/plugin/client/ui", () => ({ Icon: () => null }));

function agent(id: string, overrides: Partial<AgentEntry> = {}): AgentEntry {
  return {
    id,
    status: "idle",
    title: `Agent ${id}`,
    requiresAttention: true,
    attentionReason: "finished",
    lastError: null,
    pendingPermissions: [],
    updatedAt: "2026-12-17T10:00:00.000Z",
    workspaceId: "workspace-1",
    createdAt: "2026-12-17T09:00:00.000Z",
    parentAgentId: null,
    ...overrides,
  };
}

function run(agentId: string, overrides: Partial<CardRun> = {}): CardRun {
  return {
    agentId,
    workspaceId: "workspace-1",
    startedAt: "2026-12-17T09:30:00.000Z",
    acceptedAt: null,
    ...overrides,
  };
}

function card(id: string, runs: CardRun[], overrides: Partial<BoardCard> = {}): BoardCard {
  return {
    id,
    source: "jira",
    title: `Review ${id}`,
    body: "Implementation complete; ready for owner review.",
    jiraKey: "ENG-123",
    jiraUrl: "https://linear.app/example/issue/ENG-123",
    day: "2026-12-17",
    createdAt: "2026-12-17T09:00:00.000Z",
    archivedAt: null,
    runs,
    ...overrides,
  };
}

function outcome(overrides: Partial<ReviewOutcome> = {}): ReviewOutcome {
  return {
    summary: "Added the owner review queue.",
    tests: null,
    decisions: [],
    handoff: true,
    files: null,
    ci: null,
    fetchedAt: "2026-12-17T10:05:00.000Z",
    ...overrides,
  };
}

function ci(state: NonNullable<ReviewOutcome["ci"]>["state"]): NonNullable<ReviewOutcome["ci"]> {
  return {
    state,
    url: "https://github.com/acme/api/pull/42/checks",
    checks: [{ name: "test", state: state === "failing" ? "fail" : state === "pending" ? "pending" : "pass", detail: state }],
  };
}

function changedFiles(files: NonNullable<ReviewOutcome["files"]>["files"]): NonNullable<ReviewOutcome["files"]> {
  return { files, commitsAhead: 1, uncommitted: false, scope: "branch", truncated: false };
}

function queueRow(id: string): ReviewQueueRow {
  const cardRun = run(id);
  const linkedCard = card(`card-${id}`, [cardRun]);
  return {
    agent: agent(id),
    card: linkedCard,
    runNumber: 1,
    run: cardRun,
  };
}

describe("reviewQueue", () => {
  it("filters permission waits, accepted runs, and dismissed attention without dropping finished outcomes", () => {
    const blocked = agent("blocked", {
      status: "running",
      attentionReason: "permission",
      pendingPermissions: [{ id: "permission-1", kind: "command", title: "Run npm test" }],
      updatedAt: "2026-12-17T10:00:00.000Z",
    });
    const errored = agent("errored", {
      status: "error",
      attentionReason: "error",
      lastError: "Tests exited unsuccessfully",
      updatedAt: "2026-12-17T10:01:00.000Z",
    });
    const accepted = agent("accepted", { updatedAt: "2026-12-17T10:02:00.000Z" });
    const idle = agent("idle", { updatedAt: "2026-12-17T10:03:00.000Z" });
    const dismissed = agent("dismissed", { updatedAt: "2026-12-17T10:04:00.000Z" });
    const running = agent("running", { status: "running", requiresAttention: false, attentionReason: null });
    const unlinked = agent("unlinked");
    const linkedCard = card("card-1", [
      run("blocked"),
      run("errored"),
      run("accepted", { acceptedAt: "2026-12-17T10:04:30.000Z" }),
      run("idle"),
      run("dismissed"),
      run("running"),
    ]);
    const agents = new Map(
      [blocked, errored, accepted, idle, dismissed, running, unlinked].map((entry) => [entry.id, entry]),
    );

    const lanes = partitionRailRows([linkedCard], agents, { dismissed: dismissed.updatedAt });
    expect(lanes.needsYou.map((row) => row.agent.id)).toEqual(["blocked"]);
    expect(lanes.running.map((row) => row.agent.id)).toEqual(["running"]);
    expect(lanes.review.map((row) => row.agent.id)).toEqual(["errored", "idle"]);
    expect(reviewQueue([linkedCard], agents, { dismissed: dismissed.updatedAt }).map((row) => row.agent.id)).toEqual([
      "errored",
      "idle",
    ]);
  });

  it("restores a dismissed outcome when the agent has a newer update", () => {
    const finished = agent("finished", { updatedAt: "2026-12-17T10:06:00.000Z" });
    const linkedCard = card("card-1", [run("finished")]);

    expect(reviewQueue([linkedCard], new Map([[finished.id, finished]]), { finished: "2026-12-17T10:05:00.000Z" })).toHaveLength(1);
  });

  it("sorts oldest updates first", () => {
    const newest = agent("newest", { updatedAt: "2026-12-17T12:00:00.000Z" });
    const oldest = agent("oldest", { updatedAt: "2026-12-17T08:00:00.000Z" });
    const middle = agent("middle", { updatedAt: "2026-12-17T10:00:00.000Z" });
    const cards = [card("newest", [run("newest")]), card("oldest", [run("oldest")]), card("middle", [run("middle")])];
    const agents = new Map([newest, oldest, middle].map((entry) => [entry.id, entry]));

    expect(reviewQueue(cards, agents, {}).map((row) => row.agent.id)).toEqual(["oldest", "middle", "newest"]);
  });

  it("preserves the card and exact run represented by runNumber", () => {
    const quiet = agent("quiet", { requiresAttention: false, attentionReason: null });
    const finished = agent("finished");
    const finishedRun = run("finished", { startedAt: "2026-12-17T09:45:00.000Z" });
    const linkedCard = card("card-1", [run("quiet"), finishedRun]);

    const rows = reviewQueue([linkedCard], new Map([[quiet.id, quiet], [finished.id, finished]]), {});

    expect(rows).toEqual([{ agent: finished, card: linkedCard, runNumber: 2, run: finishedRun }]);
    expect(rows[0]?.run).toBe(finishedRun);
  });
});

describe("nextSelection", () => {
  it("selects the following row from the previous order and returns its current version", () => {
    const previous = [queueRow("a"), queueRow("b"), queueRow("c")];
    const current = [queueRow("a"), queueRow("c")];

    expect(nextSelection(previous, "b", current)).toBe(current[1]);
  });

  it("falls back to the preceding row when the acted row was last", () => {
    const previous = [queueRow("a"), queueRow("b"), queueRow("c")];
    const current = [queueRow("a"), queueRow("b")];

    expect(nextSelection(previous, "c", current)).toBe(current[1]);
  });

  it("keeps the acted row selected when it remains in the queue", () => {
    const previous = [queueRow("a"), queueRow("b"), queueRow("c")];
    const current = [queueRow("a"), queueRow("b"), queueRow("c")];

    expect(nextSelection(previous, "b", current)).toBe(current[1]);
  });

  it("returns null when no acted row or neighbor can be selected", () => {
    expect(nextSelection([queueRow("only")], "only", [])).toBeNull();
    expect(nextSelection([], "missing", [])).toBeNull();
  });
});

describe("progressLabel", () => {
  it("uses one-based position and total, including a single row", () => {
    expect(progressLabel(2, 10)).toBe("3 of 10");
    expect(progressLabel(0, 1)).toBe("1 of 1");
  });
});

describe("handoffOffer", () => {
  const archivedAt = "2026-12-17T11:00:00.000Z";

  it("returns a live dependent whose archived blocker has a run", () => {
    const accepted = card("accepted", [run("agent-accepted")], { archivedAt });
    const dependent = card("dependent", [], { dependsOn: ["accepted"] });

    expect(handoffOffer(accepted, [accepted, dependent])).toEqual({ dependents: [dependent], elided: false });
  });

  it("returns no offer without dependents", () => {
    const accepted = card("accepted", [run("agent-accepted")], { archivedAt });
    const unrelated = card("unrelated", []);

    expect(handoffOffer(accepted, [accepted, unrelated])).toBeNull();
  });

  it("excludes a dependent with a live blocker", () => {
    const accepted = card("accepted", [run("agent-accepted")], { archivedAt });
    const live = card("live", [run("agent-live")]);
    const dependent = card("dependent", [], { dependsOn: ["accepted", "live"] });

    expect(handoffOffer(accepted, [accepted, live, dependent])).toBeNull();
  });

  it("excludes a dependent whose blockers have no runs", () => {
    const accepted = card("accepted", [], { archivedAt });
    const dependent = card("dependent", [], { dependsOn: ["accepted"] });

    expect(handoffOffer(accepted, [accepted, dependent])).toBeNull();
  });

  it("caps the offer at three dependents and flags elided rows", () => {
    const accepted = card("accepted", [run("agent-accepted")], { archivedAt });
    const eligible = ["first", "second", "third", "fourth"].map((id) =>
      card(id, [], { dependsOn: ["accepted"] }),
    );

    expect(handoffOffer(accepted, [accepted, ...eligible])).toEqual({
      dependents: eligible.slice(0, 3),
      elided: true,
    });
  });
});

describe("signalChips", () => {
  it("caps chips at three in decisions, CI, tests, then files priority", () => {
    const review = outcome({
      decisions: [
        { text: "Keep the cache in memory?", source: "handoff" },
        { text: "Use the existing RPC?", source: "inferred" },
      ],
      ci: ci("failing"),
      tests: "npm test — 2 failed, 18 passed",
      files: changedFiles([{ path: "client/review-queue.ts", status: "added", additions: 80, deletions: 2 }]),
    });

    expect(signalChips(review)).toEqual([
      { text: "2 decisions", tone: "warning" },
      { text: "CI failing", tone: "danger" },
      { text: "Tests failed", tone: "danger" },
    ]);
  });

  it("uses singular decision text and warning tone for pending CI", () => {
    expect(signalChips(outcome({ decisions: [{ text: "Keep the adapter?", source: "handoff" }] }))).toEqual([
      { text: "1 decision", tone: "warning" },
    ]);
    expect(signalChips(outcome({ ci: ci("pending") }))).toEqual([{ text: "CI pending", tone: "warning" }]);
  });

  it("sums additions and deletions for a non-empty file list", () => {
    const review = outcome({
      files: changedFiles([
        { path: "client/review-queue.ts", status: "modified", additions: 2, deletions: 1 },
        { path: "tests/review-queue.test.ts", status: "added", additions: 1, deletions: 1 },
      ]),
    });

    expect(signalChips(review)).toEqual([{ text: "+3 −2", tone: "neutral" }]);
  });

  it("omits files when null or empty and does not manufacture success signals", () => {
    expect(signalChips(outcome())).toEqual([]);
    expect(signalChips(outcome({ files: changedFiles([]), ci: ci("passing"), tests: "npm test — 24 passed" }))).toEqual([]);
  });
});

describe("testsTone", () => {
  it("matches failed and passed case-insensitively as whole words", () => {
    expect(testsTone("npm test — 24 PASSED")).toBe("success");
    expect(testsTone("npm test — 2 Failed")).toBe("danger");
    expect(testsTone("no failures were reported")).toBe("neutral");
  });

  it("gives failed precedence when both words appear and handles missing or unknown reports", () => {
    expect(testsTone("18 passed, 2 failed")).toBe("danger");
    expect(testsTone(null)).toBe("neutral");
    expect(testsTone("npm test — not run")).toBe("neutral");
  });
});

describe("continuePrefill", () => {
  it("wraps the decision in the exact continuation prefix, quotes, and trailing space", () => {
    expect(continuePrefill("Keep the cache in memory?")).toBe("Re: “Keep the cache in memory?” ");
  });

  it("trims and flattens multiline and repeated whitespace", () => {
    expect(continuePrefill("  Keep the\ncache\tin   memory? \n")).toBe("Re: “Keep the cache in memory?” ");
  });

  it("cuts the flattened decision content to 140 characters before wrapping", () => {
    expect(continuePrefill("x".repeat(160))).toBe(`Re: “${"x".repeat(140)}” `);
  });
});

it("puts only verified workers in Needs you and retains their lead's own lane", () => {
  const lead = agent("lead", { status: "running", attentionReason: null });
  const worker = agent("worker", { parentAgentId: lead.id, pendingPermissions: [{ id: "q", kind: "question" }] });
  const other = { ...worker, id: "other", workspaceId: "workspace-1", parentServerId: "remote" };
  const agents = new Map([lead, worker, other, agent("unrelated", { attentionReason: "permission" })].map(a => [a.id, a]));
  const cards = [card("A", [run("old"), run("lead")])];
  const rows = partitionRailRows(cards, agents, {});
  expect(rows.needsYou).toMatchObject([{ agent: worker, runNumber: 2, card: { id: "A" } }]);
  expect(rows.running.map(row => row.agent.id)).toEqual(["lead"]);
  expect(rows.review).toEqual([]);
  expect(laneCounts(cards, agents)).toEqual({ needsYou: 1, running: 1, review: 0 });
  cards.push(card("B", [run("worker")]));
  expect(partitionRailRows(cards, agents, {}).needsYou).toMatchObject([{ card: { id: "B" }, runNumber: 1 }]);
  expect(laneCounts(cards, agents).needsYou).toBe(1);
  agents.delete("lead");
  expect(partitionRailRows(cards.slice(0, 1), agents, {}).needsYou).toEqual([]);
});

it("links direct cross-workspace workers only through a matching lead run", () => {
  const lead = agent("lead");
  const worker = agent("other-workspace", { workspaceId: "worker-space", parentAgentId: "lead", attentionReason: "permission" });
  const remote = { ...worker, id: "remote", parentServerId: "another-host" };
  const agents = new Map([lead, worker, remote].map(a => [a.id, a]));
  const cards = [card("A", [run("lead")])];
  expect(partitionRailRows(cards, agents, {}).needsYou.map(r => r.agent.id)).toEqual(["other-workspace"]);
  expect(laneCounts(cards, agents).needsYou).toBe(1);
  lead.workspaceId = "wrong";
  expect(laneCounts(cards, agents).needsYou).toBe(0);
});

it("keeps a finished lead in Review until its worker request is resolved", () => {
  const lead = agent("lead");
  const worker = agent("worker", {
    workspaceId: "other", parentAgentId: "lead", parentServerId: "local",
    status: "running", attentionReason: null, pendingPermissions: [{ id: "q", kind: "question" }],
  });
  const agents = new Map([[lead.id, lead], [worker.id, worker]]);
  const cards = [card("C", [run("lead")])];
  const [row] = reviewQueue(cards, agents, {});
  const accept = () => acceptReview(cards, row, { agents, offline: false }, "local", {}, "stamp");
  expect(row.agent).toBe(lead);
  expect(acceptanceBlock(row.card, agents, "local")).toMatch(/Needs you/);
  expect(accept).toThrow(/Needs you/);
  expect(cards[0].archivedAt).toBeNull();
  expect(cards[0].runs[0].acceptedAt).toBeNull();
  expect(acceptanceBlock(row.card, agents, "remote")).toBeNull();
  worker.pendingPermissions = [];
  expect(acceptanceBlock(row.card, agents, "local")).toBeNull();
  expect(accept().next[0].archivedAt).toBe("stamp");
  worker.attentionReason = "permission";
  expect(accept).toThrow(/Needs you/);
});
