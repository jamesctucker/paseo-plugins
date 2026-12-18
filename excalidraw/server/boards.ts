import { constants, promises as fs } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { boardRef, filename, prefix, parse, type BoardRef } from "../shared/diagram";

export async function workspaces({ paseo }: PluginHandlerContext) {
  const { entries } = await paseo.workspaces.list({});
  return entries.flatMap((w) => {
    const root = w.workspaceDirectory ?? w.projectRootPath;
    return root
      ? [
          {
            id: w.id,
            title: w.title ?? w.name ?? null,
            name: w.projectDisplayName + " · " + path.basename(root),
            root,
          },
        ]
      : [];
  });
}
export async function workspace(ctx: PluginHandlerContext, id: string) {
  const found = (await workspaces(ctx)).find((w) => w.id === id);
  if (!found) throw Error("Workspace unavailable");
  return found.root;
}
async function directory(root: string, create = false) {
  let dir = await fs.realpath(root);
  for (const part of ["docs", "diagrams"]) {
    dir = path.join(dir, part);
    if (create)
      await fs.mkdir(dir).catch((err) => {
        if (err.code !== "EEXIST") throw err;
      });
    if (!(await fs.lstat(dir)).isDirectory() || (await fs.realpath(dir)) !== dir)
      throw Error("Unsafe diagram directory");
  }
  return dir;
}
export async function list(root: string) {
  try {
    const dir = await directory(root);
    return (await fs.readdir(dir, { withFileTypes: true }))
      .filter((f) => f.isFile() && filename.safeParse(f.name).success)
      .map((f) => ({ path: prefix + f.name, absolute: path.join(dir, f.name) }))
      .sort((a, b) => a.path.localeCompare(b.path));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}
export async function create(root: string, name: string) {
  const file = filename.parse(name.trim().replace(/\.excalidraw$/, "") + ".excalidraw");
  const absolute = path.join(await directory(root, true), file);
  await fs.writeFile(
    absolute,
    JSON.stringify(
      { type: "excalidraw", version: 2, source: "paseo", elements: [], appState: {}, files: {} },
      null,
      2,
    ) + "\n",
    { flag: "wx" },
  );
  return { absolute, path: prefix + file };
}
export const hash = (text: string) => createHash("sha256").update(text).digest("hex");
export async function read(root: string, board: BoardRef) {
  const ref = boardRef.parse(board);
  const absolute = path.join(await directory(root), path.basename(ref.path));
  const handle = await fs.open(
    absolute,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 24 * 1024 * 1024)
      throw Error("Expected a regular board up to 24 MiB with no hard links");
    const text = await handle.readFile("utf8");
    return { text, hash: hash(text), doc: parse(text), absolute, mode: stat.mode };
  } finally {
    await handle.close();
  }
}
export async function replace(root: string, board: BoardRef, expected: string, text: string) {
  const current = await read(root, board);
  if (current.hash !== expected) throw Error("Diagram changed. Refresh review.");
  const temp = current.absolute + "." + randomUUID() + ".tmp";
  const file = await fs.open(temp, "wx", current.mode);
  try {
    try {
      await file.writeFile(text);
    } finally {
      await file.close();
    }
    if ((await read(root, board)).hash !== expected) throw Error("Diagram changed before write");
    await fs.rename(temp, current.absolute);
    if ((await read(root, board)).hash !== hash(text)) throw Error("Diagram changed during write");
  } finally {
    await fs.rm(temp, { force: true });
  }
}
