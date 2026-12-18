import type { PluginFilePanelProps } from "@getpaseo/plugin/client";
import { parse } from "../shared/diagram";
export type State = {
  status: "loading" | "saved" | "saving" | "conflict" | "deleted" | "error";
  text?: string;
  error?: string;
  dirty?: boolean;
  revision: number;
};
export function editing(
  { file, tab }: Pick<PluginFilePanelProps, "file" | "tab">,
  show: (state: State) => void,
) {
  let state: State = { status: "loading", revision: 0 };
  let pending: string | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let writing = false,
    closed = false,
    reads = 0;
  function update(next: Partial<State>) {
    state = { ...state, ...next, dirty: pending !== undefined };
    if (!closed) show(state);
  }
  function fail(error: unknown) {
    const name = error instanceof Error ? error.name : "";
    const status =
      name === "PluginFileDeletedError"
        ? "deleted"
        : name === "PluginFileConflictError"
          ? "conflict"
          : "error";
    update({ status, error: String(error) });
  }
  async function reload() {
    const token = ++reads;
    clearTimeout(timer);
    update({ status: "loading" });
    try {
      const text = await file.readText();
      if (token !== reads || closed) return;
      parse(text);
      pending = undefined;
      tab.setModified(false);
      update({ status: "saved", revision: state.revision + 1, text });
    } catch (error) {
      if (token !== reads) return;
      if (pending) update({ status: "conflict", error: String(error) });
      else fail(error);
    }
  }
  async function save(force = false) {
    if (
      writing ||
      !pending ||
      state.status === "deleted" ||
      state.status === "loading" ||
      (!force && state.status === "conflict")
    )
      return;
    writing = true;
    const value = pending;
    update({ status: "saving" });
    try {
      await file.writeText(value, force ? { force: true } : undefined);
      if (value === pending) {
        pending = undefined;
        tab.setModified(false);
        if (state.status === "saving") update({ status: "saved" });
      }
    } catch (error) {
      fail(error);
    } finally {
      writing = false;
      if (pending && state.status === "saving") void save();
    }
  }
  const stop = file.watch((event) => {
    clearTimeout(timer);
    reads++;
    if (event.type === "deleted") update({ status: "deleted" });
    else if (pending) update({ status: "conflict" });
    else void reload();
  });
  void reload();
  return {
    save,
    reload,
    edit(text: string) {
      if (state.status === "loading" || closed) return;
      pending = text;
      tab.setModified(true);
      if (state.status === "conflict" || state.status === "deleted") return;
      update({ status: "saving" });
      clearTimeout(timer);
      timer = setTimeout(() => void save(), 450);
    },
    close() {
      closed = true;
      stop();
      clearTimeout(timer);
      if (state.status === "saving") void save();
    },
  };
}
