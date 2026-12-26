import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { RpcInput } from "@getpaseo/plugin";
import { DEFAULT_ASSIGNED_JQL, type BoardValues, type GitHubConfig, type JiraConfig, type LinearConfig } from "../shared/settings";
import {
  boardCapabilitiesRpc,
  boardStopRpc,
  githubGetRpc,
  githubListRpc,
  githubReviewGatesRpc,
  githubSearchRpc,
  issueGetRpc,
  issueListRpc,
  issueSearchRpc,
  jiraStatusesRpc,
  linearChainRpc,
  linearGetRpc,
  linearListRpc,
  linearSearchRpc,
  linearStatusesRpc,
  prCheckoutRpc,
  spawnPathCheckRpc,
  spawnProviderRpc,
} from "../shared/contracts";
import { createJiraAdapter, type JiraAdapter } from "./jira";
import { createGitHubAdapter, type GitHubAdapter, resolvePrCheckout } from "./github";
import { createLinearAdapter, type LinearAdapter } from "./linear";
import { linkedAgentIds } from "../shared/lanes";
import { createVault } from "./credentials";
import { resolveCli, stopAgent } from "./stop";
import { createReviewOutcome } from "./review";
import { INTEGRATIONS, type IntegrationId } from "../shared/integrations";

/**
 * RPC handlers. Each call re-reads the config document, so token edits in the
 * settings screen take effect without a plugin reload.
 */

export interface AdapterStore<C> {
  readConfig(): Promise<C>;
}

