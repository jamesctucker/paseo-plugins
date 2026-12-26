import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { boardDoc, type BoardValues, type CardRun } from "./settings";

export const hostSchema = z.object({ serverId: z.string().min(1), hostLabel: z.string().trim().min(1) });
export type BoardHost = z.infer<typeof hostSchema>;

// Only these fields cross the daemon boundary. Integration choices, dismissed
// agents and local workspace settings stay in the original settings document.
export const sharedSchema = boardDoc.schema.pick({
  cards: true, cardNotes: true, manualGates: true, rolloverAnsweredWeek: true, carryAnsweredDay: true,
}).strict().required();
export const snapshotSchema = z.object({ revision: z.int().positive(), values: sharedSchema });
export type Snapshot = z.infer<typeof snapshotSchema>;

export const readShared = defineRpc({
  name: "board.sync.read",
  input: z.object({}),
  output: z.object({
    host: hostSchema,
    online: z.boolean(),
    snapshot: snapshotSchema.nullable(),
  }).nullable(),
});
export const writeShared = defineRpc({
  name: "board.sync.write",
  input: snapshotSchema,
  output: z.object({ status: z.enum(["saved", "conflict"]), snapshot: snapshotSchema }),
});

export function projectBoard(local: BoardValues, shared: Snapshot["values"], host: BoardHost): BoardValues {
  return {
    ...local,
    ...shared,
    cards: shared.cards.map(card => ({
      ...card,
      runs: card.runs.filter(run => run.serverId === host.serverId),
    })),
  };
}

// The controls operate on local runs only. Reassemble history in its original
// order, including when different hosts issued the same agent ID.
export function sharedValues(board: BoardValues, host: BoardHost, previous?: Snapshot["values"]) {
  const prior = new Map(previous?.cards.map(card => [card.id, card.runs]));
  const cards = board.cards.map(card => {
    const local = card.runs;
    let index = 0;
    const runs: CardRun[] = (prior.get(card.id) ?? []).map(run => {
      if (run.serverId !== host.serverId) return run;
      const replacement = local[index++];
      if (!replacement || replacement.agentId !== run.agentId) throw new Error("Run history changed. Reload the card.");
      return replacement;
    });
    runs.push(...local.slice(index).map(run => ({ ...run, ...host })));
    return { ...card, runs };
  });
  const { cardNotes, manualGates, rolloverAnsweredWeek, carryAnsweredDay } = board;
  return sharedSchema.parse({ cards, cardNotes, manualGates, rolloverAnsweredWeek, carryAnsweredDay });
}

export const NOTE_CONFLICT = "This note changed on another device. Review the saved version before replacing it.";

export async function commitShared(
  local: BoardValues,
  host: BoardHost,
  snapshot: Snapshot,
  transform: (current: BoardValues) => BoardValues,
  write: (next: Snapshot) => Promise<{ status: "saved" | "conflict"; snapshot: Snapshot }>,
  note?: { key: string; expected: string; text: string },
) {
  let current = snapshot;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (note) {
      const saved = current.values.cardNotes[note.key]?.text ?? "";
      if (saved === note.text) return null;
      if (saved !== note.expected) return NOTE_CONFLICT;
    }
    const projected = projectBoard(local, current.values, host);
    const values = sharedValues(transform(projected), host, current.values);
    const result = await write({ revision: current.revision, values });
    if (result.status === "saved") return null;
    current = result.snapshot;
  }
  return "The board kept changing while saving; try again";
}
