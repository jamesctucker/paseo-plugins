import { useRpc, useSubscription, type PluginScreenProps } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { check, decide, preview, updates } from "../shared/contracts";
import type { RpcInput } from "@getpaseo/plugin";
import { Action, Canvas, Notice } from "./ui";

type Choice = RpcInput<typeof decide>["action"];
export function Review(props: PluginScreenProps) {
  if (props.layout.platform !== "web")
    return <Notice theme={props.theme} text="Review proposals on Paseo desktop or web." />;
  return <Details key={props.params.id} {...props} />;
}
function Details({ theme, layout, params: { workspaceId, id } }: PluginScreenProps) {
  const load = useRpc(preview),
    status = useRpc(check),
    submit = useRpc(decide);
  const [before, setBefore] = useState(false);
  const [done, setDone] = useState("");
  const key = { workspaceId, id };
  const proposal = useQuery({
    queryKey: ["preview", key],
    queryFn: () => load(key),
    gcTime: 0,
    retry: false,
  });
  const current = useQuery({
    queryKey: ["check", key],
    queryFn: () => status(key),
    refetchInterval: 3000,
    retry: false,
    enabled: !done,
  });
  useSubscription(updates, { workspaceId }, () => void current.refetch());
  const decision = useMutation({
    mutationFn: (action: Choice) => submit({ ...key, action }),
    onSuccess: (_, action) => {
      if (action === "accept") void current.refetch();
      else
        setDone(
          {
            undo: "Original restored.",
            reject: "Proposal discarded.",
            regenerate: "Regeneration queued with the original agent.",
          }[action],
        );
    },
    onError: () => void current.refetch(),
  });
  const data = proposal.data;
  if (done || !data)
    return <Notice theme={theme} text={done || proposal.error?.message || "Loading proposal…"} />;
  const c = theme.colors;
  const body = { color: c.foreground, fontSize: theme.fontSize?.base ?? 14 };
  const applied = current.data?.status === "applied";
  const stale = current.data?.stale;
  const button = (label: string, choice: Choice, primary = false) => (
    <Action
      theme={theme}
      label={label}
      onPress={() => decision.mutate(choice)}
      primary={primary}
      disabled={decision.isPending}
    />
  );
  return (
    <View style={{ flex: 1, padding: layout.compact ? 10 : 22, gap: 10, backgroundColor: c.surface0 }}>
      <Text style={{ ...body, color: c.foregroundMuted }}>
        {data.path} · {applied ? "Applied" : "Pending review"}
      </Text>
      <Text numberOfLines={3} style={{ ...body, fontWeight: "600", fontSize: theme.fontSize?.lg ?? 18 }}>
        {data.summary}
      </Text>
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <Action theme={theme} label="Before" primary={before} onPress={() => setBefore(true)} />
        <Action theme={theme} label="After" primary={!before} onPress={() => setBefore(false)} />
        <Text style={body}>
          {["added", "updated", "deleted"]
            .map((action) => data.changes.filter((e) => e.action === action).length + " " + action)
            .join(" · ")}
        </Text>
      </View>
      <Canvas key={String(before)} theme={theme} text={before ? data.before : data.after} />
      <ScrollView style={{ maxHeight: layout.compact ? 66 : 120 }}>
        {data.changes.map((e) => (
          <Text key={e.id} style={{ ...body, color: c.foregroundMuted }}>
            {e.action} · {e.type} · {e.id}
          </Text>
        ))}
      </ScrollView>
      {current.error && <Notice theme={theme} text={current.error.message} />}
      {decision.error && <Notice theme={theme} text={decision.error.message} />}
      {stale && (
        <Notice
          theme={theme}
          text={
            applied
              ? "The board changed after acceptance. Undo is unavailable."
              : "This proposal is stale. Regenerate against the current board or discard it."
          }
        />
      )}
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        {!applied && button(stale || current.error ? "Discard" : "Reject", "reject")}
        {current.data &&
          !current.error &&
          (!applied
            ? stale
              ? button("Regenerate", "regenerate", true)
              : button("Accept proposal", "accept", true)
            : !stale && button("Undo acceptance", "undo"))}
        <Text style={{ ...body, color: c.foregroundMuted }}>
          Review and undo history expire on reload.
        </Text>
      </View>
    </View>
  );
}
