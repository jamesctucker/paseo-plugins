import { handoffSeed, titleSeed, type HandoffPromptSource } from "../shared/prompt";
import type { BoardCard } from "../shared/settings";

export type DefaultSpawnTarget = { kind: "workspace"; workspaceId: string } | { kind: "run" };

interface SpawnDefaultsInput {
  activeWorkspaceIds: readonly string[];
  lastRunWorkspaceId?: string;
  handoffWorkspaceId?: string;
  includeHandoff: boolean;
}

export function defaultSpawnTarget({
  activeWorkspaceIds,
  lastRunWorkspaceId,
  handoffWorkspaceId,
  includeHandoff,
}: SpawnDefaultsInput): DefaultSpawnTarget {
  const preferredWorkspaceId = includeHandoff ? handoffWorkspaceId : undefined;
  if (preferredWorkspaceId && activeWorkspaceIds.includes(preferredWorkspaceId)) {
    return { kind: "workspace", workspaceId: preferredWorkspaceId };
  }
  if (lastRunWorkspaceId && activeWorkspaceIds.includes(lastRunWorkspaceId)) {
    return { kind: "workspace", workspaceId: lastRunWorkspaceId };
  }
  return { kind: "run" };
}

export function spawnPromptSeed(
  card: BoardCard,
  handoff: { sources: HandoffPromptSource[] } | undefined,
  includeHandoff: boolean,
): string {
  return includeHandoff && handoff?.sources.length ? handoffSeed(card, handoff.sources) : titleSeed(card);
}
