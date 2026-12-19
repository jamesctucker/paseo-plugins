import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { AgentChat, Icon } from "@getpaseo/plugin/client/ui";
import { requestPreview, requestKey, requestRoute, requestSummary, runLabel, type RequestRow } from "./requests";

export interface RequestAction {
  label: string;
  onPress?: () => void;
}

type Source = "board" | "Backlog" | "Needs you" | "request list";
type Selection = { cardId: string; hostId: string; source: Source; key?: string; previous?: Selection };

export function useRequests(
  rows: RequestRow[], hostId: string, offline: boolean, navigation: PluginScreenProps["navigation"],
) {
  const [selection, select] = useState<Selection | null>(null);
  const route = (row: RequestRow) => requestRoute(hostId, row, typeof AgentChat === "function", offline);
  const choices = selection && hostId === selection.hostId && !offline
    ? rows.filter(row => row.card.id === selection.cardId)
    : [];
  const selected = selection?.key
    ? choices.find(row => requestKey(hostId, row) === selection.key && route(row) === "chat")
    : undefined;
  const visible = selection?.key ? Boolean(selected) : choices.length > 0;
  useEffect(() => {
    if (!visible) select(null);
  }, [visible]);

  function openAgent(row: RequestRow) {
    navigation?.openAgent({ agentId: row.agent.id, serverId: hostId });
  }

  function action(row: RequestRow, source: Source = "Needs you"): RequestAction {
    const destination = route(row);
    if (destination === "chat") {
      return {
        label: "View question",
        onPress: () => select({
          cardId: row.card.id, hostId, source, key: requestKey(hostId, row),
          previous: source === "request list" ? selection ?? undefined : undefined,
        }),
      };
    }
    if (destination && navigation) return { label: "Review in agent", onPress: () => openAgent(row) };
    return { label: offline ? "Host offline" : "Agent unavailable" };
  }

  function chip(cardId: string, source: "board" | "Backlog") {
    const pending = rows.filter(row => row.card.id === cardId);
    if (!pending.length) return null;
    const summary = requestSummary(pending.map(row => row.agent.pendingPermissions));
    const single = pending.length === 1;
    const target = single ? action(pending[0], source) : { label: "Choose request", onPress: () => select({ cardId, hostId, source }) };
    const worker = single && pending[0].agent.id !== pending[0].card.runs[pending[0].runNumber - 1].agentId;
    return {
      text: worker ? `Worker · ${summary}` : summary,
      label: [single ? runLabel(pending[0]) : null, summary, target.label].filter(Boolean).join(", "),
      onPress: offline ? undefined : target.onPress,
    };
  }

  return {
    chip, action, visible, selected, choices,
    backLabel: `Back to ${selection?.source}`,
    back: () => select(selection?.previous ?? null),
    close: () => select(null),
    openAgent: selected && navigation ? () => openAgent(selected) : undefined,
  };
}

export function RequestItem({ row, theme, action, onOpenCard }: {
  row: RequestRow;
  theme: PluginTheme;
  action: RequestAction;
  onOpenCard?(): void;
}) {
  const { agent, card } = row;
  const summary = requestSummary([agent.pendingPermissions]);
  const preview = action.onPress ? requestPreview(agent.pendingPermissions) : [];
  const label = [card.title, runLabel(row), summary, ...preview, action.label].filter(Boolean).join(", ");
  return (
    <View style={{ flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderColor: theme.colors.border }}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={!action.onPress}
        accessibilityState={{ disabled: !action.onPress }} onPress={action.onPress}
        style={({ pressed }) => ({ flex: 1, gap: 4, paddingVertical: 10, paddingHorizontal: 4, backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface0 })}>
        <Text numberOfLines={2} style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>{card.title}</Text>
        <Text numberOfLines={2} style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{runLabel(row)}</Text>
        <Text style={{ color: theme.colors.statusWarning, fontSize: 12, fontWeight: "600" }}>{summary}</Text>
        {preview.map(line => (
          <Text key={line} style={{ color: theme.colors.foreground, fontSize: 13 }} numberOfLines={3}>{line}</Text>
        ))}
        <Text style={{ color: action.onPress ? theme.colors.accent : theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>{action.label}</Text>
      </Pressable>
      {onOpenCard ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Open card ${card.title}`} onPress={onOpenCard}
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ fontSize: 12, color: theme.colors.accent }}>Card</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function QuestionPane({ theme, hostId, requests, width }: {
  theme: PluginTheme;
  hostId: string;
  requests: ReturnType<typeof useRequests>;
  width?: number;
}) {
  const { selected, back, choices, action, openAgent } = requests;
  return (
    <View style={{ ...(width ? { width, borderLeftWidth: 1 } : { flex: 1 }), borderColor: theme.colors.border, backgroundColor: theme.colors.surface0 }}>
      <View style={{ paddingHorizontal: 12, paddingBottom: 10, gap: 4, borderBottomWidth: 1, borderColor: theme.colors.border }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Pressable accessibilityRole="button" accessibilityLabel={requests.backLabel} onPress={back}
            style={{ flexDirection: "row", alignItems: "center", minHeight: 44, gap: 4 }}>
            <Icon name="ChevronLeft" size={14} color={theme.colors.accent} />
            <Text style={{ color: theme.colors.accent, fontSize: 13 }}>{requests.backLabel}</Text>
          </Pressable>
          {openAgent ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`Open agent for ${selected?.card.title}`} onPress={openAgent} style={{ minHeight: 44, justifyContent: "center" }}>
              <Text style={{ color: theme.colors.accent, fontSize: 13 }}>Open agent</Text>
            </Pressable>
          ) : null}
        </View>
        <Text accessibilityRole="header" numberOfLines={2} style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>
          {selected ? selected.card.title : "Choose request"}
        </Text>
        {selected ? <Text numberOfLines={2} style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{runLabel(selected)}</Text> : null}
      </View>
      {selected ? (
        <AgentChat key={selected.agent.id} hostId={hostId} agentId={selected.agent.id} composer={false} />
      ) : (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 12 }}>
          {choices.map(row => <RequestItem key={row.agent.id} theme={theme} row={row} action={action(row, "request list")} />)}
        </ScrollView>
      )}
    </View>
  );
}
