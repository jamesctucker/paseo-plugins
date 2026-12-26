import { describe, expect, it } from "vitest";
import { defaultSpawnTarget, spawnPromptSeed } from "../client/spawn-defaults";
import { handoffSeed, titleSeed, type HandoffPromptSource } from "../shared/prompt";
import type { BoardCard } from "../shared/settings";

const card: BoardCard = {
  id: "dependent",
  source: "prompt",
  title: "Continue the work",
  body: "",
  day: "2026-12-17",
  createdAt: "2026-12-17T09:00:00.000Z",
  archivedAt: null,
  dependsOn: ["blocker"],
  runs: [],
};

const source: HandoffPromptSource = {
  title: "Finish the foundation",
  agentId: "agent-a",
  workspaceId: "workspace-handoff",
  summary: "The foundation is done.",
  tests: "npm test — passed",
  decisions: [],
  files: [],
};

const handoff = { sources: [source] };

const folder = { id: "workspace-last", workspaceKind: "directory", directory: "/reports" };
const checkout = { id: "workspace-handoff", workspaceKind: "local_checkout", directory: "/code" };

function defaults(partial: Partial<Parameters<typeof defaultSpawnTarget>[0]> = {}) {
  return defaultSpawnTarget({
    activeWorkspaces: [folder, checkout],
    lastRunWorkspaceId: "workspace-last",
    handoffWorkspaceId: source.workspaceId,
    includeHandoff: true,
    ...partial,
  });
}

describe("spawn defaults", () => {
  it("prefers the handoff workspace when it is active", () => {
    expect(defaults()).toEqual({ kind: "workspace", workspaceId: "workspace-handoff" });
  });

  it("falls back to the last-run workspace when the handoff workspace is unavailable", () => {
    expect(defaults({ activeWorkspaces: [folder] })).toEqual({
      kind: "workspace",
      workspaceId: "workspace-last",
    });
  });

  it("branches a fresh card from the most recent checkout, skipping a newer plain folder", () => {
    expect(defaults({
      activeWorkspaces: [folder, checkout, { ...checkout, id: "older", directory: "/other" }],
      lastRunWorkspaceId: undefined,
      handoffWorkspaceId: undefined,
    })).toEqual({ kind: "run", cwd: "/code" });
  });

  it("requires a choice when no Git workspace has a usable path", () => {
    expect(defaults({
      activeWorkspaces: [folder, { ...checkout, directory: null }],
      lastRunWorkspaceId: "closed",
      handoffWorkspaceId: "closed",
    })).toBeNull();
  });

  it("uses the existing workspace default when handoff is toggled off", () => {
    expect(defaults({ includeHandoff: false })).toEqual({ kind: "workspace", workspaceId: "workspace-last" });
  });

  it("uses the handoff seed by default and restores the title seed when toggled off", () => {
    expect(spawnPromptSeed(card, handoff, true)).toBe(handoffSeed(card, handoff.sources));
    expect(spawnPromptSeed(card, handoff, false)).toBe(titleSeed(card));
  });
});
