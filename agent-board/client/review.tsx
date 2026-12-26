import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { usePaseo, useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { reviewOutcomeRpc } from "../shared/contracts";
import { formatRelative } from "../shared/day";
import { handoffSources } from "../shared/depends";
import { cardKey } from "../shared/groups";
import type { HandoffPromptSource } from "../shared/prompt";
import type { BoardCard, CardRun } from "../shared/settings";
import type { ArchiveUndo } from "../shared/undo";
import { directoryFor, useAgentDirectory, useTicker, type AgentEntry } from "./agent-directory";
import { useBoardDoc, type BoardDoc } from "./board-doc";
import {
  provideOutcomeFetch,
  retryReviewOutcome,
  syncReviewOutcomes,
  useReviewOutcome,
  type ReviewOutcome,
} from "./review-outcomes";
import {
  acceptanceBlock,
  acceptReview,
  continuePrefill,
  handoffOffer,
  nextSelection,
  progressLabel,
  reviewQueue,
  signalChips,
  testsTone,
  type ReviewQueueRow,
} from "./review-queue";
import { GroupLabel, LinkRow, attentionColor, monoFont, useReduceMotion } from "./ui";
import { SpawnSheet } from "./spawn-sheet";
import { ArchiveUndoBar, pushArchiveUndo, useArchiveUndo } from "./undo";

export interface ReviewScreenProps extends PluginScreenProps {
  onOpenBoard(): void;
}

interface PendingHandoff {
  row: ReviewQueueRow;
  cards: BoardCard[];
  outcome: ReviewOutcome | undefined;
  dependents: BoardCard[];
  elided: boolean;
}

type Tone = "danger" | "warning" | "success" | "neutral";
type OutcomeFiles = NonNullable<ReviewOutcome["files"]>;
type OutcomeCi = NonNullable<ReviewOutcome["ci"]>;

function toneColor(theme: PluginTheme, tone: Tone): string {
  if (tone === "danger") return theme.colors.statusDanger;
  if (tone === "warning") return theme.colors.statusWarning;
  if (tone === "success") return theme.colors.statusSuccess;
  return theme.colors.foregroundMuted;
}

function runLabel(agent: AgentEntry): "Finished" | "Errored" {
  return agent.attentionReason === "error" || agent.status === "error" ? "Errored" : "Finished";
}

function clip(value: string, length: number): string {
  return value.length > length ? `${value.slice(0, length - 1)}…` : value;
}

function reasonText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function ReviewScreen({ theme, host, layout, navigation, onOpenBoard }: ReviewScreenProps) {
  const board = useBoardDoc();
  const { undo: archiveUndo, runUndo } = useArchiveUndo(board);
  const { agents, offline } = useAgentDirectory(host.id);
  const getOutcome = useRpc(reviewOutcomeRpc);
  const toast = useToast();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [width, setWidth] = useState<number>();
  const compact = layout.compact || (width !== undefined && width < 720);
  const [compactDetail, setCompactDetail] = useState(false);
  const [pendingHandoff, setPendingHandoff] = useState<PendingHandoff | null>(null);
  // A successful action clears its run immediately; a later updatedAt makes a
  // continued run eligible again when it finishes its next turn.
  const [clearances, setClearances] = useState<Record<string, string>>({});
  const baseRows = useMemo(
    () => reviewQueue(board.values.cards, agents, board.values.dismissedAttention),
    [board.values.cards, agents, board.values.dismissedAttention],
  );
  const rows = useMemo(
    () => baseRows.filter(({ agent }) => clearances[agent.id] !== agent.updatedAt),
    [baseRows, clearances],
  );
  const selected = rows.find(({ agent }) => agent.id === selectedId) ?? rows[0] ?? null;
  const selectedAgentId = selected?.agent.id ?? null;
  const queueAgents = useMemo(() => rows.map(({ agent }) => agent), [rows]);
  const previousSelected = useRef<string | null>(null);
  const rowsRef = useRef(rows);
  const selectionRef = useRef<string | null>(selectedAgentId);
  rowsRef.current = rows;
  selectionRef.current = selectedAgentId;
  const animateDetail = previousSelected.current !== null && previousSelected.current !== selectedAgentId;

  useEffect(() => {
    provideOutcomeFetch(getOutcome);
    return () => syncReviewOutcomes([], null);
  }, [getOutcome]);
  useEffect(() => {
    syncReviewOutcomes(queueAgents, selectedAgentId);
  }, [queueAgents, selectedAgentId]);
  useEffect(() => {
    previousSelected.current = selectedAgentId;
    if (selectedId !== selectedAgentId) setSelectedId(selectedAgentId);
  }, [selectedAgentId, selectedId]);

  function selectRow(row: ReviewQueueRow) {
    setSelectedId(row.agent.id);
    setCompactDetail(true);
  }

  function advance(row: ReviewQueueRow) {
    const previousRows = rowsRef.current;
    const currentRows = previousRows.filter(({ agent }) => agent.id !== row.agent.id);
    setClearances((current) => ({ ...current, [row.agent.id]: row.agent.updatedAt }));
    // A slow completion must not pull the user away from a run they selected
    // while the action was in flight.
    if (!Object.is(selectionRef.current, row.agent.id)) return;
    const next = nextSelection(previousRows, row.agent.id, currentRows);
    selectionRef.current = next?.agent.id ?? null;
    setSelectedId(next?.agent.id ?? null);
    setCompactDetail(next !== null);
  }

  function completeAcceptance(row: ReviewQueueRow, cards: BoardCard[], outcome: ReviewOutcome | undefined) {
    const offer = handoffOffer(row.card, cards);
    if (!offer) {
      advance(row);
      return;
    }
    setPendingHandoff({ row, cards, outcome, ...offer });
  }

  function finishHandoff() {
    if (!pendingHandoff) return;
    const row = pendingHandoff.row;
    setPendingHandoff(null);
    advance(row);
  }

  function undoArchive() {
    setPendingHandoff(null);
    setClearances({});
    runUndo();
  }

  const undoBar = archiveUndo ? <ArchiveUndoBar theme={theme} undo={archiveUndo} onUndo={undoArchive} /> : null;
  const offerView = pendingHandoff && !board.offline ? (
    <HandoffOfferView
      theme={theme}
      compact={compact}
      acceptedCard={pendingHandoff.row.card}
      acceptedAgentId={pendingHandoff.row.agent.id}
      acceptedOutcome={pendingHandoff.outcome}
      cards={pendingHandoff.cards}
      dependents={pendingHandoff.dependents}
      elided={pendingHandoff.elided}
      onSkip={finishHandoff}
      onSpawned={(cardId, run) => {
        void board.updateCards((current) =>
          current.map((card) => (card.id === cardId ? { ...card, runs: [...card.runs, run] } : card)),
        ).then((reason) => {
          if (reason) toast.show(`Couldn't save — ${reason}`, { variant: "error" });
        });
        finishHandoff();
      }}
    />
  ) : null;
  if (rows.length === 0) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
        {undoBar}
        {offerView ?? <EmptyReview theme={theme} onOpenBoard={onOpenBoard} />}
      </View>
    );
  }

  const selectedIndex = Math.max(0, rows.findIndex(({ agent }) => agent.id === selectedAgentId));
  const header = (
    <ReviewHeader
      theme={theme}
      progress={progressLabel(selectedIndex, rows.length)}
      onOpenBoard={onOpenBoard}
    />
  );

  if (compact) {
    return (
      <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0, padding: 12 }}>
        {offerView ? (
          <>
            {undoBar}
            {offerView}
          </>
        ) : compactDetail && selected ? (
          <>
            {undoBar}
            <DetailPane
              key={selected.agent.id}
              theme={theme}
              row={selected}
              board={board}
              hostId={host.id}
              agents={agents}
              dismissed={board.values.dismissedAttention}
              offline={offline || board.offline}
              navigation={navigation}
              compact={true}
              animateIn={animateDetail}
              onShowQueue={() => setCompactDetail(false)}
              onAdvance={advance}
              onAccepted={completeAcceptance}
            />
          </>
        ) : (
          <>
            {header}
            {undoBar}
            <QueueList theme={theme} rows={rows} selectedId={selectedAgentId} compact={true} onSelect={selectRow} />
          </>
        )}
      </View>
    );
  }

  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0, padding: 16 }}>
      {header}
      {undoBar}
      <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
        <QueueList theme={theme} rows={rows} selectedId={selectedAgentId} compact={false} onSelect={selectRow} />
        {offerView ?? (selected ? (
          <DetailPane
            key={selected.agent.id}
            theme={theme}
            row={selected}
            board={board}
            hostId={host.id}
            agents={agents}
            dismissed={board.values.dismissedAttention}
            offline={offline || board.offline}
            navigation={navigation}
            compact={false}
            animateIn={animateDetail}
            onShowQueue={() => {}}
            onAdvance={advance}
            onAccepted={completeAcceptance}
          />
        ) : null)}
      </View>
    </View>
  );
}

