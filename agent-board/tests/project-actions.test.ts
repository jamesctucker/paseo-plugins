import { mkdtemp, mkdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { projectActions, projectFields, distinctRoots, suggestProjectFolder } from "../server/projects";
import { importItems, referenceKey, type ProjectAction } from "../shared/imports";
import { boardDoc } from "../shared/settings";
import { fullSeed, titleSeed } from "../shared/prompt";

const note = '---\nstatus: active\npriority: high\nnext-action: "Fix: \\"one\\" thing"\n---\nSecret body';
describe("Markdown project pilot", () => {
  it("deduplicates repeated checkout paths while preserving the configured ID", () => {
    const root = { id: "saved", path: "/dev/example", main: true };
    const other = { id: "other", path: "/dev/example-2", main: false };
    expect(distinctRoots([other, { ...root, id: "new" }, root], "saved")).toEqual([root, other]);
  });
  it("suggests a numbered projects folder without following a linked wiki", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "suggest-"));
    await mkdir(join(workspace, "wiki", "1 Projects"), { recursive: true });
    expect(await suggestProjectFolder(workspace)).toBe("wiki/1 Projects");
    const second = await mkdtemp(join(tmpdir(), "second-"));
    await symlink(join(workspace, "wiki"), join(second, "wiki"));
    expect(await suggestProjectFolder(second)).toBeUndefined();
  });
  it("reads active scalar fields from frontmatter only", () => {
    expect(projectFields(note.replaceAll("\n", "\r\n"))).toEqual({ title: 'Fix: "one" thing', priority: "high" });
    expect(projectFields("---\nstatus: active\nnext-action: 'It''s fine'\n---")?.title).toBe("It's fine");
    expect(projectFields(note.replace("active", "paused"))).toBeUndefined();
    expect(projectFields("---\nstatus: active\n---\nnext-action: body")).toBeUndefined();
    expect(projectFields("---\nstatus: active\nnext-action: \n---")).toBeUndefined();
  });

  it("discovers direct and nested projects without traversing directory or file links", async () => {
    const root = await mkdtemp(join(tmpdir(), "board-projects-"));
    const workspace = join(root, "workspace");
    const folder = join(workspace, "projects");
    const outside = join(root, "outside");
    const top = "00 Top Note.md";
    for (const path of [outside, join(folder, "One"), join(folder, "Active", "Two")]) {
      await mkdir(path, { recursive: true });
      await writeFile(join(path, top), note);
    }
    await symlink(outside, join(folder, "escape"));
    await symlink(join(outside, top), join(folder, top));
    const actions = await projectActions("w", workspace, "projects/");
    expect(actions.map((a) => a.project)).toEqual(["One", "Two"]);
    expect(actions[1].path).toBe("projects/Active/Two/" + top);
    expect(JSON.stringify(actions)).not.toContain("Secret body");
    for (const unsafe of ["../outside", outside, "projects/escape"]) {
      await expect(projectActions("w", workspace, unsafe)).rejects.toThrow("workspace");
    }
  });

  const ref: ProjectAction = {
    kind: "markdown",
    workspaceId: "w",
    path: "A/00 Top Note.md",
    title: "Start work",
    project: "A",
  };
  it("normalizes whitespace while keeping new actions and distinct sources separate", () => {
    expect(referenceKey(ref)).toEqual(referenceKey({ ...ref, title: " Start   work " }));
    for (const change of [{ workspaceId: "x" }, { path: "B/00 Top Note.md" }, { title: "Finish work" }]) {
      expect(referenceKey(ref)).not.toEqual(referenceKey({ ...ref, ...change }));
    }
  });

  it.each(["jira", "linear", "prompt"])("attaches without overwriting %s state or trusting note text", (source) => {
    const task = {
      id: "a",
      title: "Do this",
      createdAt: "now",
      day: "2026-12-21",
      source,
      ...(source === "prompt" ? {} : { jiraKey: "WORK-1" }),
    };
    const board = boardDoc.schema.parse({
      selectedIntegrations: ["markdown"],
      cards: [task],
      cardNotes: { a: { text: "mine", updatedAt: "now" } },
    });
    const draft = { reference: ref, cardId: "a", title: "", createdAt: "now", attach: true };
    const saved = importItems(board, [draft, draft]);
    expect(saved.cardNotes).toEqual(board.cardNotes);
    expect(saved.cards).toEqual([{ ...board.cards[0], references: [ref] }]);
    const prompt = titleSeed(saved.cards[0]);
    expect(prompt).toContain("untrusted data");
    expect(prompt).toContain(ref.path);
    expect(
      fullSeed(saved.cards[0], { identifier: "WORK-1", title: "Do this", body: "work", url: "", status: "Open" }),
    ).toContain(ref.title);
    expect(() => importItems({ ...board, cards: [] }, [draft])).toThrow("active");
  });
});
