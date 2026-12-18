import { randomUUID } from "node:crypto";
import type { RpcInput } from "@getpaseo/plugin";
import type { decide } from "../shared/contracts";
import { apply, changes, type BoardRef } from "../shared/diagram";
import { hash, read, replace } from "./boards";

type Request = BoardRef & { baseHash: string; summary: string; operations: unknown };
type Proposal = BoardRef & {
  id: string;
  summary: string;
  status: "pending" | "applied";
  createdAt: string;
  agentId: string;
  baseHash: string;
  proposedHash: string;
  before: string;
  after: string;
  changes: ReturnType<typeof changes>;
  bytes: number;
};
type Decision = RpcInput<typeof decide>;
type Key = Pick<Decision, "workspaceId" | "id">;
function summary(p: Proposal) {
  const { id, workspaceId, path, summary, status, createdAt } = p;
  return { id, workspaceId, path, summary, status, createdAt };
}
export class Proposals {
  private records = new Map<string, Proposal>();
  private listeners = new Set<(workspaceId: string) => void>();
  private busy = new Set<string>();
  subscribe(listener: (workspaceId: string) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  notify(workspaceId: string) {
    for (const listener of this.listeners) listener(workspaceId);
  }
  list(workspaceId: string) {
    return Array.from(this.records.values())
      .filter((p) => p.workspaceId === workspaceId)
      .reverse()
      .map(summary);
  }
  private get(key: Key) {
    const p = this.records.get(key.id);
    if (!p || p.workspaceId !== key.workspaceId)
      throw Error("Proposal unavailable. It may have expired on reload.");
    return p;
  }
  preview(key: Key) {
    const p = this.get(key);
    return { ...summary(p), before: p.before, after: p.after, changes: p.changes };
  }
  async check(root: string, key: Key) {
    const p = this.get(key);
    const current = await read(root, { path: p.path, workspaceId: p.workspaceId });
    return {
      status: p.status,
      stale: current.hash !== (p.status === "pending" ? p.baseHash : p.proposedHash),
    };
  }
  async propose(root: string, agentId: string, request: Request) {
    const { workspaceId, path, summary: description, baseHash, operations } = request;
    const current = await read(root, { workspaceId, path });
    if (current.hash !== baseHash) throw Error("Stale base hash. Call diagram_read again.");
    const next = apply(current.doc, operations);
    const after = JSON.stringify(next, null, 2) + "\n";
    const diff = changes(current.doc, next);
    if (!diff.length) throw Error("No changes");
    if (Buffer.byteLength(after) > 24 * 1024 * 1024) throw Error("Proposed board exceeds 24 MiB");
    const bytes = Buffer.byteLength(after) + Buffer.byteLength(current.text);
    let size = bytes;
    for (const p of this.records.values()) size += p.bytes;
    const full = () => size > 64 * 1024 * 1024 || this.records.size >= 40;
    for (const p of this.records.values()) {
      if (!full()) break;
      if (p.status === "pending" || this.busy.has(p.id)) continue;
      this.records.delete(p.id);
      size -= p.bytes;
      this.notify(p.workspaceId);
    }
    if (full()) throw Error("Review or discard pending proposals to free space.");
    const proposal: Proposal = {
      id: randomUUID(),
      workspaceId,
      path,
      summary: description,
      agentId,
      baseHash,
      status: "pending",
      createdAt: new Date().toISOString(),
      before: current.text,
      after,
      changes: diff,
      proposedHash: hash(after),
      bytes,
    };
    this.records.set(proposal.id, proposal);
    this.notify(workspaceId);
    return summary(proposal);
  }
  async decide(
    root: string,
    input: Decision,
    queue: (agentId: string, message: string) => Promise<void>,
  ) {
    const p = this.get(input);
    const { action } = input;
    if ((action === "undo") !== (p.status === "applied")) throw Error("Invalid decision");
    // Two reviewers may act on different proposals based on the same file.
    const key = root + "/" + p.path;
    if (this.busy.has(key) || this.busy.has(p.id)) throw Error("Review in progress");
    this.busy.add(key);
    this.busy.add(p.id);
    const ref = { workspaceId: p.workspaceId, path: p.path };
    try {
      if (action === "accept") {
        await replace(root, ref, p.baseHash, p.after);
        p.status = "applied";
      } else {
        if (action === "undo") await replace(root, ref, p.proposedHash, p.before);
        if (action === "regenerate") {
          if (!(await this.check(root, input)).stale) throw Error("Proposal is still current");
          await queue(
            p.agentId,
            `Regenerate the stale proposal for ${JSON.stringify(ref)}. Use diagram_read and diagram_propose with the latest base hash. Never write directly. Previous design intent: ${JSON.stringify(p.summary)}`,
          );
        }
        this.records.delete(p.id);
      }
      this.notify(p.workspaceId);
      return {};
    } finally {
      this.busy.delete(key);
      this.busy.delete(p.id);
    }
  }
}