function HandoffOfferView({
  theme,
  compact,
  acceptedCard,
  acceptedAgentId,
  acceptedOutcome,
  cards,
  dependents,
  elided,
  onSkip,
  onSpawned,
}: {
  theme: PluginTheme;
  compact: boolean;
  acceptedCard: BoardCard;
  acceptedAgentId: string;
  acceptedOutcome: ReviewOutcome | undefined;
  cards: BoardCard[];
  dependents: BoardCard[];
  elided: boolean;
  onSkip(): void;
  onSpawned(cardId: string, run: CardRun): void;
}) {
  const getOutcome = useRpc(reviewOutcomeRpc);
  const [spawn, setSpawn] = useState<{
    card: BoardCard;
    handoff: { sources: HandoffPromptSource[] };
  } | null>(null);

  function start(dependent: BoardCard) {
    const linked = handoffSources(dependent, cards);
    // The accepted run supplies the default branch; other blockers retain
    // their dependency order as additional handoff context.
    const sources = [
      ...linked.filter((source) => source.card.id === acceptedCard.id),
      ...linked.filter((source) => source.card.id !== acceptedCard.id),
    ];
    setSpawn({
      card: dependent,
      handoff: {
        sources: sources.map((source) =>
          handoffPromptSource(source, source.agentId === acceptedAgentId ? acceptedOutcome : undefined),
        ),
      },
    });

    // Open with what is ready. Late outcomes enrich only the sheet still
    // showing this dependent; a failed fetch leaves its context empty.
    for (const [index, source] of sources.entries()) {
      if (source.agentId === acceptedAgentId && acceptedOutcome) continue;
      void getOutcome({ agentId: source.agentId })
        .then((outcome) => {
          setSpawn((current) => {
            if (!current || current.card.id !== dependent.id) return current;
            return {
              ...current,
              handoff: {
                sources: current.handoff.sources.map((existing, sourceIndex) =>
                  sourceIndex === index ? handoffPromptSource(source, outcome) : existing,
                ),
              },
            };
          });
        })
        .catch(() => {});
    }
  }

  return (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0, width: compact ? "100%" : undefined }}>
      <View
        style={{
          flex: 1,
          minHeight: 0,
          backgroundColor: theme.colors.surface1,
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderRadius: 10,
          overflow: "hidden",
        }}
      >
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: compact ? 16 : 20, gap: 16 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 18, fontWeight: "600" }}>
            {`Accepted ${acceptedCard.title}.`}
          </Text>
          <View style={{ gap: 10 }}>
            {dependents.map((dependent) => (
              <View
                key={dependent.id}
                style={{
                  gap: 10,
                  padding: 12,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  borderRadius: 8,
                  backgroundColor: theme.colors.surface0,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "500" }}>
                  {dependent.title}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => start(dependent)}
                  hitSlop={6}
                  style={({ pressed }) => ({
                    alignSelf: "flex-start",
                    justifyContent: "center",
                    minHeight: compact ? 44 : undefined,
                    paddingHorizontal: 14,
                    paddingVertical: 8,
                    borderRadius: 8,
                    backgroundColor: theme.colors.accent,
                    opacity: pressed ? 0.8 : 1,
                  })}
                >
                  <Text style={{ color: theme.colors.accentForeground, fontSize: 13, fontWeight: "600" }}>
                    Start with handoff
                  </Text>
                </Pressable>
              </View>
            ))}
          </View>
        </ScrollView>
        <View style={{ padding: 12, borderTopWidth: 1, borderColor: theme.colors.border }}>
          <Pressable
            accessibilityRole="button"
            onPress={onSkip}
            hitSlop={6}
            style={{
              alignSelf: "flex-start",
              justifyContent: "center",
              minHeight: compact ? 44 : undefined,
              paddingHorizontal: 10,
              paddingVertical: 7,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
              {elided ? "Skip all" : "Skip"}
            </Text>
          </Pressable>
        </View>
      </View>
      <SpawnSheet
        theme={theme}
        card={spawn?.card ?? null}
        open={spawn !== null}
        handoff={spawn?.handoff}
        onOpenChange={(open) => {
          if (!open) setSpawn(null);
        }}
        onSpawned={onSpawned}
      />
    </View>
  );
}

