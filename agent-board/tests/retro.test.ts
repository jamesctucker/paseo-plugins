import { describe, expect, it } from "vitest";
import {
  buildRetro,
  markdownRetro,
  retroOutcomeAgentIds,
  type RetroAgent,
  type ReviewOutcome,
  type WeekRetro,
} from "../shared/retro";
import type { BoardCard, CardRun } from "../shared/settings";

const NOW = new Date(2026, 11, 17, 12);
const WEEK_START = "2026-12-14";

function card(id: string, overrides: Partial<BoardCard> = {}): BoardCard {
  return {
    id,
    source: "prompt",
    title: `Task ${id}`,
    body: "",
    day: "2026-12-17",
    createdAt: "2026-12-14T09:00:00",
    archivedAt: null,
    dependsOn: [],
    runs: [],
    ...overrides,
  };
}

function run(agentId: string, acceptedAt: string | null = null): CardRun {
  return { agentId, workspaceId: `workspace-${agentId}`, startedAt: "2026-12-14T09:30:00", acceptedAt };
}

function outcome(summary: string, overrides: Partial<ReviewOutcome> = {}): ReviewOutcome {
  return {
    summary,
    tests: null,
    decisions: [],
    handoff: true,
    files: null,
    ci: null,
    fetchedAt: "2026-12-17T10:00:00",
    ...overrides,
  };
}

function agent(attentionReason: RetroAgent["attentionReason"]): RetroAgent {
  return { attentionReason };
}

describe("buildRetro", () => {
  it("excludes cards archived last week and includes cards archived on Monday", () => {
    const lastWeek = card("last-week", { archivedAt: "2026-12-13T23:59:59" });
    const monday = card("monday", { archivedAt: "2026-12-14T00:00:00" });

    const retro = buildRetro([lastWeek, monday], new Map(), new Map(), NOW);

    expect(retro.finished.map((item) => item.card.id)).toEqual(["monday"]);
  });

  it("maps finished-card outcomes and leaves missing summaries empty", () => {
    const finished = card("finished", {
      archivedAt: "2026-12-16T15:00:00",
      runs: [run("known"), run("missing")],
    });
    const outcomes = new Map([["known", outcome("Implemented the retrospective.", { tests: "7 passed" })]]);

    const retro = buildRetro([finished], new Map(), outcomes, NOW);

    expect(retro.finished[0]?.summaries).toEqual([
      { agentId: "known", summary: "Implemented the retrospective.", tests: "7 passed" },
      { agentId: "missing", summary: "", tests: null },
    ]);
  });

  it("maps current-week accepted runs to their exact run numbers", () => {
    const acceptedCard = card("accepted", {
      runs: [run("old", "2026-12-13T10:00:00"), run("current", "2026-12-16T10:00:00")],
    });
    const outcomes = new Map([
      ["old", outcome("Last week's summary")],
      ["current", outcome("This week's summary")],
    ]);

    const retro = buildRetro([acceptedCard], new Map(), outcomes, NOW);

    expect(retro.accepted).toEqual([
      { card: acceptedCard, agentId: "current", runNumber: 2, summary: "This week's summary" },
    ]);
  });

  it("reports decisions only from unaccepted finished or errored runs", () => {
    const reviewCard = card("review", {
      runs: [
        run("finished"),
        run("errored"),
        run("accepted", "2026-12-16T11:00:00"),
        run("running"),
      ],
    });
    const agents = new Map([
      ["finished", agent("finished")],
      ["errored", agent("error")],
      ["accepted", agent("finished")],
      ["running", agent(null)],
    ]);
    const outcomes = new Map([
      ["finished", outcome("Finished", { decisions: [{ text: "Keep the cache?", source: "inferred" }] })],
      ["errored", outcome("Errored", { decisions: [{ text: "Retry the deployment?", source: "handoff" }] })],
      ["accepted", outcome("Accepted", { decisions: [{ text: "Already resolved", source: "handoff" }] })],
      ["running", outcome("Running", { decisions: [{ text: "Not finished", source: "inferred" }] })],
    ]);

    const retro = buildRetro([reviewCard], agents, outcomes, NOW);

    expect(retro.openDecisions).toEqual([
      { card: reviewCard, text: "Keep the cache?" },
      { card: reviewCard, text: "Retry the deployment?" },
    ]);
  });

  it("keeps live cards on the board with their planned day or backlog state", () => {
    const dated = card("dated", { day: "2026-12-18" });
    const backlog = card("backlog", { day: null });
    const archived = card("archived", { archivedAt: "2026-12-16T10:00:00" });

    const retro = buildRetro([dated, backlog, archived], new Map(), new Map(), NOW);

    expect(retro.openCards).toEqual([
      { card: dated, day: "2026-12-18" },
      { card: backlog, day: null },
    ]);
  });

  it("selects only outcomes needed by the current review", () => {
    const lastWeek = card("last-week", { archivedAt: "2026-12-13T10:00:00", runs: [run("last-week")] });
    const finished = card("finished", { archivedAt: "2026-12-16T10:00:00", runs: [run("finished-run")] });
    const live = card("live", {
      runs: [
        run("accepted-old", "2026-12-13T10:00:00"),
        run("accepted-now", "2026-12-16T10:00:00"),
        run("decision"),
        run("running"),
      ],
    });
    const agents = new Map([
      ["accepted-old", agent("finished")],
      ["decision", agent("finished")],
      ["running", agent(null)],
    ]);

    expect(retroOutcomeAgentIds([lastWeek, finished, live], agents, NOW)).toEqual([
      "finished-run",
      "accepted-now",
      "decision",
    ]);
  });
});

