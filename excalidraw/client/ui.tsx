import type { PluginTheme } from "@getpaseo/plugin";
import { Text, Pressable, View } from "react-native";
import { HtmlFrame, type HtmlFrameHandle } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { parse } from "../shared/diagram";
import { editorHtml } from "./web";

export function Action({
  theme,
  label,
  onPress,
  primary,
  disabled,
}: {
  theme: PluginTheme;
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={{
        opacity: disabled ? 0.55 : 1,
        backgroundColor: primary ? c.accent : c.surface2,
        borderRadius: 7,
        paddingHorizontal: 13,
        paddingVertical: 9,
      }}
    >
      <Text
        style={{
          fontSize: theme.fontSize?.base ?? 14,
          fontWeight: "600",
          color: primary ? c.accentForeground : c.foreground,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
export function Notice({ theme, text }: { theme: PluginTheme; text: string }) {
  return (
    <Text
      style={{ padding: 12, color: theme.colors.foregroundMuted, fontSize: theme.fontSize?.base ?? 14 }}
    >
      {text}
    </Text>
  );
}

const message = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready") }),
  z.object({ type: z.literal("edit"), chunk: z.string().max(300000), end: z.boolean() }),
]);
export function Canvas({
  theme,
  text,
  onEdit,
}: {
  theme: PluginTheme;
  text: string;
  onEdit?: (value: string) => void;
}) {
  const frame = useRef<HtmlFrameHandle>(null);
  const chunks = useRef("");
  const [error, setError] = useState("");
  const color = theme.colors.surface0;
  const rgb = color.match(/^#(..)(..)(..)/);
  const mode = rgb && parseInt(rgb[2], 16) < 128 ? "dark" : "light";
  useEffect(() => {
    frame.current?.postMessage({ type: "theme", theme: mode });
  }, [mode]);
  function receive(value: unknown) {
    const result = message.safeParse(value);
    if (!result.success) return;
    const data = result.data;
    if (data.type === "ready") {
      for (let i = 0; i < text.length; i += 300000)
        frame.current?.postMessage({
          type: "board",
          chunk: text.slice(i, i + 300000),
          end: i + 300000 >= text.length,
          theme: mode,
          readOnly: !onEdit,
        });
    } else if (onEdit) {
      chunks.current += data.chunk;
      if (!data.end) return;
      const next = chunks.current;
      chunks.current = "";
      try {
        parse(next);
        setError("");
        onEdit(next);
      } catch {
        setError("Invalid scene. Edit could not be saved.");
      }
    }
  }
  return (
    <View style={{ flex: 1 }}>
      {error && <Notice theme={theme} text={error} />}
      <HtmlFrame
        ref={frame}
        html={editorHtml()}
        fill
        autoHeight={false}
        onMessage={receive}
        onError={(e) => setError(e.message)}
      />
    </View>
  );
}
