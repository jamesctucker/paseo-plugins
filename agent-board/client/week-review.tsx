import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { copyText, useToast } from "@getpaseo/plugin/client/ui";
import { reviewOutcomeRpc } from "../shared/contracts";
import { localDay } from "../shared/day";
import {
  buildRetro,
  markdownRetro,
  retroOutcomeAgentIds,
  type ReviewOutcome,
} from "../shared/retro";
import { weekStart } from "../shared/week";
import { useAgentDirectory } from "./agent-directory";
import { useBoardDoc } from "./board-doc";
import { GroupLabel } from "./ui";

export function WeekReviewScreen({
  theme,
  layout,
  navigation,
  onOpenBoard,
}: {
  theme: PluginTheme;
  layout: PluginScreenProps["layout"];
  navigation?: PluginScreenProps["navigation"];
  onOpenBoard(): void;
}) {
  const board = useBoardDoc();
  const { agents } = useAgentDirectory();
  const getOutcome = useRpc(reviewOutcomeRpc);
  const toast = useToast();
  const [now] = useState(() => new Date());
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, ReviewOutcome>>(() => new Map());
  const start = weekStart(localDay(now));
  const outcomeAgentIds = useMemo(
    () => retroOutcomeAgentIds(board.values.cards, agents, now),
    [board.values.cards, agents, now],
  );
  const outcomeAgentKey = outcomeAgentIds.join("\n");

  useEffect(() => {
    let active = true;
    setOutcomes(new Map());
    // Accepted and finished runs can be archived already, so their ids, not
    // the live directory, determine which outcomes the screen requests.
    for (const agentId of outcomeAgentIds) {
      void getOutcome({ agentId }).then((outcome) => {
        if (!active) return;
        setOutcomes((current) => {
          const next = new Map(current);
          next.set(agentId, outcome);
          return next;
        });
      }).catch(() => {});
    }
    return () => {
      active = false;
    };
    // The key ignores unrelated live-directory updates that replace its map.
  }, [getOutcome, outcomeAgentKey]);

  const retro = useMemo(
    () => buildRetro(board.values.cards, agents, outcomes, now),
    [board.values.cards, agents, outcomes, now],
  );

  async function copyRetro() {
    try {
      await copyText(markdownRetro(retro, start));
      toast.show("Copied week review as markdown");
    } catch {
      toast.show("Couldn't copy week review", { variant: "error" });
    }
  }

  if (retro.finished.length === 0 && retro.accepted.length === 0) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24, backgroundColor: theme.colors.surface0 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>Nothing finished this week.</Text>
        <Pressable accessibilityRole="button" onPress={onOpenBoard} hitSlop={6}>
          <Text style={{ color: theme.colors.accent, fontSize: 12 }}>Back to board</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 }}>
      <View style={{ padding: 16, paddingBottom: 0 }}>
        <View
          style={{
            width: "100%",
            maxWidth: 720,
            alignSelf: "center",
            flexDirection: "row",
            flexWrap: layout.compact ? "wrap" : "nowrap",
            alignItems: "center",
            gap: 8,
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>Week review</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{start}</Text>
          <View style={{ flex: 1, minWidth: 12 }} />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
            <Pressable
              accessibilityRole="button"
              onPress={() => void copyRetro()}
              hitSlop={6}
              style={{ minHeight: layout.compact ? 44 : undefined, justifyContent: "center" }}
            >
              <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "600" }}>Copy as markdown</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={onOpenBoard}
              hitSlop={6}
              style={{ minHeight: layout.compact ? 44 : undefined, justifyContent: "center" }}
            >
              <Text style={{ color: theme.colors.accent, fontSize: 12 }}>Back to board</Text>
            </Pressable>
          </View>
        </View>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}>
        <View style={{ width: "100%", maxWidth: 720, alignSelf: "center", gap: 20, paddingBottom: 24 }}>
          <RetroSection theme={theme} title={`Finished (${retro.finished.length})`} empty={retro.finished.length === 0}>
            <View style={{ gap: 16 }}>
              {retro.finished.map((item) => (
                <View key={item.card.id} style={{ gap: 7 }}>
                  <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "500" }}>{item.card.title}</Text>
                  {item.summaries.map((summary, index) => (
                    <View key={`${summary.agentId}:${index}`} style={{ gap: 4 }}>
                      <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 19 }}>{summary.summary}</Text>
                      {summary.tests ? (
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{`Tests: ${summary.tests}`}</Text>
                      ) : null}
                    </View>
                  ))}
                </View>
              ))}
            </View>
          </RetroSection>

          <RetroSection theme={theme} title={`Accepted runs (${retro.accepted.length})`} empty={retro.accepted.length === 0}>
            <View style={{ gap: 14 }}>
              {retro.accepted.map((item) => (
                <View key={`${item.card.id}:${item.agentId}:${item.runNumber}`} style={{ gap: 5 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Text style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: 14, fontWeight: "500" }}>
                      {item.card.title}
                    </Text>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{`Run ${item.runNumber}`}</Text>
                  </View>
                  <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 19 }}>{item.summary}</Text>
                </View>
              ))}
            </View>
          </RetroSection>

          <RetroSection
            theme={theme}
            title={`Open decisions (${retro.openDecisions.length})`}
            empty={retro.openDecisions.length === 0}
          >
            <View style={{ gap: 14 }}>
              {retro.openDecisions.map((item, index) => (
                <View key={`${item.card.id}:${index}`} style={{ gap: 5 }}>
                  <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 19 }}>{item.text}</Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{item.card.title}</Text>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>reported, still open</Text>
                  </View>
                </View>
              ))}
            </View>
          </RetroSection>

          <RetroSection
            theme={theme}
            title={`Still on the board (${retro.openCards.length})`}
            empty={retro.openCards.length === 0}
          >
            <View style={{ gap: 10 }}>
              {retro.openCards.map((item) => (
                <View key={item.card.id} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: 13 }}>{item.card.title}</Text>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{item.day ?? "Backlog"}</Text>
                </View>
              ))}
            </View>
          </RetroSection>
        </View>
      </ScrollView>
    </View>
  );
}

function RetroSection({
  theme,
  title,
  empty,
  children,
}: {
  theme: PluginTheme;
  title: string;
  empty: boolean;
  children: ReactNode;
}) {
  return (
    <View style={{ gap: 10 }}>
      <GroupLabel theme={theme} text={title} />
      {empty ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>None</Text> : children}
    </View>
  );
}
