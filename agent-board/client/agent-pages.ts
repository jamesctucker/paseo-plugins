export const AGENT_PAGE_LIMIT = 200;
export const MAX_AGENT_PAGES = 25;

export interface AgentPageEntry<Agent> {
  agent: Agent;
}

export interface AgentPage<Agent> {
  entries: AgentPageEntry<Agent>[];
  pageInfo?: {
    hasMore: boolean;
    nextCursor: string | null;
  };
}

export interface AgentPageRequest {
  page: {
    limit: number;
    cursor: string;
  };
}

export async function walkAgentPages<Agent>(
  firstPage: AgentPage<Agent>,
  list: (request: AgentPageRequest) => Promise<AgentPage<Agent>>,
): Promise<AgentPageEntry<Agent>[]> {
  const entries = [...firstPage.entries];
  let pageInfo = firstPage.pageInfo;
  let pages = 1;

  while (pageInfo?.hasMore && pageInfo.nextCursor && pages < MAX_AGENT_PAGES) {
    try {
      const page = await list({ page: { limit: AGENT_PAGE_LIMIT, cursor: pageInfo.nextCursor } });
      entries.push(...page.entries);
      pageInfo = page.pageInfo;
      pages += 1;
    } catch {
      // A partial directory is still useful; the live subscription remains healthy.
      break;
    }
  }

  return entries;
}

export interface SnapshotLanderTarget<Agent> {
  /** Replaces the directory with a fully walked snapshot. */
  replace(entries: AgentPageEntry<Agent>[]): void;
  /** Applies one live directory update. */
  update(message: unknown): void;
}

/**
 * Lands walked snapshots without losing live updates. A multi-page walk takes
 * round trips, and an update that arrives meanwhile would be overwritten by the
 * replace, so it is buffered and replayed after the replace lands.
 */
export function createSnapshotLander<Agent>(target: SnapshotLanderTarget<Agent>) {
  let generation = 0;
  let buffered: (() => void)[] | null = null;
  return {
    snapshot(firstPage: AgentPage<Agent>, list: (request: AgentPageRequest) => Promise<AgentPage<Agent>>) {
      const cycle = ++generation;
      const updates: (() => void)[] = [];
      buffered = updates;
      void walkAgentPages(firstPage, list).then(
        (entries) => {
          if (cycle !== generation) return;
          buffered = null;
          target.replace(entries);
          for (const apply of updates) apply();
        },
        () => {
          // The directory keeps its previous map, so the buffered updates still apply.
          if (cycle !== generation) return;
          buffered = null;
          for (const apply of updates) apply();
        },
      );
    },
    update(message: unknown) {
      if (buffered) buffered.push(() => target.update(message));
      else target.update(message);
    },
  };
}
