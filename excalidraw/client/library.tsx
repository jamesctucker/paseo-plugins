import {
  useRpc,
  useSubscription,
  useWorkspaceLayout,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, useEffect } from "react";
import { Text, TextInput, View, Pressable } from "react-native";
import { library, newBoard, updates } from "../shared/contracts";
import { prefix } from "../shared/diagram";
import { Action, Notice } from "./ui";

export function Library({
  theme,
  workspaceId,
  openScreen,
  layout,
  params,
  revision,
}: PluginWorkspacePanelProps<{ mode?: string }>) {
  const panels = useWorkspaceLayout(workspaceId);
  const list = useRpc(library);
  const create = useRpc(newBoard);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  useEffect(() => setCreating(params.mode === "create"), [params.mode, revision]);
  const query = useQuery({ queryKey: ["diagrams", workspaceId], queryFn: () => list({ workspaceId }) });
  const subscription = useSubscription(updates, { workspaceId }, () => void query.refetch());
  function open(path: string) {
    panels.open({ panelId: "paseo/file", params: { path } });
  }
  const add = useMutation({
    mutationFn: () => create({ workspaceId, name }),
    onSuccess: (board) => {
      setName("");
      setCreating(false);
      void query.refetch();
      open(board.absolute);
    },
  });
  const c = theme.colors;
  const title = { fontSize: theme.fontSize?.lg ?? 17, fontWeight: "600" as const, color: c.foreground };
  const body = { fontSize: theme.fontSize?.base ?? 14, color: c.foreground };
  const row = { padding: 14, gap: 4, backgroundColor: c.surface1, borderRadius: 8 };
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 12 : 24, gap: 10 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <Text style={{ ...title, flexGrow: 1 }}>Diagrams</Text>
        <Action theme={theme} label="Refresh" onPress={() => void query.refetch()} />
        {!creating && layout.platform === "web" && (
          <Action theme={theme} label="New diagram" primary onPress={() => setCreating(true)} />
        )}
      </View>
      {layout.platform !== "web" && (
        <Notice theme={theme} text="Use desktop or web to create, edit or review diagrams." />
      )}
      {creating && layout.platform === "web" && (
        <View style={row}>
          <Text style={{ ...body, color: c.foregroundMuted }}>Save in {prefix}</Text>
          <TextInput
            autoFocus
            value={name}
            onChangeText={setName}
            placeholder="Diagram name"
            placeholderTextColor={c.foregroundMuted}
            style={{ ...body, padding: 10, borderRadius: 6, backgroundColor: c.surface2 }}
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Action
              theme={theme}
              label={add.isPending ? "Creating…" : "Create"}
              primary
              disabled={!name.trim() || add.isPending}
              onPress={() => add.mutate()}
            />
            <Action theme={theme} label="Cancel" onPress={() => setCreating(false)} />
          </View>
          {add.error && <Notice theme={theme} text={add.error.message} />}
        </View>
      )}
      {query.error && <Notice theme={theme} text={query.error.message} />}
      {subscription.status === "error" && <Notice theme={theme} text={subscription.error.message} />}
      {query.isPending && <Notice theme={theme} text="Loading diagrams…" />}
      {!!query.data?.proposals.length && <Text style={title}>Review</Text>}
      {query.data?.proposals.map((p) => (
        <Pressable
          key={p.id}
          style={row}
          onPress={() => openScreen({ screenId: "review", params: { workspaceId, id: p.id } })}
        >
          <Text style={{ ...body, color: c.foregroundMuted }}>
            {p.status === "pending" ? "Pending" : "Applied"} · {p.path.slice(prefix.length)}
          </Text>
          <Text style={body}>{p.summary}</Text>
        </Pressable>
      ))}
      <Text style={title}>{prefix}</Text>
      {query.data?.boards.length === 0 && (
        <Notice theme={theme} text="Create a blank diagram to start drawing or attach it to an agent." />
      )}
      {query.data?.boards.map((b) => (
        <Pressable key={b.path} style={row} onPress={() => open(b.absolute)}>
          <Text style={body}>{b.path.slice(prefix.length)}</Text>
        </Pressable>
      ))}
      <Notice
        theme={theme}
        text="Attach an Excalidraw diagram in the composer to request changes. Proposals and undo history expire when the plugin reloads or the daemon restarts."
      />
    </ScrollView>
  );
}
