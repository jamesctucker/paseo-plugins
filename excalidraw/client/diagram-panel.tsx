import { type PluginFilePanelProps, useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useState, useRef, useEffect } from "react";
import { View } from "react-native";
import { library } from "../shared/contracts";
import { Action, Canvas, Notice } from "./ui";
import { editing, type State } from "./session";

export function DiagramPanel(props: PluginFilePanelProps) {
  if (props.layout.platform !== "web")
    return <Notice theme={props.theme} text="Open this diagram on Paseo desktop or web to edit." />;
  return <CheckedPanel {...props} key={props.file.path} />;
}
function CheckedPanel(props: PluginFilePanelProps) {
  const { file, workspaceId, theme } = props;
  const list = useRpc(library);
  const result = useQuery({
    queryKey: ["board-access", workspaceId, file.path],
    queryFn: async () => (await list({ workspaceId })).boards.some((b) => b.absolute === file.path),
    refetchOnWindowFocus: false,
  });
  if (!result.data)
    return (
      <Notice
        theme={theme}
        text={
          result.error?.message ??
          (result.isPending
            ? "Checking diagram…"
            : "Open a board from this workspace’s docs/diagrams folder.")
        }
      />
    );
  return <Editor {...props} />;
}
function Editor({ file, tab, theme }: PluginFilePanelProps) {
  const [state, show] = useState<State>({ status: "loading", revision: 0 });
  const activeTab = useRef(tab);
  activeTab.current = tab;
  const session = useRef<ReturnType<typeof editing> | null>(null);
  useEffect(() => {
    const current = editing({ file, tab: activeTab.current }, show);
    session.current = current;
    return current.close;
  }, [file]);
  const { status, text } = state;
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      {status === "loading" && <Notice theme={theme} text="Opening diagram…" />}
      {status === "deleted" && (
        <Notice theme={theme} text="File deleted. Saving is paused until it returns." />
      )}
      {(status === "conflict" || status === "error") && (
        <View
          style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, padding: 8 }}
        >
          <Notice
            theme={theme}
            text={
              status === "conflict"
                ? "File changed on disk. Reload discards your edits."
                : (state.error ?? "Could not save.")
            }
          />
          <Action theme={theme} label="Reload" onPress={() => void session.current?.reload()} />
          {state.dirty && (
            <Action
              theme={theme}
              label={status === "conflict" ? "Overwrite disk" : "Retry save"}
              onPress={() => void session.current?.save(status === "conflict")}
            />
          )}
        </View>
      )}
      {text && (status !== "error" || state.dirty) && (
        <View style={{ flex: 1, display: status === "loading" ? "none" : "flex" }}>
          <Canvas
            key={state.revision}
            theme={theme}
            text={text}
            onEdit={(value) => session.current?.edit(value)}
          />
        </View>
      )}
    </View>
  );
}
