import { SyncStatus, OfflineBoard } from "./sync-status";
import { NOTE_CONFLICT } from "../shared/sync";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import type { PluginTheme, RpcOutput } from "@getpaseo/plugin";
import { ExternalLink, Markdown } from "@getpaseo/plugin/client/ui";
import { formatElapsed, formatRelative, localDay } from "../shared/day";
import { siblingDay } from "../shared/week";
import { cardKey, insertAtGroupEnd, isDuplicate, siblingTaskCard, taskDisplayTitle } from "../shared/groups";
import { nextUp, type ChainInfo } from "../shared/gates";
import { createNoteWriter, noteKey } from "../shared/notes";
import { recordArchive, UNDO_WINDOW_MS, type ArchiveUndo } from "../shared/undo";
import { ArchiveUndoBar, pushArchiveUndo, useArchiveUndo } from "./undo";
import { prSignalForCard } from "../shared/pr-signal";
import { useWorkspaceRuntimes } from "./workspace-runtime";
import { newCardId, type BoardCard } from "../shared/settings";
import { githubGetRpc, reviewOutcomeRpc } from "../shared/contracts";
import { blockedByLive, blockers, dependents, handoffReady, handoffSources } from "../shared/depends";
import type { HandoffPromptSource } from "../shared/prompt";
import { useRpc } from "@getpaseo/plugin/client";
import { useAgentDirectory, useTicker, useWorkspaceTitles, type AgentEntry } from "./agent-directory";
import { useBoardDoc } from "./board-doc";
import { focusRun } from "../shared/lanes";
import { useGates } from "./gates";
import { SpawnSheet } from "./spawn-sheet";
import { LinkSheet } from "./link-sheet";
import { wouldCreateDependencyCycle } from "./dependencies";
import { GroupLabel, Chip, LinkRow, PulseDot, SourceTag, agentColor, agentLabel, monoFont, sourceGlyph } from "./ui";
import { Icon, Modal, useToast } from "@getpaseo/plugin/client/ui";

/**
 * Card detail: the issue body, mirrored tracker status, sibling tasks under
 * the same issue, run history, and the card's one primary action, Run.
 * Archive and Delete cover the paper ritual's strike-out; reordering lives
 * on the board's tap-to-place, not here. For task cards this is the issue
 * control center: add a task, jump between siblings, archive the whole
 * issue. Content stays in a 600pt reading column — full-bleed at desktop
 * width reads as unfinished, not restrained.
 */

export interface CardDetailScreenProps extends PluginScreenProps {
  onOpenCard?(cardId: string): void;
  /** Where a completed delete lands; without it the screen shows the empty state. */
  onOpenBoard?(): void;
}