function handoffPromptSource(
  source: ReturnType<typeof handoffSources>[number],
  outcome: ReviewOutcome | undefined,
): HandoffPromptSource {
  return {
    title: source.card.title,
    agentId: source.agentId,
    workspaceId: source.workspaceId,
    summary: outcome?.summary ?? "",
    tests: outcome?.tests ?? null,
    decisions: outcome?.decisions.map((decision) => decision.text) ?? [],
    files: (outcome?.files?.files ?? []).slice(0, 20).map((file) => ({ path: file.path, status: file.status })),
  };
}

function EmptyReview({ theme, onOpenBoard }: { theme: PluginTheme; onOpenBoard(): void }) {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24, backgroundColor: theme.colors.surface0 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>Nothing to review.</Text>
      <Pressable accessibilityRole="button" onPress={onOpenBoard} style={{ minHeight: 44, justifyContent: "center" }}>
        <Text style={{ color: theme.colors.accent, fontSize: 12 }}>Back to board</Text>
      </Pressable>
    </View>
  );
}

function ReviewHeader({ theme, progress, onOpenBoard }: { theme: PluginTheme; progress: string; onOpenBoard(): void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingBottom: 14 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>Review</Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{progress}</Text>
      <View style={{ flex: 1 }} />
      <Pressable accessibilityRole="button" onPress={onOpenBoard} style={{ minHeight: 44, justifyContent: "center" }}>
        <Text style={{ color: theme.colors.accent, fontSize: 12 }}>Back to board</Text>
      </Pressable>
    </View>
  );
}

