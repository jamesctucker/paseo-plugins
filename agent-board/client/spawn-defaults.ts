import { handoffSeed, titleSeed, type HandoffPromptSource } from "../shared/prompt";
import type { BoardCard } from "../shared/settings";

export type DefaultSpawnTarget = { kind: "workspace"; workspaceId: string } | { kind: "run"; cwd: string };

interface SpawnWorkspace {
  id: string;
  workspaceKind: string;
  directory: string | null;
}

/** Plain folders can host an agent, but cannot seed a worktree. */
export function freshRunTarget(mostRecentFirst: readonly SpawnWorkspace[]) {
  const cwd = mostRecentFirst.find(workspace => workspace.workspaceKind !== "directory" && workspace.directory)?.directory;
  return cwd ? { kind: "run" as const, cwd } : null;
}

interface SpawnDefaultsInput {
  activeWorkspaces: readonly SpawnWorkspace[];
  lastRunWorkspaceId?: string;
  handoffWorkspaceId?: string;
  includeHandoff: boolean;
}

export function defaultSpawnTarget({
  activeWorkspaces,
  lastRunWorkspaceId,
  handoffWorkspaceId,
  includeHandoff,
}: SpawnDefaultsInput): DefaultSpawnTarget | null {
  const preferredWorkspaceId = includeHandoff ? handoffWorkspaceId : undefined;
  if (preferredWorkspaceId && activeWorkspaces.some(workspace => workspace.id === preferredWorkspaceId)) {
    return { kind: "workspace", workspaceId: preferredWorkspaceId };
  }
  if (lastRunWorkspaceId && activeWorkspaces.some(workspace => workspace.id === lastRunWorkspaceId)) {
    return { kind: "workspace", workspaceId: lastRunWorkspaceId };
  }
  return freshRunTarget(activeWorkspaces);
}

export function spawnPromptSeed(
  card: BoardCard,
  handoff: { sources: HandoffPromptSource[] } | undefined,
  includeHandoff: boolean,
): string {
  return includeHandoff && handoff?.sources.length ? handoffSeed(card, handoff.sources) : titleSeed(card);
}
