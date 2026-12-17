import { bench, describe } from "vitest";
import { laneCounts, type LaneAgent } from "../shared/lanes";
import type { BoardCard } from "../shared/settings";
import { columnCards, doneOn } from "../shared/week";

const DAYS = [
  "2026-11-23",
  "2026-11-24",
  "2026-11-25",
  "2026-11-26",
  "2026-11-27",
  "2026-11-28",
  "2026-11-29",
];
const UPDATED_AT = "2026-11-26T12:00:00.000Z";
const BENCH_OPTIONS = { time: 250, warmupTime: 50 };

const cards: BoardCard[] = Array.from({ length: 500 }, (_, index): BoardCard => {
  const archived = index >= 400;
  return {
    id: `card-${index}`,
    source: "prompt",
    title: `Synthetic card ${index}`,
    body: "",
    day: !archived && index % 5 === 0 ? null : DAYS[index % DAYS.length],
    createdAt: "2026-11-20T09:00:00.000Z",
    archivedAt: archived ? new Date(2026, 10, 23 + (index % DAYS.length), 12).toISOString() : null,
    runs: [
      ...(index < 250
        ? [{ agentId: `agent-${index % 50}`, workspaceId: `workspace-${index % 50}`, startedAt: UPDATED_AT }]
        : []),
      ...(index % 4 === 0
        ? [{ agentId: `retired-${index}`, workspaceId: "old-workspace", startedAt: "2026-10-01T09:00:00.000Z" }]
        : []),
    ],
  };
});

const agents = new Map<string, LaneAgent>();
for (let index = 0; index < 50; index++) {
  const permission = index % 10 === 0;
  const review = !permission && index % 3 === 0;
  const id = `agent-${index}`;
  agents.set(id, {
    id,
    status: index % 2 === 0 ? "idle" : "running",
    requiresAttention: permission || review,
    attentionReason: permission ? "permission" : review ? "finished" : null,
    updatedAt: UPDATED_AT,
  });
}

const dismissed = { "agent-6": UPDATED_AT };
let sink: unknown;

describe("synthetic 500-card board selectors", () => {
  bench("laneCounts (50 active agents + older runs)", () => {
    sink = laneCounts(cards, agents, dismissed);
  }, BENCH_OPTIONS);

  bench("columnCards (backlog + 7 days)", () => {
    sink = [columnCards(cards, null), ...DAYS.map((day) => columnCards(cards, day))];
  }, BENCH_OPTIONS);

  bench("doneOn (7 day footers)", () => {
    sink = DAYS.map((day) => doneOn(cards, day));
  }, BENCH_OPTIONS);

  bench("WeekGrid selector pass (7 live + 14 done)", () => {
    sink = DAYS.map((day) => ({
      live: columnCards(cards, day),
      headerDone: doneOn(cards, day).length,
      footerDone: doneOn(cards, day),
    }));
  }, BENCH_OPTIONS);
});
