import { sharedConnection } from "./server/sync";
import { readShared, writeShared, projectBoard } from "./shared/sync";
import { readProjects } from "./server/projects";
import { projectsRpc, remindersRpc } from "./shared/capture-rpc";
import { readReminders } from "./server/reminders";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { boardDoc, githubConfigDoc, jiraConfigDoc, linearConfigDoc } from "./shared/settings";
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
  reviewOutcomeRpc,
  spawnPathCheckRpc,
  spawnProviderRpc,
  sealCredentialRpc,
} from "./shared/contracts";
import { createVault, protectedDoc } from "./server/credentials";
import { createHandlers, settingsStore } from "./server/handlers";

export default function contribute(server: PluginServerContext) {
  const vault = createVault();
  const jiraConfig = server.registerSettings(protectedDoc(vault, jiraConfigDoc));
  const githubConfig = server.registerSettings(protectedDoc(vault, githubConfigDoc));
  const linearConfig = server.registerSettings(protectedDoc(vault, linearConfigDoc));
  const board = server.registerSettings(boardDoc);

  const captureStore = settingsStore(board);
  const connection = sharedConnection();
  server.handle(readShared, async () => connection ? connection.read() : null);
  server.handle(writeShared, async input => {
    if (!connection) throw new Error("Shared storage is disabled");
    return connection.write(input);
  });
  const runStore = {
    async readConfig() {
      const local = await captureStore.readConfig();
      if (!connection) return local;
      const { online, host, snapshot } = await connection.read();
      if (!online || !snapshot) throw new Error("Shared board offline");
      return projectBoard(local, snapshot.values, host);
    },
  };

  server.handle(projectsRpc, async (input, { paseo }) => readProjects(await captureStore.readConfig(), input, paseo));
  server.handle(remindersRpc, async ({ setup, authorize }) =>
    readReminders(await captureStore.readConfig(), setup, undefined, process.platform, authorize),
  );

  const handlers = createHandlers(
    settingsStore(jiraConfig), settingsStore(githubConfig), settingsStore(linearConfig), captureStore, vault, runStore,
  );
  server.handle(sealCredentialRpc, ({ channel, secret, domain, email }) => ({
    credential: vault.seal(channel, secret, { domain, email }),
  }));
  server.handle(issueSearchRpc, handlers.jira.search);
  server.handle(issueListRpc, handlers.jira.list);
  server.handle(issueGetRpc, handlers.jira.get);
  server.handle(jiraStatusesRpc, handlers.jira.statuses);
  server.handle(githubSearchRpc, handlers.github.search);
  server.handle(githubListRpc, handlers.github.list);
  server.handle(githubGetRpc, handlers.github.get);
  server.handle(githubReviewGatesRpc, handlers.github.reviewGates);
  server.handle(prCheckoutRpc, handlers.github.prCheckout);
  server.handle(linearSearchRpc, handlers.linear.search);
  server.handle(linearListRpc, handlers.linear.list);
  server.handle(linearGetRpc, handlers.linear.get);
  server.handle(linearStatusesRpc, handlers.linear.statuses);
  server.handle(linearChainRpc, handlers.linear.chain);
  server.handle(boardStopRpc, handlers.board.stop);
  server.handle(boardCapabilitiesRpc, handlers.board.capabilities);
  server.handle(reviewOutcomeRpc, handlers.review.outcome);
  server.handle(spawnProviderRpc, handlers.spawn.provider);
  server.handle(spawnPathCheckRpc, handlers.spawn.pathCheck);
  return () => {};
}