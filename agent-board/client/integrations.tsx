import { ProjectsSheet } from "./projects-sheet";
import { RemindersSheet } from "./reminders-sheet";
import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useSettings, type PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { INTEGRATIONS, visibleIntegrations, type IntegrationDescriptor, type IntegrationId } from "../shared/integrations";
import { githubConfigDoc, jiraConfigDoc, linearConfigDoc } from "../shared/settings";
import { useBoardDoc, type BoardDoc } from "./board-doc";
import { INTEGRATION_ICONS } from "./brand-icons";

export interface IntegrationsScreenProps extends PluginScreenProps {
  onOpenBoard(): void;
  onOpenCard(id: string): void;
  onOpenSettings(): void;
}

export function IntegrationsScreen({ theme, layout, onOpenBoard, onOpenCard, onOpenSettings }: IntegrationsScreenProps) {
  const board = useBoardDoc();
  const [width, setWidth] = useState<number>();
  const compact = layout.compact || (width !== undefined && width < 720);
  const jira = useSettings(jiraConfigDoc);
  const github = useSettings(githubConfigDoc);
  const linear = useSettings(linearConfigDoc);
  const [setup, setSetup] = useState<IntegrationId | null>(null);
  function configure(id: IntegrationId) {
    if (id === "reminders" || id === "markdown") setSetup(id);
    else onOpenSettings();
  }
  const configs = { jira, github, linear };
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<IntegrationId | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const added = visibleIntegrations(board.values.selectedIntegrations);
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = INTEGRATIONS.filter(({ name, description }) =>
    `${name} ${description}`.toLowerCase().includes(normalizedQuery),
  );

  async function setAdded(id: IntegrationId, value: boolean) {
    if (pending || board.offline) return;
    setPending(id);
    setSaveError(null);
    const reason = await board.setIntegrationSelected(id, value);
    if (reason) setSaveError(reason);
    setPending(null);
  }

  function credentialState(id: IntegrationId): { configured: boolean; label: string; action: string } {
    if (id === "markdown") {
      const folder = board.values.projectFolder?.folder;
      return { configured: !!folder, label: folder ?? "No project folder selected", action: folder ? "View projects" : "Choose folder" };
    }
    if (id === "reminders") {
      const count = board.values.reminderLists?.length ?? 0;
      return { configured: count > 0, label: count ? count + (count === 1 ? " list selected" : " lists selected") : "Select lists on a Mac", action: "Choose lists" };
    }
    const state = configs[id];
    if (state.status === "loading") return { configured: false, label: "Checking credentials…", action: "Configure" };
    if (state.status !== "ready") return { configured: false, label: "Credential status unavailable", action: "Configure" };
    const configured = Boolean(state.values.credential);
    return {
      configured,
      label: configured ? "Credentials saved" : "No credentials saved",
      action: configured ? "Configure" : "Set up",
    };
  }

  const backButton = <BackToBoard theme={theme} compact={compact} onPress={onOpenBoard} />;
  const addedList = (
    <AddedSources
      theme={theme}
      integrations={added}
      compact={compact}
      loading={board.loading}
      onConfigure={configure}
    />
  );

  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ flex: 1, flexDirection: compact ? "column" : "row", backgroundColor: theme.colors.surface0 }}>
      {!compact ? (
        <View style={{ width: 240, padding: 16, gap: 20, borderRightWidth: 1, borderRightColor: theme.colors.border }}>
          {backButton}
          <View style={{ gap: 10 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 18, fontWeight: "600" }}>Integrations</Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.3 }}>
              ADDED TO AGENT BOARD
            </Text>
            {addedList}
          </View>
        </View>
      ) : null}

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }}>
        <View style={{ width: "100%", maxWidth: 920, alignSelf: "center", padding: compact ? 16 : 28, gap: 18 }}>
          {compact ? backButton : null}
          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: compact ? 24 : 28, fontWeight: "600" }}>
              Integrations
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 19, maxWidth: 640 }}>
              Choose which services belong on Agent Board. Adding an integration makes its channel available. Configure sources separately.
            </Text>
          </View>

          <TextInput
            accessibilityLabel="Search integrations"
            value={query}
            onChangeText={setQuery}
            placeholder="Search integrations"
            placeholderTextColor={theme.colors.foregroundMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={{
              color: theme.colors.foreground,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              borderRadius: 8,
              paddingHorizontal: 12,
              paddingVertical: compact ? 11 : 9,
              minHeight: compact ? 44 : 37,
              fontSize: 14,
            }}
          />

          {compact ? (
            <View style={{ gap: 10 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.3 }}>
                ADDED TO AGENT BOARD
              </Text>
              {addedList}
            </View>
          ) : null}

          {board.offline && !board.loading ? (
            <Text style={{ color: theme.colors.statusWarning, fontSize: 12 }}>
              The host is offline. Integration changes are unavailable.
            </Text>
          ) : null}
          {saveError ? (
            <Text accessibilityRole="alert" style={{ color: theme.colors.statusDanger, fontSize: 12 }}>
              Couldn’t save that choice. {saveError}
            </Text>
          ) : null}

          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "500" }}>Catalog</Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{INTEGRATIONS.length} supported</Text>
            </View>
            <View style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, overflow: "hidden" }}>
              {filtered.map((integration, index) => (
                <IntegrationRow
                  key={integration.id}
                  theme={theme}
                  compact={compact}
                  integration={integration}
                  added={board.values.selectedIntegrations.includes(integration.id)}
                  loading={board.loading}
                  pending={pending === integration.id}
                  disabled={pending !== null || board.offline}
                  credential={credentialState(integration.id)}
                  showDivider={index < filtered.length - 1}
                  onSetAdded={(value) => void setAdded(integration.id, value)}
                  onConfigure={() => configure(integration.id)}
                />
              ))}
              {filtered.length === 0 ? (
                <View style={{ padding: 24, alignItems: "center", gap: 10, backgroundColor: theme.colors.surface1 }}>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>No integrations match “{query.trim()}”.</Text>
                  <RowAction theme={theme} compact={compact} label="Clear search" onPress={() => setQuery("")} />
                </View>
              ) : null}
            </View>
          </View>

          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 16 }}>
            Removing an integration hides its channel and stops source reads. Its credentials and existing cards stay on this host.
          </Text>
        </View>
      </ScrollView>
      {setup === "markdown" && board.values.selectedIntegrations.includes(setup) && (
        <ProjectsSheet onOpenCard={onOpenCard} onImported={onOpenBoard} board={board} theme={theme} onClose={() => setSetup(null)} />
      )}
      {setup === "reminders" && board.values.selectedIntegrations.includes(setup) && (
        <RemindersSheet board={board} theme={theme} onClose={() => setSetup(null)} />
      )}
    </View>
  );
}

