import { it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, symlink, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { create, list, read, hash } from "../server/boards";
import { Proposals } from "../server/proposals";
import { parse, apply, snapshot } from "../shared/diagram";
import { editing } from "../client/session";
import type { AgentToolContext, PluginServerContext } from "@getpaseo/plugin/server";
import type { PluginFilePanelProps } from "@getpaseo/plugin/client";
import contribute from "../index.server";
import { tools } from "../server/agent-tools";
import { catalog } from "../shared/contracts";

let root: string;
const ref = { workspaceId: "ws", path: "docs/diagrams/test.excalidraw" };
const add = {
  op: "add_element",
  type: "rectangle",
  id: "server",
  x: 20,
  y: 20,
  width: 140,
  height: 70,
  label: "App",
};
const ops = [
  add,
  { ...add, id: "db", x: 310, label: "Storage", type: "ellipse" },
  { op: "connect", id: "link", from: "server", to: "db" },
];
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "boards-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  vi.useRealTimers();
});
async function setup() {
  const store = new Proposals();
  const { absolute } = await create(root, "test");
  const before = await readFile(absolute, "utf8");
  const request = { ...ref, baseHash: hash(before), summary: "Add database", operations: ops };
  const submit = () => store.propose(root, "agent", request);
  return { store, absolute, before, request, submit };
}
it("makes labeled shapes, binds arrows in both directions and retains assets and future elements", async () => {
  const { before } = await setup();
  const doc = {
    ...parse(before),
    custom: 4,
    files: { a: { dataURL: "opaque", mimeType: "image/png" } },
    elements: [{ ...add, type: "future", id: "other", extra: true }],
  };
  const next = apply(doc, ops);
  expect(doc.elements).toHaveLength(1);
  expect(next.elements[0]).toEqual(doc.elements[0]);
  expect(next.files).toEqual(doc.files);
  expect(next.custom).toBe(4);
  expect(JSON.stringify(snapshot(next))).not.toContain("opaque");
  expect(next.elements.at(-1)?.startBinding?.elementId).toBe("server");
  expect(next.elements[1].boundElements).toContainEqual({ type: "arrow", id: "link" });
  const edited = apply(next, [
    {
      op: "update_element",
      id: "server",
      label: "API",
      style: { strokeColor: "red" },
      groupIds: ["apps"],
    },
    { op: "delete_element", id: "db" },
  ]);
  expect(edited.elements[2].text).toBe("API");
  expect(edited.elements[3].isDeleted).toBe(true);
  expect(edited.elements[4].isDeleted).toBe(true);
  expect(edited.elements.at(-1)?.endBinding).toBeNull();
});
it("rejects malformed documents, unknown operations, collisions and unbound connections", async () => {
  const { before } = await setup();
  for (const invalid of ["{", "{}", '{"type":"excalidraw","version":2,"elements":[{}]}'])
    expect(() => parse(invalid)).toThrow();
  for (const input of [
    [add, add],
    [{ ...add, type: "image" }],
    [{ op: "apply" }],
    [ops[2]],
    [{ ...add, width: -1 }],
  ])
    expect(() => apply(parse(before), input)).toThrow();
});
it("creates exclusively and rejects absolute, parent, sibling, and symlink escapes", async () => {
  await setup();
  await expect(create(root, "test")).rejects.toThrow();
  for (const name of ["../test", "/tmp/test", "x/y", "..\\foo"])
    await expect(create(root, name)).rejects.toThrow();
  for (const name of [
    "../test.excalidraw",
    "docs/diagrams/../test.excalidraw",
    "docs/diagrams2/test.excalidraw",
    path.join(root, ref.path),
  ])
    await expect(read(root, { ...ref, path: name })).rejects.toThrow();
  await symlink(path.join(root, ref.path), path.join(root, "docs/diagrams/link.excalidraw"));
  await expect(read(root, { ...ref, path: "docs/diagrams/link.excalidraw" })).rejects.toThrow();
  expect(await list(root)).toHaveLength(1);
  const other = path.join(root, "other");
  await mkdir(other);
  await symlink(path.join(root, "docs"), path.join(other, "docs"));
  await expect(create(other, "escape")).rejects.toThrow();
  await expect(read(other, ref)).rejects.toThrow();
});
it("reject and mismatched hashes never modify disk", async () => {
  const { store, absolute, before, submit, request } = await setup();
  await expect(store.propose(root, "agent", { ...request, baseHash: "old" })).rejects.toThrow(
    /diagram_read/,
  );
  const p = await submit();
  expect(await readFile(absolute, "utf8")).toBe(before);
  expect(() => store.preview({ ...p, workspaceId: "different" })).toThrow();
  await store.decide(root, { ...p, action: "reject" }, vi.fn());
  expect(await readFile(absolute, "utf8")).toBe(before);
  expect(store.list("ws")).toHaveLength(0);
});
it("accept and undo check the live revision and preserve original bytes", async () => {
  const { store, absolute, before, submit } = await setup();
  const p = await submit();
  const { after } = store.preview(p);
  const act = (action: "accept" | "undo") => store.decide(root, { ...p, action }, vi.fn());
  await act("accept");
  expect(await readFile(absolute, "utf8")).toBe(after);
  await expect(act("accept")).rejects.toThrow();
  await act("undo");
  expect(await readFile(absolute, "utf8")).toBe(before);
  const second = await submit();
  await store.decide(root, { ...second, action: "accept" }, vi.fn());
  await writeFile(absolute, before + " ");
  await expect(store.decide(root, { ...second, action: "undo" }, vi.fn())).rejects.toThrow(/changed/);
  expect(await readFile(absolute, "utf8")).toBe(before + " ");
});
it("preserves stale work if queueing fails and regenerates with the originating agent", async () => {
  const { store, absolute, before, submit } = await setup();
  const p = await submit();
  await writeFile(absolute, before + " ");
  expect((await store.check(root, p)).stale).toBe(true);
  await expect(store.decide(root, { ...p, action: "accept" }, vi.fn())).rejects.toThrow();
  const queue = vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValue(undefined);
  await expect(store.decide(root, { ...p, action: "regenerate" }, queue)).rejects.toThrow();
  await store.decide(root, { ...p, action: "regenerate" }, queue);
  expect(queue).toHaveBeenCalledWith("agent", expect.stringContaining("Add database"));
  expect(store.list("ws")).toHaveLength(0);
  expect(await readFile(absolute, "utf8")).toBe(before + " ");
});
function context() {
  return {
    agent: { id: "agent", workspaceId: "ws" },
    notifications: { send: vi.fn().mockResolvedValue({ status: "sent" }) },
    paseo: {
      workspaces: {
        list: async () => ({
          entries: [{ id: "ws", workspaceDirectory: root, projectDisplayName: "Workspace" }],
        }),
      },
      agents: { ref: () => ({ send: vi.fn() }) },
    },
  } as unknown as AgentToolContext;
}
it("exposes only read and propose and never creates files", async () => {
  const [reader, writer] = tools(new Proposals());
  const ctx = context();
  expect([reader.name, writer.name]).toEqual(["diagram_read", "diagram_propose"]);
  await expect(reader.execute({ ...ref, workspaceId: "other" }, ctx)).rejects.toThrow(/different/);
  await expect(reader.execute(ref, ctx)).rejects.toThrow();
  expect(await list(root)).toEqual([]);
  const { request, absolute, before } = await setup();
  expect((await reader.execute(ref, ctx)).text).toContain(request.baseHash);
  await writer.execute(request, ctx);
  expect(ctx.notifications.send).toHaveBeenCalledWith(
    expect.objectContaining({ open: expect.objectContaining({ screenId: "review" }) }),
  );
  expect(await readFile(absolute, "utf8")).toBe(before);
});
it("wires registration, RPCs, subscriptions, interactive capabilities and cleanup", async () => {
  const hook = vi.fn(),
    stop = vi.fn(),
    handle = vi.fn();
  const cleanup = contribute({
    handle,
    addHook: hook.mockReturnValue(stop),
  } as unknown as PluginServerContext);
  const open = hook.mock.calls[0][1];
  const request = {
    purpose: "interactive",
    capabilities: { tools: true, appendSystemPrompt: true },
    tools: [],
  };
  expect((await open({ request })).tools).toHaveLength(2);
  for (const change of [
    { background: true },
    { purpose: "history" },
    { capabilities: { tools: false } },
  ])
    expect(await open({ request: { ...request, ...change } })).toBeUndefined();
  const rpc = Object.fromEntries(handle.mock.calls.map(([def, handler]) => [def.name, handler]));
  const push = vi.fn().mockResolvedValue(undefined);
  const off = rpc["diagrams.updates"](ref, { push });
  const all = vi.fn().mockResolvedValue(undefined);
  const stopAll = rpc["diagrams.updates"]({}, { push: all });
  const ctx = context();
  await rpc["diagrams.create"]({ ...ref, name: "one" }, ctx);
  off();
  await rpc["diagrams.create"]({ ...ref, name: "two" }, ctx);
  expect(push).toHaveBeenCalledOnce();
  expect(all).toHaveBeenCalledTimes(2);
  stopAll();
  const { items } = await rpc["diagrams.search"]({ query: "one" }, ctx);
  expect(items).toHaveLength(1);
  expect(items[0].text).toContain("docs/diagrams/one.excalidraw");
  expect(items[0].text).not.toContain("elements");
  cleanup();
  expect(stop).toHaveBeenCalledOnce();
});
it("debounces edits, pauses on conflicts and deletion, reloads when clean and flushes on close", async () => {
  const { before } = await setup();
  vi.useFakeTimers();
  const watch = vi.fn(),
    stop = vi.fn(),
    show = vi.fn(),
    setModified = vi.fn();
  const readText = vi.fn().mockResolvedValue(before);
  const writeText = vi.fn().mockResolvedValue(undefined);
  const session = editing(
    {
      file: { watch: watch.mockReturnValue(stop), readText, writeText },
      tab: { setModified },
    } as unknown as PluginFilePanelProps,
    show,
  );
  await vi.advanceTimersByTimeAsync(1);
  const change = (type = "changed") => watch.mock.calls[0][0]({ type });
  change();
  await vi.advanceTimersByTimeAsync(1);
  expect(readText).toHaveBeenCalledTimes(2);
  session.edit("one");
  session.edit("two");
  await vi.advanceTimersByTimeAsync(500);
  expect(writeText).toHaveBeenCalledOnce();
  expect(writeText).toHaveBeenCalledWith("two", undefined);
  expect(setModified).toHaveBeenLastCalledWith(false);
  session.edit("three");
  change();
  await vi.advanceTimersByTimeAsync(500);
  expect(writeText).toHaveBeenCalledOnce();
  expect(show.mock.lastCall?.[0].status).toBe("conflict");
  await session.save(true);
  expect(writeText).toHaveBeenLastCalledWith("three", { force: true });
  change("deleted");
  session.edit("four");
  await session.save(true);
  expect(writeText).toHaveBeenCalledTimes(2);
  change();
  await session.reload();
  session.edit("final");
  session.close();
  expect(writeText).toHaveBeenLastCalledWith("final", undefined);
  expect(stop).toHaveBeenCalledOnce();
});
it("moves bound labels and connectors, then reconnects without stale backreferences", async () => {
  const { before } = await setup();
  const doc = apply(parse(before), [...ops, { ...add, id: "worker", x: 600 }]);
  const moved = apply(doc, [{ op: "update_element", id: "server", x: 40 }]);
  expect(moved.elements[1].x).toBe(doc.elements[1].x + 20);
  expect(moved.elements[4].x).toBe(doc.elements[4].x + 20);
  const rewired = apply(moved, [{ op: "connect", id: "link", from: "db", to: "worker" }]);
  expect(rewired.elements[0].boundElements?.some((b) => b.id === "link")).toBe(false);
  expect(rewired.elements[4].endBinding?.elementId).toBe("worker");
});
it("allows only one simultaneous acceptance for a board", async () => {
  const { store, submit } = await setup();
  const proposals = await Promise.all([submit(), submit()]);
  const decisions = await Promise.allSettled(
    proposals.map((p) => store.decide(root, { ...p, action: "accept" }, vi.fn())),
  );
  expect(decisions.filter((r) => r.status === "fulfilled")).toHaveLength(1);
});
it("keeps pending proposals at capacity, evicting applied history first", async () => {
  const { store, submit } = await setup();
  const first = await submit();
  for (let i = 1; i < 40; i++) await submit();
  await expect(submit()).rejects.toThrow(/free space/);
  await store.decide(root, { ...first, action: "accept" }, vi.fn());
  const base = await read(root, ref);
  await store.propose(root, "agent", {
    ...ref,
    baseHash: base.hash,
    operations: [{ ...add, id: "cache" }],
    summary: "Add cache",
  });
  expect(store.list("ws")).toHaveLength(40);
  expect(() => store.preview(first)).toThrow();
});
it("round trips an attached board through tools, review RPCs and queued regeneration", async () => {
  const handle = vi.fn(),
    capture = vi.fn();
  contribute({ handle, addHook: capture } as unknown as PluginServerContext);
  const rpc = Object.fromEntries(handle.mock.calls.map(([def, handler]) => [def.name, handler]));
  const ctx = context(),
    send = vi.fn();
  const refAgent = vi.fn(() => ({ send }));
  Object.assign(ctx.paseo.agents, { ref: refAgent });
  const created = await rpc["diagrams.create"]({ workspaceId: ref.workspaceId, name: "test" }, ctx);
  const { tools: agentTools } = await capture.mock.calls[0][1]({
    request: { purpose: "interactive", tools: [], capabilities: { tools: true } },
  });
  const base = await agentTools[0].execute(ref, ctx);
  const proposal = await agentTools[1].execute(
    { ...ref, baseHash: base.structuredContent.baseHash, summary: "API and DB", operations: ops },
    ctx,
  );
  const key = { workspaceId: ref.workspaceId, id: proposal.structuredContent.id };
  const entries = catalog.output.parse(await rpc["diagrams.catalog"]({}, ctx));
  expect(entries[0].boards).toEqual([created]);
  expect(entries[0].proposals).toMatchObject([{ ...key, status: "pending", summary: "API and DB" }]);
  const preview = await rpc["diagrams.preview"](key, ctx);
  expect(preview.changes).toHaveLength(5);
  expect(preview.before).toBe(await readFile(created.absolute, "utf8"));
  await writeFile(created.absolute, preview.before + " ");
  expect((await rpc["diagrams.check"](key, ctx)).stale).toBe(true);
  await rpc["diagrams.decide"]({ ...key, action: "regenerate" }, ctx);
  expect((await rpc["diagrams.catalog"]({}, ctx))[0].proposals).toEqual([]);
  expect(refAgent).toHaveBeenCalledWith("agent");
  expect(send).toHaveBeenCalledWith(expect.stringContaining(ref.path), { activeTurnBehavior: "queue" });
});

it("keeps empty workspaces available for creation when another directory is unsafe", async () => {
  const handle = vi.fn();
  contribute({ handle, addHook: vi.fn() } as unknown as PluginServerContext);
  const rpc = Object.fromEntries(handle.mock.calls.map(([def, handler]) => [def.name, handler]));
  const other = path.join(root, "other");
  await mkdir(other);
  await symlink(root, path.join(other, "docs"));
  const entries = [
    { id: "ok", projectDisplayName: "App", title: "Release", workspaceDirectory: root },
    { id: "blocked", projectDisplayName: "App", title: "Old", workspaceDirectory: other },
  ];
  const ctx = { paseo: { workspaces: { list: async () => ({ entries }) } } };
  expect(catalog.output.parse(await rpc["diagrams.catalog"]({}, ctx))).toMatchObject([
    { workspaceId: "ok", title: "Release", unavailable: false, boards: [] },
    { workspaceId: "blocked", unavailable: true, boards: [] },
  ]);
});
