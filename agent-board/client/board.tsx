import { SyncStatus, OfflineBoard } from "./sync-status";
import { ProjectsSheet } from "./projects-sheet";
import { RemindersSheet } from "./reminders-sheet";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View, useWindowDimensions, type NativeSyntheticEvent, type TextInputKeyPressEventData } from "react-native";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { boardCapabilitiesRpc, boardStopRpc, githubGetRpc, issueSearchRpc, linearSearchRpc } from "../shared/contracts";
import { newCardId, type BoardCard } from "../shared/settings";
import { DragSurface, DragScrollView } from "./card-drag";
import { applyDrop, type CardDrop } from "../shared/drop";
import { useToday } from "./clock";
import { addDays, beforeThisWeek, columnCards, dayLabel, doneOn, earlierThisWeek, liveInWeek, moveCardsToDay, nudgeCards, nudgedDay, weekDays, weekStart } from "../shared/week";
import { parseQuickAdd } from "../shared/tracker";
import { buildGroups, insertAtGroupEnd, isDuplicate, neighborIndex, placeCard, type CardGroup } from "../shared/groups";
import { recordArchive, type ArchiveUndo } from "../shared/undo";
import { ArchiveUndoBar, pushArchiveUndo, useArchiveUndo } from "./undo";
import { prSignalForCard } from "../shared/pr-signal";
import { useWorkspaceRuntimes } from "./workspace-runtime";
import { noteKey } from "../shared/notes";
import { useAgentDirectory, useWorkspaceTitles, type AgentEntry } from "./agent-directory";
import { useBoardDoc } from "./board-doc";
import { agentMatchText, linkSuggestions } from "../shared/links";
import { focusRun } from "../shared/lanes";
import { blockedByLive, handoffReady } from "../shared/depends";
import { visibleIntegrations } from "../shared/integrations";
import { useGates } from "./gates";
import { QuestionPane, useRequests } from "./question-pane";
import { CardRow } from "./card-row";
import { BoardActions, UtilityRail, type Channel, type UtilityPanel } from "./dock";
import { partitionRailRows, Rail } from "./rail";
import { BacklogPanel, SidePanel } from "./side-panel";
import { findIssue, lookupFailure } from "./capture";
import { QuickAdd } from "./quick-add";
import { JiraSheet } from "./jira-sheet";
import { GitHubSheet } from "./github-sheet";
import { LinearSheet } from "./linear-sheet";
import {
  CarryBanner,
  ColumnBody,
  ColumnHeading,
  DayStrip,
  EmptyBoard,
  MoveBar,
  RolloverBanner,
  ToolbarButton,
  WeekGrid,
  WeekToolbar,
  type DropTarget,
  type RenderCardOptions,
} from "./week-board";

/**
 * The board: readable day columns in the center and a persistent utility rail
 * at the far right. Backlog and Agents share one docked panel on desktop and
 * an overlay drawer on compact screens, so supporting work never squeezes the
 * week into seven narrow columns.
 *
 * Quick-add captures into the Backlog. Putting a card on a day works by
 * dragging the grip, tap-to-place, MoveBar slides, arrow keys, or multi-select. Nothing moves
 * between days on its own: unfinished work waits for a weekly rollover or
 * daily carry answer. Cards render from cache while the host is unreachable.
 */

export interface BoardScreenProps extends PluginScreenProps {
  onOpenSettings(): void;
  onOpenIntegrations(): void;
  onOpenCard(cardId: string, action?: "run"): void;
  onOpenReview(): void;
  onOpenWeekReview(week: string): void;
}

/** Past which a slide reads as "a week", in days. */
const WEEK_SLIDE = 7;

