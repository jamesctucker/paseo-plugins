import type { IntegrationId } from "../shared/integrations";
import type { IssueSummary } from "../shared/tracker";

export function lookupFailure(name: string, cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause);
  if (/not added/i.test(message)) return `Add ${name} in Integrations.`;
  if (/configured|credentials?|token|API key|settings|HTTP 40[13]/i.test(message)) return `Check ${name} in Settings.`;
  if (/HTTP 404|not found/i.test(message)) return `${name} couldn't find that item. Check its ID and access.`;
  return `Couldn't reach ${name}. Try again.`;
}

type Search = (input: { query: string }) => Promise<{ items: IssueSummary[] }>;

export async function findIssue(key: string, selected: readonly IntegrationId[], search: { jira: Search; linear: Search }) {
  const failures: string[] = [];
  const sources = (["jira", "linear"] as const).filter((id) => selected.includes(id));
  if (!sources.length) failures.push("Add Jira or Linear in Integrations.");
  for (const source of sources) {
    try {
      const { items } = await search[source]({ query: key });
      const issue = items.find((item) => item.identifier.toUpperCase() === key.toUpperCase());
      if (issue) return { issue, source };
    } catch (cause) {
      failures.push(lookupFailure(source === "jira" ? "Jira" : "Linear", cause));
    }
  }
  return {
    source: sources[0] ?? "jira",
    unavailable: failures.length > 0,
    message: failures.join(" ") || `No issue found for ${key} in the connected trackers.`,
  };
}
