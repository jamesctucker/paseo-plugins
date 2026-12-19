import { useRef, useState, type Ref } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Modal, TextInput as SheetInput } from "@getpaseo/plugin/client/ui";
import { parseQuickAdd } from "../shared/tracker";

export interface QuickAddProps {
  theme: PluginTheme;
  compact: boolean;
  sheet: boolean;
  collapsed: boolean;
  onClose(): void;
  busy: boolean;
  error: string | null;
  destination: string | null;
  warning?: string;
  onSchedule?(): void;
  onOpenIntegrations(): void;
  onSubmit(text: string, schedule: boolean): Promise<boolean>;
  onOpenSettings(): void;
  /** Lets the empty state's "New prompt card" button focus the field. */
  inputRef?: Ref<TextInput>;
}

/**
 * The field's syntax is richer than one placeholder can say. The canonical
 * hint shows first; each successful add advances to the next, so the task,
 * gate, and PR forms surface through use instead of documentation.
 */
const HINTS = [
  { wide: "Task or issue key (PROJ-142)…", compact: "Task or key…" },
  { wide: "PROJ-142: a task under that issue…", compact: "KEY: task…" },
  { wide: "! a reminder only you can clear…", compact: "! reminder…" },
  { wide: "owner/repo#12 to add a pull request…", compact: "org/repo#12…" },
];

export function QuickAdd({
  theme, compact, sheet, collapsed, onClose, busy, error, destination, warning, onSchedule, onSubmit, onOpenSettings, onOpenIntegrations, inputRef,
}: QuickAddProps) {
  const [text, setText] = useState("");
  const [hint, setHint] = useState(0);
  const version = useRef(0);
  const reminder = parseQuickAdd(text.trim()).kind === "gate";
  const message = error ?? warning;
  const target = { minHeight: compact ? 44 : 32, minWidth: 44, alignItems: "center" as const, justifyContent: "center" as const };

  async function submit(schedule = false) {
    const value = text.trim();
    if (!value || busy) return;
    const submitted = version.current;
    const ok = await onSubmit(value, schedule);
    if (ok) {
      if (submitted === version.current) setText("");
      setHint((current) => (current + 1) % HINTS.length);
    }
  }

  // Paseo tracks focus on its sheet input to keep the composer above the native keyboard.
  const Input = sheet ? SheetInput : TextInput;
  const editor = !collapsed ? (
    <View style={{ flexDirection: sheet ? "column" : "row", alignItems: sheet ? "stretch" : "center", gap: 8 }}>
      <Input
        ref={inputRef}
        autoFocus={sheet}
        value={text}
        accessibilityLabel="Quick add"
        onChangeText={(value) => {
          version.current++;
          setText(value);
        }}
        onSubmitEditing={() => void submit()}
        placeholder={compact ? HINTS[hint].compact : HINTS[hint].wide}
        placeholderTextColor={theme.colors.foregroundMuted}
        autoCapitalize="sentences"
        autoCorrect={false}
        style={{
          minHeight: target.minHeight,
          flex: sheet ? undefined : 1,
          // RN keeps an intrinsic width for inputs; without this the field
          // refuses to shrink below its placeholder and overflows.
          minWidth: 0,
          color: theme.colors.foreground,
          backgroundColor: theme.colors.surface1,
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderRadius: 8,
          paddingHorizontal: 10,
          paddingVertical: 6,
          fontSize: sheet ? 16 : 13,
        }}
      />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {!busy && !reminder && text.trim() ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add to Today"
            onPress={() => void submit(true)}
            style={sheet ? { ...target, flex: 1, borderRadius: 8, backgroundColor: theme.colors.surface2 } : target}
          >
            <Text style={{ color: sheet ? theme.colors.foreground : theme.colors.accent, fontSize: 13, fontWeight: "600", textAlign: "center" }}>
              {sheet ? "Add to Today" : "Today"}
            </Text>
          </Pressable>
        ) : null}
        {busy ? (
          <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={reminder ? "Add reminder" : "Add to Backlog"}
            onPress={() => void submit()}
            style={{
              ...target,
              flex: sheet ? 1 : undefined,
              backgroundColor: theme.colors.accent,
              borderRadius: 8,
              paddingHorizontal: 12,
              paddingVertical: 6,
            }}
          >
            <Text style={{ color: theme.colors.accentForeground, fontSize: 13, fontWeight: "600", textAlign: "center" }}>
                {reminder ? "Remind" : sheet ? "Add to Backlog" : "Backlog"}
              </Text>
          </Pressable>
        )}
        {compact && !sheet ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Close quick add" onPress={onClose} style={target}>
            <Icon name="X" size={18} color={theme.colors.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>
    </View>
  ) : null;
  const feedback = (
    <>
      {destination && !error ? (
        <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 12, flexShrink: 1 }}>
            {warning ? "Saved locally" : "Added"} to {destination}
          </Text>
          {onSchedule ? (
            <Pressable accessibilityRole="button" onPress={onSchedule} style={target} disabled={busy}>
              <Text style={{ color: sheet ? theme.colors.foreground : theme.colors.accent, fontSize: 13, fontWeight: "600" }}>Move to Today</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {message ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Text style={{ color: theme.colors.statusDanger, fontSize: 12, flexShrink: 1 }} accessibilityRole="alert">{message}</Text>
          {/Integrations|Settings/.test(message) ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                if (sheet) onClose();
                if (message.includes("Integrations")) onOpenIntegrations();
                else onOpenSettings();
              }}
              style={target}
            >
              <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "600" }}>
                {message.includes("Integrations") ? "Integrations" : "Settings"}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </>
  );

  if (sheet && !collapsed) {
    return (
      <Modal title="Quick add" open onOpenChange={(open) => { if (!open) onClose(); }}>
        <Modal.Content>
          {editor}
          {feedback}
        </Modal.Content>
      </Modal>
    );
  }

  // Keep the draft and pending submit version alive when the sheet closes.
  if (collapsed && !message && !destination) return null;
  return (
    <View style={{ gap: 4, paddingHorizontal: compact ? 10 : 24, paddingVertical: 8 }}>
      {feedback}
      {editor}
    </View>
  );
}
