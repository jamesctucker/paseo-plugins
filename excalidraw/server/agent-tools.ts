import { defineAgentTool, type AgentToolContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { boardRef, operations, snapshot, type BoardRef } from "../shared/diagram";
import { read, workspace } from "./boards";
import type { Proposals } from "./proposals";

function agentRoot(ctx: AgentToolContext, ref: BoardRef) {
  if (!ctx.agent.workspaceId || ctx.agent.workspaceId !== ref.workspaceId)
    throw Error("Diagram belongs to a different workspace");
  return workspace(ctx, ref.workspaceId);
}
export function tools(store: Proposals) {
  return [
    defineAgentTool({
      name: "diagram_read",
      description:
        "Read an explicitly attached Excalidraw workspace board. Returns current base hash, geometry and relationships without image data.",
      input: boardRef,
      async execute(ref, ctx) {
        const current = await read(await agentRoot(ctx, ref), ref);
        const data = { ...ref, baseHash: current.hash, ...snapshot(current.doc) };
        return { text: JSON.stringify(data), structuredContent: data };
      },
    }),
    defineAgentTool({
      name: "diagram_propose",
      description:
        "Submit operations for whole-board human review. Use unique IDs, positive sizes and absolute coordinates. Use connect with from/to shape IDs to create or rebind an arrow. Labels generate bound text. Never write the file.",
      input: boardRef.extend({
        baseHash: z.string().regex(/^[0-9a-f]{64}$/),
        summary: z.string().trim().min(1).max(500),
        operations,
      }),
      async execute(input, ctx) {
        const proposal = await store.propose(await agentRoot(ctx, input), ctx.agent.id, input);
        const { workspaceId, id } = proposal;
        await ctx.notifications
          .send({
            title: "Review Excalidraw proposal",
            body: proposal.summary,
            key: id,
            open: { type: "screen", screenId: "review", params: { workspaceId, id } },
          })
          .catch(() => console.warn("Diagram notification unavailable"));
        return {
          text: "Pending human review: " + id,
          structuredContent: { id, status: proposal.status },
        };
      },
    }),
  ];
}
