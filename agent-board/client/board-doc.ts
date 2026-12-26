import { useQuery, useQueryClient } from "@tanstack/react-query";
import { commitShared, projectBoard, readShared, writeShared, type BoardHost, type Snapshot } from "../shared/sync";
import { useCallback, useMemo, useRef } from "react";
import { settingsRpc } from "@getpaseo/plugin";
import { usePaseo, useRpc, useSettings } from "@getpaseo/plugin/client";
import type { SettingsState } from "@getpaseo/plugin/client";
import { boardDoc, type BoardCard, type BoardValues } from "../shared/settings";
import { importItems, type ImportDraft } from "../shared/imports";
import { localDay } from "../shared/day";
import { carryForward, rollover, weekStart } from "../shared/week";
import { declineKey } from "../shared/links";
import type { AgentEntry } from "./agent-directory";
import { setIntegrationSelected as selectIntegration, type IntegrationId } from "../shared/integrations";

/**
 * One board-document reader shared by the board and card-detail screens. Keeps
 * the last good values around so an offline host still renders the cached board
 * instead of an empty frame.
 *
 * Writes go through the settings RPC directly rather than useSettings.save:
 * the host answers {saved | conflict | invalid, error} and the SDK's boolean
 * flattening throws the reason away. The rejection reason rides the promise —
 * returning it through React state would hand callers the stale render's null.
 */

const boardReadRpc = settingsRpc("board").read;
const boardWriteRpc = settingsRpc("board").write;

export interface BoardDoc {
  values: BoardValues;
  revision: string;
  loading: boolean;
  offline: boolean;
  shared: boolean;
  host?: BoardHost;
  history?: Snapshot["values"]["cards"];
  /**
   * Apply a transform to the live card list. Two gestures inside one
   * settings-propagation window, the note autosave, or another client can move
   * the doc between render and write; on a write conflict the transform is
   * re-applied to the freshly read doc and retried, so concurrent writes no
   * longer drop the later action. Transforms must be pure (they can run more
   * than once) and should key on card ids, not closure state.
   */
  updateCards(transform: (cards: BoardCard[]) => BoardCard[]): Promise<string | null>;
  importItems(items: ImportDraft[]): Promise<string | null>;
  saveProjectFolder(workspaceId: string, folder: string): Promise<string | null>;
  saveReminderLists(ids: string[]): Promise<string | null>;
  setFocusToday(value: boolean): Promise<string | null>;
  setIntegrationSelected(id: IntegrationId, added: boolean): Promise<string | null>;
  /** Answer the weekly rollover; null when saved, the host's rejection reason otherwise. */
  answerRollover(choice: "monday" | "backlog" | "leave"): Promise<string | null>;
  /** Answer the daily carry-forward prompt for earlier days in this week. */
  answerCarry(choice: "today" | "backlog" | "leave"): Promise<string | null>;
  dismissAttention(agentId: string, stamp: string): Promise<boolean>;
  addManualGate(text: string): Promise<string | null>;
  removeManualGate(id: string): Promise<string | null>;
  /** Write an issue-keyed note; empty text removes it. */
  saveNote(key: string, text: string, expected?: string): Promise<string | null>;
  clearDoneNag(key: string): Promise<string | null>;
  /** Attach an agent the board didn't start as the card's latest run. */
  linkAgent(cardId: string, agent: AgentEntry): Promise<string | null>;
  declineLink(cardId: string, agentId: string): Promise<string | null>;
}

/** Conflict-rebase attempts before giving up and surfacing the reason. */
const WRITE_ATTEMPTS = 3;
const syncKey = ["agent-board", "shared"] as const;

