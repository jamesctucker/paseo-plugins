import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { reminderSchema, projectSchema } from "./imports";

export const reminderList = z.object({ id: z.string().min(1), title: z.string() });
export const reminderItem = reminderSchema.extend({ listId: z.string().min(1) });
export const remindersRpc = defineRpc({
  name: "capture.reminders",
  input: z.object({ setup: z.boolean(), authorize: z.boolean().optional() }),
  output: z.object({
    permission: z.object({ requestable: z.boolean(), message: z.string() }).optional(),
    lists: z.array(reminderList),
    items: z.array(reminderItem),
  }),
});

export const projectsRpc = defineRpc({
  name: "capture.projects",
  input: z.object({
    setup: z.boolean(),
    validate: z.object({ workspaceId: z.string(), folder: z.string() }).optional(),
  }),
  output: z.object({
    workspaces: z.array(z.object({ id: z.string(), path: z.string(), suggestedFolder: z.string().optional() })),
    items: z.array(projectSchema),
  }),
});
