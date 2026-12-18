import { defineAttachmentSource, defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { boardRef } from "./diagram";
const workspace = boardRef.pick({ workspaceId: true });
const board = z.object({ path: z.string(), absolute: z.string() });
const key = workspace.extend({ id: z.string() });
const summary = key.extend({
  path: z.string(),
  summary: z.string(),
  status: z.enum(["pending", "applied"]),
  createdAt: z.string(),
});
const contents = z.object({ boards: board.array(), proposals: summary.array() });
export const library = defineRpc({
  name: "diagrams.list",
  input: workspace,
  output: contents,
});
export const catalog = defineRpc({
  name: "diagrams.catalog",
  input: z.object({}),
  output: contents
    .extend({
      workspaceId: z.string(),
      name: z.string(),
      title: z.string().nullable(),
      unavailable: z.boolean(),
    })
    .array(),
});
export const newBoard = defineRpc({
  name: "diagrams.create",
  input: workspace.extend({ name: z.string() }),
  output: board,
});
export const updates = defineSubscription({
  name: "diagrams.updates",
  input: workspace.partial(),
  event: z.object({}),
});
export const preview = defineRpc({
  name: "diagrams.preview",
  input: key,
  output: summary.extend({
    before: z.string(),
    after: z.string(),
    changes: z.array(z.object({ id: z.string(), type: z.string(), action: z.string() })),
  }),
});
export const check = defineRpc({
  name: "diagrams.check",
  input: key,
  output: z.object({ stale: z.boolean(), status: summary.shape.status }),
});
export const decide = defineRpc({
  name: "diagrams.decide",
  input: key.extend({ action: z.enum(["accept", "reject", "regenerate", "undo"]) }),
  output: z.object({}),
});
export const search = defineRpc({
  name: "diagrams.search",
  input: z.object({ query: z.string() }),
  output: z.object({
    items: z.array(
      z.object({
        id: z.string(),
        identifier: z.string(),
        title: z.string(),
        subtitle: z.string(),
        url: z.string().url(),
        text: z.string(),
        resourceType: z.string(),
      }),
    ),
  }),
});
export const attachments = defineAttachmentSource({
  id: "diagrams",
  title: "Excalidraw diagram",
  icon: "Shapes",
  pickerTitle: "Attach Excalidraw diagram",
  searchPlaceholder: "Search diagrams and workspaces",
  search,
});
