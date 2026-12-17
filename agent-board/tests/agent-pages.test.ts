import { describe, expect, it, vi } from "vitest";
import { createSnapshotLander, walkAgentPages, type AgentPage } from "../client/agent-pages";

function page(ids: string[], nextCursor: string | null = null): AgentPage<{ id: string }> {
  return {
    entries: ids.map((id) => ({ agent: { id } })),
    pageInfo: { hasMore: nextCursor !== null, nextCursor },
  };
}

function ids(entries: Array<{ agent: { id: string } }>): string[] {
  return entries.map(({ agent }) => agent.id);
}

describe("agent pages", () => {
  it("returns a single page without fetching more", async () => {
    const list = vi.fn();

    const entries = await walkAgentPages(page(["a"]), list);

    expect(ids(entries)).toEqual(["a"]);
    expect(list).not.toHaveBeenCalled();
  });

  it("merges three pages in order", async () => {
    const list = vi.fn(async ({ page: { cursor } }: { page: { cursor: string } }) => {
      if (cursor === "second") return page(["b"], "third");
      return page(["c"]);
    });

    const entries = await walkAgentPages(page(["a"], "second"), list);

    expect(ids(entries)).toEqual(["a", "b", "c"]);
    expect(list).toHaveBeenNthCalledWith(1, { page: { limit: 200, cursor: "second" } });
    expect(list).toHaveBeenNthCalledWith(2, { page: { limit: 200, cursor: "third" } });
  });

  it("stops when hasMore is false even if a cursor remains", async () => {
    const last = page(["b"]);
    last.pageInfo = { hasMore: false, nextCursor: "ignored" };
    const list = vi.fn(async () => last);

    const entries = await walkAgentPages(page(["a"], "second"), list);

    expect(ids(entries)).toEqual(["a", "b"]);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("caps the walk at 25 total pages", async () => {
    let fetched = 0;
    const list = vi.fn(async () => {
      fetched += 1;
      return page([`agent-${fetched}`], `cursor-${fetched}`);
    });

    const entries = await walkAgentPages(page(["first"], "cursor-0"), list);

    expect(list).toHaveBeenCalledTimes(24);
    expect(entries).toHaveLength(25);
    expect(ids(entries)).toEqual(["first", ...Array.from({ length: 24 }, (_, index) => `agent-${index + 1}`)]);
  });

  it("keeps earlier pages when a later fetch fails", async () => {
    const list = vi.fn(async ({ page: { cursor } }: { page: { cursor: string } }) => {
      if (cursor === "second") return page(["b"], "third");
      throw new Error("daemon unavailable");
    });

    const entries = await walkAgentPages(page(["a"], "second"), list);

    expect(ids(entries)).toEqual(["a", "b"]);
    expect(list).toHaveBeenCalledTimes(2);
  });
});

describe("snapshot lander", () => {
  function harness() {
    const log: string[] = [];
    const target = {
      replace: (entries: Array<{ agent: { id: string } }>) => log.push(`replace:${ids(entries).join(",")}`),
      update: (message: { id: string }) => log.push(`update:${message.id}`),
    };
    return { log, lander: createSnapshotLander(target) };
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("replays an update that arrives during a multi-page walk", async () => {
    const { log, lander } = harness();
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const list = vi.fn(async () => {
      await blocked;
      return page(["b"]);
    });

    lander.snapshot(page(["a"], "second"), list);
    lander.update({ id: "b" });
    expect(log).toEqual([]);
    release();
    await settle();

    expect(log).toEqual(["replace:a,b", "update:b"]);
  });

  it("applies updates directly once the walk has landed", async () => {
    const { log, lander } = harness();

    lander.snapshot(page(["a"]), vi.fn());
    lander.update({ id: "a" });
    await settle();

    expect(log).toEqual(["replace:a", "update:a"]);
  });

  it("discards a superseded walk together with its buffered updates", async () => {
    const { log, lander } = harness();
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const list = vi.fn(async () => {
      await blocked;
      return page(["old"]);
    });

    lander.snapshot(page(["stale"], "second"), list);
    lander.update({ id: "stale" });
    lander.snapshot(page(["fresh"]), vi.fn());
    release();
    await settle();

    expect(log).toEqual(["replace:fresh"]);
  });

  it("keeps applying updates when a walk fails", async () => {
    const { log, lander } = harness();

    lander.snapshot({} as AgentPage<{ id: string }>, vi.fn());
    lander.update({ id: "buffered" });
    await settle();
    lander.update({ id: "direct" });

    expect(log).toEqual(["update:buffered", "update:direct"]);
  });
});
