import type { PluginServerContext } from "@getpaseo/plugin/server";
import { pathToFileURL } from "node:url";
import { catalog, library, newBoard, updates, preview, check, decide, search } from "./shared/contracts";
import { prefix } from "./shared/diagram";
import { create, list, workspace, workspaces } from "./server/boards";
import { Proposals } from "./server/proposals";
import { tools } from "./server/agent-tools";

export default function contribute(server: PluginServerContext) {
  const store = new Proposals();
  server.handle(library, async ({ workspaceId }, ctx) => ({
    boards: await list(await workspace(ctx, workspaceId)),
    proposals: store.list(workspaceId),
  }));
  server.handle(catalog, async (_, ctx) => {
    const entries = await workspaces(ctx);
    return Promise.all(
      entries.map(async ({ id, title, name, root }) => {
        // An offline or unsafe workspace must not hide the rest of the host.
        const boards = await list(root).catch(() => null);
        const proposals = store.list(id).filter((p) => p.status === "pending");
        return { workspaceId: id, title, name, boards: boards ?? [], proposals, unavailable: !boards };
      }),
    );
  });
  server.handle(newBoard, async ({ workspaceId, name }, ctx) => {
    const result = await create(await workspace(ctx, workspaceId), name);
    store.notify(workspaceId);
    return result;
  });
  server.handle(updates, ({ workspaceId }, { push }) =>
    store.subscribe((id) => {
      if (workspaceId === undefined || id === workspaceId) void push({}).catch(() => {});
    }),
  );
  server.handle(preview, (input) => store.preview(input));
  server.handle(check, async (input, ctx) =>
    store.check(await workspace(ctx, input.workspaceId), input),
  );
  server.handle(decide, async (input, ctx) =>
    store.decide(await workspace(ctx, input.workspaceId), input, async (id, message) => {
      await ctx.paseo.agents.ref(id).send(message, { activeTurnBehavior: "queue" });
    }),
  );
  server.handle(search, async ({ query }, ctx) => {
    const results = await Promise.all(
      (await workspaces(ctx)).map(async (w) => {
        const boards = await list(w.root).catch(() => []);
        return boards
          .filter((b) => (w.name + " " + b.path).toLowerCase().includes(query.trim().toLowerCase()))
          .map((b) => {
            const title = b.path.slice(prefix.length);
            return {
              id: w.id + "/" + b.path,
              identifier: title,
              title,
              subtitle: w.name,
              url: pathToFileURL(b.absolute).href,
              resourceType: "diagram",
              text: `Excalidraw board attached.\n${JSON.stringify({ workspaceId: w.id, path: b.path })}\nRead the current board with diagram_read. Use diagram_propose for all edits. Never write the file directly.`,
            };
          });
      }),
    );
    return { items: results.flat() };
  });
  const injected = tools(store);
  return server.addHook("agent.open.before", async ({ request }) => {
    if (request.background || request.purpose !== "interactive" || !request.capabilities.tools) return;
    if (injected.some((tool) => request.capabilities.disabledTools?.includes(tool.name))) return;
    return {
      ...request,
      tools: [...request.tools, ...injected],
      ...(request.capabilities.appendSystemPrompt
        ? {
            appendSystemPrompt: [
              ...(request.appendSystemPrompt ?? []),
              "Only target explicitly attached Excalidraw diagrams. Read with diagram_read and submit changes with diagram_propose. Never create or edit board files directly.",
            ],
          }
        : {}),
    };
  });
}