export function createHandlers(
  jiraStore: AdapterStore<JiraConfig>,
  githubStore: AdapterStore<GitHubConfig>,
  linearStore: AdapterStore<LinearConfig>,
  boardStore: AdapterStore<BoardValues>,
  vault = createVault(),
  runStore = boardStore,
) {
  async function integrationAdded(id: IntegrationId): Promise<boolean> {
    const board = await boardStore.readConfig();
    return board.selectedIntegrations.includes(id);
  }

  async function requireIntegration(id: IntegrationId): Promise<void> {
    if (await integrationAdded(id)) return;
    const name = INTEGRATIONS.find((integration) => integration.id === id)?.name ?? id;
    throw new Error(`${name} is not added to Agent Board. Add ${name} from Integrations to use it.`);
  }

  async function jira(): Promise<JiraAdapter> {
    await requireIntegration("jira");
    const config = await jiraStore.readConfig();
    return createJiraAdapter({ ...config, token: vault.open("jira", config), defaultJql: DEFAULT_ASSIGNED_JQL });
  }

  async function github(): Promise<GitHubAdapter> {
    await requireIntegration("github");
    return createGitHubAdapter({ token: vault.open("github", await githubStore.readConfig()) });
  }

  async function linear(): Promise<LinearAdapter> {
    await requireIntegration("linear");
    return createLinearAdapter({ apiKey: vault.open("linear", await linearStore.readConfig()) });
  }

  const reviewOutcome = createReviewOutcome({
    readGitHubToken: async () => {
      await requireIntegration("github");
      return vault.open("github", await githubStore.readConfig());
    },
  });

  return {
    jira: {
      async search({ query }: RpcInput<typeof issueSearchRpc>) {
        return { items: await (await jira()).search(query) };
      },

      async list(_input: RpcInput<typeof issueListRpc>) {
        return { items: await (await jira()).listAssigned() };
      },

      async get({ key }: RpcInput<typeof issueGetRpc>) {
        return (await jira()).get(key);
      },

      async statuses({ keys }: RpcInput<typeof jiraStatusesRpc>) {
        if (!(await integrationAdded("jira"))) return { statuses: {} };
        const config = await jiraStore.readConfig();
        if (!config.credential) return { statuses: {} };
        return { statuses: await createJiraAdapter({ ...config, token: vault.open("jira", config) }).statuses(keys) };
      },
    },

    github: {
      async search({ query }: RpcInput<typeof githubSearchRpc>) {
        return { items: await (await github()).search(query) };
      },

      async list(_input: RpcInput<typeof githubListRpc>) {
        return { items: await (await github()).listAssigned() };
      },

      async get({ key }: RpcInput<typeof githubGetRpc>) {
        return (await github()).get(key);
      },

      async reviewGates(_input: RpcInput<typeof githubReviewGatesRpc>) {
        if (!(await integrationAdded("github"))) return { reviewRequested: [], changesRequested: [] };
        const config = await githubStore.readConfig();
        if (!config.credential) return { reviewRequested: [], changesRequested: [] };
        return createGitHubAdapter({ token: vault.open("github", config) }).reviewGates();
      },

      async prCheckout(
        { repo }: RpcInput<typeof prCheckoutRpc>,
        context: PluginHandlerContext,
      ) {
        let roots: string[] = [];
        try {
          const result = await context.paseo.workspaces.list({});
          roots = result.entries
            .map((entry) => entry.workspaceDirectory ?? entry.projectRootPath)
            .filter((root: string | undefined | null): root is string => Boolean(root));
        } catch {
          // No roots means no checkout; the null answer below says so.
        }
        return { path: await resolvePrCheckout(repo, roots) };
      },
    },

    linear: {
      async search({ query }: RpcInput<typeof linearSearchRpc>) {
        return { items: await (await linear()).search(query) };
      },

      async list(_input: RpcInput<typeof linearListRpc>) {
        return { items: await (await linear()).listAssigned() };
      },

      async get({ key }: RpcInput<typeof linearGetRpc>) {
        return (await linear()).get(key);
      },

      async statuses({ keys }: RpcInput<typeof linearStatusesRpc>) {
        if (!(await integrationAdded("linear"))) return { statuses: {} };
        const config = await linearStore.readConfig();
        if (!config.credential) return { statuses: {} };
        return { statuses: await createLinearAdapter({ apiKey: vault.open("linear", config) }).statuses(keys) };
      },

      async chain({ key }: RpcInput<typeof linearChainRpc>) {
        if (!(await integrationAdded("linear"))) return null;
        const config = await linearStore.readConfig();
        if (!config.credential) return null;
        return createLinearAdapter({ apiKey: vault.open("linear", config) }).chain(key);
      },
    },

    review: {
      outcome: reviewOutcome,
    },

    board: {
      async stop({ agentId }: RpcInput<typeof boardStopRpc>) {
        const { cards } = await runStore.readConfig();
        if (!linkedAgentIds(cards).has(agentId)) throw new Error("Agent is no longer linked to an active card.");
        await stopAgent(agentId);
        return { ok: true as const };
      },

      async capabilities(_input: RpcInput<typeof boardCapabilitiesRpc>) {
        return { canStop: resolveCli() !== null };
      },
    },

    spawn: {
      async provider({ source }: RpcInput<typeof spawnProviderRpc>) {
        if (source === "linear") {
          const { spawnProviderLinear } = await linearStore.readConfig();
          if (spawnProviderLinear) return { provider: spawnProviderLinear };
        }
        const { spawnProvider, spawnProviderJira } = await jiraStore.readConfig();
        return { provider: source === "jira" && spawnProviderJira ? spawnProviderJira : spawnProvider };
      },

      async pathCheck({ path }: RpcInput<typeof spawnPathCheckRpc>) {
        // The sheet accepts "~/" because humans type it; Node doesn't.
        const expanded = path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
        try {
          return { exists: statSync(expanded).isDirectory() };
        } catch {
          return { exists: false };
        }
      },
    },
  };
}

/** Config source backed by a registered settings document. */
export function settingsStore<C>(
  settings: {
    read(): Promise<{ status: "ready"; values: C } | { status: "invalid"; error: string }>;
  },
  _context?: PluginHandlerContext,
): AdapterStore<C> {
  return {
    async readConfig() {
      const state = await settings.read();
      if (state.status === "ready") return state.values;
      throw new Error(`Channel config is invalid: ${"error" in state ? state.error : "unknown"}`);
    },
  };
}