function QueueList({
  theme,
  rows,
  selectedId,
  compact,
  onSelect,
}: {
  theme: PluginTheme;
  rows: ReviewQueueRow[];
  selectedId: string | null;
  compact: boolean;
  onSelect(row: ReviewQueueRow): void;
}) {
  return (
    <View style={compact ? { flex: 1, minHeight: 0, width: "100%" } : { width: 300, flexShrink: 0, minHeight: 0 }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8, paddingRight: compact ? 0 : 12, paddingBottom: 16 }}>
        {rows.map((row) => (
          <QueueRow key={row.agent.id} theme={theme} row={row} selected={row.agent.id === selectedId} onPress={() => onSelect(row)} />
        ))}
      </ScrollView>
    </View>
  );
}

function QueueRow({ theme, row, selected, onPress }: { theme: PluginTheme; row: ReviewQueueRow; selected: boolean; onPress(): void }) {
  const { outcome } = useReviewOutcome(row.agent);
  const chips = outcome ? signalChips(outcome) : [];
  const key = cardKey(row.card);
  const status = runLabel(row.agent);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={row.card.runs.length > 1 ? `${row.card.title}, run ${row.runNumber}` : row.card.title}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{
        padding: 10,
        gap: 5,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: selected ? theme.colors.accent : theme.colors.border,
        backgroundColor: selected ? theme.colors.surface2 : theme.colors.surface0,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
        <View style={{ width: 7, height: 7, borderRadius: 4, marginTop: 5, backgroundColor: attentionColor(theme, row.agent.attentionReason) }} />
        <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: 13, fontWeight: "500" }}>
          {row.card.title}
        </Text>
        <Text style={{ color: status === "Errored" ? theme.colors.statusDanger : theme.colors.foregroundMuted, fontSize: 11 }}>
          {status}
        </Text>
      </View>
      {key || row.card.runs.length > 1 ? (
        <View style={{ flexDirection: "row", gap: 8, paddingLeft: 15 }}>
          {key ? <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: monoFont }}>{key}</Text> : null}
          {row.card.runs.length > 1 ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>Run {row.runNumber}</Text> : null}
        </View>
      ) : null}
      {chips.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingLeft: 15 }}>
          {chips.map((chip) => (
            <Text key={`${chip.text}-${chip.tone}`} style={{ color: toneColor(theme, chip.tone), fontSize: 10, fontWeight: "600" }}>
              {chip.text}
            </Text>
          ))}
        </View>
      ) : null}
    </Pressable>
  );
}