export function BoardScreen({ theme, host, layout, navigation, onOpenSettings, onOpenIntegrations, onOpenCard, onOpenReview, onOpenWeekReview }: BoardScreenProps) {
  const board = useBoardDoc();
  const addedChannels = visibleIntegrations(board.values.selectedIntegrations);
  const searchIssues = useRpc(issueSearchRpc);
  const searchLinear = useRpc(linearSearchRpc);
  const getPr = useRpc(githubGetRpc);
  const stopAgent = useRpc(boardStopRpc);
  const getCapabilities = useRpc(boardCapabilitiesRpc);
  const toast = useToast();
  const { agents, offline } = useAgentDirectory(host.id);
  const requestsOffline = offline || board.offline;
  const workspaceRuntimes = useWorkspaceRuntimes();
  const gatesApi = useGates(board, host.id);
  const { undo: archiveUndo, runUndo } = useArchiveUndo(board);
  const today = useToday();
  const window = useWindowDimensions();
  const [width, setWidth] = useState(window.width);
  const stacked = layout.compact || width < 720;
  const panelWidth = Math.max(280, Math.min(340, Math.round(width * 0.28)));
  const [openPanel, setOpenPanel] = useState<UtilityPanel | null>(null);
  const [openChannel, setOpenChannel] = useState<Channel | null>(null);
  /** The card picked up for a move (long-press, or the hover grip on desktop). */
  const [reorderId, setReorderId] = useState<string | null>(null);
  /** The hidden input that owns arrow/Escape keys while a card is in hand. */
  const moveKeysInput = useRef<TextInput | null>(null);
  /** Cards checked for a group move; a non-empty set is a selection session. */
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /** Taps toggle selection instead of opening detail (turned on by the toolbar or the first circle). */
  const [selectMode, setSelectMode] = useState(false);
  // One calendar cursor survives pane resizes and keeps the heading and cards together.
  const [cursor, setCursor] = useState<string | null>(null);
  /** The grid's measured width; 0 until the first layout pass. */
  const [boardWidth, setBoardWidth] = useState(0);
  const [receipt, setReceipt] = useState<{ id: string; warning?: string } | null>(null);
  useEffect(() => {
    if (!receipt) return;
    const timer = setTimeout(() => setReceipt(null), 8000);
    return () => clearTimeout(timer);
  }, [receipt]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canStop, setCanStop] = useState(false);
  const [stoppingIds, setStoppingIds] = useState<ReadonlySet<string>>(new Set());
  const dayList = useRef<ScrollView>(null);
  useEffect(() => {
    if (stacked && !openPanel && (reorderId || selected.size)) {
      dayList.current?.scrollTo({ y: 0, animated: false });
    }
  }, [stacked, openPanel, reorderId, selected.size]);
  const quickAddInput = useRef<TextInput | null>(null);
  const [more, setMore] = useState(false);
  const [composing, setComposing] = useState(false);
  const captureSheet = stacked && (layout.platform === "ios" || layout.platform === "android");
  useEffect(() => {
    if (stacked && composing && !captureSheet) quickAddInput.current?.focus();
    if (!stacked) setMore(false);
  }, [stacked, composing, captureSheet]);

  function openComposer() {
    if (stacked) {
      setOpenPanel(null);
      setComposing(true);
    }
    if (!stacked || composing) quickAddInput.current?.focus();
  }

  useEffect(() => {
    if (openChannel && !board.values.selectedIntegrations.includes(openChannel)) setOpenChannel(null);
  }, [openChannel, board.values.selectedIntegrations]);

  useEffect(() => {
    let cancelled = false;
    getCapabilities({})
      .then(({ canStop: value }) => {
        if (!cancelled) setCanStop(value);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // getCapabilities identity is stable per installation
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stop is fire-and-forget: the agent subscription carries the row out of
  // Running. The pending set only drives the row's spinner until then.
  useEffect(() => {
    setStoppingIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      for (const id of prev) {
        const agent = agents.get(id);
        if (agent && (agent.status === "running" || agent.status === "initializing")) next.add(id);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [agents]);

  async function handleStop(agentId: string) {
    setStoppingIds((prev) => new Set(prev).add(agentId));
    try {
      await stopAgent({ agentId });
    } catch (cause) {
      setStoppingIds((prev) => {
        const next = new Set(prev);
        next.delete(agentId);
        return next;
      });
      toast.show(cause instanceof Error ? cause.message : String(cause), { variant: "error" });
    }
  }

  const cards = board.values.cards;
  const focusToday = board.values.focusToday && !reorderId && selected.size === 0;
  /** Issue keys carrying a note, for the row marker. */
  const noteKeys = useMemo(() => new Set(Object.keys(board.values.cardNotes)), [board.values.cardNotes]);

  /**
   * Keys already on the board, so a channel sheet can show them as inert
   * instead of letting a tap discover the duplicate. Archived cards are out:
   * the dedupe rule treats them as absent, so they can come back.
   */
  const onBoardKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const card of cards) {
      if (card.archivedAt) continue;
      if (card.jiraKey) keys.add(card.jiraKey);
      if (card.github) keys.add(`${card.github.repo}#${card.github.number}`);
    }
    return keys;
  }, [cards]);

  const workspaceTitles = useWorkspaceTitles(agents);
  const suggestions = useMemo(
    () => linkSuggestions(cards, agents, board.values.declinedLinks, workspaceTitles),
    [cards, agents, board.values.declinedLinks, workspaceTitles],
  );

  async function linkSuggested(card: BoardCard, agent: AgentEntry) {
    const reason = await board.linkAgent(card.id, agent);
    if (reason) toast.show(`Couldn't link — ${reason}`, { variant: "error" });
    else toast.show(`Linked to ${card.jiraKey ?? (card.github ? `#${card.github.number}` : card.title)}`, { variant: "success" });
  }

  const focusedDay = focusToday ? today : cursor ?? today;
  const week = weekStart(focusedDay);
  const days = useMemo(() => weekDays(week), [week]);
  /** Every live card, whichever column it is in: Agents follows work from any day. */
  const live = useMemo(() => cards.filter((card) => !card.archivedAt), [cards]);
  const railRows = useMemo(() => partitionRailRows(live, agents, board.values.dismissedAttention, host.id), [live, agents, board.values.dismissedAttention, host.id]);
  const requests = useRequests(railRows.needsYou, host.id, requestsOffline, navigation);
  const backlog = useMemo(() => columnCards(cards, null), [cards]);
  const byDay = useMemo(() => new Map(days.map((day) => [day, columnCards(cards, day)] as const)), [cards, days]);
  const doneByDay = useMemo(() => new Map(days.map((day) => [day, doneOn(cards, day)] as const)), [cards, days]);
  /** The rows each column shows, in render order: what tap-to-place indexes. */
  const rowsByColumn = useMemo(() => {
    const rows = new Map<string | null, BoardCard[]>([[null, buildGroups(backlog).flatMap((group) => group.cards)]]);
    for (const day of days) rows.set(day, buildGroups(byDay.get(day) ?? []).flatMap((group) => group.cards));
    return rows;
  }, [backlog, byDay, days]);

  const earlier = useMemo(() => beforeThisWeek(cards, today), [cards, today]);
  const needRollover = earlier.length > 0 && board.values.rolloverAnsweredWeek !== weekStart(today);
  const carry = useMemo(() => earlierThisWeek(cards, today), [cards, today]);
  // One prompt at a time: last week's rollover takes precedence over today's carry.
  const needCarry = !needRollover && carry.length > 0 && board.values.carryAnsweredDay !== today;
  const inHand = reorderId !== null || selected.size > 0;
  // A week you cannot see should not look empty: the arrows count its live cards.
  const prevWeekCount = liveInWeek(cards, addDays(week, -7));
  const nextWeekCount = liveInWeek(cards, addDays(week, 7));
  const firstRun = cards.length === 0;

  // The Done-nag asks once: a toast when a not-Done issue first parks, never
  // again — the standing lane item does the reminding after that. Gates that
  // already exist at first paint are marked seen without toasting.
  const seenNags = useRef<Set<string> | null>(null);
  useEffect(() => {
    const nags = gatesApi.gates.filter((gate) => gate.kind === "done-nag");
    if (seenNags.current === null) {
      seenNags.current = new Set(nags.map((gate) => gate.id));
      return;
    }
    for (const nag of nags) {
      if (seenNags.current.has(nag.id)) continue;
      seenNags.current.add(nag.id);
      if (nag.kind === "done-nag") {
        toast.show(`${nag.key} is still ${nag.status} — parked in Needs you until it's Done.`);
      }
    }
  }, [gatesApi.gates, toast]);

  function openAgent(agentId: string) {
    navigation?.openAgent({ agentId });
  }

  /** One task card per (key, title); new siblings land at their group's end. */
  async function capture(card: BoardCard, key?: string, warning?: string): Promise<boolean> {
    if (key && isDuplicate(cards, key, card.title)) {
      setError(`${key} task "${card.title}" is already on the board`);
      return false;
    }
    const saved = await saveOrExplain((current) => key ? insertAtGroupEnd(current, card) : [...current, card]);
    if (saved) {
      setReceipt({ id: card.id, warning });
      if (card.day === today) showThisWeek();
    }
    return saved;
  }

  /**
   * A rejected write's reason rides the updateCards promise (conflict vs
   * schema-invalid vs bridge failure). Show it — the generic "try again"
   * hides the difference between a retryable conflict and a real bug.
   */
  async function saveOrExplain(
    change: (cards: BoardCard[]) => BoardCard[],
  ): Promise<boolean> {
    const reason = await board.updateCards(change);
    setError(reason ? `Couldn't save — ${reason}` : null);
    return reason === null;
  }

  function taskCardBase(day: string | null): Pick<BoardCard, "id" | "body" | "day" | "createdAt" | "archivedAt" | "runs"> {
    return {
      id: newCardId(),
      body: "",
      day,
      createdAt: new Date().toISOString(),
      archivedAt: null,
      runs: [],
    };
  }

  async function addCardFromIssue(
    issue: { identifier: string; title: string; status: string; url: string; route?: "rote" | "creative" },
    source: "jira" | "linear",
    day: string | null,
    task?: string,
  ) {
    const card: BoardCard = {
      ...taskCardBase(day),
      source,
      title: task ?? issue.title,
      issueTitle: issue.title,
      jiraKey: issue.identifier,
      jiraUrl: issue.url,
      jiraStatus: issue.status,
      // Explicit undefined is not valid JSON across the settings boundary.
      ...(issue.route ? { route: issue.route } : {}),
    };
    return capture(card, issue.identifier);
  }

  async function addCardFromPr(pr: { identifier: string; title: string; url: string }, day: string | null) {
    const ref = parseQuickAdd(pr.identifier);
    if (ref.kind !== "github") {
      setError(`Not a pull request reference: ${pr.identifier}`);
      return false;
    }
    const card: BoardCard = {
      ...taskCardBase(day),
      source: "github",
      title: pr.title,
      issueTitle: pr.title,
      github: { repo: ref.repo, number: ref.number },
    };
    return capture(card, `${ref.repo}#${ref.number}`);
  }

  async function quickAdd(input: string, schedule: boolean): Promise<boolean> {
    const parsed = parseQuickAdd(input);
    const day = schedule ? today : null;
    setReceipt(null);
    setBusy(true);
    setError(null);
    try {
      if (parsed.kind === "gate") {
        // `! text` — a manual gate for what no machine can detect.
        const reason = await board.addManualGate(parsed.text);
        if (reason) {
          setError(`Couldn't save — ${reason}`);
          return false;
        }
        toast.show("Reminder added to Needs you");
        return true;
      }
      if (parsed.kind === "jira") {
        const found = await findIssue(parsed.key, board.values.selectedIntegrations, { jira: searchIssues, linear: searchLinear });
        if (found.issue) return await addCardFromIssue(found.issue, found.source, day, parsed.task);
        if (parsed.task && found.unavailable) {
          return await capture({
            ...taskCardBase(day), source: found.source, title: parsed.task, jiraKey: parsed.key,
          }, parsed.key, found.message);
        }
        setError(found.message);
        return false;
      }
      if (parsed.kind === "github") {
        const key = `${parsed.repo}#${parsed.number}`;
        let title: string | undefined;
        let warning: string | undefined;
        try {
          title = (await getPr({ key })).title;
        } catch (cause) {
          warning = lookupFailure("GitHub", cause);
        }
        return await capture({
          ...taskCardBase(day),
          source: "github",
          title: parsed.task ?? title ?? key,
          ...(title ? { issueTitle: title } : {}),
          github: { repo: parsed.repo, number: parsed.number },
        }, key, warning);
      }
      return await capture({ ...taskCardBase(day), source: "prompt", title: parsed.title });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }

  // ---- Placement ----------------------------------------------------------

  function dropCard(drop: CardDrop) {
    setReorderId(null);
    endSelection();
    void saveOrExplain((current) => applyDrop(current, drop)).then((saved) => {
      if (saved && drop.day && stacked) followMove(drop.day);
    });
  }

  /** Pick a card up. A move and a selection are different hands, so one replaces the other. */
  function arm(cardId: string) {
    if (stacked) setOpenPanel(null);
    setReceipt(null);
    if (focusToday) setCursor(null);
    setSelected(new Set());
    setSelectMode(false);
    setReorderId(reorderId === cardId ? null : cardId);
  }

  function endSelection() {
    setSelected(new Set());
    setSelectMode(false);
  }

  function toggleSelect(cardId: string) {
    if (focusToday) setCursor(null);
    setReorderId(null);
    setReceipt(null);
    const next = new Set(selected);
    if (next.has(cardId)) next.delete(cardId);
    else next.add(cardId);
    setSelected(next);
    // Unchecking the last card ends the session, so taps go back to opening detail.
    setSelectMode(next.size > 0);
  }

  function toggleSelectMode() {
    if (selectMode) endSelection();
    else {
      setReorderId(null);
      setSelectMode(true);
    }
  }

  function followMove(day: string) {
    setCursor(day);
    if (board.values.focusToday && day !== today) changeFocusToday(false);
  }

  function movedToast(count: number, day: string | null) {
    toast.show(`Moved ${count === 1 ? "card" : `${count} cards`} to ${day === null ? "the backlog" : dayLabel(day)}`);
  }

  /**
   * A tap inside a column while something is in hand. With a card picked
   * up, a row tap in its own column is a precise reorder and anything else
   * names the destination column. With a selection, the whole set moves.
   */
  function placeAt(day: string | null, rowIndex: number | null) {
    if (reorderId) {
      const moving = cards.find((card) => card.id === reorderId);
      setReorderId(null);
      if (!moving) return;
      if (moving.day === day && rowIndex !== null) {
        void saveOrExplain((current) => placeCard(current, rowsByColumn.get(day) ?? [], moving.id, rowIndex));
      } else {
        void saveOrExplain((current) => moveCardsToDay(current, new Set([moving.id]), day)).then((saved) => {
          if (saved && day && (stacked || board.values.focusToday)) followMove(day);
        });
      }
      return;
    }
    if (selected.size === 0) return;
    const moving = selected;
    void saveOrExplain((current) => moveCardsToDay(current, moving, day)).then((saved) => {
      if (!saved) return;
      if (day && (stacked || board.values.focusToday)) followMove(day);
      movedToast(moving.size, day);
    });
    endSelection();
  }

  /**
   * Toolbar buttons steal focus from the hidden key-capture input, silently
   * killing arrows and Escape mid-move. Anything that keeps a card in hand
   * hands the keys back.
   */
  function regainMoveKeys() {
    if (reorderId) moveKeysInput.current?.focus();
  }

  /** Buttons complete the move. Arrow keys keep the card in hand for repeated nudges. */
  function slide(deltaDays: number, keepArmed = false) {
    regainMoveKeys();
    const moving = reorderId ? new Set([reorderId]) : selected;
    if (moving.size === 0) return;
    const landed = cards
      .filter((card) => moving.has(card.id) && !card.archivedAt)
      .map((card) => nudgedDay(card.day, deltaDays, today))
      .filter((day): day is string => day !== null);
    if (landed.length === 0) return;
    void saveOrExplain((current) => nudgeCards(current, moving, deltaDays, today)).then((saved) => {
      if (!saved) return;
      const away = landed.filter((day) => weekStart(day) !== week);
      if (reorderId || landed.every((day) => day === landed[0])) {
        followMove(landed[0]);
        if (!keepArmed) setReorderId(null);
        if (!reorderId) endSelection();
        return;
      }
      if (away.length > 0) {
        const where = away.length === landed.length ? dayLabel(landed[0]) : "another week";
        toast.show(`Moved ${moving.size === 1 ? "card" : `${moving.size} cards`} to ${where}`);
      }
      endSelection();
    });
  }

  function navigateDay(deltaDays: number) {
    regainMoveKeys();
    setCursor(addDays(focusedDay, deltaDays));
  }

  function showThisWeek() {
    regainMoveKeys();
    setCursor(null);
  }

  function changeFocusToday(value: boolean) {
    if (value) setCursor(null);
    void board.setFocusToday(value).then((reason) => {
      if (reason) setError(`Couldn't save — ${reason}`);
    });
  }

  function togglePanel(panel: UtilityPanel) {
    regainMoveKeys();
    setOpenPanel((current) => (current === panel ? null : panel));
  }

  function pickStripDay(day: string) {
    // With something in hand the chips are drop targets, not navigation.
    if (inHand) placeAt(day, null);
    else setCursor(day);
  }

  async function handleRollover(choice: "monday" | "backlog" | "leave") {
    const reason = await board.answerRollover(choice);
    if (reason) setError(`Couldn't save — ${reason}`);
  }

  async function handleCarry(choice: "today" | "backlog" | "leave") {
    const reason = await board.answerCarry(choice);
    if (reason) setError(`Couldn't save — ${reason}`);
  }

  // Keyboard (Workboard borrow): while a move is armed, up and down walk the
  // card one row at a time, left and right slide it a day, and Escape puts
  // it down. The move stays armed so repeated presses keep going; a tap or
  // Escape ends it. Desktop only — the capture input is not mounted where it
  // would pop a soft keyboard.
  function onMoveKey(event: NativeSyntheticEvent<TextInputKeyPressEventData>) {
    const key = event.nativeEvent.key;
    if (key === "Escape") {
      setReorderId(null);
      return;
    }
    if (!reorderId) return;
    if (key === "ArrowLeft" || key === "ArrowRight") {
      slide(key === "ArrowLeft" ? -1 : 1, true);
      return;
    }
    if (key !== "ArrowUp" && key !== "ArrowDown") return;
    const moving = cards.find((card) => card.id === reorderId);
    if (!moving) {
      setReorderId(null);
      return;
    }
    const rows = rowsByColumn.get(moving.day) ?? [];
    const target = neighborIndex(rows, moving.id, key === "ArrowUp" ? -1 : 1);
    if (target < 0 || target > rows.length) return;
    void saveOrExplain((current) => placeCard(current, rows, moving.id, target));
  }

  function archiveGroup(group: CardGroup) {
    const ids = new Set(group.cards.map((card) => card.id));
    const stamp = new Date().toISOString();
    // The transform runs once per rebase attempt; after resolution this holds
    // the undo from the attempt that actually landed.
    let landed: ArchiveUndo | null = null;
    void board
      .updateCards((current) => {
        const { next, undo } = recordArchive(current, ids, stamp);
        landed = undo;
        return next;
      })
      .then((reason) => {
        if (reason) setError(`Couldn't save — ${reason}`);
        else if (landed) pushArchiveUndo(landed);
      });
  }

  /** CI/review chips ride the latest run's workspace; unlinked cards stay PAT-only. */
  function hostPrSignal(card: BoardCard) {
    const workspaceId = card.runs[card.runs.length - 1]?.workspaceId;
    return prSignalForCard(card, workspaceId ? workspaceRuntimes.get(workspaceId)?.pullRequest : null);
  }

  /** One card, wherever it renders. What a tap does depends on what is in hand. */
  function renderCard(card: BoardCard, { dense, grouped }: RenderCardOptions) {
    const focus = focusRun(card.runs, agents, board.values.dismissedAttention);
    const blocked = blockedByLive(card, cards).length > 0;
    const canRun = !blocked && !selectMode && !reorderId && (!focus || focus.lane === "review");
    return (
      <CardRow
        key={card.id}
        theme={theme}
        compact={stacked}
        card={card}
        request={requests.chip(card.id, card.day === null ? "Backlog" : "board")}
        agent={focus?.agent ?? null}
        runStartedAt={focus ? Date.parse(focus.run.startedAt) : null}
        prSignal={hostPrSignal(card)}
        hasNote={noteKeys.has(noteKey(card))}
        blocked={blocked}
        onRun={canRun ? () => onOpenCard(card.id, "run") : undefined}
        handoff={handoffReady(card, cards)}
        active={reorderId === card.id}
        selected={selected.has(card.id)}
        // The backlog keeps its circles up with no session; elsewhere they come with one.
        showSelect={selectMode || card.day === null}
        onToggleSelect={() => toggleSelect(card.id)}
        dense={dense}
        grouped={grouped}
        onPress={() => {
          if (reorderId) placeAt(card.day, rowsByColumn.get(card.day)?.indexOf(card) ?? null);
          else if (selectMode) toggleSelect(card.id);
          else onOpenCard(card.id);
        }}
        onLongPress={() => arm(card.id)}
        onOpenAgent={focus ? () => openAgent(focus.agent.id) : undefined}
        suggestion={(() => {
          const agent = suggestions.get(card.id)?.[0];
          return agent ? (agentMatchText(agent, card, workspaceTitles) ?? agent.title ?? "Untitled agent") : null;
        })()}
        onLinkSuggestion={() => {
          const agent = suggestions.get(card.id)?.[0];
          return agent ? linkSuggested(card, agent) : Promise.resolve();
        }}
        onDeclineSuggestion={() => {
          const agent = suggestions.get(card.id)?.[0];
          if (!agent) return;
          void board.declineLink(card.id, agent.id).then((reason) => {
            if (reason) toast.show(`Couldn't save — ${reason}`, { variant: "error" });
          });
        }}
      />
    );
  }

  const selectButton = (
    <ToolbarButton compact={stacked} theme={theme} label={selectMode ? "Stop selecting" : "Select cards"} onPress={toggleSelectMode}>
      <Icon
        name="ListChecks"
        size={13}
        color={selectMode ? theme.colors.accent : theme.colors.foregroundMuted}
      />
      <Text style={{ color: selectMode ? theme.colors.accent : theme.colors.foregroundMuted, fontSize: 11 }}>
        {selectMode ? "Selecting" : "Select"}
      </Text>
    </ToolbarButton>
  );

  const movingCard = reorderId ? (cards.find((card) => card.id === reorderId) ?? null) : null;
  const slideActions = [
    { label: "Next day", onPress: () => slide(1) },
    { label: "Next week", onPress: () => slide(WEEK_SLIDE) },
  ];

  const notices = (
    <>
      <SyncStatus board={board} theme={theme} />
      {needRollover ? <RolloverBanner theme={theme} count={earlier.length} onAnswer={handleRollover} /> : null}
      {needCarry ? <CarryBanner theme={theme} count={carry.length} onAnswer={handleCarry} /> : null}
      {archiveUndo ? <ArchiveUndoBar theme={theme} undo={archiveUndo} onUndo={runUndo} /> : null}
      {movingCard ? (
        <MoveBar
          compact={stacked}
          theme={theme}
          message={`Moving “${movingCard.title}”`}
          hint={stacked ? "Tap a day to place it." : "Tap a day to place it · ← → slide a day · ↑ ↓ reorder · Esc puts it down"}
          actions={movingCard.day === null ? slideActions : [...slideActions, { label: "Backlog", onPress: () => placeAt(null, null) }]}
          onCancel={() => setReorderId(null)}
          cancelLabel="Put down"
        />
      ) : null}
      {selected.size > 0 ? (
        <MoveBar
          compact={stacked}
          theme={theme}
          message={`${selected.size} selected`}
          hint={stacked ? "Tap a day to move them." : "Tap a day to move them all."}
          actions={[...slideActions, { label: "Backlog", onPress: () => placeAt(null, null) }]}
          onCancel={endSelection}
          cancelLabel="Clear"
        />
      ) : null}
      {reorderId && !stacked ? (
        <TextInput
          ref={moveKeysInput}
          autoFocus
          value=""
          onChangeText={() => {}}
          onKeyPress={onMoveKey}
          accessibilityLabel="Arrow keys move the card, Escape puts it down"
          style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}
        />
      ) : null}
    </>
  );

  const emptyBoard = (
    <EmptyBoard
      theme={theme}
      channelName={addedChannels[0]?.name ?? null}
      onAddFromChannel={() => {
        const first = addedChannels[0];
        if (first) setOpenChannel(first.id);
        else onOpenIntegrations();
      }}
      onNewPrompt={openComposer}
    />
  );

  const captured = receipt && cards.find((card) => card.id === receipt.id && !card.archivedAt);
  async function scheduleCapture() {
    if (!captured || busy) return;
    setBusy(true);
    setError(null);
    const saved = await saveOrExplain((current) => moveCardsToDay(current, new Set([captured.id]), today));
    setBusy(false);
    if (saved) {
      showThisWeek();
      setReceipt({ id: captured.id, warning: receipt?.warning });
    }
  }

  const quickAddField = (
    <QuickAdd
      key="capture"
      theme={theme}
      compact={stacked}
      busy={busy}
      error={error}
      onSubmit={quickAdd}
      destination={captured ? (captured.day === today ? "Today" : captured.day ? dayLabel(captured.day) : "Backlog") : null}
      warning={receipt?.warning}
      onSchedule={captured && !captured.day ? scheduleCapture : undefined}
      onOpenIntegrations={onOpenIntegrations}
      onOpenSettings={onOpenSettings}
      sheet={captureSheet}
      collapsed={stacked && !composing}
      onClose={() => {
        quickAddInput.current?.blur();
        setComposing(false);
      }}
      inputRef={quickAddInput}
    />
  );

  const rail = openPanel && openPanel !== "backlog" ? (
    <Rail
      key={openPanel}
      initialLane={openPanel}
      theme={theme}
      rows={railRows}
      offline={offline}
      staleSources={gatesApi.staleSources}
      canStop={canStop}
      stoppingIds={stoppingIds}
      gates={gatesApi.gates}
      requestAction={requests.action}
      onOpenAgent={openAgent}
      onOpenCard={onOpenCard}
      onOpenReview={onOpenReview}
      onStop={(agentId) => void handleStop(agentId)}
      onDismiss={(agentId, stamp) => void board.dismissAttention(agentId, stamp)}
      onCompleteManualGate={(id) =>
        board.removeManualGate(id).then((reason) => {
          if (reason) setError(`Couldn't save — ${reason}`);
          return reason === null;
        })
      }
      onClearDoneNag={(key) => void board.clearDoneNag(key).then((reason) => reason && setError(`Couldn't save — ${reason}`))}
    />
  ) : null;

  function imported(target?: string) {
    if (target) toast.show("Project context attached", { variant: "success" });
    else setOpenPanel("backlog");
  }

  const sheets = (
    <>
      {openChannel === "markdown" && board.values.selectedIntegrations.includes(openChannel) && (
        <ProjectsSheet onImported={imported} board={board} theme={theme} onClose={() => setOpenChannel(null)} onOpenCard={onOpenCard} />
      )}
      {openChannel === "reminders" && board.values.selectedIntegrations.includes(openChannel) && (
        <RemindersSheet onImported={imported} board={board} theme={theme} onClose={() => setOpenChannel(null)} onOpenCard={onOpenCard} />
      )}
      <JiraSheet
        theme={theme}
        open={openChannel === "jira"}
        onOpenChange={(open) => setOpenChannel(open ? "jira" : null)}
        onBoard={onBoardKeys}
        onPick={(issue) => addCardFromIssue(issue, "jira", today)}
        onOpenSettings={onOpenSettings}
      />
      <GitHubSheet
        theme={theme}
        open={openChannel === "github"}
        onOpenChange={(open) => setOpenChannel(open ? "github" : null)}
        onBoard={onBoardKeys}
        onPick={(pr) => addCardFromPr(pr, today)}
        onOpenSettings={onOpenSettings}
      />
      <LinearSheet
        theme={theme}
        open={openChannel === "linear"}
        onOpenChange={(open) => setOpenChannel(open ? "linear" : null)}
        onBoard={onBoardKeys}
        onPick={(issue) => addCardFromIssue(issue, "linear", today)}
        onOpenSettings={onOpenSettings}
      />
    </>
  );

  const toolbar = (
    <WeekToolbar
      theme={theme}
      week={week}
      today={today}
      focusedDay={focusedDay}
      compact={stacked}
      focusToday={focusToday}
      prevCount={prevWeekCount}
      nextCount={nextWeekCount}
      onFocusTodayChange={changeFocusToday}
      onNavigate={(weeks) => navigateDay(weeks * WEEK_SLIDE)}
      onNavigateDay={navigateDay}
      onThisWeek={showThisWeek}
      trailing={stacked ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={selectMode ? "Stop selecting" : "More board actions"}
          onPress={selectMode ? toggleSelectMode : () => setMore(true)}
          style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}
        >
          {selectMode ? (
            <Text style={{ color: theme.colors.foreground, fontWeight: "600" }}>Done</Text>
          ) : (
            <Icon name="Ellipsis" size={21} color={theme.colors.foreground} />
          )}
        </Pressable>
      ) : (
        <>
          <ToolbarButton compact={stacked} theme={theme} label="Open week review" onPress={() => onOpenWeekReview(week)}>
            <Icon name="CalendarDays" size={13} color={theme.colors.foregroundMuted} />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>Week review</Text>
          </ToolbarButton>
          {selectButton}
        </>
      )}
    />
  );

  const questionPane = requests.visible ? (
    <QuestionPane theme={theme} hostId={host.id} requests={requests} width={stacked ? undefined : Math.max(360, Math.min(480, width - 896))} />
  ) : null;
  const supportingPanel = openPanel ? (
    <View
      style={
        stacked
          ? {
              position: "absolute" as const,
              top: 0,
              bottom: 0,
              left: 0,
              right: 0,
              zIndex: 20,
              backgroundColor: theme.colors.surface0,
            }
          : { display: requests.visible ? "none" : "flex", width: panelWidth, borderLeftWidth: 1, borderLeftColor: theme.colors.border }
      }
    >
      {openPanel === "backlog" ? (
        <BacklogPanel
          theme={theme}
          cards={backlog}
          droppable={inHand}
          renderCard={renderCard}
          onArchiveAll={archiveGroup}
          onOpenCard={onOpenCard}
          onDrop={() => placeAt(null, null)}
          onClose={() => setOpenPanel(null)}
          selectedCount={stacked ? selected.size : 0}
        />
      ) : (
        <SidePanel
          theme={theme}
          title="Agents"
          onClose={() => setOpenPanel(null)}
        >
          <ScrollView style={{ flex: 1 }}>{rail}</ScrollView>
        </SidePanel>
      )}
    </View>
  ) : null;

  const utilityRail = (
    <UtilityRail
      theme={theme}
      onAdd={stacked ? openComposer : undefined}
      activePanel={openPanel}
      activeChannel={openChannel}
      integrations={addedChannels}
      backlogCount={backlog.length}
      runningCount={railRows.running.length}
      needsAgents={railRows.needsYou.length}
      gateCount={gatesApi.gates.length}
      reviewCount={railRows.review.length}
      onOpenReview={onOpenReview}
      onOpenPanel={panel => { requests.close(); togglePanel(panel); }}
      onOpenChannel={(channel) => setOpenChannel(openChannel === channel ? null : channel)}
      onOpenIntegrations={onOpenIntegrations}
    />
  );

  if (board.offline && board.shared) return <OfflineBoard board={board} theme={theme} />;

  if (stacked) {
    const shownLive = byDay.get(focusedDay) ?? [];
    const shownDone = doneByDay.get(focusedDay) ?? [];
    return (
      <DragSurface theme={theme} onDrop={dropCard} onWidth={setWidth}>
        {questionPane}
        <View style={{ flex: 1, minWidth: 0, display: requests.visible ? "none" : "flex" }}>
          <View style={{ flex: 1, minHeight: 0 }}>
            <DragScrollView
              axis="grid"
              scroller={dayList}
              importantForAccessibility={openPanel ? "no-hide-descendants" : "auto"}
              accessibilityElementsHidden={!!openPanel}
              keyboardShouldPersistTaps="handled"
              style={{ flex: 1 }}
              contentContainerStyle={{ flexGrow: 1, paddingBottom: 8 }}
            >
              {toolbar}
              {notices}
              {firstRun ? (
                emptyBoard
              ) : (
                <>
                  {focusToday ? null : <DayStrip theme={theme} week={week} today={today} selected={focusedDay} onSelect={pickStripDay} />}
                  <ColumnHeading
                    theme={theme}
                    title={focusToday ? "Today" : dayLabel(focusedDay)}
                    subtitle={`${shownLive.length} open`}
                    done={shownDone.length}
                  />
                  <ColumnBody
                    theme={theme}
                    day={focusedDay}
                    live={shownLive}
                    done={shownDone}
                    dense={false}
                    droppable={inHand}
                    cleared={focusedDay === today && shownLive.length === 0 && shownDone.length > 0 ? { done: shownDone.length } : null}
                    renderCard={renderCard}
                    onArchiveAll={archiveGroup}
                    onOpenCard={onOpenCard}
                    onDrop={(day) => placeAt(day, null)}
                  />
                </>
              )}
            </DragScrollView>
            {supportingPanel}
          </View>
          {quickAddField}
          {!composing ? utilityRail : null}
        </View>
        <BoardActions
          theme={theme}
          open={more}
          onOpenChange={setMore}
          integrations={addedChannels}
          onToggleSelect={toggleSelectMode}
          onWeekReview={() => onOpenWeekReview(week)}
          onChannel={setOpenChannel}
          onIntegrations={onOpenIntegrations}
        />
        {sheets}
      </DragSurface>
    );
  }

  return (
    <DragSurface theme={theme} onDrop={dropCard} onWidth={setWidth}>
      {/* minWidth: 0 so a narrow window shrinks this column instead of its
          children overflowing into the rail. */}
      <View style={{ flex: 1, minWidth: 0 }} onLayout={(event) => setBoardWidth(event.nativeEvent.layout.width)}>
        {toolbar}
        {notices}
        {firstRun ? (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }}>
            {emptyBoard}
          </ScrollView>
        ) : (
          <WeekGrid
            theme={theme}
            week={week}
            today={today}
            focusToday={focusToday}
            cards={cards}
            available={Math.max(boardWidth - 8, 0)}
            focusedDay={focusedDay}
            droppable={inHand}
            onFocusDay={setCursor}
            renderCard={renderCard}
            onArchiveAll={archiveGroup}
            onOpenCard={onOpenCard}
            onDrop={({ day, rowIndex }: DropTarget) => placeAt(day, rowIndex)}
          />
        )}
        {quickAddField}
      </View>
      {questionPane}
      {supportingPanel}
      {utilityRail}
      {sheets}
    </DragSurface>
  );
}
