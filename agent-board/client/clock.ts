import { useSyncExternalStore } from "react";
import { formatElapsed, localDay } from "../shared/day";

// One clock for the board. React only repaints subscribers whose displayed
// value changed, so a minute passing does not rebuild the week.
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    timer = setInterval(() => {
      for (const notify of listeners) notify();
    }, 30_000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) clearInterval(timer);
  };
}

export function useToday() {
  return useSyncExternalStore(subscribe, () => localDay(new Date()));
}

export function useElapsed(startedAt: number) {
  return useSyncExternalStore(subscribe, () => formatElapsed(startedAt, Date.now()));
}
