import { z } from "zod";

export const IntegrationIdSchema = z.enum(["jira", "github", "linear", "reminders", "markdown"]);
export type IntegrationId = z.infer<typeof IntegrationIdSchema>;

export interface IntegrationDescriptor {
  id: IntegrationId;
  name: string;
  description: string;
}

export const INTEGRATIONS: readonly IntegrationDescriptor[] = [
  { id: "jira", name: "Jira", description: "Add assigned issues and mirror their read-only status." },
  { id: "github", name: "GitHub", description: "Add assigned and authored pull requests, including review signals." },
  { id: "linear", name: "Linear", description: "Add assigned issues and read project chain context." },
  { id: "reminders", name: "Apple Reminders", description: "Pick reminders from selected lists on this Mac for Backlog." },
  { id: "markdown", name: "Markdown", description: "Capture active project next actions from Markdown top notes." },
];

export function visibleIntegrations(selected: readonly IntegrationId[]): IntegrationDescriptor[] {
  const added = new Set(selected);
  return INTEGRATIONS.filter(({ id }) => added.has(id));
}

export function setIntegrationSelected(
  selected: readonly IntegrationId[],
  id: IntegrationId,
  added: boolean,
): IntegrationId[] {
  const next = new Set(selected);
  if (added) next.add(id);
  else next.delete(id);
  return INTEGRATIONS.filter((integration) => next.has(integration.id)).map(({ id: integrationId }) => integrationId);
}
