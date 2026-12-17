import { describe, expect, it } from "vitest";
import { createHandlers } from "../server/handlers";
import { boardDoc, jiraConfigDoc, linearConfigDoc } from "../shared/settings";

function store<C>(config: C) {
  return { readConfig: async () => config };
}

const handlers = createHandlers(
  store(jiraConfigDoc.schema.parse({ spawnProvider: "p/default", spawnProviderJira: "p/work" })),
  store({ credential: "" }),
  store(linearConfigDoc.schema.parse({ spawnProviderLinear: "p/home" })),
  store(boardDoc.schema.parse({ cards: [] })),
);

describe("board RPCs", () => {
  it("returns only the chosen model to the run sheet", async () => {
    expect(await handlers.spawn.provider({ source: "jira" })).toEqual({ provider: "p/work" });
    expect(await handlers.spawn.provider({ source: "linear" })).toEqual({ provider: "p/home" });
    expect(await handlers.spawn.provider({ source: "github" })).toEqual({ provider: "p/default" });
    expect(await handlers.spawn.provider({ source: "prompt" })).toEqual({ provider: "p/default" });
  });

  it("treats an unconfigured GitHub channel as empty for ambient reviews", async () => {
    expect(await handlers.github.reviewGates({})).toEqual({ reviewRequested: [], changesRequested: [] });
  });

  it("clears stale account data after credentials are removed", async () => {
    const empty = createHandlers(
      store(jiraConfigDoc.schema.parse({})),
      store({ credential: "" }),
      store(linearConfigDoc.schema.parse({})),
      store(boardDoc.schema.parse({ cards: [] })),
    );
    expect(await empty.jira.statuses({ keys: ["OPS-1"] })).toEqual({ statuses: {} });
    expect(await empty.linear.statuses({ keys: ["ENG-2"] })).toEqual({ statuses: {} });
    expect(await empty.linear.chain({ key: "ENG-2" })).toBeNull();
  });

  it("rejects a stop after the agent has lost its link to the board", async () => {
    await expect(handlers.board.stop({ agentId: "not-linked" })).rejects.toThrow(/active card/);
  });
});