export function CardDetailScreen({ theme, host, params, navigation, onOpenCard, onOpenBoard }: CardDetailScreenProps) {
  const board = useBoardDoc();
  const gatesApi = useGates(board, host.id);
  const { undo: archiveUndo, runUndo } = useArchiveUndo(board);
  const workspaceRuntimes = useWorkspaceRuntimes();
  const getPr = useRpc(githubGetRpc);
  const getReviewOutcome = useRpc(reviewOutcomeRpc);
  const { agents } = useAgentDirectory();
  const now = useTicker();
  const toast = useToast();
  const [spawnOpen, setSpawnOpen] = useState(params.action === "run");
  const [linkOpen, setLinkOpen] = useState(false);
  const [dependenciesOpen, setDependenciesOpen] = useState(false);
  const [dependencyDraft, setDependencyDraft] = useState<string[]>([]);
  const [dependencyQuery, setDependencyQuery] = useState("");
  const [dependenciesSaving, setDependenciesSaving] = useState(false);
  const [handoffOutcomes, setHandoffOutcomes] = useState<ReadonlyMap<string, RpcOutput<typeof reviewOutcomeRpc>>>(new Map());
  const [deleteArmed, armDelete, disarmDelete] = useArmed();
  const [archiveArmed, armArchive, disarmArchive] = useArmed();
  const [archiveAllArmed, armArchiveAll, disarmArchiveAll] = useArmed();
  const [taskDraft, setTaskDraft] = useState("");
  const [runsExpanded, setRunsExpanded] = useState(false);
  const [reviewDecision, setReviewDecision] = useState<string | null>(null);

  // This screen can stay mounted across sibling navigation: every piece of
  // card-scoped state resets on a card switch, or an armed delete on card A
  // plus one tap on card B deletes B.
  const cardId = params.cardId;
  useEffect(() => {
    disarmDelete();
    disarmArchive();
    disarmArchiveAll();
    setSpawnOpen(params.action === "run");
    setRunsExpanded(false);
    setLinkOpen(false);
    setDependenciesOpen(false);
    setTaskDraft("");
    // disarm identity is stable per mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardId, params.action]);

  const cards = board.values.cards;
  const index = cards.findIndex((card) => card.id === params.cardId);
  const card = index >= 0 ? cards[index] : null;
  const linkedHandoffSources = useMemo(() => (card ? handoffSources(card, cards) : []), [card, cards]);
  const handoffAgentKey = linkedHandoffSources.map((source) => source.agentId).join(",");

  useEffect(() => {
    let cancelled = false;
    setHandoffOutcomes(new Map());
    for (const source of linkedHandoffSources) {
      getReviewOutcome({ agentId: source.agentId })
        .then((outcome) => {
          if (cancelled) return;
          setHandoffOutcomes((current) => new Map(current).set(source.agentId, outcome));
        })
        .catch(() => {
          // A missing outcome still leaves the source's identity and workspace.
        });
    }
    return () => {
      cancelled = true;
    };
    // The source list's agent ids own the requests; card edits alone do not refetch.
  }, [handoffAgentKey, getReviewOutcome]);

  const handoff = useMemo<{ sources: HandoffPromptSource[] } | undefined>(() => {
    if (linkedHandoffSources.length === 0) return undefined;
    return {
      sources: linkedHandoffSources.map((source) => {
        const outcome = handoffOutcomes.get(source.agentId);
        return {
          title: source.card.title,
          agentId: source.agentId,
          workspaceId: source.workspaceId,
          summary: outcome?.summary ?? "",
          tests: outcome?.tests ?? null,
          decisions: outcome?.decisions.map((decision) => decision.text) ?? [],
          files: outcome?.files?.files.slice(0, 20).map((file) => ({ path: file.path, status: file.status })) ?? [],
        };
      }),
    };
  }, [linkedHandoffSources, handoffOutcomes]);

  useEffect(() => {
    if (!dependenciesOpen || !card) return;
    // The live-only picker has no rows for archived blockers; retaining their
    // ids here keeps an unrelated edit from erasing completed handoff sources.
    setDependencyDraft([...(card.dependsOn ?? [])]);
    setDependencyQuery("");
    setDependenciesSaving(false);
  }, [dependenciesOpen, card?.id]);

  // Issue-keyed note, autosaved: the memo outlives working memory, so no
  // save button may let the draft die there. One flush behind a ref — every
  // exit (debounce, card switch, unmount, failure retry) shares its dedupe,
  // delete-undo capture, and error handling, and the ref is reseated every
  // render so no exit ever saves through a stale revision.
  const thisNoteKey = card ? noteKey(card) : "";
  const savedNote = thisNoteKey ? board.values.cardNotes[thisNoteKey] : undefined;
  const noteBases = useRef(new Map<string, string>());
  const [writer] = useState(createNoteWriter);
  const [edits, setEdits] = useState(new Map<string, string>());
  const noteDraft = edits.get(thisNoteKey) ?? savedNote?.text ?? "";
  const noteDirty = edits.has(thisNoteKey) && (noteDraft.trim() !== (savedNote?.text ?? "") ||
    (writer.pending(thisNoteKey) ?? noteDraft.trim()) !== noteDraft.trim());
  function setNoteDraft(text: string) {
    if (!edits.has(thisNoteKey)) noteBases.current.set(thisNoteKey, savedNote?.text ?? "");
    setNoteDeleteUndo(null);
    setEdits((current) => new Map(current).set(thisNoteKey, text));
  }

  // A settings snapshot acknowledges only the text it actually contains.
  useEffect(() => {
    if (!edits.has(thisNoteKey) || noteDraft !== (savedNote?.text ?? "")) return;
    const pending = writer.pending(thisNoteKey);
    if (pending !== undefined && pending !== noteDraft.trim()) return;
    setEdits((current) => {
      if (current.get(thisNoteKey) !== noteDraft) return current;
      const next = new Map(current);
      next.delete(thisNoteKey);
      return next;
    });
  }, [writer, thisNoteKey, savedNote?.text, noteDraft, edits]);
  const [noteSaveError, setNoteSaveError] = useState<{ key: string; reason: string } | null>(null);
  const [noteDeleteUndo, setNoteDeleteUndo] = useState<{ key: string; text: string; expiresAt: number } | null>(null);
  const noteLive = useRef({ key: thisNoteKey, text: noteDraft });
  noteLive.current = { key: thisNoteKey, text: noteDraft };
  const lastNoteToast = useRef<string | null>(null);
  const flushNote = useRef((key: string, text: string) => {});
  flushNote.current = (key: string, text: string) => {
    if (!key) return;
    const trimmed = text.trim();
    const priorText = writer.pending(key) ?? board.values.cardNotes[key]?.text;
    // The doc already holds it (a debounce beat a switch-flush to the same
    // text) — saving would manufacture a false conflict toast.
    if ((priorText ?? "") === trimmed) return;
    void writer.write(key, trimmed, async (id, draft) => {
      const error = await board.saveNote(id, draft, noteBases.current.get(id));
      if (!error) noteBases.current.set(id, draft);
      return error;
    }).then((reason) => {
      if (noteLive.current.key !== key || noteLive.current.text.trim() !== trimmed) return;
      if (reason) {
        setNoteSaveError({ key, reason });
        // Offline failure would otherwise toast once per debounce cycle.
        if (reason !== lastNoteToast.current) {
          lastNoteToast.current = reason;
          toast.show(`Couldn't save note — ${reason}`, { variant: "error" });
        }
        if (reason === NOTE_CONFLICT || board.shared) return;
        // One retry, only if the intent hasn't moved on since.
        setTimeout(() => {
          if (noteLive.current.key === key && noteLive.current.text.trim() === trimmed) flushNote.current(key, text);
        }, 3_000);
        return;
      }
      lastNoteToast.current = null;
      setNoteSaveError((prev) => (prev?.key === key ? null : prev));
      // Deletion is the screen's only unarmed destructive action — offer the
      // same timed reversal the archive bar does.
      if (trimmed === "" && priorText) setNoteDeleteUndo({ key, text: priorText, expiresAt: Date.now() + UNDO_WINDOW_MS });
    });
  };
  const notePrev = useRef({ key: thisNoteKey, text: noteDraft, dirty: noteDirty });
  useEffect(() => {
    const before = notePrev.current;
    if (before.key !== thisNoteKey) {
      if (before.key && before.dirty) flushNote.current(before.key, before.text);
      setNoteSaveError(null);
      setNoteDeleteUndo(null);
    }
    notePrev.current = { key: thisNoteKey, text: noteDraft, dirty: noteDirty };
  });
  useEffect(() => {
    if (!noteDirty || !thisNoteKey) return;
    const key = thisNoteKey;
    const text = noteDraft;
    const timer = setTimeout(() => flushNote.current(key, text), 1_000);
    return () => clearTimeout(timer);
  }, [noteDraft, noteDirty, thisNoteKey]);
  useEffect(
    () => () => {
      const { key, text } = noteLive.current;
      flushNote.current(key, text);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  // The delete-undo offer expires on its own clock, like the archive bar's.
  useEffect(() => {
    if (!noteDeleteUndo) return;
    const remaining = Math.max(0, noteDeleteUndo.expiresAt - Date.now());
    const timer = setTimeout(() => setNoteDeleteUndo((undo) => (undo && undo.expiresAt <= Date.now() ? null : undo)), remaining + 50);
    return () => clearTimeout(timer);
  }, [noteDeleteUndo]);
  const workspaceTitles = useWorkspaceTitles(agents, card?.runs.map((run) => run.workspaceId));

  // The chain this Linear card's project forms (amendment decision 1:
  // context, not content — the chain renders here, never on the board).
  const chain = card?.source === "linear" && card.jiraKey ? gatesApi.chainForKey(card.jiraKey) : null;

  // Host CI/review signal from the latest run's workspace, when that
  // workspace's branch PR is this card's PR.
  const hostSignal = card
    ? prSignalForCard(
        card,
        card.runs.length > 0
          ? workspaceRuntimes.get(card.runs[card.runs.length - 1].workspaceId)?.pullRequest
          : null,
      )
    : null;

  // The PR's review posture for the badge next to Open in GitHub: the host's
  // own polling answers first, and the PAT fetch covers cards with no linked
  // workspace. A failed fetch degrades to no badge, matching the enrichment
  // pattern elsewhere.
  useEffect(() => {
    setReviewDecision(hostSignal?.reviewDecision ?? null);
    if (!card?.github || hostSignal?.reviewDecision) return;
    const { repo, number } = card.github;
    let cancelled = false;
    getPr({ key: `${repo}#${number}` })
      .then((detail) => {
        if (!cancelled && detail.reviewDecision) setReviewDecision(detail.reviewDecision);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // getPr identity is stable per installation
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.id, hostSignal?.reviewDecision]);

  // Siblings are the other live tasks under the same tracker key.
  const siblings = useMemo(() => {
    if (!card) return [];
    const key = cardKey(card);
    if (!key) return [];
    return cards.filter((entry) => entry.id !== card.id && !entry.archivedAt && cardKey(entry) === key);
  }, [cards, card]);

  if (board.offline && board.shared) return <OfflineBoard board={board} theme={theme} cardId={cardId} />;
  if (!card) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.surface0, padding: 24 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>This card is no longer on the board.</Text>
      </View>
    );
  }

  function save(change: (cards: BoardCard[]) => BoardCard[]) {
    // A rejected write's reason rides the promise; never swallow it.
    void board.updateCards(change).then((reason) => {
      if (reason) toast.show(`Couldn't save — ${reason}`, { variant: "error" });
    });
  }

  async function saveDependencies() {
    if (!card || dependenciesSaving) return;
    const cardId = card.id;
    setDependenciesSaving(true);
    const reason = await board.updateCards((current) =>
      current.map((entry) => (entry.id === cardId ? { ...entry, dependsOn: [...dependencyDraft] } : entry)),
    );
    setDependenciesSaving(false);
    if (reason) {
      toast.show(`Couldn't save — ${reason}`, { variant: "error" });
      return;
    }
    setDependenciesOpen(false);
  }

  function addSiblingTask() {
    const title = taskDraft.trim();
    const key = card ? cardKey(card) : null;
    if (!card || !key || !title) return;
    if (isDuplicate(cards, key, title)) {
      toast.show(`${key} task "${title}" is already on the board`, { variant: "error" });
      return;
    }
    // The task joins its issue where the issue is parked, unless that day has
    // passed (see siblingDay). The draft clears only after the save lands —
    // a rejected write must not eat the typed title.
    const sibling = {
      ...siblingTaskCard(card, title, newCardId(), new Date().toISOString()),
      day: siblingDay(card, localDay(new Date())),
    };
    void board.updateCards((current) => insertAtGroupEnd(current, sibling)).then((reason) => {
      if (reason) {
        toast.show(`Couldn't save — ${reason}`, { variant: "error" });
        return;
      }
      setTaskDraft("");
    });
  }

  /**
   * Archive, and mark the moment when it empties Today. The board's cleared
   * state celebrates on its own, but archiving from here keeps you on this
   * screen, so the last card of the day would otherwise land in silence.
   */
  function saveArchive(ids: ReadonlySet<string>) {
    const today = localDay(new Date());
    const stamp = new Date().toISOString();
    // The transform runs once per rebase attempt; after resolution these hold
    // the values from the attempt that actually landed.
    let landed: { undo: ArchiveUndo | null; clearsDay: boolean } | null = null;
    void board
      .updateCards((current) => {
        const { next, undo } = recordArchive(current, ids, stamp);
        landed = {
          undo,
          clearsDay: !next.some((entry) => !entry.archivedAt && entry.day === today),
        };
        return next;
      })
      .then((reason) => {
        if (reason) {
          toast.show(`Couldn't save — ${reason}`, { variant: "error" });
          return;
        }
        // The undo offer rides the confirmed save — offering a reversal for an
        // archive that never landed would un-archive whatever wins the conflict.
        if (landed?.undo) pushArchiveUndo(landed.undo);
        if (landed?.clearsDay) toast.show("That was the last one. Day's clear.", { variant: "success" });
      });
  }

  function archiveAll() {
    // `card` is non-null at render time, but hoisted closures don't inherit
    // the early-return narrowing.
    const key = card ? cardKey(card) : null;
    if (!key) return;
    const ids = new Set(cards.filter((entry) => cardKey(entry) === key).map((entry) => entry.id));
    saveArchive(ids);
  }

  const focus = focusRun(card.runs, agents, board.values.dismissedAttention);
  const live = focus && focus.lane !== "review" ? focus : null;
  const liveAgentId = live?.agent.id;
  const runStartedAt = live ? Date.parse(live.run.startedAt) : null;
  // The archive-all count must name what archiveAll actually shelves: live
  // cards only — the current card counts only when it isn't archived itself.
  const groupLiveCount = siblings.length + (card.archivedAt ? 0 : 1);
  const blockerCards = blockers(card, cards);
  const dependentCards = dependents(card.id, cards);
  const history = board.history?.find(entry => entry.id === card.id)?.runs ?? card.runs;
  const liveBlockers = blockedByLive(card, cards);
  const readyForHandoff = handoffReady(card, cards);
  const dependencyChoices = cards.filter(
    (candidate) => !candidate.archivedAt && !wouldCreateDependencyCycle(card.id, candidate.id, cards),
  );
  const dependencyNeedle = dependencyQuery.trim().toLowerCase();
  const filteredDependencyChoices = dependencyNeedle
    ? dependencyChoices.filter((candidate) =>
        `${candidate.title} ${cardKey(candidate) ?? ""}`.toLowerCase().includes(dependencyNeedle),
      )
    : dependencyChoices;

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          padding: 16,
          gap: 12,
          paddingBottom: 32,
          width: "100%",
          maxWidth: 600,
          alignSelf: "center",
        }}
      >
        <SyncStatus board={board} theme={theme} />
        {archiveUndo ? <ArchiveUndoBar theme={theme} undo={archiveUndo} onUndo={runUndo} /> : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Icon name={sourceGlyph(card.source)} size={14} color={theme.colors.foregroundMuted} />
          <SourceTag theme={theme} source={card.source} />
          {cardKey(card) ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontFamily: monoFont }}>{cardKey(card)}</Text>
          ) : null}
          {card.jiraStatus ? <Chip theme={theme} text={card.jiraStatus} color={theme.colors.foregroundMuted} style={{ flexShrink: 1 }} /> : null}
          <View style={{ flex: 1 }} />
          {liveAgentId ? (
            // Same chip as card-row, same contract: it opens the agent.
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open the running agent"
              onPress={() => navigation?.openAgent({ agentId: liveAgentId })}
              hitSlop={6}
            >
              <Chip
                theme={theme}
                text={live?.lane === "needsYou" ? "Needs you" : runStartedAt ? formatElapsed(runStartedAt, now) : "running"}
                color={theme.colors.accent}
              />
            </Pressable>
          ) : null}
        </View>

        <Text style={{ color: theme.colors.foreground, fontSize: 17, fontWeight: "600" }}>{card.title}</Text>

        {/* The issue's own name, denormalized on the card (brief amendment
            decision 8) so this screen stays the issue control center even
            after the whole-issue task is archived. */}
        {card.issueTitle && card.issueTitle !== card.title ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Issue: {card.issueTitle}</Text>
        ) : null}

        {/* Tracker links are navigation, not action: muted, one row, never
            competing with Run's accent. */}
        <View style={{ flexDirection: "row", gap: 12 }}>
          {card.jiraUrl ? (
            <ExternalLink
              href={card.jiraUrl}
              accessibilityLabel={card.source === "linear" ? "Open issue in Linear" : "Open issue in Jira"}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                {card.source === "linear" ? "Open in Linear" : "Open in Jira"}
              </Text>
            </ExternalLink>
          ) : null}
          {card.github ? (
            <ExternalLink
              href={`https://github.com/${card.github.repo}/pull/${card.github.number}`}
              accessibilityLabel="Open pull request in GitHub"
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Open in GitHub</Text>
            </ExternalLink>
          ) : null}
          {hostSignal?.checksStatus ? (
            <Chip
              theme={theme}
              text={
                hostSignal.checksStatus === "success"
                  ? "CI passing"
                  : hostSignal.checksStatus === "failure"
                    ? `CI failing${hostSignal.failedChecks > 0 ? ` (${hostSignal.failedChecks})` : ""}`
                    : "CI pending"
              }
              color={
                hostSignal.checksStatus === "success"
                  ? theme.colors.statusSuccess
                  : hostSignal.checksStatus === "failure"
                    ? theme.colors.statusDanger
                    : theme.colors.foregroundMuted
              }
            />
          ) : null}
          {reviewDecision ? (
            <Chip
              theme={theme}
              text={
                reviewDecision === "changes_requested"
                  ? "Changes requested"
                  : reviewDecision === "approved"
                    ? "Approved"
                    : "Review pending"
              }
              color={
                reviewDecision === "changes_requested"
                  ? theme.colors.statusWarning
                  : reviewDecision === "approved"
                    ? theme.colors.statusSuccess
                    : theme.colors.foregroundMuted
              }
            />
          ) : null}
        </View>

        {card.references?.map((ref, index) => (
          <View key={index} style={{ gap: 4, padding: 12, borderRadius: 8, backgroundColor: theme.colors.surface1 }}>
            <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
              {ref.kind === "markdown" ? ref.project + " · " + ref.path : "Apple Reminders · " + ref.list}
            </Text>
            <Text selectable style={{ color: theme.colors.foreground }}>{ref.title}</Text>
            {ref.kind === "reminders" && ref.notes && <Text selectable style={{ color: theme.colors.foregroundMuted }}>{ref.notes}</Text>}
          </View>
        ))}
        {card.body ? <Markdown>{card.body}</Markdown> : null}

        <View style={{ gap: 6 }}>
          <GroupLabel
            theme={theme}
            text={
              cardKey(card)
                ? `Note · survives archiving · shared by all ${cardKey(card)} cards`
                : "Note · this card only · deleted with it"
            }
          />
          <TextInput
            value={noteDraft}
            onChangeText={setNoteDraft}
            multiline
            placeholder="Memo for later"
            placeholderTextColor={theme.colors.foregroundMuted}
            accessibilityLabel="Card note"
            style={{
              color: theme.colors.foreground,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              borderRadius: 8,
              paddingHorizontal: 10,
              paddingVertical: 8,
              fontSize: 12,
              minHeight: 60,
              textAlignVertical: "top",
            }}
          />
          {noteDirty || savedNote || noteSaveError?.key === thisNoteKey || noteDeleteUndo ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }} accessibilityLiveRegion="polite">
              {noteDeleteUndo ? (
                <>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>Note deleted</Text>
                  <View style={{ flex: 1 }} />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Undo note deletion"
                    onPress={() => {
                      const undo = noteDeleteUndo;
                      setNoteDeleteUndo(null);
                      setNoteDraft(undo.text);
                      flushNote.current(undo.key, undo.text);
                    }}
                    hitSlop={6}
                  >
                    <Text style={{ color: theme.colors.accent, fontSize: 11, fontWeight: "600" }}>Undo</Text>
                  </Pressable>
                </>
              ) : noteSaveError?.key === thisNoteKey && board.shared ? (
                <View style={{ flex: 1, gap: 6 }}>
                  <Text selectable style={{ color: theme.colors.statusWarning }}>{noteSaveError.reason}</Text>
                  <Text selectable style={{ color: theme.colors.foreground }}>Saved version · {savedNote?.text || "(empty)"}</Text>
                  <Pressable accessibilityRole="button" onPress={() => {
                    noteBases.current.set(thisNoteKey, savedNote?.text ?? "");
                    flushNote.current(thisNoteKey, noteDraft);
                  }}><Text style={{ color: theme.colors.accent, paddingVertical: 10 }}>Save my draft</Text></Pressable>
                  <Pressable accessibilityRole="button" onPress={() => {
                    setNoteDraft(savedNote?.text ?? "");
                    setNoteSaveError(null);
                  }}><Text style={{ color: theme.colors.accent, paddingVertical: 10 }}>Use saved version</Text></Pressable>
                </View>
              ) : noteSaveError?.key === thisNoteKey ? (
                // The anomalous state must look anomalous: a stuck grey
                // "Unsaved" is an open loop this user can't put down.
                <Text style={{ color: theme.colors.statusWarning, fontSize: 11 }}>Couldn't save — retrying</Text>
              ) : noteDirty ? (
                <Text style={{ color: theme.colors.statusWarning, fontSize: 11 }}>
                  {savedNote && noteDraft.trim() === "" ? "Clearing deletes the note" : "Unsaved"}
                </Text>
              ) : savedNote ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                  Saved {formatRelative(Date.parse(savedNote.updatedAt), now)}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>

        {cardKey(card) !== null ? (
          <View style={{ gap: 4 }}>
            <GroupLabel theme={theme} text={`Tasks under ${cardKey(card)}`} />
            {siblings.map((sibling) => {
              const siblingRun = sibling.runs[sibling.runs.length - 1];
              const siblingAgent = siblingRun ? agents.get(siblingRun.agentId) : null;
              const live = siblingAgent?.status === "running" || siblingAgent?.status === "initializing";
              // No idle dot: a bullet that can never be ticked is a checkbox
              // metaphor lying on an execution board. Attention gets words.
              return (
                <Pressable
                  key={sibling.id}
                  accessibilityRole="button"
                  accessibilityLabel={
                    taskDisplayTitle(sibling, cardKey(card) ?? "") +
                    (siblingAgent ? `, ${agentLabel(siblingAgent)}` : "")
                  }
                  onPress={() => onOpenCard?.(sibling.id)}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingVertical: 5,
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  {live ? <PulseDot color={theme.colors.accent} /> : null}
                  <Text style={{ color: theme.colors.foreground, fontSize: 13, flexShrink: 1 }} numberOfLines={1}>
                    {taskDisplayTitle(sibling, cardKey(card) ?? "")}
                  </Text>
                  {siblingAgent?.requiresAttention ? (
                    <Chip theme={theme} text={agentLabel(siblingAgent)} color={agentColor(theme, siblingAgent)} style={{ flexShrink: 1 }} />
                  ) : null}
                  <View style={{ flex: 1 }} />
                  <Icon name="ChevronRight" size={12} color={theme.colors.foregroundMuted} />
                </Pressable>
              );
            })}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 2 }}>
              <TextInput
                value={taskDraft}
                onChangeText={setTaskDraft}
                onSubmitEditing={addSiblingTask}
                placeholder="Add a task…"
                placeholderTextColor={theme.colors.foregroundMuted}
                accessibilityLabel="New task title"
                autoCorrect={false}
                style={{
                  flex: 1,
                  minWidth: 0,
                  color: theme.colors.foreground,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  borderRadius: 8,
                  paddingHorizontal: 10,
                  minHeight: 44,
                  justifyContent: "center",
                  paddingVertical: 6,
                  fontSize: 12,
                }}
              />
              {/* Ghost, not accent: Run is this screen's one filled action. */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add sibling task"
                onPress={addSiblingTask}
                disabled={taskDraft.trim().length === 0}
                style={{
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  borderRadius: 8,
                  paddingHorizontal: 12,
                  minHeight: 44,
                  justifyContent: "center",
                  paddingVertical: 6,
                  opacity: taskDraft.trim().length === 0 ? 0.5 : 1,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>Add</Text>
              </Pressable>
            </View>
            {siblings.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  archiveAllArmed ? `Confirm archive all tasks for ${cardKey(card)}` : `Archive all tasks for ${cardKey(card)}`
                }
                onPress={() => {
                  if (!archiveAllArmed) {
                    armArchiveAll();
                    return;
                  }
                  disarmArchiveAll();
                  archiveAll();
                }}
                hitSlop={4}
                style={{ paddingVertical: 4 }}
              >
                <Text
                  style={{
                    color: archiveAllArmed ? theme.colors.statusWarning : theme.colors.foregroundMuted,
                    fontSize: 11,
                    fontWeight: archiveAllArmed ? "600" : "400",
                  }}
                >
                  {archiveAllArmed ? `Tap again to archive ${groupLiveCount} tasks` : `Archive all ${groupLiveCount} tasks`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {chain ? <ChainSection theme={theme} chain={chain} /> : null}

        <View style={{ gap: 4 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <GroupLabel theme={theme} text="Blocked by" />
            <View style={{ flex: 1 }} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Manage blockers"
              onPress={() => setDependenciesOpen(true)}
              style={{ minHeight: 44, minWidth: 44, justifyContent: "center" }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>Manage</Text>
            </Pressable>
          </View>
          {blockerCards.length === 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>No blockers.</Text>
          ) : (
            blockerCards.map((blocker) => (
              <Pressable
                key={blocker.id}
                accessibilityRole="button"
                accessibilityLabel={`Open blocker ${blocker.title}`}
                onPress={() => onOpenCard?.(blocker.id)}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingVertical: 4,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Text style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: 13 }} numberOfLines={1}>
                  {blocker.title}
                </Text>
                {cardKey(blocker) ? (
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: monoFont }} numberOfLines={1}>
                    {cardKey(blocker)}
                  </Text>
                ) : null}
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{blocker.archivedAt ? "archived" : "live"}</Text>
              </Pressable>
            ))
          )}
          {dependentCards.length > 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              Blocks: <Text style={{ color: theme.colors.foreground }}>{dependentCards.map((dependent) => dependent.title).join(", ")}</Text>
            </Text>
          ) : null}
        </View>

        <View style={{ gap: 4 }}>
          <GroupLabel theme={theme} text="Runs" />
          {history.length === 0 && (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>No runs yet — Run starts the first agent.</Text>
          )}
          {history.slice(runsExpanded ? 0 : -1).reverse().map((run, index) => {
            const remote = board.host && run.serverId !== board.host.serverId;
            const key = run.serverId + "/" + run.agentId + "/" + index;
            if (remote) return (
              <View key={key} style={{ paddingVertical: 6, gap: 3 }}>
                <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>
                  {run.hostLabel} · {run.acceptedAt ? "Accepted" : "Previous run"}
                </Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                  {formatRelative(Date.parse(run.startedAt), now)} · Switch to {run.hostLabel} to inspect
                </Text>
              </View>
            );
            return (
              <RunRow
                key={key}
                theme={theme}
                run={run}
                agent={agents.get(run.agentId) ?? null}
                workspaceTitle={workspaceTitles.get(run.workspaceId) ?? null}
                now={now}
                latest={index === 0 && history.length > 1}
                onOpen={(agentId) => navigation?.openAgent({ agentId })}
              />
            );
          })}
          {history.length > 1 && (
            <Pressable accessibilityRole="button" onPress={() => setRunsExpanded(!runsExpanded)} hitSlop={4} style={{ paddingVertical: 6 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                {runsExpanded ? "Hide previous runs" : "Show " + (history.length - 1) + (history.length === 2 ? " previous run" : " previous runs")}
              </Text>
            </Pressable>
          )}
          {/* Agents started from chat or another plugin can join the card
              after the fact; the board only knows what it is told. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Link an existing agent to this card"
            onPress={() => setLinkOpen(true)}
            hitSlop={4}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, opacity: pressed ? 0.7 : 1 })}
          >
            <Icon name="Link" size={11} color={theme.colors.foregroundMuted} />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>Link an existing agent…</Text>
          </Pressable>
        </View>
      </ScrollView>

      {/* The border spans the window; the actions align with the 600pt
          content column. Run is the one filled accent — and when the card's
          card has live work, the footer admits it: Open agent takes the
          accent, Run demotes to a ghost "Run again". Reorder lives on the
          board, not here. */}
      <View style={{ borderTopWidth: 1, borderTopColor: theme.colors.border, padding: 12, gap: 6 }}>
        {liveBlockers.length > 0 ? (
          <Text style={{ width: "100%", maxWidth: 600, alignSelf: "center", color: theme.colors.foregroundMuted, fontSize: 11 }}>
            Blocked by {liveBlockers.map((blocker) => blocker.title).join(", ")}
          </Text>
        ) : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, width: "100%", maxWidth: 600, alignSelf: "center" }}>
          {liveAgentId ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open the running agent"
                onPress={() => navigation?.openAgent({ agentId: liveAgentId })}
                style={{ backgroundColor: theme.colors.accent, borderRadius: 8, paddingHorizontal: 14, justifyContent: "center", minHeight: 44, paddingVertical: 7 }}
              >
                <Text style={{ color: theme.colors.accentForeground, fontSize: 13, fontWeight: "600" }}>Open agent</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={readyForHandoff ? "Run this card with handoff" : "Run this card again"}
                accessibilityState={{ disabled: liveBlockers.length > 0 }}
                disabled={liveBlockers.length > 0}
                onPress={() => setSpawnOpen(true)}
                style={{
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  borderRadius: 8,
                  paddingHorizontal: 12,
                  justifyContent: "center", minHeight: 44, paddingVertical: 7,
                  opacity: liveBlockers.length > 0 ? 0.5 : 1,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{readyForHandoff ? "Run with handoff" : "Run again"}</Text>
              </Pressable>
            </>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={readyForHandoff ? "Run this card with handoff" : "Run this card"}
              accessibilityState={{ disabled: liveBlockers.length > 0 }}
              disabled={liveBlockers.length > 0}
              onPress={() => setSpawnOpen(true)}
              style={{
                backgroundColor: theme.colors.accent,
                borderRadius: 8,
                paddingHorizontal: 14,
                justifyContent: "center", minHeight: 44, paddingVertical: 7,
                opacity: liveBlockers.length > 0 ? 0.5 : 1,
              }}
            >
              <Text style={{ color: theme.colors.accentForeground, fontSize: 13, fontWeight: "600" }}>
                {readyForHandoff ? "Run with handoff" : "Run"}
              </Text>
            </Pressable>
          )}
          <View style={{ flex: 1 }} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={card.archivedAt ? "Restore card to the board" : "Archive card"}
            onPress={() => {
              // Archiving under a live agent gets the arm; Restore and quiet
              // archiving stay one tap.
              if (!card.archivedAt && liveAgentId && !archiveArmed) {
                armArchive();
                return;
              }
              disarmArchive();
              if (card.archivedAt) {
                save((current) =>
                  current.map((entry) => (entry.id === card.id ? { ...entry, archivedAt: null } : entry)),
                );
              } else {
                saveArchive(new Set([card.id]));
              }
            }}
            style={{
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: archiveArmed ? theme.colors.statusWarning : theme.colors.border,
              borderRadius: 8,
              paddingHorizontal: 10,
              justifyContent: "center", minHeight: 44, paddingVertical: 7,
            }}
          >
            <Text style={{ color: archiveArmed ? theme.colors.statusWarning : theme.colors.foreground, fontSize: 13, fontWeight: archiveArmed ? "600" : "400" }}>
              {card.archivedAt ? "Restore" : archiveArmed ? "Agent running — tap again" : "Archive"}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={deleteArmed ? "Confirm delete card" : "Delete card"}
            onPress={() => {
              if (!deleteArmed) {
                armDelete();
                return;
              }
              disarmDelete();
              // A completed delete is a success, not a missing card: leave
              // the detail screen for the board instead of stranding the
              // user on error-shaped copy.
              void board.updateCards((current) => current.filter((entry) => entry.id !== card.id)).then((reason) => {
                if (reason) {
                  toast.show(`Couldn't save — ${reason}`, { variant: "error" });
                  return;
                }
                onOpenBoard?.();
              });
            }}
            style={{
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: deleteArmed ? theme.colors.statusDanger : theme.colors.border,
              borderRadius: 8,
              paddingHorizontal: 10,
              justifyContent: "center", minHeight: 44, paddingVertical: 7,
            }}
          >
            <Text style={{ color: theme.colors.statusDanger, fontSize: 13, fontWeight: deleteArmed ? "600" : "400" }}>
              {/* Delete is a board gesture, not a lifecycle one — but the
                  armed copy must admit a live agent before it commits. */}
              {deleteArmed ? (liveAgentId ? "Agent is running — confirm delete" : "Confirm delete") : "Delete"}
            </Text>
          </Pressable>
        </View>
      </View>

      <SpawnSheet
        theme={theme}
        card={card}
        open={spawnOpen && liveBlockers.length === 0 && !card.archivedAt}
        handoff={handoff}
        onOpenChange={setSpawnOpen}
        onSpawned={(cardId, run) => {
          save((current) =>
            current.map((entry) => (entry.id === cardId ? { ...entry, runs: [...entry.runs, run] } : entry)),
          );
        }}
        onOpenAgent={(agentId) => navigation?.openAgent({ agentId })}
      />
      <LinkSheet
        theme={theme}
        card={card}
        cards={cards}
        agents={agents}
        open={linkOpen}
        onOpenChange={setLinkOpen}
        onLink={async (picked) => {
          const reason = await board.linkAgent(card.id, picked);
          if (!reason) toast.show("Agent linked", { variant: "success" });
          return reason;
        }}
      />
      <Modal
        title="Manage blockers"
        icon={<Icon name="Link" size={16} color={theme.colors.foreground} />}
        open={dependenciesOpen}
        onOpenChange={setDependenciesOpen}
      >
        <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
          <View style={{ flexShrink: 1, padding: 24, paddingTop: 16, gap: 12 }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                paddingHorizontal: 12,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
              }}
            >
              <Icon name="Search" size={14} color={theme.colors.foregroundMuted} />
              <TextInput
                value={dependencyQuery}
                onChangeText={setDependencyQuery}
                placeholder="Search live cards…"
                placeholderTextColor={theme.colors.foregroundMuted}
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                accessibilityLabel="Search live cards"
                style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, paddingVertical: 9, fontSize: 13 }}
              />
            </View>
            <ScrollView style={{ flexShrink: 1, maxHeight: 340 }} keyboardShouldPersistTaps="handled">
              {filteredDependencyChoices.length === 0 ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, padding: 10 }}>
                  {dependencyNeedle ? "No cards match." : "No live cards can block this one."}
                </Text>
              ) : null}
              {filteredDependencyChoices.map((candidate) => {
                const selected = dependencyDraft.includes(candidate.id);
                return (
                  <Pressable
                    key={candidate.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected }}
                    accessibilityLabel={candidate.title}
                    onPress={() =>
                      setDependencyDraft((current) =>
                        current.includes(candidate.id)
                          ? current.filter((id) => id !== candidate.id)
                          : [...current, candidate.id],
                      )
                    }
                    style={({ pressed }) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                      paddingHorizontal: 10,
                      paddingVertical: 8,
                      borderRadius: 8,
                      opacity: pressed ? 0.7 : 1,
                    })}
                  >
                    <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                      <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "500" }} numberOfLines={1}>
                        {candidate.title}
                      </Text>
                      {cardKey(candidate) ? (
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: monoFont }} numberOfLines={1}>
                          {cardKey(candidate)}
                        </Text>
                      ) : null}
                    </View>
                    {selected ? <Icon name="Check" size={14} color={theme.colors.accent} /> : null}
                  </Pressable>
                );
              })}
            </ScrollView>
            <View
              style={{
                flexDirection: "row",
                justifyContent: "flex-end",
                gap: 8,
                borderTopWidth: 1,
                borderColor: theme.colors.border,
                paddingTop: 12,
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel blocker changes"
                disabled={dependenciesSaving}
                onPress={() => setDependenciesOpen(false)}
                style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Save blockers"
                accessibilityState={{ disabled: dependenciesSaving, busy: dependenciesSaving }}
                disabled={dependenciesSaving}
                onPress={() => void saveDependencies()}
                style={{
                  backgroundColor: theme.colors.accent,
                  borderRadius: 8,
                  paddingHorizontal: 16,
                  paddingVertical: 8,
                  opacity: dependenciesSaving ? 0.5 : 1,
                }}
              >
                <Text style={{ color: theme.colors.accentForeground, fontSize: 13, fontWeight: "600" }}>
                  {dependenciesSaving ? "Saving…" : "Save"}
                </Text>
              </Pressable>
            </View>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}

/**
 * The chain a Linear card belongs to: every project issue in delegation
 * order with its state. Done issues strike through; the resume point names
 * whose move it is ("Yours" for creative/unrouted, "Resumable" for rote).
 */
function ChainSection({ theme, chain }: { theme: PluginTheme; chain: ChainInfo }) {
  const next = nextUp(chain);
  return (
    <View style={{ gap: 4 }}>
      <GroupLabel theme={theme} text={`Chain · ${chain.projectName}`} />
      {chain.issues.map((issue) => {
        const isNext = next?.key === issue.key;
        return (
          <LinkRow key={issue.key} href={issue.url} accessibilityLabel={`Open ${issue.key} in Linear`}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 }}>
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 4,
                  backgroundColor: issue.done
                    ? theme.colors.statusSuccess
                    : isNext
                      ? theme.colors.statusWarning
                      : theme.colors.border,
                }}
              />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: monoFont }}>{issue.key}</Text>
              <Text
                style={{
                  color: issue.done ? theme.colors.foregroundMuted : theme.colors.foreground,
                  fontSize: 12,
                  flexShrink: 1,
                  textDecorationLine: issue.done ? "line-through" : "none",
                }}
                numberOfLines={1}
              >
                {issue.title}
              </Text>
              <View style={{ flex: 1 }} />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, flexShrink: 1 }} numberOfLines={1}>
                {issue.done ? "Done" : isNext ? (issue.route === "rote" ? "Resumable" : "Yours") : issue.status}
              </Text>
            </View>
          </LinkRow>
        );
      })}
    </View>
  );
}

