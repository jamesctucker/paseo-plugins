import { expect, it, vi } from "vitest";
import { laneCounts } from "../shared/lanes";
import { directoryFor } from "../client/agent-directory";

vi.mock("@getpaseo/plugin/client", () => ({}));

function host() {
  let listener: { snapshot(page: unknown): void; error(): void };
  const subscription = { subscribe: (sink: typeof listener) => { listener = sink; }, release: vi.fn() };
  return {
    agents: { list: async () => ({ entries: [], subscription }) },
    async publish(title: string) {
      await Promise.resolve();
      listener.snapshot({ entries: [{ agent: { id: "same-id", title, labels: { "paseo.parent-agent-id": "lead" } } }] });
      await Promise.resolve();
    },
    async publishAgents(agents: unknown[]) {
      await Promise.resolve();
      listener.snapshot({ entries: agents.map(agent => ({ agent })) });
      await Promise.resolve();
    },
    disconnect: () => listener.error(),
  };
}

it("isolates same-ID agents before and after another host's first snapshot", async () => {
  const a = host();
  const b = host();
  const first = directoryFor(a);
  const second = directoryFor(b);
  first.subscribe(vi.fn());
  await a.publish("private");
  expect(directoryFor(a).snapshot().agents.get("same-id")?.parentAgentId).toBe("lead");
  second.subscribe(vi.fn());
  expect(second.snapshot().agents.size).toBe(0);
  await b.publish("different");
  await a.publish("late update");
  expect(second.snapshot().agents.get("same-id")?.title).toBe("different");
  b.disconnect();
  expect(second.snapshot().offline).toBe(true);
  expect(first.snapshot().offline).toBe(false);
});

it.each([undefined, "   ", " local ", "remote"])("resolves the canonical parent server label %j", async server => {
  const directoryHost = host();
  const directory = directoryFor(directoryHost);
  directory.subscribe(vi.fn());
  const cards = [{ runs: [{ agentId: "lead", workspaceId: "w" }] }];
  await directoryHost.publishAgents([
    { id: "lead", status: "running", workspaceId: "w" },
    {
      id: "worker", workspaceId: server === "remote" ? "w" : "other", status: "running",
      pendingPermissions: [{ id: "q", kind: "question" }],
      labels: { "paseo.parent-agent-id": " lead ", "paseo.parent-server-id": server },
    },
  ]);
  expect(laneCounts(cards, directory.snapshot().agents, {}, "local")).toEqual({
    running: 1, review: 0, needsYou: server === "remote" ? 0 : 1,
  });
});

it("keeps a failed walk offline until a new subscription lands a fresh snapshot", async () => {
  vi.useFakeTimers();
  try {
    type Observer = { snapshot(page: unknown): void; update(message: unknown): void; error(): void };
    const observers: Observer[] = [];
    let finish!: () => void;
    const page = new Promise<void>(resolve => { finish = resolve; });
    const directory = directoryFor({
      agents: {
        async list(input) {
          if (!("subscribe" in input)) {
            await page;
            return { entries: [] };
          }
          return { entries: [], subscription: { subscribe: (o: Observer) => observers.push(o), release: vi.fn() } };
        },
      },
    });
    const unsubscribe = directory.subscribe(vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    const stale = { entries: [{ agent: { id: "old" } }] };
    observers[0].snapshot({ ...stale, pageInfo: { hasMore: true, nextCursor: "next" } });
    observers[0].error();
    finish();
    await vi.advanceTimersByTimeAsync(5000);
    expect(directory.snapshot().offline).toBe(true);
    expect(directory.snapshot().agents.size).toBe(0);
    expect(observers).toHaveLength(2);
    observers[1].snapshot({ entries: [{ agent: { id: "fresh" } }] });
    await vi.advanceTimersByTimeAsync(0);
    observers[0].snapshot(stale);
    observers[0].update({ type: "agent_update", payload: { kind: "upsert", agent: { id: "old" } } });
    observers[0].error();
    await vi.advanceTimersByTimeAsync(0);
    expect(directory.snapshot().offline).toBe(false);
    expect([...directory.snapshot().agents.keys()]).toEqual(["fresh"]);
    observers[1].error();
    unsubscribe();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(observers).toHaveLength(2);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps actions offline across a silent transport disconnect until the replacement snapshot", async () => {
  const transport = host();
  const directory = directoryFor(transport);
  directory.subscribe(vi.fn());
  await transport.publish("before");
  expect(directory.snapshot().offline).toBe(false);
  directory.setOnline(false);
  expect(directory.snapshot().offline).toBe(true);
  directory.setOnline(true);
  await Promise.resolve();
  expect(directory.snapshot().offline).toBe(true);
  await transport.publish("after");
  expect(directory.snapshot().offline).toBe(false);
  expect(directory.snapshot().agents.get("same-id")?.title).toBe("after");
});
