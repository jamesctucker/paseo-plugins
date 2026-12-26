import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { boardDoc } from "../../shared/settings";
import { sharedValues, snapshotSchema, type BoardHost, type Snapshot } from "../../shared/sync";
import { z } from "zod";

export function importBoard(input: unknown, host: BoardHost) {
  const source = z.object({ version: z.literal(boardDoc.version), values: boardDoc.schema.strict() }).parse(input);
  const values = sharedValues(source.values, host);
  if (new Set(values.cards.map(card => card.id)).size !== values.cards.length) throw new Error("Duplicate card IDs");
  return values;
}

export function openBoard(path: string) {
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE IF NOT EXISTS board (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data TEXT NOT NULL)");
  const select = db.prepare("SELECT revision, data FROM board WHERE id=1");
  const update = db.prepare("UPDATE board SET revision=revision+1, data=? WHERE id=1 AND revision=?");
  function read(): Snapshot {
    const row = select.get();
    if (!row) throw new Error("Import a board before starting the service.");
    return snapshotSchema.parse({ revision: row.revision, values: JSON.parse(String(row.data)) });
  }
  return {
    read,
    seed(values: Snapshot["values"]) {
      db.prepare("INSERT INTO board VALUES (1, 1, ?)").run(JSON.stringify(values));
      if (!isDeepStrictEqual(read().values, values)) throw new Error("Import verification failed");
    },
    save(next: Snapshot, host: BoardHost) {
      const current = read();
      if (current.revision !== next.revision) return { status: "conflict", snapshot: current };
      const prior = new Map(current.values.cards.map(card => [card.id, card.runs]));
      if (new Set(next.values.cards.map(card => card.id)).size !== next.values.cards.length) return null;
      for (const card of next.values.cards) {
        const before = prior.get(card.id) ?? [];
        if (card.runs.length < before.length) return null;
        for (const [i, run] of card.runs.entries()) {
          const old = before[i];
          if (old && old.serverId !== host.serverId) {
            if (!isDeepStrictEqual(old, run)) return null;
            continue;
          }
          if (run.serverId !== host.serverId || run.hostLabel !== (old?.hostLabel ?? host.hostLabel)) return null;
          if (old && !isDeepStrictEqual({ ...old, acceptedAt: run.acceptedAt }, run)) return null;
        }
      }
      const result = update.run(JSON.stringify(next.values), next.revision);
      return { status: result.changes ? "saved" : "conflict", snapshot: read() };
    },
    close: () => db.close(),
  };
}
