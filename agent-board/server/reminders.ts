import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { reminderList, type reminderItem } from "../shared/capture-rpc";
import type { BoardValues } from "../shared/settings";

const execute = promisify(execFile);
const nativeItem = z.object({
  id: z.string().min(1),
  listID: z.string(),
  title: z.string(),
  isCompleted: z.boolean(),
  notes: z.string().nullish(),
  dueDate: z.string().nullish(),
});

const companion = join(homedir(), "Applications", "Agent Board Reminders.app");
const maxBuffer = 8 * 1024 * 1024;

// Launch Services gives the helper its own consent identity on Mac hosts
// where the desktop app has no Reminders usage description.
async function throughCompanion(args: string[]) {
  const directory = await mkdtemp(join(tmpdir(), "agent-board-reminders-"));
  const output = join(directory, "response");
  try {
    await writeFile(output, "", { mode: 0o600, flag: "wx" });
    const request = args[0] === "authorize";
    await execute(
      "/usr/bin/open",
      ["-n", "-W", ...(request ? [] : ["-g"]), "--stdout", output, companion, "--args", ...args],
      { timeout: request ? 60000 : 10000, killSignal: "SIGKILL" },
    );
    const { size } = await stat(output);
    if (!size || size > maxBuffer) throw new Error("Invalid Reminders response");
    return await readFile(output, "utf8");
  } finally {
    await unlink(output).catch(() => {});
    await rmdir(directory);
  }
}

async function remindctl(args: string[]) {
  if (existsSync(companion)) return throughCompanion(args);
  const bin = ["/opt/homebrew/bin/remindctl", "/usr/local/bin/remindctl"].find((path) => existsSync(path)) ?? "remindctl";
  const { stdout } = await execute(bin, [...args, "--json", "--no-input"], {
    timeout: args[0] === "authorize" ? 60000 : 10000,
    maxBuffer,
    killSignal: "SIGKILL",
  });
  return stdout;
}

export async function readReminders(
  board: Pick<BoardValues, "selectedIntegrations" | "reminderLists">,
  setup: boolean,
  run = remindctl,
  platform = process.platform,
  authorize = false,
) {
  if (!board.selectedIntegrations.includes("reminders")) throw new Error("Add Apple Reminders in Apps first.");
  if (platform !== "darwin") throw new Error("Choose a Mac host in Paseo to use Apple Reminders.");

  async function read<T>(schema: z.ZodType<T>, ...args: string[]) {
    try {
      return schema.parse(JSON.parse(await run(args)));
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof z.ZodError) {
        throw new Error("Unexpected Reminders data. Update remindctl on this Mac and retry.");
      }
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        throw new Error("On the Mac running Paseo, install the CLI with brew install steipete/tap/remindctl.");
      }
      // Child process errors can contain private output.
      throw new Error("Could not read Reminders. Check remindctl status on this Mac and retry.");
    }
  }

  const schema = z.object({ authorized: z.boolean(), status: z.string() });
  let status = await read(schema, "status");
  if (authorize && status.status === "not-determined") {
    // The CLI exits nonzero on refusal. Check the real state again rather than assuming denial.
    await run(["authorize"]).catch(() => {});
    status = await read(schema, "status");
  }
  if (!status.authorized) {
    const app = existsSync(companion) ? "Agent Board Reminders" : "the app running remindctl";
    const requestable = status.status === "not-determined";
    let message = "Allow " + app + " in System Settings → Privacy & Security → Reminders, then retry.";
    if (status.status === "restricted")
      message = "This Mac restricts Reminders access. Check Screen Time or device management.";
    if (requestable)
      message = authorize
        ? "macOS hasn’t registered a decision. Check for a prompt on the Mac running Paseo."
        : "Request access on the Mac running Paseo. Choose which lists to show after granting access. Agent Board never changes reminders.";
    if (!existsSync(companion) && status.status !== "restricted") {
      message +=
        " If no prompt or entry appears, install the Agent Board Reminders helper as described in the plugin README.";
    }
    return { lists: [], items: [], permission: { requestable, message } };
  }
  if (authorize) return { lists: [], items: [] };
  const lists = await read(z.array(reminderList), "list");
  const items: z.infer<typeof reminderItem>[] = [];
  if (setup) return { lists, items };
  const selected = new Set(board.reminderLists);
  const chosen = lists.filter((list) => selected.has(list.id));
  if (chosen.length !== selected.size) throw new Error("A selected list is unavailable. Choose lists again.");
  for (const list of chosen) {
    if (list.id.startsWith("-")) throw new Error("Invalid Reminders list ID.");
    const rows = await read(z.array(nativeItem), "list", "--list-id", list.id);
    for (const row of rows) {
      if (row.isCompleted || row.listID !== list.id) continue;
      items.push({
        kind: "reminders",
        id: row.id,
        title: row.title.trim() || "Untitled reminder",
        list: list.title,
        listId: list.id,
        notes: row.notes || undefined,
        dueDate: row.dueDate || undefined,
      });
    }
  }
  return { lists: chosen, items };
}
