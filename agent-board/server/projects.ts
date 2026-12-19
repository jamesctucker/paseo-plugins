import { constants } from "node:fs";
import { open, readdir, realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { ProjectAction } from "../shared/imports";
import type { BoardValues } from "../shared/settings";

// The pilot accepts scalar frontmatter fields. Never interpret YAML tags, aliases or note bodies.
function scalar(value: string) {
  if (value.startsWith('"')) {
    try {
      const parsed = JSON.parse(value);
      return typeof parsed === "string" ? parsed.trim() : "";
    } catch {
      return "";
    }
  }
  if (value.startsWith("'")) return value.endsWith("'") ? value.slice(1, -1).replace(/''/g, "'").trim() : "";
  if (/^(?:null|~|#.*)$/i.test(value) || /^[>|&*!{\[]/.test(value)) return "";
  return value.replace(/\s+#.*$/, "").trim();
}

export function projectFields(text: string) {
  const header = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!header) return;
  const fields = new Map<string, string>();
  for (const line of header[1].split(/\r?\n/)) {
    const pair = /^(status|priority|next-action):[ \t]*(.*)$/.exec(line);
    if (pair) fields.set(pair[1], scalar(pair[2].trim()));
  }
  const title = fields.get("next-action");
  if (fields.get("status") === "active" && title) return { title, priority: fields.get("priority") };
}

function within(root: string, path: string) {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
}

async function noteFields(file: string) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const buffer = Buffer.alloc(32 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return projectFields(buffer.toString("utf8", 0, bytesRead));
  } finally {
    await handle.close();
  }
}

async function projectRoot(workspace: string, folder: string) {
  if (!folder.trim() || isAbsolute(folder) || folder.split(sep).includes("..")) {
    throw new Error("Choose a project folder relative to the workspace.");
  }
  const root = await realpath(workspace);
  const selected = join(root, folder);
  const start = await realpath(selected).catch(() => null);
  if (!start || !within(root, start) || start !== selected.replace(/[\\/]+$/, "") || !(await stat(start)).isDirectory()) {
    throw new Error("Choose an existing folder inside the workspace without symbolic links.");
  }
  return { start, root };
}

export async function projectActions(workspaceId: string, workspace: string, folder: string): Promise<ProjectAction[]> {
  const { start, root } = await projectRoot(workspace, folder);
  const actions: ProjectAction[] = [];
  const pending = [start];
  let count = 0;
  while (pending.length) {
    if (++count > 2000) throw new Error("Too many folders. Choose a narrower project directory.");
    const directory = pending.pop()!;
    if ((await realpath(directory)) !== directory) throw new Error("The project folder changed. Reopen Markdown.");
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules") {
        pending.push(join(directory, entry.name));
      }
    }
    const top = entries.find((entry) => entry.isFile() && entry.name === "00 Top Note.md");
    if (!top) continue;
    const file = join(directory, top.name);
    if ((await realpath(file)) !== file) continue;
    const fields = await noteFields(file);
    if (fields)
      actions.push({
        kind: "markdown",
        workspaceId,
        path: relative(root, file),
        project: basename(directory),
        ...fields,
      });
  }
  return actions.sort((a, b) => a.project.localeCompare(b.project));
}

type ProjectWorkspace = { id: string; path: string; main: boolean };

// Several Paseo sessions can refer to the same checkout. Keep a configured
// workspace's ID stable so earlier captures still match their source.
export function distinctRoots(roots: ProjectWorkspace[], saved?: string) {
  const byPath = new Map<string, ProjectWorkspace>();
  for (const root of roots) {
    if (!byPath.has(root.path) || root.id === saved) byPath.set(root.path, root);
  }
  return [...byPath.values()].sort((a, b) => Number(b.main) - Number(a.main) || a.path.localeCompare(b.path));
}

// Only directory names are inspected here. Read project notes after a folder is chosen.
export async function suggestProjectFolder(workspace: string) {
  const root = await realpath(workspace).catch(() => null);
  if (!root) return;
  for (const directory of [root, join(root, "wiki")]) {
    if ((await realpath(directory).catch(() => null)) !== directory) continue;
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    const match = entries.find((e) => e.isDirectory() && /^(?:[0-9]+[ ._-]+)?projects$/i.test(e.name));
    if (match) return relative(root, join(directory, match.name));
  }
}

export async function readProjects(
  board: Pick<BoardValues, "selectedIntegrations" | "projectFolder">,
  { setup, validate }: { setup: boolean; validate?: BoardValues["projectFolder"] },
  paseo: PluginHandlerContext["paseo"],
) {
  if (!board.selectedIntegrations.includes("markdown")) throw new Error("Add Markdown in Apps first.");
  const { entries } = await paseo.workspaces.list({});
  const workspaces = entries.flatMap((entry) => {
    if (entry.archivingAt || entry.background) return [];
    const path = entry.workspaceDirectory ?? entry.projectRootPath;
    return path ? [{ id: entry.id, path, main: !entry.projectRootPath || path === entry.projectRootPath }] : [];
  });
  if (setup) {
    if (validate) {
      const selected = workspaces.find((w) => w.id === validate.workspaceId);
      if (!selected) throw new Error("Select an open workspace.");
      await projectRoot(selected.path, validate.folder);
      return { workspaces: [], items: [] };
    }
    const roots = distinctRoots(workspaces, board.projectFolder?.workspaceId);
    const choices = await Promise.all(
      roots.map(async ({ id, path, main }) => ({
        id,
        path,
        suggestedFolder: main ? await suggestProjectFolder(path) : undefined,
      })),
    );
    return { workspaces: choices, items: [] };
  }
  const config = board.projectFolder;
  const workspace = workspaces.find((w) => w.id === config?.workspaceId);
  if (!config || !workspace) throw new Error("Reopen the configured workspace or choose another project folder.");
  return { workspaces: [], items: await projectActions(workspace.id, workspace.path, config.folder) };
}