function BackToBoard({ theme, compact, onPress }: { theme: PluginTheme; compact: boolean; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back to Agent Board"
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 8, minHeight: compact ? 44 : 24, paddingVertical: compact ? 10 : 4, opacity: pressed ? 0.65 : 1 })}
    >
      <Icon name="ArrowLeft" size={16} color={theme.colors.foregroundMuted} />
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>Back to board</Text>
    </Pressable>
  );
}

function AddedSources({ theme, integrations, compact, loading, onConfigure }: {
  theme: PluginTheme;
  integrations: IntegrationDescriptor[];
  compact: boolean;
  loading: boolean;
  onConfigure(id: IntegrationId): void;
}) {
  if (loading) {
    return (
      <View accessibilityLabel="Loading added integrations" style={{ gap: 12, paddingVertical: 4 }}>
        {[0, 1].map((row) => (
          <View key={row} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: compact ? 44 : 24 }}>
            <View style={{ width: 17, height: 17, borderRadius: 4, backgroundColor: theme.colors.surface2 }} />
            <View style={{ width: 88, height: 10, borderRadius: 4, backgroundColor: theme.colors.surface2 }} />
          </View>
        ))}
      </View>
    );
  }
  if (integrations.length === 0) {
    return (
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>
        Nothing added yet. Choose an integration from the catalog.
      </Text>
    );
  }
  return (
    <View style={{ gap: 4 }}>
      {integrations.map((integration) => (
        <Pressable
          key={integration.id}
          accessibilityRole="button"
          accessibilityLabel={`Configure ${integration.name}`}
          onPress={() => onConfigure(integration.id)}
          style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, minHeight: compact ? 44 : 33, padding: compact ? 10 : 8, marginHorizontal: -8, borderRadius: 8, backgroundColor: pressed ? theme.colors.surface1 : "transparent" })}
        >
          <Icon icon={INTEGRATION_ICONS[integration.id]} size={17} color={theme.colors.foreground} />
          <Text style={{ color: theme.colors.foreground, fontSize: 13, flex: 1 }}>{integration.name}</Text>
          <Icon name="Check" size={13} color={theme.colors.statusSuccess} />
        </Pressable>
      ))}
    </View>
  );
}