describe("markdownRetro", () => {
  it("renders None for every empty section", () => {
    const retro = buildRetro([], new Map(), new Map(), NOW);

    expect(markdownRetro(retro, WEEK_START)).toBe([
      "# Week of 2026-12-14",
      "",
      "## Finished (0)",
      "- None",
      "",
      "## Accepted runs (0)",
      "- None",
      "",
      "## Open decisions (0)",
      "- None",
      "",
      "## Still on the board (0)",
      "- None",
    ].join("\n"));
  });

  it("renders the paper-journal digest shape", () => {
    const finishedCard = card("finished", { title: "Build week review", jiraKey: "ENG-42" });
    const acceptedCard = card("accepted", { title: "Accept outcome" });
    const decisionCard = card("decision", { title: "Choose cache" });
    const datedCard = card("dated", { title: "Write journal", day: "2026-12-18" });
    const backlogCard = card("backlog", { title: "Plan next week", day: null });
    const retro: WeekRetro = {
      finished: [{
        card: finishedCard,
        summaries: [{ agentId: "agent-1", summary: "Shipped the retrospective.", tests: "7 passed" }],
      }],
      accepted: [{ card: acceptedCard, agentId: "agent-2", runNumber: 2, summary: "Accepted by the owner." }],
      openDecisions: [{ card: decisionCard, text: "Keep the cache?" }],
      openCards: [{ card: datedCard, day: "2026-12-18" }, { card: backlogCard, day: null }],
    };

    expect(markdownRetro(retro, WEEK_START)).toBe([
      "# Week of 2026-12-14",
      "",
      "## Finished (1)",
      "- Build week review (ENG-42) — Shipped the retrospective.",
      "  Tests: 7 passed",
      "",
      "## Accepted runs (1)",
      "- Accept outcome (Run 2) — Accepted by the owner.",
      "",
      "## Open decisions (1)",
      "- Keep the cache? (Choose cache)",
      "",
      "## Still on the board (2)",
      "- Write journal (2026-12-18)",
      "- Plan next week (Backlog)",
    ].join("\n"));
  });
});


it("bounds completions, decisions and open work to the displayed week, including Sunday night", () => {
  const start = "2026-12-07";
  const finished = card("finished", { archivedAt: "2026-12-13T23:59:59", runs: [run("done")] });
  const prior = card("prior", { day: start, runs: [run("accepted", "2026-12-07T00:00:00")] });
  const cards = [finished, prior, card("later", { archivedAt: "2026-12-14T00:00:00" }),
    card("current", { runs: [run("live")] }), card("backlog", { day: null })];
  const agents = new Map([["live", agent("finished")]]);
  const retro = buildRetro(cards, agents, new Map(), NOW, start);
  expect(retro.finished.map((entry) => entry.card.id)).toEqual(["finished"]);
  expect(retro.accepted.map((entry) => entry.agentId)).toEqual(["accepted"]);
  expect(retro.openCards.map((entry) => entry.card.id)).toEqual(["prior"]);
  expect(retroOutcomeAgentIds(cards, agents, NOW, start)).toEqual(["done", "accepted"]);
  expect(markdownRetro(retro, start)).toContain("# Week of 2026-12-07");
});

it("retains unfinished work in a future week without counting future completions", () => {
  const start = "2026-12-21";
  const cards = [card("plan", { day: start }), card("future", { archivedAt: "2026-12-21T12:00:00" })];
  const retro = buildRetro(cards, new Map(), new Map(), NOW, start);
  expect(retro.finished).toEqual([]);
  expect(retro.openCards.map(({ card }) => card.id)).toEqual(["plan"]);
});
