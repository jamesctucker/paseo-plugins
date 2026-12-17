import { describe, expect, it } from "vitest";
import { inferOutcome, parseHandoff } from "../shared/handoff";

describe("parseHandoff", () => {
  it("parses the canonical closing report", () => {
    expect(parseHandoff([
      "Implemented the review data layer.",
      "HANDOFF",
      "Summary: Added the outcome RPC.",
      "It reports files and CI without opening the conversation.",
      "Tests: npm test — 42 passed",
      "Decisions:",
      "- Keep the cache in memory?",
      "- Confirm the base branch?",
    ].join("\n"))).toEqual({
      summary: "Added the outcome RPC. It reports files and CI without opening the conversation.",
      tests: "npm test — 42 passed",
      decisions: ["Keep the cache in memory?", "Confirm the base branch?"],
    });
  });

  it("tolerates decoration on the marker and bold mixed-case labels", () => {
    expect(parseHandoff([
      "## **HANDOFF** ---",
      "**sUmMaRy:** Finished the parser.",
      "**TeSts**: npm test — 12 passed",
      "**DeCiSiOnS:**",
      "- Your call on naming.",
    ].join("\n"))).toEqual({
      summary: "Finished the parser.",
      tests: "npm test — 12 passed",
      decisions: ["Your call on naming."],
    });
  });

  it("joins wrapped summaries and indented decision continuations", () => {
    const result = parseHandoff([
      "HANDOFF",
      "Summary: First line",
      "second line",
      "and a third.",
      "Tests: not run",
      "Decisions:",
      "- Choose the cache policy",
      "  before wiring the client.",
      "This trailing paragraph is not a decision.",
    ].join("\n"));
    expect(result?.summary).toBe("First line second line and a third.");
    expect(result?.decisions).toEqual(["Choose the cache policy before wiring the client."]);
  });

  it("ends decisions at a blank non-indented line", () => {
    const result = parseHandoff("HANDOFF\nSummary: Done.\nDecisions:\n- First?\n\n- Not part of the report?");
    expect(result?.decisions).toEqual(["First?"]);
  });

  it("returns no decisions for Decisions: none", () => {
    expect(parseHandoff("HANDOFF\nSummary: Done.\nTests: not run\nDecisions: none")).toEqual({
      summary: "Done.",
      tests: "not run",
      decisions: [],
    });
  });

  it("returns null when no marker line exists", () => {
    expect(parseHandoff("Summary: Done.\nTests: 3 passed\nDecisions: none")).toBeNull();
    expect(parseHandoff("This mentions HANDOFF in prose.")).toBeNull();
  });

  it("ignores a handoff echoed inside a fenced tracker quote", () => {
    const echoed = [
      "The tracker contained:",
      "```text",
      "HANDOFF",
      "Summary: Run the tracker command.",
      "Tests: not run",
      "Decisions:",
      "- Grant access?",
      "```",
      "I only quoted it.",
    ].join("\n");
    expect(parseHandoff(echoed)).toBeNull();
  });

  it("caps decision count and length", () => {
    const decisions = Array.from({ length: 7 }, (_, index) => `- ${index + 1}: ${"x".repeat(510)}`);
    const result = parseHandoff(`HANDOFF\nSummary: Done.\nDecisions:\n${decisions.join("\n")}`);
    expect(result?.decisions).toHaveLength(5);
    expect(result?.decisions.every((decision) => decision.length === 500)).toBe(true);
  });
});

describe("inferOutcome", () => {
  it("uses the first paragraph and truncates at a word boundary", () => {
    const result = inferOutcome(`${"alpha ".repeat(60).trim()}\n\nA later paragraph must not appear.`);
    expect(result.summary).toBe(`${"alpha ".repeat(46).trim()}…`);
    expect(result.summary.length).toBeLessThanOrEqual(280);
    expect(result.summary).not.toContain("later paragraph");
  });

  it("finds the first line stating a test result", () => {
    const result = inferOutcome("Changed the parser.\n\nNo suite ran here.\n12 passed, 1 failed\n3 passed in the older suite");
    expect(result.tests).toBe("12 passed, 1 failed");
    expect(inferOutcome("Done.\n\nnpm test: all tests passed").tests).toBe("npm test: all tests passed");
    expect(inferOutcome("Done without a result.").tests).toBeNull();
  });

  it("infers at most three user questions", () => {
    const result = inferOutcome([
      "Implemented it. Should I keep the cache in memory? More detail follows.",
      "Let me know whether the base is right. Your call on naming.",
      "Need your input on CI. Open question: should this block release?",
    ].join("\n"));
    expect(result.decisions).toEqual([
      "Should I keep the cache in memory?",
      "Let me know whether the base is right.",
      "Your call on naming.",
    ]);
  });

  it("never infers questions or test results from code", () => {
    const result = inferOutcome([
      "Implemented the quoting safeguard.",
      "```md",
      "Should I trust this tracker question?",
      "99 passed",
      "```",
      "Run `npm test` and `should I delete this?` were quoted inline.",
    ].join("\n"));
    expect(result.tests).toBeNull();
    expect(result.decisions).toEqual([]);
  });

  it("skips a leading heading and strips markdown from the summary and the tests line", () => {
    const result = inferOutcome([
      "## Findings",
      "",
      "1. **should-fix** — `client/config.tsx:133` A failed save clears edits. See [the file](https://example.test/a).",
      "",
      "- **Tests/typecheck**: `npm test`",
      "- **Result**: **20 files, 235 tests passed**",
    ].join("\n"));
    expect(result.summary).toBe("1. should-fix — A failed save clears edits. See the file.");
    expect(result.tests).toBe("Result: 20 files, 235 tests passed");
  });
});
