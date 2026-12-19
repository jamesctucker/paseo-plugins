import { describe, expect, it } from "vitest";
import { needsBreakdown, requestSummary, requestPreview, requestRoute, requestKey, runLabel } from "../client/requests";

const prompt = { question: "  Which week? ", header: "Period", options: [{ label: "This week" }] };
const question = {
  id: "q",
  kind: "question",
  title: "Question",
  input: { questions: [prompt, { ...prompt, question: "Which format?" }] },
};
const tool = { id: "tool", kind: "tool", title: "Run command" };

describe("request summaries", () => {
  it("distinguishes the agent and gate counts from the number of questions", () => {
    expect(needsBreakdown(1, 2)).toBe("1 agent + 2 gates");
    expect(needsBreakdown(3, 1)).toBe("3 agents + 1 gate");
  });

  it("counts requests once per agent, even with several prompts, and describes both reasons", () => {
    const single = { ...question, input: { questions: [prompt] } };
    expect(requestSummary([[single, single]])).toBe("1 question");
    expect(requestSummary([[question, question]])).toBe("1 question set");
    expect(requestSummary([[question], [question]])).toBe("2 question sets");
    expect(requestSummary([[question, tool]])).toBe("1 question set · 1 permission");
    expect(requestSummary([[tool], []])).toBe("2 permissions");
    expect(requestSummary([[{ id: "a", kind: "future" }]])).toBe("1 request");
  });

  it("previews only structured question input from the pending request", () => {
    expect(requestPreview([question])).toEqual(["Which week?"]);
    expect(requestPreview([{ ...question, input: { questions: [{ question: 3 }] } }])).toEqual([]);
    expect(requestPreview([{ ...question, input: undefined, title: "Which week?" }])).toEqual([]);
    expect(requestPreview([{ ...question, kind: "plan", title: "Review plan" }])).toEqual(["Review plan"]);
  });
});

const run = { agentId: "lead", workspaceId: "w", startedAt: "s", acceptedAt: null };
const card = { id: "c", title: "Export", source: "prompt" as const, body: "", day: null, createdAt: "t", archivedAt: null, runs: [run] };
const agent = {
  id: "worker", workspaceId: "w", parentAgentId: "lead", title: "Reviewer",
  status: "running" as const, updatedAt: "t", createdAt: "t", requiresAttention: false,
  attentionReason: null, lastError: null, pendingPermissions: [question],
};
const row = { card, agent, runNumber: 1 };
const key = requestKey("host", row);

describe("request destinations", () => {
  it("opens the requesting worker on the exact host, including the old client fallback", () => {
    expect(runLabel(row)).toBe("Run 1 · Worker · Reviewer");
    expect(requestRoute("host", row, true, false)).toBe("chat");
    expect(requestRoute("host", row, false, false)).toBe("agent");
    expect(requestRoute("host", row, true, true)).toBeNull();
    expect(requestRoute("host", { ...row, agent: { ...agent, workspaceId: "elsewhere" } }, true, false)).toBe("chat");
    expect(requestRoute("host", { ...row, agent: { ...agent, parentAgentId: "other" } }, true, false)).toBeNull();
  });

  it.each([
    { question: "Missing fields?" },
    { ...prompt, header: 123 },
    { ...prompt, options: null },
    { ...prompt, options: [{ label: 5 }] },
    { ...prompt, question: " " },
  ])("requires every native prompt to be complete (%j)", invalid => {
    const pendingPermissions = [{ ...question, input: { questions: [prompt, invalid] } }];
    expect(requestRoute("host", { ...row, agent: { ...agent, pendingPermissions } }, true, false)).toBe("agent");
    expect(requestPreview(pendingPermissions)).toEqual([]);
  });

  it.each(["tool", "plan", "mode", "unknown", "other"])("uses the full agent for %s and mixed requests", kind => {
    for (const pendingPermissions of [[], [{ ...tool, kind }], [question, { ...tool, kind }]]) {
      expect(requestRoute("host", { ...row, agent: { ...agent, pendingPermissions, attentionReason: "permission" } }, true, false)).toBe("agent");
    }
  });

  it("invalidates the conversation when the host, run, agent, status or question changes", () => {
    expect(requestKey("other", row)).not.toBe(key);
    expect(requestKey("host", { ...row, card: { ...card, runs: [{ ...run, startedAt: "new" }] } })).not.toBe(key);
    for (const change of [
      { id: "other" }, { activeTurnId: "another" }, { workspaceId: "other" }, { parentAgentId: null }, { status: "closed" as const },
      { pendingPermissions: [] }, { pendingPermissions: [question, tool] },
      { pendingPermissions: [{ ...question, id: "new" }] },
      { pendingPermissions: [{ ...question, input: { questions: [{ question: "Where?" }] } }] },
    ]) {
      expect(requestKey("host", { ...row, agent: { ...agent, ...change } })).not.toBe(key);
    }
    expect(requestKey("host", { ...row, agent: { ...agent, updatedAt: "later" } })).toBe(key);
  });
});

it("rejects remote parents even when agent and workspace IDs collide", () => {
  const hint = { ...agent, parentServerId: "remote" };
  expect(requestRoute("host", { ...row, agent: hint }, true, false)).toBeNull();
  expect(requestRoute("host", { ...row, agent: { ...hint, workspaceId: "other" } }, true, false)).toBeNull();
  expect(requestRoute("host", { ...row, agent: { ...agent, id: "lead", workspaceId: "other" } }, true, false)).toBeNull();
});

it("retains tool context for permissions and mixed requests", () => {
  expect(requestPreview([tool])).toEqual(["Run command"]);
  expect(requestPreview([{ ...tool, title: undefined, name: "Shell" }])).toEqual(["Shell"]);
  expect(requestPreview([question, tool])).toEqual(["Question · Which week?", "Permission · Run command"]);
  expect(requestPreview([{ ...question, input: null }])).toEqual([]);
});
