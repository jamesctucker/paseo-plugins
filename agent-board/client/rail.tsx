import { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { BoardCard } from "../shared/settings";
import { useElapsed } from "./clock";
import { linkedRuns, visibleLane } from "../shared/lanes";
import { gateUrl, type Gate } from "../shared/gates";
import { LinkRow, PulseDot, attentionColor, monoFont } from "./ui";
import type { AgentEntry, PermissionRequestLite } from "./agent-directory";

/** Board-linked agents only. Permission waits and manual gates share Needs you. */
export interface RailProps {
  theme: PluginTheme;
  initialLane: "running" | "needsYou";
  rows: ReturnType<typeof partitionRailRows>;
  offline: boolean;
  staleSources: string[];
  canStop: boolean;
  stoppingIds: ReadonlySet<string>;
  gates: Gate[];
  onOpenAgent(agentId: string): void;
  onOpenCard(cardId: string): void;
  onOpenReview(): void;
  onStop(agentId: string): void;
  onDismiss(agentId: string, stamp: string): void;
  /** Resolves false when the removal did not save, so the row can uncheck. */
  onCompleteManualGate(id: string): Promise<boolean>;
  onClearDoneNag(key: string): void;
}

interface RailRowData {
  agent: AgentEntry;
  card: BoardCard;
  startedAt: number | null;
  runNumber: number;
}

/** One partition feeds both the Agents panel and its collapsed-rail badge. */
export function partitionRailRows(cards: BoardCard[], agents: Map<string, AgentEntry>, dismissed: Record<string, string>) {
  const running: RailRowData[] = [];
  const needsYou: RailRowData[] = [];
  const review: RailRowData[] = [];
  for (const { card, index, agentId } of linkedRuns(cards)) {
    const agent = agents.get(agentId);
    if (!agent) continue;
    const lane = visibleLane(agent, dismissed, Boolean(card.runs[index].acceptedAt));
    if (!lane) continue;
    const row = { agent, card, startedAt: Date.parse(card.runs[index].startedAt), runNumber: index + 1 };
    if (lane === "running") running.push(row);
    else if (lane === "needsYou") needsYou.push(row);
    else review.push(row);
  }
  return { running, needsYou, review };
}

/** Long enough to see the fill land, short enough to never feel like a wait. */
const CHECK_HOLD_MS = 320;
const iconTarget = { width: 44, height: 44, alignItems: "center", justifyContent: "center" } as const;

function railLabel(reason: string | null): string {
  if (reason === "permission") return "Needs you";
  if (reason === "error") return "Errored";
  return "Finished";
}

export function Rail({
  theme,
  initialLane,
  rows: { running, needsYou, review },
  offline,
  staleSources,
  canStop,
  stoppingIds,
  gates,
  onOpenAgent,
  onOpenCard,
  onOpenReview,
  onStop,
  onDismiss,
  onCompleteManualGate,
  onClearDoneNag,
}: RailProps) {
  const [runningOpen, setRunningOpen] = useState(initialLane === "running");
  const [needsOpen, setNeedsOpen] = useState(initialLane === "needsYou");
  const [reviewOpen, setReviewOpen] = useState(false);

  return (
    <View style={{ paddingHorizontal: 12, paddingVertical: 10, gap: 4 }}>
      <SectionHeader theme={theme} text="Running" count={running.length} open={runningOpen} onToggle={() => setRunningOpen(!runningOpen)} />
      {runningOpen ? (
        <>
          {running.length === 0 && !offline ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, paddingLeft: 2, paddingTop: 4 }}>
              Nothing running.
            </Text>
          ) : (
            running.map(({ agent, card, startedAt, runNumber }) => (
              <RailRow
                key={agent.id}
                theme={theme}
                card={card}
                runNumber={runNumber}
                color={theme.colors.accent}
                pulse={true}
                elapsed={startedAt ? <Elapsed startedAt={startedAt} /> : null}
                onPress={() => onOpenAgent(agent.id)}
                onOpenCard={() => onOpenCard(card.id)}
                trailing={
                  canStop ? (
                    <StopControl
                      theme={theme}
                      pending={stoppingIds.has(agent.id)}
                      onStop={() => onStop(agent.id)}
                    />
                  ) : null
                }
              />
            ))
          )}
          {offline ? (
            <Text style={{ color: theme.colors.statusWarning, fontSize: 11, paddingLeft: 2 }}>
              Host offline, times may be stale.
            </Text>
          ) : null}
        </>
      ) : null}
      <View style={{ height: 14 }} />
      <SectionHeader
        theme={theme}
        text="Needs you"
        count={needsYou.length + gates.length}
        open={needsOpen}
        onToggle={() => setNeedsOpen(!needsOpen)}
      />
      {staleSources.length > 0 ? (
        <Text style={{ color: theme.colors.statusWarning, fontSize: 12 }}>
          {staleSources.join(", ")} review data may be out of date.
        </Text>
      ) : null}
      {needsOpen ? (
        <>
          {gates.length > 0 ? (
            <View style={{ gap: 2, paddingTop: 2, paddingBottom: 6 }}>
              {gates.map((gate) => (
                <GateRow
                  key={gate.id}
                  theme={theme}
                  gate={gate}
                  onCompleteManualGate={onCompleteManualGate}
                  onClearDoneNag={onClearDoneNag}
                />
              ))}
            </View>
          ) : null}
          {needsYou.map(({ agent, card, runNumber }) => (
            <View key={agent.id}>
              <RailRow
                theme={theme}
                card={card}
                runNumber={runNumber}
                color={attentionColor(theme, agent.attentionReason)}
                label="Needs you"
                onPress={() => onOpenAgent(agent.id)}
                onOpenCard={() => onOpenCard(card.id)}
              />
              {agent.pendingPermissions.length > 0 ? (
                <PermissionBlock
                  theme={theme}
                  request={agent.pendingPermissions[0]}
                  more={agent.pendingPermissions.length - 1}
                  onGoAnswer={() => onOpenAgent(agent.id)}
                />
              ) : null}
            </View>
          ))}
          {!needsYou.length && !gates.length && !offline ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Nothing needs you.</Text>
          ) : null}
        </>
      ) : null}
      <SectionHeader theme={theme} text="Ready for review" count={review.length}
        open={reviewOpen} onToggle={() => setReviewOpen(!reviewOpen)} />
      {reviewOpen ? (
        <>
          {review.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open review for ${review.length} finished runs`}
              onPress={onOpenReview}
              style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, paddingHorizontal: 4 }}
            >
              <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "600" }}>Review {review.length}</Text>
              <Icon name="ChevronRight" size={12} color={theme.colors.accent} />
            </Pressable>
          ) : null}
          {review.length === 0 && !offline ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, paddingLeft: 2, paddingTop: 4 }}>
              Nothing to review.
            </Text>
          ) : (
            review.map(({ agent, card, runNumber }) => (
              <View key={agent.id}>
                <RailRow
                  theme={theme}
                  card={card}
                  runNumber={runNumber}
                  color={attentionColor(theme, agent.attentionReason)}
                  label={railLabel(agent.attentionReason)}
                  onPress={() => onOpenAgent(agent.id)}
                  onOpenCard={() => onOpenCard(card.id)}
                  trailing={
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Dismiss from board"
                      onPress={() => onDismiss(agent.id, agent.updatedAt)}
                      style={iconTarget}
                    >
                      <Icon name="X" size={12} color={theme.colors.foregroundMuted} />
                    </Pressable>
                  }
                />
              </View>
            ))
          )}
        </>
      ) : null}
    </View>
  );
}

/** A rail section's title: tap to fold the rows away, count kept when folded. */
function SectionHeader({
  theme,
  text,
  count,
  open,
  onToggle,
}: {
  theme: PluginTheme;
  text: string;
  count: number;
  open: boolean;
  onToggle(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={open ? `Collapse ${text}` : `Expand ${text}`}
      onPress={onToggle}
      hitSlop={6}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 }}
    >
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.4 }}>{text}</Text>
      {count > 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{count}</Text>
      ) : null}
      <View style={{ transform: [{ rotate: open ? "0deg" : "180deg" }] }}>
        <Icon name="ChevronDown" size={12} color={theme.colors.foregroundMuted} />
      </View>
    </Pressable>
  );
}

function Elapsed({ startedAt }: { startedAt: number }) {
  return <>{useElapsed(startedAt)}</>;
}

function RailRow({
  runNumber,
  theme,
  card,
  color,
  label,
  pulse,
  elapsed,
  trailing,
  onPress,
  onOpenCard,
}: {
  theme: PluginTheme;
  card: BoardCard;
  runNumber: number;
  color: string;
  label?: string;
  pulse?: boolean;
  elapsed?: React.ReactNode;
  trailing?: React.ReactNode;
  onPress(): void;
  onOpenCard(): void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={card.runs.length > 1 ? `${card.title}, run ${runNumber}` : card.title} onPress={onPress} style={{ minHeight: 44, justifyContent: "center" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6, paddingHorizontal: 4 }}>
        {pulse ? (
          <PulseDot color={color} />
        ) : (
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />
        )}
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "500" }} numberOfLines={1}>
            {card.title}
          </Text>
          {card.jiraKey || card.runs.length > 1 ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {card.jiraKey ? (
                <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: monoFont }}>
                  {card.jiraKey}
                </Text>
              ) : null}
              {card.runs.length > 1 ? (
                <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>Run {runNumber}</Text>
              ) : null}
            </View>
          ) : null}
        </View>
        {label ? <Text numberOfLines={1} style={{ color, fontSize: 11 }}>{label}</Text> : null}
        {elapsed ? <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{elapsed}</Text> : null}
        {trailing}
        <Pressable accessibilityRole="button" accessibilityLabel="Open card" onPress={onOpenCard} style={iconTarget}>
          <Icon name="ChevronRight" size={12} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
    </Pressable>
  );
}

/** Two-tap stop: the first tap arms, the second within three seconds stops. */
function StopControl({ theme, pending, onStop }: { theme: PluginTheme; pending: boolean; onStop(): void }) {
  const [armed, setArmed] = useState(false);
  if (pending) {
    return <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />;
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={armed ? "Confirm stop agent" : "Stop agent"}
      onPress={() => {
        if (armed) {
          setArmed(false);
          onStop();
          return;
        }
        setArmed(true);
        setTimeout(() => setArmed(false), 3000);
      }}
      style={iconTarget}
    >
      <Icon name="Square" size={11} color={armed ? theme.colors.statusDanger : theme.colors.foregroundMuted} />
    </Pressable>
  );
}

/** Copy per gate kind; the row's right-aligned label says what the user owes. */
function gateLabel(gate: Gate): string {
  switch (gate.kind) {
    case "chain-yours":
      return gate.route === "unrouted" ? "Yours · unrouted" : "Yours";
    case "chain-resumable":
      return "Resumable";
    case "done-nag":
      return gate.status;
    case "review-requested":
      return "Review requested";
    case "changes-requested":
      return "Changes requested";
    case "manual":
      return "";
  }
}

function gateTitle(gate: Gate): string {
  switch (gate.kind) {
    case "chain-yours":
    case "chain-resumable":
      return `${gate.issueKey} · ${gate.issueTitle}`;
    case "done-nag":
      return `${gate.key} · ${gate.title}`;
    case "review-requested":
    case "changes-requested":
      return `${gate.repo}#${gate.number} · ${gate.title}`;
    case "manual":
      return gate.text;
  }
}

function gateColor(theme: PluginTheme, gate: Gate): string {
  if (gate.kind === "chain-yours" || gate.kind === "changes-requested") return theme.colors.statusWarning;
  return theme.colors.foregroundMuted;
}

/**
 * One gate row. Tappable gates open the tracker/PR link; Done-nags clear via
 * the X (the rare permanent opt-out); manual gates check off — the only gate
 * kind with a checkbox, since everything else self-clears on tracker state.
 */
function GateRow({
  theme,
  gate,
  onCompleteManualGate,
  onClearDoneNag,
}: {
  theme: PluginTheme;
  gate: Gate;
  /** Resolves false when the removal did not save, so the row can uncheck. */
  onCompleteManualGate(id: string): Promise<boolean>;
  onClearDoneNag(key: string): void;
}) {
  const [checked, setChecked] = useState(false);
  const url = gateUrl(gate);
  const label = gateLabel(gate);
  const body = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 5, paddingHorizontal: 4 }}>
      {gate.kind === "manual" ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked }}
          accessibilityLabel={`Check off ${gate.text}`}
          disabled={checked}
          onPress={() => {
            // The box fills before the row leaves, so the check-off reads as
            // done rather than as the reminder vanishing.
            setChecked(true);
            setTimeout(() => {
              void onCompleteManualGate(gate.id.replace(/^manual:/, "")).then((ok) => {
                if (!ok) setChecked(false);
              });
            }, CHECK_HOLD_MS);
          }}
          style={iconTarget}
        >
          <View
            style={{
              width: 12,
              height: 12,
              borderRadius: 3,
              borderWidth: 1,
              borderColor: checked ? theme.colors.statusSuccess : theme.colors.foregroundMuted,
              backgroundColor: checked ? theme.colors.statusSuccess : "transparent",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {checked ? <Icon name="Check" size={9} color={theme.colors.surface0} /> : null}
          </View>
        </Pressable>
      ) : (
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: gateColor(theme, gate) }} />
      )}
      <Text
        style={{
          color: checked ? theme.colors.foregroundMuted : theme.colors.foreground,
          fontSize: 12,
          flexShrink: 1,
          textDecorationLine: checked ? "line-through" : "none",
        }}
        numberOfLines={gate.kind === "manual" ? 2 : 1}
      >
        {gateTitle(gate)}
      </Text>
      <View style={{ flex: 1 }} />
      {label ? (
        <Text style={{ color: gateColor(theme, gate), fontSize: 11, flexShrink: 1 }} numberOfLines={1}>
          {label}
        </Text>
      ) : null}
      {gate.kind === "done-nag" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Stop reminding about ${gate.key}`}
          onPress={() => onClearDoneNag(gate.key)}
          hitSlop={6}
        >
          <Icon name="X" size={12} color={theme.colors.foregroundMuted} />
        </Pressable>
      ) : null}
    </View>
  );
  if (!url) return body;
  return (
    <LinkRow href={url} accessibilityLabel={gateTitle(gate)}>
      {body}
    </LinkRow>
  );
}

// A short provider title cannot convey the full operation or permission scope.
function PermissionBlock({
  theme,
  request,
  more,
  onGoAnswer,
}: {
  theme: PluginTheme;
  request: PermissionRequestLite;
  more: number;
  onGoAnswer(): void;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onGoAnswer} style={{ minHeight: 44, paddingLeft: 19, paddingBottom: 8, gap: 4 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={2}>
        {(request.title ?? request.name ?? "Permission requested") + (more > 0 ? ` · +${more} more` : "")}
      </Text>
      <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "600" }}>Review in agent</Text>
    </Pressable>
  );
}
