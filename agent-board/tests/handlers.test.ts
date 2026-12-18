import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createVault } from "../server/credentials";
import { createHandlers } from "../server/handlers";
import { boardDoc, githubConfigDoc, jiraConfigDoc, linearConfigDoc } from "../shared/settings";
import type { IntegrationId } from "../shared/integrations";

function store<C>(config: C) {
  return { readConfig: async () => config };
}

function selectedBoard(selectedIntegrations: IntegrationId[] = ["jira", "github", "linear"]) {
  return store(boardDoc.schema.parse({ cards: [], selectedIntegrations }));
}

afterEach(() => vi.unstubAllGlobals());

const handlers = createHandlers(
  store(jiraConfigDoc.schema.parse({ spawnProvider: "p/default", spawnProviderJira: "p/work" })),
  store({ credential: "" }),
  store(linearConfigDoc.schema.parse({ spawnProviderLinear: "p/home" })),
  selectedBoard(),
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
      selectedBoard(),
    );
    expect(await empty.jira.statuses({ keys: ["OPS-1"] })).toEqual({ statuses: {} });
    expect(await empty.linear.statuses({ keys: ["ENG-2"] })).toEqual({ statuses: {} });
    expect(await empty.linear.chain({ key: "ENG-2" })).toBeNull();
  });

  it("does not read trackers that have not been added to the board", async () => {
    const directory = mkdtempSync(join(tmpdir(), "agent-board-integrations-"));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    const vault = createVault(directory);
    const account = { domain: "acme", email: "dev@example.com" };
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const empty = createHandlers(
      store(jiraConfigDoc.schema.parse({ ...account, credential: vault.seal("jira", "secret", account) })),
      store(githubConfigDoc.schema.parse({ credential: vault.seal("github", "secret") })),
      store(linearConfigDoc.schema.parse({ credential: vault.seal("linear", "secret") })),
      selectedBoard([]),
      vault,
    );

    await expect(empty.jira.search({ query: "OPS" })).rejects.toThrow("Add Jira from Integrations");
    await expect(empty.github.search({ query: "repo" })).rejects.toThrow("Add GitHub from Integrations");
    await expect(empty.linear.list({})).rejects.toThrow("Add Linear from Integrations");
    expect(await empty.jira.statuses({ keys: ["OPS-1"] })).toEqual({ statuses: {} });
    expect(await empty.github.reviewGates({})).toEqual({ reviewRequested: [], changesRequested: [] });
    expect(await empty.linear.statuses({ keys: ["ENG-2"] })).toEqual({ statuses: {} });
    expect(await empty.linear.chain({ key: "ENG-2" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a stop after the agent has lost its link to the board", async () => {
    await expect(handlers.board.stop({ agentId: "not-linked" })).rejects.toThrow(/active card/);
  });
});