function IntegrationRow({ theme, compact, integration, added, loading, pending, disabled, credential, showDivider, onSetAdded, onConfigure }: {
  theme: PluginTheme;
  compact: boolean;
  integration: IntegrationDescriptor;
  added: boolean;
  loading: boolean;
  pending: boolean;
  disabled: boolean;
  credential: { configured: boolean; label: string; action: string };
  showDivider: boolean;
  onSetAdded(added: boolean): void;
  onConfigure(): void;
}) {
  return (
    <View style={{
      flexDirection: compact ? "column" : "row",
      alignItems: compact ? "stretch" : "center",
      gap: 12,
      padding: 16,
      backgroundColor: theme.colors.surface1,
      borderBottomWidth: showDivider ? 1 : 0,
      borderBottomColor: theme.colors.border,
    }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flex: 1, minWidth: 0 }}>
        <View style={{ width: 36, height: 36, borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border, alignItems: "center", justifyContent: "center" }}>
          <Icon icon={INTEGRATION_ICONS[integration.id]} size={20} color={theme.colors.foreground} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>{integration.name}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>{integration.description}</Text>
          <Text style={{ color: credential.configured ? theme.colors.statusSuccess : theme.colors.foregroundMuted, fontSize: 11 }}>
            {credential.label}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap", gap: 8 }}>
        {loading ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Loading…</Text> : null}
        {!loading && added ? (
          <View accessibilityLabel={`${integration.name} added`} style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 6, backgroundColor: theme.colors.surface2 }}>
            <Icon name="Check" size={13} color={theme.colors.statusSuccess} />
            <Text style={{ color: theme.colors.statusSuccess, fontSize: 12, fontWeight: "600" }}>Added</Text>
          </View>
        ) : null}
        {!loading && added ? (
          <>
            <RowAction theme={theme} compact={compact} label={credential.action} accessibilityLabel={`${credential.action} ${integration.name}`} disabled={pending} onPress={onConfigure} />
            <RowAction theme={theme} compact={compact} label={pending ? "Removing…" : "Remove"} accessibilityLabel={`Remove ${integration.name} from Agent Board`} disabled={disabled} quiet onPress={() => onSetAdded(false)} />
          </>
        ) : null}
        {!loading && !added ? (
          <RowAction theme={theme} compact={compact} label={pending ? "Adding…" : "Add"} accessibilityLabel={`Add ${integration.name}`} disabled={disabled} accent onPress={() => onSetAdded(true)} />
        ) : null}
      </View>
    </View>
  );
}

function RowAction({ theme, label, accessibilityLabel, compact = false, disabled = false, accent = false, quiet = false, onPress }: {
  theme: PluginTheme;
  label: string;
  compact?: boolean;
  accessibilityLabel?: string;
  disabled?: boolean;
  accent?: boolean;
  quiet?: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        paddingHorizontal: 11,
        paddingVertical: compact ? 10 : 6,
        minHeight: compact ? 44 : 28,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 7,
        borderWidth: quiet ? 0 : 1,
        borderColor: accent ? theme.colors.accent : theme.colors.border,
        backgroundColor: pressed && !disabled ? theme.colors.surface2 : "transparent",
        opacity: disabled ? 0.45 : 1,
      })}
    >
      <Text style={{ color: accent ? theme.colors.accent : quiet ? theme.colors.foregroundMuted : theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
        {label}
      </Text>
    </Pressable>
  );
}
