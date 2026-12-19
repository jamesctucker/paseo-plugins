import { describe, expect, it, vi } from "vitest";
import { findIssue, lookupFailure } from "../client/capture";

describe("tracker capture", () => {
  const empty = async () => ({ items: [] });
  it("directs unconnected boards to integrations without requesting a search", async () => {
    const search = vi.fn(empty);
    const result = await findIssue("ENG-7", [], { jira: search, linear: search });
    expect(result.message).toContain("Integrations");
    expect(search).not.toHaveBeenCalled();
  });

  it("distinguishes rejected credentials, connection failures and successful misses", async () => {
    const jira = async () => { throw new Error("Jira rejected the token"); };
    const linear = async () => { throw new Error("network timeout"); };
    const failed = await findIssue("ENG-7", ["jira", "linear"], { jira, linear });
    expect(failed.message).toContain("Settings");
    expect(failed.message).toContain("reach Linear");
    const missing = await findIssue("ENG-7", ["linear"], { jira, linear: empty });
    expect(missing.unavailable).toBe(false);
    expect(missing.message).toContain("No issue found");
    expect(lookupFailure("GitHub", new Error("HTTP 404"))).toContain("access");
  });

  it("still accepts a Linear match after Jira fails", async () => {
    const jira = async () => { throw new Error("network timeout"); };
    const issue = { identifier: "ENG-7", id: "7", title: "Ship", status: "Todo", url: "", text: "", resourceType: "issue" };
    const result = await findIssue("ENG-7", ["jira", "linear"], { jira, linear: async () => ({ items: [issue] }) });
    expect(result).toEqual({ issue, source: "linear" });
  });
});