/** Two-tap arm with a 3s disarm: one shared hook for delete, archive, and
    archive-all, so a stray tap minutes later can never finish the job. */
function useArmed(): [boolean, () => void, () => void] {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(timer);
  }, [armed]);
  return [armed, () => setArmed(true), () => setArmed(false)];
}

/**
 * One run in the history: a human label ("Agent closed", not "gone"), a
 * relative timestamp, and the same pressed physics as sibling rows. The
 * accessibility label names this specific run so rows are distinguishable
 * in a screen reader.
 */
function RunRow({
  theme,
  run,
  agent,
  workspaceTitle,
  now,
  latest,
  onOpen,
}: {
  theme: PluginTheme;
  run: BoardCard["runs"][number];
  agent: AgentEntry | null;
  workspaceTitle: string | null;
  now: number;
  latest?: boolean;
  onOpen(agentId: string): void;
}) {
  const started = Date.parse(run.startedAt);
  const when = formatRelative(started, now);
  const label = run.acceptedAt ? "Accepted" : agent ? agentLabel(agent) : "archived";
  const color = agent ? agentColor(theme, agent) : theme.colors.foregroundMuted;
  const live = agent?.status === "running" || agent?.status === "initializing";
  // The name is what tells runs apart. An archived agent leaves the
  // directory and takes its name with it, so the row says that instead.
  const name = agent ? (agent.title ?? "Untitled agent") : "Archived agent";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open agent ${name}${workspaceTitle ? ` in ${workspaceTitle}` : ""}, ${label}, ${when}`}
      onPress={() => onOpen(run.agentId)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingVertical: 5,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text
          style={{ color: agent ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: 13, fontWeight: latest ? "600" : "500" }}
          numberOfLines={1}
        >
          {run.hostLabel && run.hostLabel + " · "}{name}
        </Text>
        {/* Agents are often titled by their first prompt; the workspace is
            usually the human-named thing. Skipped when it adds nothing. */}
        {workspaceTitle && workspaceTitle !== name ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Icon name="Folder" size={11} color={theme.colors.foregroundMuted} />
            <Text style={{ flex: 1, minWidth: 0, color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
              {workspaceTitle}
            </Text>
          </View>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {agent || run.acceptedAt ? <Text style={{ color, fontSize: 11, fontWeight: "600" }}>{label}</Text> : null}
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{when}</Text>
          {/* The latest row earns its tag: live gets the elapsed accent, closed
              gets a muted marker. A bare word on an identical row was a lie. */}
          {latest && live ? <Chip theme={theme} text={formatElapsed(started, now)} color={theme.colors.accent} /> : null}
          {latest && !live ? <Chip theme={theme} text="latest" color={theme.colors.foregroundMuted} /> : null}
        </View>
      </View>
      <Icon name="ChevronRight" size={12} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}