function DetailPane({
  theme,
  row,
  board,
  hostId,
  agents,
  dismissed,
  offline,
  navigation,
  compact,
  animateIn,
  onShowQueue,
  onAdvance,
  onAccepted,
}: {
  theme: PluginTheme;
  row: ReviewQueueRow;
  board: BoardDoc;
  hostId: string;
  agents: Map<string, AgentEntry>;
  dismissed: Record<string, string>;
  offline: boolean;
  navigation: PluginScreenProps["navigation"];
  compact: boolean;
  animateIn: boolean;
  onShowQueue(): void;
  onAdvance(row: ReviewQueueRow): void;
  onAccepted(row: ReviewQueueRow, cards: BoardCard[], outcome: ReviewOutcome | undefined): void;
}) {
  const paseo = usePaseo();
  const toast = useToast();
  const now = useTicker();
  const reduceMotion = useReduceMotion();
  const { status, outcome } = useReviewOutcome(row.agent);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const continueInput = useRef<TextInput | null>(null);
  const opacity = useRef(new Animated.Value(animateIn && !reduceMotion ? 0 : 1)).current;

  useEffect(() => {
    if (!animateIn || reduceMotion) {
      opacity.setValue(1);
      return;
    }
    opacity.setValue(0);
    const animation = Animated.timing(opacity, { toValue: 1, duration: 150, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [animateIn, opacity, reduceMotion]);

  const block = offline ? "Reconnect to check worker requests before accepting." : acceptanceBlock(row.card, agents, hostId);

  async function accept() {
    if (block || saving || sending || status === "loading") return;
    setSaving(true);
    const stamp = new Date().toISOString();
    // Rebases can run this transform repeatedly; only the winning attempt's
    // undo is published after the save confirms.
    let landed: ArchiveUndo | null = null;
    let acceptedCards: BoardCard[] = [];
    let reason: string | null;
    try {
      reason = await board.updateCards((current) => {
        const result = acceptReview(current, row, directoryFor(paseo).snapshot(), hostId, dismissed, stamp);
        landed = result.undo;
        acceptedCards = result.next;
        return result.next;
      });
    } catch (cause) {
      reason = reasonText(cause);
    }
    if (reason) {
      setSaving(false);
      toast.show(`Couldn't accept — ${reason}`, { variant: "error" });
      return;
    }
    pushArchiveUndo(landed);
    setSaving(false);
    onAccepted(row, acceptedCards, status === "ready" ? outcome : undefined);
  }

  async function send() {
    if (saving || sending || !draft.trim() || status !== "ready" || !outcome) return;
    setSending(true);
    try {
      await paseo.agents.ref(row.agent.id).send(draft);
    } catch (cause) {
      setSending(false);
      toast.show(`Couldn't send — ${reasonText(cause)}`, { variant: "error" });
      return;
    }
    setDraft("");
    setSending(false);
    onAdvance(row);
  }

  const ready = status === "ready" && outcome !== undefined;
  return (
    <Animated.View style={{ flex: 1, minWidth: 0, minHeight: 0, opacity }}>
      {compact ? (
        <Pressable accessibilityRole="button" onPress={onShowQueue} hitSlop={6} style={{ alignSelf: "flex-start", minHeight: 44, justifyContent: "center" }}>
          <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "600" }}>Queue</Text>
        </Pressable>
      ) : null}
      <View style={{ flex: 1, minHeight: 0, backgroundColor: theme.colors.surface1, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, overflow: "hidden" }}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 24 }}>
          <DetailMeta theme={theme} row={row} now={now} />
          {offline && outcome ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>Host offline — this outcome may be stale.</Text>
          ) : null}
          {row.agent.lastError ? (
            <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{row.agent.lastError}</Text>
          ) : null}
          {status === "loading" && !outcome ? (
            <LoadingOutcome theme={theme} />
          ) : !outcome ? (
            <OutcomeError theme={theme} onRetry={() => retryReviewOutcome(row.agent)} />
          ) : (
            <>
              {status === "error" ? (
                <OutcomeError cached={true} theme={theme} onRetry={() => retryReviewOutcome(row.agent)} />
              ) : status === "loading" ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>Refreshing this outcome…</Text>
              ) : null}
              <SummarySection theme={theme} summary={outcome.summary} />
              <SignalStrip theme={theme} outcome={outcome} compact={compact} />
              <ChangedFilesSection theme={theme} row={row} files={outcome.files} navigation={navigation} />
              <TestsSection theme={theme} tests={outcome.tests} />
              <CiSection theme={theme} ci={outcome.ci} />
              <DecisionsSection
                theme={theme}
                decisions={outcome.decisions}
                onAnswer={(decision) => {
                  setDraft(continuePrefill(decision));
                  continueInput.current?.focus();
                }}
              />
            </>
          )}
        </ScrollView>
        {block ? (
          <Text style={{ color: theme.colors.statusWarning, padding: 12, fontSize: 12 }}>{block}</Text>
        ) : null}
        <ReviewFooter
          acceptanceBlocked={Boolean(block)}
          theme={theme}
          agentId={row.agent.id}
          navigation={navigation}
          compact={compact}
          draft={draft}
          saving={saving}
          sending={sending}
          actionsEnabled={status !== "loading"}
          continueEnabled={ready}
          inputRef={continueInput}
          onChangeDraft={setDraft}
          onSend={() => void send()}
          onAccept={() => void accept()}
        />
      </View>
    </Animated.View>
  );
}

function DetailMeta({ theme, row, now }: { theme: PluginTheme; row: ReviewQueueRow; now: number }) {
  const key = cardKey(row.card);
  const status = runLabel(row.agent);
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: key ? monoFont : undefined }}>
        {key ?? "Prompt card"}
      </Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>· Run {row.runNumber}</Text>
      <Text style={{ color: status === "Errored" ? theme.colors.statusDanger : theme.colors.foregroundMuted, fontSize: 11 }}>· {status}</Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
        · {formatRelative(Date.parse(row.agent.updatedAt), now)}
      </Text>
    </View>
  );
}

