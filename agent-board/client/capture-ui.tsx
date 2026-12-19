import { useEffect, useState, type ReactNode } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import type { BoardDoc } from "./board-doc";

export interface SheetProps {
  board: BoardDoc;
  theme: PluginTheme;
  onClose(): void;
  onOpenCard?(id: string): void;
  onImported?(target?: string): void;
}

type Themed = { theme: PluginTheme };

export function Action({
  theme: { colors },
  label,
  onPress,
  disabled,
  primary,
}: Themed & {
  label: string;
  onPress(): void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      style={({ pressed }) => ({
        borderRadius: 8,
        paddingHorizontal: 12,
        justifyContent: "center",
        minHeight: 40,
        opacity: disabled ? 0.48 : pressed ? 0.75 : 1,
        backgroundColor: primary ? colors.accent : colors.surface2,
      })}
    >
      <Text style={{ color: primary ? colors.accentForeground : colors.foreground, fontWeight: "600", fontSize: 13 }}>
        {label}
      </Text>
    </Pressable>
  );
}

export function Field({
  theme: { colors },
  label,
  value,
  onChangeText,
}: Themed & {
  label: string;
  value: string;
  onChangeText(value: string): void;
}) {
  return (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      placeholder={label}
      accessibilityLabel={label}
      autoCapitalize="none"
      autoCorrect={false}
      placeholderTextColor={colors.foregroundMuted}
      style={{
        fontSize: 14,
        color: colors.foreground,
        backgroundColor: colors.surface1,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 8,
        minHeight: 42,
        paddingHorizontal: 12,
      }}
    />
  );
}

export function Choice({
  theme: { colors },
  label,
  subtitle,
  checked,
  onPress,
}: Themed & {
  label: string;
  subtitle?: string;
  checked: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      aria-checked={checked}
      accessibilityLabel={label}
      onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 42 }}
    >
      <Icon name={checked ? "SquareCheck" : "Square"} size={17} color={checked ? colors.accent : colors.foregroundMuted} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ fontSize: 14, color: colors.foreground }}>{label}</Text>
        {subtitle ? <Text style={{ fontSize: 12, color: colors.foregroundMuted }}>{subtitle}</Text> : null}
      </View>
    </Pressable>
  );
}

export function CaptureModal({
  theme,
  title,
  onClose,
  header,
  footer,
  children,
  scrollKey,
  error,
}: Themed & {
  title: string;
  onClose(): void;
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  scrollKey?: string;
  error?: string | null;
}) {
  return (
    <Modal title={title} open onOpenChange={(open) => !open && onClose()}>
      <Modal.Content scrollable={false} contentContainerStyle={{ flex: 1, minHeight: 0, padding: 0 }}>
        <View style={{ flex: 1, minHeight: 0, paddingHorizontal: 20, paddingVertical: 12, gap: 10 }}>
          {header}
          {error ? (
            <Text accessibilityRole="alert" selectable style={{ color: theme.colors.statusDanger }}>
              {error}
            </Text>
          ) : null}
          <ScrollView key={scrollKey} style={{ flex: 1 }} contentContainerStyle={{ gap: 8 }}>
            {children}
          </ScrollView>
          {footer ? (
            <View style={{ gap: 8, flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end" }}>{footer}</View>
          ) : null}
        </View>
      </Modal.Content>
    </Modal>
  );
}

// Sheet lifetime owns the result. A retry or setup change invalidates the previous request.
export function useCaptureRead<T>(read: () => Promise<T>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setData(undefined);
    setError(null);
    read().then(
      (value) => {
        if (active) setData(value);
      },
      (cause) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      active = false;
    };
  }, [read, attempt]);
  return { data, error, retry: () => setAttempt((n) => n + 1) };
}
