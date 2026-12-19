import { Pressable, ScrollView, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Modal } from "@getpaseo/plugin/client/ui";
import { needsBreakdown } from "./requests";
import { useCardDrag } from "./card-drag";
import { INTEGRATION_ICONS } from "./brand-icons";
import type { IntegrationDescriptor, IntegrationId } from "../shared/integrations";

/** Persistent identity for supporting panels and tracker channels. */
export type UtilityPanel = "backlog" | "running" | "needsYou";
export type Channel = IntegrationId;

export function UtilityRail({
  theme,
  onAdd,
  activePanel,
  activeChannel,
  integrations,
  backlogCount,
  runningCount,
  reviewCount,
  needsAgents,
  gateCount,
  onOpenReview,
  onOpenPanel,
  onOpenChannel,
  onOpenIntegrations,
}: {
  theme: PluginTheme;
  onAdd?(): void;
  activePanel: UtilityPanel | null;
  activeChannel: Channel | null;
  integrations: IntegrationDescriptor[];
  backlogCount: number;
  runningCount: number;
  reviewCount: number;
  needsAgents: number;
  gateCount: number;
  onOpenReview(): void;
  onOpenPanel(panel: UtilityPanel): void;
  onOpenChannel(channel: Channel): void;
  onOpenIntegrations(): void;
}) {
  const drag = useCardDrag();
  const queues = (
    <>
      <UtilityButton
        compact={onAdd !== undefined}
        theme={theme}
        dropRef={drag.register({ kind: "shortcut", day: null })}
        label="Backlog"
        accessibilityLabel={`${activePanel === "backlog" ? "Close" : "Open"} Backlog panel${backlogCount > 0 ? `, ${backlogCount} parked` : ""}`}
        icon="Inbox"
        count={backlogCount}
        active={activePanel === "backlog"}
        onPress={() => onOpenPanel("backlog")}
      />
      <UtilityButton
        compact={onAdd !== undefined}
        theme={theme}
        label="Running"
        accessibilityLabel={`Running, ${runningCount} agents`}
        icon="Bot"
        count={runningCount}
        active={activePanel === "running"}
        onPress={() => onOpenPanel("running")}
      />
      {onAdd ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Quick add" onPress={onAdd}
          style={({ pressed }) => ({
            flex: 1, minHeight: 54, justifyContent: "center", alignItems: "center", opacity: pressed ? 0.75 : 1,
          })}>
          <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22, backgroundColor: theme.colors.accent }}>
            <Icon name="Plus" size={24} color={theme.colors.accentForeground} />
          </View>
        </Pressable>
      ) : null}
      <UtilityButton
        compact={onAdd !== undefined}
        theme={theme}
        label="Needs you"
        accessibilityLabel={`Needs you, ${needsBreakdown(needsAgents, gateCount)}`}
        icon="Bell"
        count={needsAgents + gateCount}
        active={activePanel === "needsYou"}
        onPress={() => onOpenPanel("needsYou")}
      />
      <UtilityButton
        compact={onAdd !== undefined}
        theme={theme}
        label="Review"
        accessibilityLabel={`Ready for review, ${reviewCount} runs`}
        icon="ListChecks"
        count={reviewCount}
        active={false}
        onPress={onOpenReview}
      />
    </>
  );
  if (onAdd) {
    return (
      <View style={{ flexDirection: "row", alignItems: "center", paddingVertical: 4, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
        {queues}
      </View>
    );
  }
  return (
    <ScrollView style={{ width: 48, flexGrow: 0, flexShrink: 0, borderLeftWidth: 1, borderLeftColor: theme.colors.border }}
      contentContainerStyle={{ alignItems: "center", paddingVertical: 8, gap: 4 }}>
      {queues}
      <View style={{ width: 24, height: 1, backgroundColor: theme.colors.border, marginVertical: 8 }} />
      {integrations.map((channel) => {
        const isActive = activeChannel === channel.id;
        return (
          <Pressable
            key={channel.id}
            accessibilityRole="button"
            accessibilityLabel={`Open ${channel.name} channel`}
            accessibilityState={{ selected: isActive }}
            onPress={() => onOpenChannel(channel.id)}
            hitSlop={2}
            style={({ pressed }) => ({
              width: 44,
              height: 44,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 8,
              backgroundColor: isActive ? theme.colors.surface2 : pressed ? theme.colors.surface1 : "transparent",
            })}
          >
            <Icon icon={INTEGRATION_ICONS[channel.id]} size={18} color={isActive ? theme.colors.accent : theme.colors.foregroundMuted} />
          </Pressable>
        );
      })}
      <UtilityButton
        theme={theme}
        label="Apps"
        accessibilityLabel="Open Integrations"
        icon="Blocks"
        count={0}
        active={false}
        onPress={onOpenIntegrations}
      />
    </ScrollView>
  );
}

function UtilityButton({
  compact = false,
  dropRef,
  theme,
  label,
  accessibilityLabel,
  icon,
  count,
  active,
  onPress,
}: {
  theme: PluginTheme;
  label: string;
  accessibilityLabel: string;
  compact?: boolean;
  dropRef?: (node: View | null) => void;
  icon: string;
  count: number;
  active: boolean;
  onPress(): void;
}) {
  const color = active ? theme.colors.accent : theme.colors.foregroundMuted;
  return (
    <Pressable
      ref={dropRef}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => ({
        ...(compact ? { flex: 1 } : { width: 46 }),
        minHeight: 50,
        alignItems: "center",
        justifyContent: "center",
        gap: 3,
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: active ? theme.colors.surface2 : pressed ? theme.colors.surface1 : "transparent",
      })}
    >
      <View>
        <Icon name={icon} size={compact ? 20 : 18} color={color} />
        {count > 0 ? (
          <View
            style={{
              position: "absolute",
              top: -6,
              right: -12,
              minWidth: 16,
              height: 16,
              paddingHorizontal: 3,
              borderRadius: 8,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
              borderWidth: 1,
              borderColor: active ? theme.colors.accent : theme.colors.border,
            }}
          >
            <Text style={{ color: active ? theme.colors.accentForeground : theme.colors.foreground, fontSize: 9, fontWeight: "600" }}>
              {count > 99 ? "99+" : count}
            </Text>
          </View>
        ) : null}
      </View>
      <Text style={{ color, fontSize: compact ? 11 : 9, textAlign: "center", fontWeight: active ? "600" : "500" }}>{label}</Text>
    </Pressable>
  );
}