function LoadingOutcome({ theme }: { theme: PluginTheme }) {
  return (
    <View style={{ gap: 12, paddingVertical: 4 }}>
      {(["92%", "78%", "58%"] as const).map((width) => (
        <View key={width} style={{ width, height: 12, borderRadius: 6, backgroundColor: theme.colors.surface2 }} />
      ))}
    </View>
  );
}

function OutcomeError({ theme, onRetry, cached = false }: { theme: PluginTheme; onRetry(): void; cached?: boolean }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
        {cached ? "Could not refresh this outcome. Showing the cached result." : "Could not read this agent's outcome."}
      </Text>
      <Pressable accessibilityRole="button" onPress={onRetry} hitSlop={6} style={{ alignSelf: "flex-start" }}>
        <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "600" }}>Try again</Text>
      </Pressable>
    </View>
  );
}

function SummarySection({ theme, summary }: { theme: PluginTheme; summary: string }) {
  const [expanded, setExpanded] = useState(false);
  const [expandable, setExpandable] = useState(false);
  if (!summary) {
    return <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14 }}>No final message from this agent.</Text>;
  }
  return (
    <View style={{ gap: 6 }}>
      <Text
        numberOfLines={expanded ? undefined : 6}
        onTextLayout={(event) => {
          if (!expanded && event.nativeEvent.lines.length >= 6) setExpandable(true);
        }}
        style={{ color: theme.colors.foreground, fontSize: 14, lineHeight: 21 }}
      >
        {summary}
      </Text>
      {expandable ? (
        <Pressable accessibilityRole="button" onPress={() => setExpanded((value) => !value)} hitSlop={6} style={{ alignSelf: "flex-start" }}>
          <Text style={{ color: theme.colors.accent, fontSize: 11 }}>{expanded ? "Show less" : "Show more"}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function SignalStrip({ theme, outcome, compact }: { theme: PluginTheme; outcome: ReviewOutcome; compact: boolean }) {
  const files = outcome.files;
  const additions = files?.files.reduce((sum, file) => sum + file.additions, 0) ?? 0;
  const deletions = files?.files.reduce((sum, file) => sum + file.deletions, 0) ?? 0;
  const fileCount = files?.files.length ?? 0;
  const filesCaption = !files
    ? "unavailable"
    : files.scope === "none"
      ? "no repository"
      : `${fileCount} ${fileCount === 1 ? "file" : "files"} · ${files.scope === "branch" ? "branch diff" : "uncommitted"}`;
  const ci = outcome.ci;
  const ciValue = !ci ? "—" : ci.state === "passing" ? "Passing" : ci.state === "failing" ? "Failing" : ci.state === "pending" ? "Pending" : "No checks";
  const ciTone: Tone = ci?.state === "passing" ? "success" : ci?.state === "failing" ? "danger" : ci?.state === "pending" ? "warning" : "neutral";
  const cells = [
    {
      value: files && fileCount > 0 ? `+${additions} −${deletions}` : "—",
      caption: filesCaption,
      color: theme.colors.foreground,
    },
    {
      value: outcome.tests ? clip(outcome.tests, 40) : "Not reported",
      caption: "reported by agent",
      color: outcome.tests ? toneColor(theme, testsTone(outcome.tests)) : theme.colors.foreground,
    },
    {
      value: ciValue,
      caption: ci ? `${ci.checks.length} ${ci.checks.length === 1 ? "check" : "checks"}` : "not connected",
      color: ci?.state === "none" || !ci ? theme.colors.foreground : toneColor(theme, ciTone),
    },
    {
      value: outcome.decisions.length > 0 ? String(outcome.decisions.length) : "None",
      caption: outcome.decisions.length > 0 ? "waiting on you" : "open decisions",
      color: theme.colors.foreground,
    },
  ];
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, overflow: "hidden" }}>
      {cells.map((cell, index) => (
        <View
          key={cell.caption}
          style={{
            // Four cells read across a desktop pane; a phone gets a two-by-two grid.
            flex: compact ? undefined : 1,
            width: compact ? "50%" : undefined,
            minWidth: 0,
            gap: 4,
            padding: 10,
            borderLeftWidth: compact ? index % 2 : index === 0 ? 0 : 1,
            borderBottomWidth: compact && index < 2 ? 1 : 0,
            borderColor: theme.colors.border,
          }}
        >
          <Text numberOfLines={2} style={{ color: cell.color, fontSize: 13, fontWeight: "600" }}>{cell.value}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10, letterSpacing: 0.4, textTransform: "uppercase" }}>
            {cell.caption}
          </Text>
        </View>
      ))}
    </View>
  );
}

