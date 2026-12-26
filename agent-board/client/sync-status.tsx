import { ScrollView, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { BoardDoc } from "./board-doc";
import { noteKey } from "../shared/notes";

export function SyncStatus({ board, theme }: { board: BoardDoc; theme: PluginTheme }) {
  if (!board.host && !board.offline) return null;
  const label = board.loading ? "Connecting to board…" : board.offline
    ? "Board offline · Read only · Reconnecting…"
    : "Shared board · Run on " + board.host?.hostLabel;
  return (
    <Text accessibilityLiveRegion="polite" style={{
      color: board.offline ? theme.colors.statusWarning : theme.colors.foregroundMuted,
      fontSize: 12, paddingHorizontal: 14, paddingVertical: 6,
    }}>{label}</Text>
  );
}

export function OfflineBoard({ board, theme, cardId }: { board: BoardDoc; theme: PluginTheme; cardId?: string }) {
  const cards = board.history?.filter(card => !cardId || card.id === cardId);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <SyncStatus board={board} theme={theme} />
      {!cards && !board.loading && <Text style={{ color: theme.colors.foregroundMuted, padding: 14 }}>No cached board available.</Text>}
      {cards?.map(card => {
        const note = board.values.cardNotes[noteKey(card)];
        return (
          <View key={card.id} style={{ gap: 4, padding: 14 }}>
            <Text style={{ color: theme.colors.foregroundMuted }}>{card.archivedAt ? "Archived" : card.day ?? "Backlog"}</Text>
            <Text selectable style={{ color: theme.colors.foreground, fontWeight: "600" }}>{card.title}</Text>
            {!!card.body && <Text selectable style={{ color: theme.colors.foreground }}>{card.body}</Text>}
            {note && <Text selectable style={{ color: theme.colors.foregroundMuted }}>{note.text}</Text>}
            {card.runs.map(run => (
              <Text key={run.serverId + "/" + run.agentId} style={{ color: theme.colors.foregroundMuted }}>
                {run.hostLabel} · {run.acceptedAt ? "Accepted" : "Previous run"} · {run.startedAt.slice(0, 10)}
              </Text>
            ))}
          </View>
        );
      })}
    </ScrollView>
  );
}
