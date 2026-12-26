import { useMemo } from "react";
import { Text, View } from "react-native";
import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { githubAttachments, jiraAttachments, linearAttachments } from "./shared/contracts";
import { laneCounts, type Lane } from "./shared/lanes";
import { useAgentDirectory } from "./client/agent-directory";
import { useBoardDoc } from "./client/board-doc";
import { useGates } from "./client/gates";
import { BoardScreen } from "./client/board";
import { CardDetailScreen } from "./client/detail";
import { ReviewScreen } from "./client/review";
import { WeekReviewScreen } from "./client/week-review";
import { ConfigScreen } from "./client/config";
import { IntegrationsScreen } from "./client/integrations";

/**
 * Client entry: the board screen, the card detail screen, the settings screen,
 * the sidebar row with live counts, the Command Center item, and the Jira and
 * GitHub attachment sources.
 */

const BOARD_ICON = "SquareKanban";

const LANE_STYLE: Record<Lane, { label: string; color(theme: PluginTheme): string }> = {
  needsYou: { label: "needs you", color: (theme) => theme.colors.statusWarning },
  running: { label: "running", color: (theme) => theme.colors.accent },
  review: { label: "ready for review", color: (theme) => theme.colors.statusSuccess },
};

function Counts({ theme, counts }: { theme: PluginTheme; counts: Record<Lane, number> }) {
  const lanes = (Object.keys(LANE_STYLE) as Lane[]).filter((lane) => counts[lane] > 0);
  if (lanes.length === 0) return null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      {lanes.map((lane) => (
        <View
          key={lane}
          accessibilityLabel={`${counts[lane]} ${LANE_STYLE[lane].label}`}
          style={{ flexDirection: "row", alignItems: "center", gap: 3 }}
        >
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: LANE_STYLE[lane].color(theme) }} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{counts[lane]}</Text>
        </View>
      ))}
    </View>
  );
}

function BoardItem({ theme, host, currentScreen, openScreen }: PluginSidebarItemProps) {
  // This item is always mounted, which keeps the shared agent directory and
  // the gate cache warm: the counts stay live and the board opens on warm data.
  const { agents } = useAgentDirectory(host.id);
  const board = useBoardDoc();
  const gatesApi = useGates(board, host.id);
  const counts = useMemo(() => {
    const counts = laneCounts(board.values.cards, agents, board.values.dismissedAttention, host.id);
    // Gates are needs-you items: chain stalls, not-Done nags, review asks,
    // and manual reminders all wait on the user, not on an agent.
    return { ...counts, needsYou: counts.needsYou + gatesApi.gates.length };
  }, [board.values.cards, board.values.dismissedAttention, agents, gatesApi.gates, host.id]);
  return (
    <SidebarRow
      icon={BOARD_ICON}
      active={currentScreen?.screenId === "board"}
      onPress={() => openScreen({ screenId: "board" })}
      trailing={<Counts theme={theme} counts={counts} />}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  const openBoard = () => client.openScreen({ screenId: "board" });
  const openReview = () => client.openScreen({ screenId: "review" });
  const openWeekReview = (week?: string) => client.openScreen({ screenId: "week-review", params: week ? { week } : {} });
  const openIntegrations = () => client.openScreen({ screenId: "integrations" });
  const openSettings = () => client.openSettings("config");

  client.addScreen({
    id: "board",
    title: "Agent Board",
    Component: (props) => <BoardScreen key={props.host.id} {...props} onOpenSettings={openSettings} onOpenIntegrations={openIntegrations} onOpenCard={openCard} onOpenReview={openReview} onOpenWeekReview={openWeekReview} />,
  });

  client.addScreen({
    id: "integrations",
    title: "Integrations",
    Component: (props) => <IntegrationsScreen key={props.host.id} {...props} onOpenCard={openCard} onOpenBoard={openBoard} onOpenSettings={openSettings} />,
  });

  client.addScreen({
    id: "week-review",
    title: "Week review",
    Component: (props) => <WeekReviewScreen key={props.host.id} {...props} onOpenBoard={openBoard} />,
  });

  function openCard(cardId: string, action?: "run") {
    client.openScreen({ screenId: "card", params: action ? { cardId, action } : { cardId } });
  }

  client.addScreen({
    id: "card",
    title: "Card",
    Component: (props) => <CardDetailScreen key={props.host.id} {...props} onOpenCard={openCard} onOpenBoard={openBoard} />,
  });

  client.addScreen({
    id: "review",
    title: "Review",
    Component: (props) => <ReviewScreen key={props.host.id} {...props} onOpenBoard={openBoard} />,
  });

  client.addSettingsScreen({
    id: "config",
    title: "Agent Board",
    icon: BOARD_ICON,
    Component: (props) => <ConfigScreen {...props} onOpenIntegrations={openIntegrations} />,
  });

  client.addSidebarHeaderItem({
    id: "agent-board",
    title: "Agent Board",
    Component: BoardItem,
  });

  client.addCommandCenterItem({
    id: "open-agent-board",
    title: "Open Agent Board",
    icon: BOARD_ICON,
    context: "global",
    keywords: ["board", "week", "backlog", "jira"],
    onSelect() {
      openBoard();
    },
  });

  client.addCommandCenterItem({
    id: "open-agent-board-integrations",
    title: "Manage Agent Board integrations",
    icon: "Blocks",
    context: "global",
    keywords: ["integrations", "jira", "github", "linear"],
    onSelect() {
      openIntegrations();
    },
  });

  client.addCommandCenterItem({
    id: "open-agent-board-review",
    title: "Review finished agents",
    icon: BOARD_ICON,
    context: "global",
    keywords: ["review", "finished", "accept", "outcome"],
    onSelect() {
      openReview();
    },
  });

  client.addCommandCenterItem({
    id: "open-agent-board-week-review",
    title: "Open week review",
    icon: BOARD_ICON,
    context: "global",
    keywords: ["week", "review", "retrospective", "summary"],
    onSelect() {
      openWeekReview();
    },
  });

  client.addAttachmentSource(jiraAttachments);
  client.addAttachmentSource(githubAttachments);
  client.addAttachmentSource(linearAttachments);

  return () => {};
}