/** Compact layouts keep the four live queues in the dock and put secondary actions here. */
export function BoardActions({
  theme, open, onOpenChange, integrations, onToggleSelect, onWeekReview, onChannel, onIntegrations,
}: {
  theme: PluginTheme;
  open: boolean;
  onOpenChange(value: boolean): void;
  integrations: IntegrationDescriptor[];
  onToggleSelect(): void;
  onWeekReview(): void;
  onChannel(channel: Channel): void;
  onIntegrations(): void;
}) {
  const actions = [
    { label: "Select cards", name: "ListChecks", run: onToggleSelect },
    { label: "Week review", name: "CalendarDays", run: onWeekReview },
    ...integrations.map(({ name, id }) => ({ label: name, channel: id, run: () => onChannel(id) })),
    { label: "Integrations", name: "Blocks", run: onIntegrations },
  ];
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Board actions">
      <Modal.Content scrollable>
        {actions.map((action) => (
          <Pressable
            key={action.label}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            onPress={() => {
              onOpenChange(false);
              action.run();
            }}
            style={({ pressed }) => ({
              flexDirection: "row", minHeight: 48, alignItems: "center", gap: 12, paddingHorizontal: 12,
              backgroundColor: pressed ? theme.colors.surface2 : "transparent",
            })}
          >
            {"channel" in action ? (
              <Icon icon={INTEGRATION_ICONS[action.channel]} size={18} color={theme.colors.foregroundMuted} />
            ) : (
              <Icon name={action.name} size={18} color={theme.colors.foregroundMuted} />
            )}
            <Text style={{ color: theme.colors.foreground, fontSize: 15, flexShrink: 1 }}>{action.label}</Text>
          </Pressable>
        ))}
      </Modal.Content>
    </Modal>
  );
}
