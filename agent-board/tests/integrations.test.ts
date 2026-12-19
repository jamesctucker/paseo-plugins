import { describe, expect, it } from "vitest";
import {
  INTEGRATIONS,
  setIntegrationSelected,
  visibleIntegrations,
} from "../shared/integrations";
import { boardDoc } from "../shared/settings";

describe("integration catalog", () => {
  it("lists only the integrations a user explicitly added", () => {
    expect(INTEGRATIONS.map(({ id }) => id)).toEqual(["jira", "github", "linear", "reminders", "markdown"]);
    expect(visibleIntegrations(["linear"]).map(({ id }) => id)).toEqual(["linear"]);
    expect(visibleIntegrations([])).toEqual([]);
  });

  it("adds and removes integrations without changing any other selection", () => {
    const withLinear = setIntegrationSelected([], "linear", true);
    const withBoth = setIntegrationSelected(withLinear, "jira", true);

    expect(withBoth).toEqual(["jira", "linear"]);
    expect(setIntegrationSelected(withBoth, "linear", true)).toEqual(["jira", "linear"]);
    expect(setIntegrationSelected(withBoth, "linear", false)).toEqual(["jira"]);
    expect(setIntegrationSelected(withBoth, "github", false)).toEqual(["jira", "linear"]);
  });

  it("starts new boards empty and preserves the channels on existing boards", async () => {
    expect(boardDoc.schema.parse({}).selectedIntegrations).toEqual([]);

    const migrated = await boardDoc.migrate?.({ cards: [] }, 13);
    expect(migrated).toMatchObject({ selectedIntegrations: ["jira", "github", "linear"] });
  });
});