function ChangedFilesSection({
  theme,
  row,
  files,
  navigation,
}: {
  theme: PluginTheme;
  row: ReviewQueueRow;
  files: ReviewOutcome["files"];
  navigation: PluginScreenProps["navigation"];
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <GroupLabel theme={theme} text="Changed files" />
        <View style={{ flex: 1 }} />
        {navigation ? (
          <Pressable accessibilityRole="button" onPress={() => navigation.openWorkspace({ workspaceId: row.run.workspaceId })} hitSlop={6}>
            <Text style={{ color: theme.colors.accent, fontSize: 11 }}>Open workspace</Text>
          </Pressable>
        ) : null}
      </View>
      {files && files.commitsAhead > 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
          {files.commitsAhead} {files.commitsAhead === 1 ? "commit" : "commits"} ahead of base
        </Text>
      ) : null}
      {files?.truncated ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>Showing the first 200 files</Text> : null}
      {files?.scope === "uncommitted" ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
          Uncommitted changes in a shared checkout; other work may be included.
        </Text>
      ) : null}
      {!files ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Could not read the workspace changes.</Text>
      ) : files.files.length === 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>No workspace changes reported.</Text>
      ) : (
        <View style={{ gap: 6 }}>
          {(expanded ? files.files : files.files.slice(0, 8)).map((file) => (
            <FileRow key={`${file.status}:${file.path}`} theme={theme} file={file} />
          ))}
        </View>
      )}
      {files && files.files.length > 8 ? (
        <Pressable accessibilityRole="button" onPress={() => setExpanded((value) => !value)} hitSlop={6} style={{ alignSelf: "flex-start" }}>
          <Text style={{ color: theme.colors.accent, fontSize: 11 }}>
            {expanded ? "Show fewer" : `Show ${files.files.length - 8} more`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function FileRow({ theme, file }: { theme: PluginTheme; file: OutcomeFiles["files"][number] }) {
  const letter = file.status === "added" ? "A" : file.status === "deleted" ? "D" : "M";
  const color = file.status === "added" ? theme.colors.statusSuccess : file.status === "deleted" ? theme.colors.statusDanger : theme.colors.foregroundMuted;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Text style={{ width: 12, color, fontSize: 11, fontWeight: "600" }}>{letter}</Text>
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: 12, fontFamily: monoFont }}>
        {file.path}
      </Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>+{file.additions} −{file.deletions}</Text>
    </View>
  );
}

function TestsSection({ theme, tests }: { theme: PluginTheme; tests: string | null }) {
  return (
    <View style={{ gap: 6 }}>
      <GroupLabel theme={theme} text="Tests" />
      <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{tests ?? "Not reported"}</Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>Reported by the agent. The board does not run tests.</Text>
    </View>
  );
}

function CiSection({ theme, ci }: { theme: PluginTheme; ci: ReviewOutcome["ci"] }) {
  return (
    <View style={{ gap: 7 }}>
      <GroupLabel theme={theme} text="CI" />
      {!ci ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>No pull request or GitHub credential.</Text>
      ) : ci.checks.length > 0 ? (
        <View style={{ gap: 6 }}>
          {ci.checks.map((check) => (
            <CiCheckRow key={`${check.name}:${check.state}`} theme={theme} check={check} />
          ))}
        </View>
      ) : ci.state === "none" ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>No checks reported.</Text>
      ) : null}
      {ci?.url ? (
        <LinkRow href={ci.url} accessibilityLabel="Open pull request">
          <Text style={{ color: theme.colors.accent, fontSize: 12 }}>Open pull request</Text>
        </LinkRow>
      ) : null}
    </View>
  );
}

function CiCheckRow({ theme, check }: { theme: PluginTheme; check: OutcomeCi["checks"][number] }) {
  const label = check.state === "pass" ? "Pass" : check.state === "fail" ? "Fail" : check.state === "pending" ? "Pending" : "Skipped";
  const color = check.state === "pass"
    ? theme.colors.statusSuccess
    : check.state === "fail"
      ? theme.colors.statusDanger
      : check.state === "pending"
        ? theme.colors.statusWarning
        : theme.colors.foregroundMuted;
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
      <Text style={{ width: 52, color, fontSize: 11, fontWeight: "600" }}>{label}</Text>
      <Text style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: 12 }}>{check.name}</Text>
    </View>
  );
}