export function useBoardDoc(): BoardDoc {
  const settings = useSettings(boardDoc);
  const paseo = usePaseo();
  const writeBoard = useRpc(boardWriteRpc);
  const readBoard = useRpc(boardReadRpc);
  const readSync = useRpc(readShared);
  const writeSync = useRpc(writeShared);
  const cache = useQueryClient();
  const sync = useQuery({
    queryKey: syncKey,
    queryFn: () => readSync({}),
    retry: false,
    staleTime: Infinity,
    refetchInterval: query => query.state.data === null ? false : 2500,
  });
  const lastGood = useRef<BoardValues>({
    cards: [],
    rolloverAnsweredWeek: "",
    carryAnsweredDay: "",
    focusToday: false,
    selectedIntegrations: [],
    cardNotes: {},
    dismissedAttention: {},
    manualGates: {},
    clearedDoneNags: {},
    declinedLinks: {},
  });

  const state = settings as SettingsState<typeof boardDoc.schema>;
  const ready = state.status === "ready";
  if (ready) lastGood.current = state.values;
  const local = lastGood.current;
  const remote = sync.data;
  const values = useMemo(() => {
    if (remote === null) return local;
    if (remote?.snapshot) return projectBoard(local, remote.snapshot.values, remote.host);
    // Never fall back to a different board during a connection failure.
    return { ...local, cards: [], cardNotes: {}, manualGates: {} };
  }, [local, remote]);
  const revision = ready ? state.revision : "";
  const offline = !ready || sync.isError || (remote !== null && (!remote?.online || !remote.snapshot));

  const mutateLocal = useCallback(
    async (transform: (current: BoardValues) => BoardValues): Promise<string | null> => {
      if (!ready) return "Board is not connected";
      let current = local;
      let currentRevision = revision;
      for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
        let result;
        try {
          result = await writeBoard({ revision: currentRevision, values: transform(current) });
        } catch (cause) {
          return cause instanceof Error ? cause.message : String(cause);
        }
        if (result.status === "saved") return null;
        if (result.status === "invalid") return result.error;
        let fresh;
        try {
          fresh = await readBoard({});
        } catch (cause) {
          return cause instanceof Error ? cause.message : String(cause);
        }
        if (fresh.status !== "ready") return fresh.error;
        current = fresh.values as BoardValues;
        currentRevision = fresh.revision;
      }
      return "The board kept changing while saving; try again";
    },
    [ready, local, revision, readBoard, writeBoard],
  );

  const mutate = useCallback(async (
    transform: (current: BoardValues) => BoardValues,
    note?: { key: string; expected: string; text: string },
  ) => {
    if (offline) return "Board is not connected";
    if (remote === null) return mutateLocal(transform);
    if (!remote?.snapshot) return "Shared board unavailable";
    try {
      return await commitShared(local, remote.host, remote.snapshot, transform, async next => {
        const result = await writeSync(next);
        await cache.cancelQueries({ queryKey: syncKey });
        cache.setQueryData<typeof remote>(syncKey, old =>
          old?.snapshot && old.snapshot.revision > result.snapshot.revision
            ? old : { ...remote, snapshot: result.snapshot });
        return result;
      }, note);
    } catch (cause) {
      void cache.invalidateQueries({ queryKey: syncKey });
      return cause instanceof Error ? cause.message : String(cause);
    }
  }, [offline, local, remote, writeSync, mutateLocal, cache]);

  const updateCards = useCallback(
    async (transform: (cards: BoardCard[]) => BoardCard[]) =>
      mutate((current) => ({ ...current, cards: transform(current.cards) })),
    [mutate],
  );

  const setFocusToday = useCallback(
    async (value: boolean) => mutateLocal((current) => ({ ...current, focusToday: value })),
    [mutateLocal],
  );

  const setIntegrationSelected = useCallback(
    async (id: IntegrationId, added: boolean) =>
      mutateLocal((current) => ({
        ...current,
        selectedIntegrations: selectIntegration(current.selectedIntegrations, id, added),
      })),
    [mutateLocal],
  );

  // Marking the week answered rides the same write as the move, so a prompt
  // can never be dismissed without its cards going (or staying) where asked.
  const answerRollover = useCallback(
    async (choice: "monday" | "backlog" | "leave") => {
      const today = localDay(new Date());
      return mutate((current) => ({
        ...current,
        cards: rollover(current.cards, choice, today),
        rolloverAnsweredWeek: weekStart(today),
      }));
    },
    [mutate],
  );

  const answerCarry = useCallback(
    async (choice: "today" | "backlog" | "leave") => {
      const today = localDay(new Date());
      return mutate((current) => ({
        ...current,
        cards: carryForward(current.cards, choice, today),
        carryAnsweredDay: today,
      }));
    },
    [mutate],
  );

  const dismissAttention = useCallback(
    async (agentId: string, stamp: string) => {
      const reason = await mutateLocal((current) => ({
        ...current,
        dismissedAttention: { ...current.dismissedAttention, [agentId]: stamp },
      }));
      return reason === null;
    },
    [mutateLocal],
  );

  const addManualGate = useCallback(
    async (text: string) =>
      mutate((current) => ({
        ...current,
        manualGates: {
          ...current.manualGates,
          [`gate-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`]: {
            text,
            createdAt: new Date().toISOString(),
          },
        },
      })),
    [mutate],
  );

  const removeManualGate = useCallback(
    async (id: string) =>
      mutate((current) => {
        const manualGates = { ...current.manualGates };
        delete manualGates[id];
        return { ...current, manualGates };
      }),
    [mutate],
  );

  const clearDoneNag = useCallback(
    async (key: string) =>
      mutateLocal((current) => ({
        ...current,
        clearedDoneNags: { ...current.clearedDoneNags, [key]: new Date().toISOString() },
      })),
    [mutateLocal],
  );

  const saveNote = useCallback(
    async (key: string, text: string, expected = values.cardNotes[key]?.text ?? "") => {
      const trimmed = text.trim();
      return mutate((current) => {
        const cardNotes = { ...current.cardNotes };
        if (trimmed) cardNotes[key] = { text: trimmed, updatedAt: new Date().toISOString() };
        else delete cardNotes[key];
        return { ...current, cardNotes };
      }, { key, expected, text: trimmed });
    },
    [mutate, values.cardNotes],
  );

  const linkAgent = useCallback(
    async (cardId: string, agent: AgentEntry) => {
      // The live directory usually carries the workspace; an older daemon's
      // feed may not, so ask the agent itself before giving up.
      let workspaceId = agent.workspaceId;
      if (!workspaceId) {
        try {
          const handle = paseo.agents.ref(agent.id);
          await handle.refresh();
          workspaceId = handle.workspaceId;
        } catch {
          // Falls through to the error below.
        }
      }
      if (!workspaceId) return "Couldn't find that agent's workspace";
      const run = { agentId: agent.id, workspaceId, startedAt: agent.createdAt };
      return updateCards((cards) =>
        cards.map((card) => (card.id === cardId ? { ...card, runs: [...card.runs, run] } : card)),
      );
    },
    [updateCards, paseo],
  );

  const declineLink = useCallback(
    async (cardId: string, agentId: string) =>
      mutateLocal((current) => ({
        ...current,
        declinedLinks: { ...current.declinedLinks, [declineKey(cardId, agentId)]: new Date().toISOString() },
      })),
    [mutateLocal],
  );

  return {
    values,
    revision,
    loading: state.status === "loading" || sync.isPending,
    offline,
    shared: remote !== null,
    host: remote?.host,
    history: remote?.snapshot?.values.cards,
    updateCards,
    importItems: items => mutate(current => importItems(current, items)),
    saveProjectFolder: (workspaceId, folder) => mutateLocal(current => ({ ...current, projectFolder: { workspaceId, folder } })),
    saveReminderLists: reminderLists => mutateLocal(current => ({ ...current, reminderLists })),
    setFocusToday,
    setIntegrationSelected,
    answerRollover,
    answerCarry,
    dismissAttention,
    addManualGate,
    removeManualGate,
    saveNote,
    clearDoneNag,
    linkAgent,
    declineLink,
  };
}
