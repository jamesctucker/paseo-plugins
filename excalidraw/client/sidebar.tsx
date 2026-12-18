import type { RpcOutput } from "@getpaseo/plugin";
import {
  useRpc,
  useSubscription,
  useWorkspaceLayout,
  type PluginScreenProps,
  type PluginSidebarItemProps,
} from "@getpaseo/plugin/client";
import { ScrollView, SidebarRow } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { catalog, updates } from "../shared/contracts";
import { LibraryRows } from "./library";
import { Action, Notice } from "./ui";

export function DiagramsItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Shapes"
      active={currentScreen?.screenId === "library" || currentScreen?.screenId === "review"}
      onPress={() => openScreen({ screenId: "library" })}
    />
  );
}

type Entry = RpcOutput<typeof catalog>[number];

function visibleEntries(entries: Entry[], choosing: boolean, filter: string) {
  const term = filter.trim().toLowerCase();
  const matches = (value: string) => value.toLowerCase().includes(term);
  return entries
    .flatMap((entry) => {
      const match = matches(entry.name) || matches(entry.title ?? "");
      if (choosing) return match ? [entry] : [];
      const boards = match ? entry.boards : entry.boards.filter((b) => matches(b.path));
      const proposals = match
        ? entry.proposals
        : entry.proposals.filter((p) => matches(p.path) || matches(p.summary));
      if (!boards.length && !proposals.length && !(entry.unavailable && match)) return [];
      return [{ ...entry, boards, proposals }];
    })
    .sort((a, b) => Number(!!b.proposals.length) - Number(!!a.proposals.length));
}

function WorkspaceGroup({
  entry,
  screen,
  choosing,
}: {
  entry: Entry;
  screen: PluginScreenProps;
  choosing: boolean;
}) {
  const { workspaceId, name, title } = entry;
  const { theme, navigation, openScreen } = screen;
  const panels = useWorkspaceLayout(workspaceId);
  const [error, setError] = useState("");
  const c = theme.colors;

  function open(path?: string) {
    try {
      if (!navigation) throw Error("Workspace navigation unavailable");
      panels.open(
        path
          ? { panelId: "paseo/file", params: { path } }
          : { panelId: "diagrams", params: { mode: "create" } },
      );
      navigation.openWorkspace({ workspaceId });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open workspace");
    }
  }

  const label = (
    <View style={{ gap: 3 }}>
      <Text style={{ color: c.foreground, fontSize: theme.fontSize?.base ?? 14, fontWeight: "600" }}>
        {title || name}
      </Text>
      {!!title && title !== name && (
        <Text style={{ color: c.foregroundMuted, fontSize: theme.fontSize?.sm ?? 12 }}>{name}</Text>
      )}
    </View>
  );
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      {choosing ? (
        <Pressable
          accessibilityRole="button"
          disabled={entry.unavailable}
          onPress={() => open()}
          style={{ backgroundColor: c.surface1, borderRadius: 8, padding: 14 }}
        >
          {label}
        </Pressable>
      ) : (
        label
      )}
      {(error || entry.unavailable) && (
        <Notice theme={theme} text={error || "Diagram directory unavailable."} />
      )}
      {!choosing && (
        <LibraryRows grouped theme={theme} data={entry} openScreen={openScreen} open={open} />
      )}
    </View>
  );
}

export function DiagramsScreen(screen: PluginScreenProps) {
  const { theme, layout, host } = screen;
  const [choosing, setChoosing] = useState(false);
  const [filter, setFilter] = useState("");
  const list = useRpc(catalog);
  const query = useQuery({ queryKey: ["diagram-catalog", host.id], queryFn: () => list({}) });
  const sub = useSubscription(updates, {}, () => void query.refetch());
  const c = theme.colors;
  const entries = query.data ?? [];
  const visible = visibleEntries(entries, choosing, filter);
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 12 : 24, gap: 10 }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <Text
          style={{
            flexGrow: 1,
            color: c.foreground,
            fontSize: theme.fontSize?.lg ?? 17,
            fontWeight: "600",
          }}
        >
          {choosing ? "Choose a workspace" : "Diagrams"}
        </Text>
        <Action theme={theme} label="Refresh" onPress={() => void query.refetch()} />
        {layout.platform === "web" && (
          <Action
            theme={theme}
            primary={!choosing}
            label={choosing ? "Cancel" : "New diagram"}
            onPress={() => {
              setChoosing(!choosing);
              setFilter("");
            }}
          />
        )}
      </View>
      <TextInput
        value={filter}
        onChangeText={setFilter}
        placeholder={choosing ? "Find a workspace" : "Find a diagram, workspace or proposal"}
        placeholderTextColor={c.foregroundMuted}
        style={{
          backgroundColor: c.surface2,
          color: c.foreground,
          fontSize: theme.fontSize?.base ?? 14,
          borderRadius: 7,
          padding: 10,
        }}
      />
      {layout.platform !== "web" && (
        <Notice theme={theme} text="Use desktop or web to create, edit or review diagrams." />
      )}
      {query.isPending && <Notice theme={theme} text="Loading diagrams…" />}
      {query.error && <Notice theme={theme} text={query.error.message} />}
      {sub.status === "error" && <Notice theme={theme} text={sub.error.message} />}
      {query.data && !entries.length && <Notice theme={theme} text="Open a workspace to get started." />}
      {!!entries.length && !visible.length && (
        <Notice
          theme={theme}
          text={
            filter.trim()
              ? "No matches. Try another search."
              : "No diagrams yet. Create a diagram in an open workspace."
          }
        />
      )}
      {visible.map((entry) => (
        <WorkspaceGroup key={entry.workspaceId} entry={entry} choosing={choosing} screen={screen} />
      ))}
    </ScrollView>
  );
}
