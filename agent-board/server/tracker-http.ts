const TIMEOUT_MS = 10_000;

/** Keep the deadline active through body consumption, even after headers arrive. */
export async function trackerRequest<T>(
  request: typeof fetch,
  url: string,
  init: RequestInit,
  onFailure: (reason: string) => Error,
  read: (response: Response) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response | undefined;
  try {
    response = await request(url, { ...init, signal: controller.signal, redirect: "error" });
    return await read(response);
  } catch (cause) {
    if (response) void response.body?.cancel().catch(() => {});
    if (controller.signal.aborted) throw onFailure(`request timed out after ${TIMEOUT_MS / 1000} seconds`);
    if (response) throw cause;
    const reason = cause instanceof Error && cause.cause instanceof Error ? cause.cause : cause;
    throw onFailure(reason instanceof Error ? reason.message : String(reason));
  } finally {
    clearTimeout(timer);
  }
}
