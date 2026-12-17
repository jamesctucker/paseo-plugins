import { describe, expect, it } from "vitest";
import { wouldCreateDependencyCycle } from "../client/dependencies";
import type { BoardCard } from "../shared/settings";

function card(id: string, dependsOn: string[] = []): BoardCard {
  return {
    id,
    source: "prompt",
    title: `Task ${id}`,
    body: "",
    day: "2026-12-17",
    createdAt: "2026-12-17T09:00:00.000Z",
    archivedAt: null,
    dependsOn,
    runs: [],
  };
}

describe("wouldCreateDependencyCycle", () => {
  it("rejects a direct cycle", () => {
    const target = card("target");
    const blocker = card("blocker", ["target"]);

    expect(wouldCreateDependencyCycle(target.id, blocker.id, [target, blocker])).toBe(true);
  });

  it("rejects a transitive cycle through dependents", () => {
    const target = card("target");
    const directDependent = card("direct", ["target"]);
    const transitiveDependent = card("transitive", ["direct"]);
    const unrelated = card("unrelated");

    expect(
      wouldCreateDependencyCycle(target.id, transitiveDependent.id, [target, directDependent, transitiveDependent, unrelated]),
    ).toBe(true);
  });

  it("rejects self-dependency", () => {
    const target = card("target");

    expect(wouldCreateDependencyCycle(target.id, target.id, [target])).toBe(true);
  });

  it("allows an unrelated blocker", () => {
    const target = card("target");
    const blocker = card("blocker");
    const dependent = card("dependent", ["target"]);

    expect(wouldCreateDependencyCycle(target.id, blocker.id, [target, blocker, dependent])).toBe(false);
  });
});