function DecisionsSection({
  theme,
  decisions,
  onAnswer,
}: {
  theme: PluginTheme;
  decisions: ReviewOutcome["decisions"];
  onAnswer(decision: string): void;
}) {
  return (
    <View style={{ gap: 8 }}>
      <GroupLabel theme={theme} text="Decisions" />
      {decisions.length === 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>No open decisions reported.</Text>
      ) : (
        decisions.map((decision, index) => (
          <DecisionRow key={`${decision.source}:${index}`} theme={theme} decision={decision} onAnswer={() => onAnswer(decision.text)} />
        ))
      )}
    </View>
  );
}

function DecisionRow({
  theme,
  decision,
  onAnswer,
}: {
  theme: PluginTheme;
  decision: ReviewOutcome["decisions"][number];
  onAnswer(): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [expandable, setExpandable] = useState(false);
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>•</Text>
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
        <Text
          numberOfLines={expanded ? undefined : 6}
          onTextLayout={(event) => {
            if (!expanded && event.nativeEvent.lines.length >= 6) setExpandable(true);
          }}
          style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 19 }}
        >
          {decision.text}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          {decision.source === "inferred" ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>Inferred</Text> : null}
          {expandable ? (
            <Pressable accessibilityRole="button" onPress={() => setExpanded((value) => !value)} hitSlop={6}>
              <Text style={{ color: theme.colors.accent, fontSize: 11 }}>{expanded ? "Show less" : "Show more"}</Text>
            </Pressable>
          ) : null}
          <View style={{ flex: 1 }} />
          <Pressable accessibilityRole="button" onPress={onAnswer} hitSlop={6}>
            <Text style={{ color: theme.colors.accent, fontSize: 11, fontWeight: "600" }}>Answer</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function ReviewFooter({
  acceptanceBlocked,
  theme,
  agentId,
  navigation,
  compact,
  draft,
  saving,
  sending,
  actionsEnabled,
  continueEnabled,
  inputRef,
  onChangeDraft,
  onSend,
  onAccept,
}: {
  theme: PluginTheme;
  agentId: string;
  navigation: PluginScreenProps["navigation"];
  compact: boolean;
  draft: string;
  saving: boolean;
  sending: boolean;
  acceptanceBlocked: boolean;
  actionsEnabled: boolean;
  continueEnabled: boolean;
  inputRef: React.RefObject<TextInput | null>;
  onChangeDraft(text: string): void;
  onSend(): void;
  onAccept(): void;
}) {
  const pending = saving || sending;
  const sendDisabled = pending || !draft.trim() || !continueEnabled;
  const acceptDisabled = pending || acceptanceBlocked || !actionsEnabled;
  const footer = { padding: 12, borderTopWidth: 1, borderColor: theme.colors.border };
  const inspect = navigation ? (
    <Pressable
      accessibilityRole="button"
      onPress={() => navigation.openAgent({ agentId })}
      hitSlop={6}
      style={{ minHeight: compact ? 44 : undefined, justifyContent: "center", paddingHorizontal: 10, paddingVertical: 7, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8 }}
    >
      <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>Inspect</Text>
    </Pressable>
  ) : null;
  const compose = (
    <>
      <TextInput
        ref={inputRef}
        value={draft}
        editable={continueEnabled && !pending}
        onChangeText={onChangeDraft}
        onSubmitEditing={onSend}
        placeholder="What should it do next?"
        placeholderTextColor={theme.colors.foregroundMuted}
        style={{ flex: 1, minWidth: 60, minHeight: compact ? 44 : undefined, color: theme.colors.foreground, fontSize: 12, paddingHorizontal: 10, paddingVertical: 7, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8 }}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: sendDisabled }}
        disabled={sendDisabled}
        onPress={onSend}
        hitSlop={6}
        style={{ opacity: sendDisabled ? 0.45 : 1, minWidth: compact ? 44 : undefined, minHeight: compact ? 44 : undefined, alignItems: "center", justifyContent: "center", paddingVertical: 7, paddingHorizontal: 4 }}
      >
        <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "600" }}>Send</Text>
      </Pressable>
    </>
  );
  const accept = (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: acceptDisabled }}
      disabled={acceptDisabled}
      onPress={onAccept}
      hitSlop={6}
      style={{ opacity: acceptDisabled ? 0.45 : 1, minHeight: compact ? 44 : undefined, justifyContent: "center", paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, backgroundColor: theme.colors.accent }}
    >
      <Text style={{ color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" }}>{saving ? "Accepting" : "Accept"}</Text>
    </Pressable>
  );
  // A phone cannot fit the input beside three controls, so it stacks above them.
  if (compact) {
    return (
      <View style={{ ...footer, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>{compose}</View>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          {inspect}
          {accept}
        </View>
      </View>
    );
  }
  return (
    <View style={{ ...footer, flexDirection: "row", alignItems: "center", gap: 8 }}>
      {inspect}
      {compose}
      {accept}
    </View>
  );
}
