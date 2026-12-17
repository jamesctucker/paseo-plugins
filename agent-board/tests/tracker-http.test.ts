import { describe, expect, it, vi } from "vitest";
import { trackerRequest } from "../server/tracker-http";

describe("trackerRequest", () => {
  it("cancels the response body before rethrowing a non-OK response error", async () => {
    const cancel = vi.fn(async () => {});
    const response = { ok: false, status: 503, body: { cancel } } as unknown as Response;
    const request = vi.fn(async () => response);
    const onFailure = vi.fn((reason: string) => new Error(reason));
    const failure = new Error("Tracker request failed with HTTP 503");

    await expect(trackerRequest(
      request as unknown as typeof fetch,
      "https://tracker.test/issues",
      {},
      onFailure,
      async (response) => {
        if (!response.ok) throw failure;
        return "ok";
      },
    )).rejects.toBe(failure);

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("keeps the deadline message for timeouts", async () => {
    vi.useFakeTimers();
    try {
      const request = vi.fn((_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        }),
      );
      const pending = trackerRequest(
        request as unknown as typeof fetch,
        "https://tracker.test/issues",
        {},
        (reason) => new Error(`Could not reach tracker: ${reason}`),
        async () => "ok",
      );
      const rejection = expect(pending).rejects.toThrow("Could not reach tracker: request timed out after 10 seconds");
      await vi.advanceTimersByTimeAsync(10_000);
      await rejection;
    } finally {
      vi.useRealTimers();
    }
  });
});
