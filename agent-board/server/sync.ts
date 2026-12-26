import { lstatSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { hostSchema, snapshotSchema, type Snapshot } from "../shared/sync";

const configSchema = hostSchema.extend({
  token: z.string().regex(/^[a-f0-9]{64}$/),
  origin: z.url().refine(value => {
    const url = new URL(value);
    return value === url.origin && (url.protocol === "https:" ||
      (url.protocol === "http:" && url.hostname === "127.0.0.1"));
  }),
});

export function sharedConnection(home = process.env.PASEO_HOME || join(homedir(), ".paseo")) {
  const dir = join(home, "agent-board-private");
  const path = join(dir, "sync.json");
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  const parent = lstatSync(dir);
  if (!stat.isFile() || !parent.isDirectory() || [stat, parent].some(s =>
    s.mode & 0o077 || (process.getuid && s.uid !== process.getuid()))) {
    throw new Error("Agent Board requires private sync configuration.");
  }
  const config = configSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  const host = hostSchema.parse(config);
  if (host.serverId !== readFileSync(join(home, "server-id"), "utf8").trim()) {
    throw new Error("Agent Board sync belongs to a different Paseo host.");
  }
  const cache = join(dir, "last-board.json");
  let latest: Snapshot | null = null;
  try {
    const saved = JSON.parse(readFileSync(cache, "utf8"));
    if (saved.origin === config.origin) latest = snapshotSchema.parse(saved.snapshot);
  } catch {
    // The cache is optional, never an authoritative copy.
  }

  function remember(snapshot: Snapshot) {
    if (latest && latest.revision >= snapshot.revision) return;
    latest = snapshot;
    try {
      writeFileSync(cache + ".tmp", JSON.stringify({ origin: config.origin, snapshot }), { mode: 0o600 });
      renameSync(cache + ".tmp", cache);
    } catch {
      console.warn("Agent Board could not persist its read-only cache.");
    }
  }

  async function request(input?: Snapshot) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2200);
    try {
      const response = await fetch(config.origin + "/v1/board", {
        method: input ? "PUT" : "GET",
        headers: { Authorization: "Bearer " + config.token, "Content-Type": "application/json" },
        body: input && JSON.stringify(input),
        redirect: "error",
        signal: controller.signal,
      });
      if (!response.ok && !(input && response.status === 409)) {
        throw new Error("Shared board unavailable (" + response.status + ")");
      }
      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    async read() {
      try {
        remember(snapshotSchema.parse(await request()));
        return { host, online: true, snapshot: latest };
      } catch {
        return { host, online: false, snapshot: latest };
      }
    },
    async write(input: Snapshot) {
      const result = z.object({ status: z.enum(["saved", "conflict"]), snapshot: snapshotSchema }).parse(await request(input));
      remember(result.snapshot);
      return result;
    },
  };
}
