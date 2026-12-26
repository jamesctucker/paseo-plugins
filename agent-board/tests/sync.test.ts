import { once } from "node:events";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { boardDoc, type BoardValues } from "../shared/settings";
import { linkedAgentIds } from "../shared/lanes";
import { handoffSources } from "../shared/depends";
import { commitShared, NOTE_CONFLICT, projectBoard, sharedValues, type Snapshot } from "../shared/sync";
import { importBoard, openBoard } from "../server/service/store";
import { boardServer } from "../server/service/http";
import { sharedConnection } from "../server/sync";

const mac = { serverId: "mac", hostLabel: "Laptop" };
const linux = { serverId: "box", hostLabel: "Desktop" };
const run = { agentId: "collision", workspaceId: "work", startedAt: "2026-06-01" };
const card = { source: "prompt", title: "Capture", createdAt: "2026-06-01", day: null };
const local = boardDoc.schema.parse({
  cards: [{ ...card, id: "a", runs: [run] }, { ...card, id: "b", dependsOn: ["a"] }],
  selectedIntegrations: ["markdown"], projectFolder: { workspaceId: "private", folder: "notes" },
  manualGates: { g: { text: "check", createdAt: "today" } },
  cardNotes: { a: { text: "note", updatedAt: "today" } },
});
const initial = importBoard({ version: 15, values: local }, mac);

describe("shared boards", () => {
  it("imports once, retaining the original document and excluding local setup", () => {
    const store = openBoard(":memory:");
    store.seed(initial);
    expect(() => store.seed(initial)).toThrow();
    expect(store.read().values).toEqual(initial);
    expect(initial.cards[0].runs[0]).toMatchObject(mac);
    expect(local.cards[0].runs[0].serverId).toBeUndefined();
    expect(initial).not.toHaveProperty("selectedIntegrations");
    expect(JSON.stringify(initial)).not.toContain("private");
    expect(initial.manualGates).toEqual(local.manualGates);
    expect(initial.cardNotes).toEqual(local.cardNotes);
    expect(() => importBoard({ version: 16, values: local }, mac)).toThrow();
    store.close();
  });

  it("isolates stop, handoff and workspace IDs and keeps both histories on acceptance", () => {
    const board = projectBoard(local, initial, linux);
    expect(linkedAgentIds(board.cards).size).toBe(0);
    board.cards[0].archivedAt = "yesterday";
    expect(handoffSources(board.cards[1], board.cards)).toEqual([]);
    board.cards[0].runs.push({ ...run, workspaceId: "other" });
    const both = sharedValues(board, linux, initial);
    const next = projectBoard(local, both, linux);
    expect(handoffSources(next.cards[1], next.cards)[0].workspaceId).toBe("other");
    next.cards[0].runs[0] = { ...next.cards[0].runs[0], acceptedAt: "today" };
    const saved = sharedValues(next, linux, both);
    expect(saved.cards[0].runs.map(r => [r.serverId, r.acceptedAt])).toEqual([["mac", null], ["box", "today"]]);
    expect(projectBoard(local, saved, mac).cards[0].runs).toEqual(initial.cards[0].runs);
  });

  it("rebases separate changes but surfaces a concurrent note conflict", async () => {
    const store = openBoard(":memory:");
    store.seed(initial);
    const before = store.read();
    const write = async (next: Snapshot) => {
      const result = store.save(next, mac);
      if (!result) throw new Error("rejected");
      return { ...result, status: result.status === "saved" ? "saved" as const : "conflict" as const };
    };
    const move = (id: string) => (board: BoardValues) => ({
      ...board, cards: board.cards.map(c => c.id === id ? { ...c, day: "2026-06-02" } : c),
    });
    await commitShared(local, mac, before, move("a"), write);
    await commitShared(local, mac, before, move("b"), write);
    expect(store.read().values.cards.every(c => c.day === "2026-06-02")).toBe(true);
    const edit = (text: string) => commitShared(local, mac, before, b => ({
      ...b, cardNotes: { a: { text, updatedAt: "later" } },
    }), write, { key: "a", expected: "note", text });
    expect(await edit("first")).toBeNull();
    expect(await edit("second")).toEqual(NOTE_CONFLICT);
    expect(store.read().values.cardNotes.a.text).toBe("first");
    store.close();
  });

  it("rejects forged remote history, including a changed host ID", () => {
    const store = openBoard(":memory:");
    store.seed(initial);
    const next = store.read();
    next.values.cards[0].runs[0].serverId = linux.serverId;
    expect(store.save(next, linux)).toBeNull();
    expect(store.read().revision).toBe(1);
    store.close();
  });

  it("defaults to local mode and fails closed on invalid sync configuration", () => {
    const home = mkdtempSync(join(tmpdir(), "sync-test-"));
    expect(sharedConnection(home)).toBeNull();
    mkdirSync(join(home, "agent-board-private"), { mode: 0o700 });
    writeFileSync(join(home, "agent-board-private/sync.json"), "{}", { mode: 0o600 });
    expect(() => sharedConnection(home)).toThrow();
  });

  it("serves authenticated updates, persists read-only snapshots and resumes after reconnect", async () => {
    const home = mkdtempSync(join(tmpdir(), "board-service-"));
    const store = openBoard(join(home, "board.sqlite"));
    store.seed(initial);
    const clients = [{ ...mac, token: "a".repeat(64) }, { ...linux, token: "b".repeat(64) }];
    const server = boardServer(store, clients);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("No port");
      const origin = "http://127.0.0.1:" + address.port;
      const endpoint = origin + "/v1/board";
      expect((await fetch(endpoint)).status).toBe(401);
      expect((await fetch(endpoint, { method: "PUT", headers: { Authorization: "Bearer nope" } })).status).toBe(401);
      function connect(client: typeof clients[number]) {
        const root = join(home, client.serverId);
        const dir = join(root, "agent-board-private");
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeFileSync(join(root, "server-id"), client.serverId);
        writeFileSync(join(dir, "sync.json"), JSON.stringify({ ...client, origin }), { mode: 0o600 });
        const connection = sharedConnection(root);
        if (!connection) throw new Error("Missing connection");
        return connection;
      }
      const a = connect(clients[0]);
      const b = connect(clients[1]);
      const start = await a.read();
      if (!start.snapshot) throw new Error("Missing board");
      const update = structuredClone(start.snapshot);
      update.values.cards[0].title = "Shared";
      expect((await a.write(update)).status).toEqual("saved");
      const conflict = await b.write(start.snapshot);
      expect(conflict.status).toEqual("conflict");
      expect(conflict.snapshot.values.cards[0].title).toEqual("Shared");
      server.close();
      await once(server, "close");
      const disconnected = connect(clients[1]);
      expect(await disconnected.read()).toMatchObject({ online: false, snapshot: conflict.snapshot });
      await expect(disconnected.write(update)).rejects.toThrow();
      server.listen(address.port, "127.0.0.1");
      await once(server, "listening");
      expect(await disconnected.read()).toMatchObject({ online: true, snapshot: conflict.snapshot });
    } finally {
      server.close();
      store.close();
    }
  });
});
