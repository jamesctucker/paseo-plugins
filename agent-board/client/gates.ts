import { useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { useHosts, usePaseo, useRpc } from "@getpaseo/plugin/client";
import {
  githubReviewGatesRpc,
  jiraStatusesRpc,
  linearChainRpc,
  linearStatusesRpc,
} from "../shared/contracts";
import { createGateRefresh, type GateRefreshStore } from "../shared/gate-refresh";
import {
  chainCandidateKeys,
  computeGates,
  gateTrackerKeys,
  type ChainInfo,
  type Gate,
} from "../shared/gates";
import type { BoardDoc } from "./board-doc";

/**
 * Gate data fetching shared by the board screen, card detail, and sidebar.
 * Each host gets an isolated store: its sources land independently, failed
 * sources retain their last good values, and every consumer re-renders on a
 * landing result. Written inputs always come from the live board doc.
 */

// PaseoApi identity is the host surface's scope. A WeakMap keeps same-host
// consumers coalesced without allowing one host's cached gates into another.
const stores = new WeakMap<object, GateRefreshStore>();

function storeFor(host: object): GateRefreshStore {
  let store = stores.get(host);
  if (!store) {
    store = createGateRefresh();
    stores.set(host, store);
  }
  return store;
}

export interface Gates {
  gates: Gate[];
  /** Sources whose latest read failed and whose cached data may be stale. */
  staleSources: string[];
  /** The chain a Linear issue key belongs to, when read. */
  chainForKey(key: string): ChainInfo | null;
  /** Force a recompute (manual refresh, post-archive). */
  refresh(): void;
}

export function useGates(board: BoardDoc, hostId: string): Gates {
  const jiraStatuses = useRpc(jiraStatusesRpc);
  const linearStatuses = useRpc(linearStatusesRpc);
  const linearChain = useRpc(linearChainRpc);
  const reviewGates = useRpc(githubReviewGatesRpc);
  const store = storeFor(usePaseo());
  const [version, setVersion] = useState(0);

  useEffect(() => store.subscribe(() => setVersion((value) => value + 1)), [store]);

  // Event-driven revalidation (Workboard borrow): the 2-minute TTL alone lets
  // a gate you cleared elsewhere keep nagging after you come back. Foregrounding
  // the app and the host returning online both force a fresh read; the TTL
  // still covers ordinary staleness between those checkpoints.
  useEffect(() => {
    const subscription = AppState?.addEventListener?.("change", (state) => {
      if (state === "active") store.invalidate();
    });
    return () => subscription?.remove?.();
  }, [store]);

  const hostOnline = useHosts().some((host) => host.serverId === hostId && host.status === "online");
  const wasOnline = useRef(hostOnline);
  useEffect(() => {
    const reconnected = hostOnline && !wasOnline.current;
    wasOnline.current = hostOnline;
    if (reconnected) store.invalidate();
  }, [hostOnline, store]);

  const cards = board.values.cards;
  const trackerKeys = useMemo(() => gateTrackerKeys(cards), [cards]);
  const chainKeys = useMemo(() => chainCandidateKeys(cards), [cards]);
  const signature = `${[...trackerKeys.jira].sort().join(",")}|${[...trackerKeys.linear].sort().join(",")}|${[...chainKeys].sort().join(",")}`;

  useEffect(() => {
    if (board.offline) return;
    void store.update(
      { jira: trackerKeys.jira, linear: trackerKeys.linear, chains: chainKeys },
      { jiraStatuses, linearStatuses, linearChain, reviewGates },
    );
    // version carries invalidations and source landings; RPC identities are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, board.offline, signature, version]);

  const data = store.getData();
  const gates = useMemo(
    () =>
      computeGates({
        cards,
        manualGates: board.values.manualGates,
        clearedDoneNags: board.values.clearedDoneNags,
        freshStatuses: data.freshStatuses,
        chains: data.chains,
        reviewRequested: data.reviewRequested,
        changesRequested: data.changesRequested,
      }),
    [cards, board.values.manualGates, board.values.clearedDoneNags, data],
  );

  return useMemo(
    () => ({
      gates,
      staleSources: data.staleSources,
      chainForKey(key: string): ChainInfo | null {
        const upper = key.toUpperCase();
        return store.getData().chains.find((chain) => chain.issues.some((issue) => issue.key === upper)) ?? null;
      },
      refresh() {
        store.invalidate();
      },
    }),
    [gates, data.staleSources, store],
  );
}
