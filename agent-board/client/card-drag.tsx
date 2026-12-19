import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Platform, Pressable, ScrollView, Text, TextInput, View, type GestureResponderEvent, type ScrollViewProps } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { BoardCard } from "../shared/settings";
import { planDrop, type CardDrop } from "../shared/drop";

type Point = { x: number; y: number };
type Rect = Point & { width: number; height: number };
type Axis = "days" | "grid" | "panel";
type Target =
  | { kind: "board" }
  | { kind: Axis; scrollBy(delta: number): void }
  | { kind: "column" | "shortcut"; day: string | null }
  | { kind: "row"; card: BoardCard };
type Bounds = Target & Rect;
type Session = { card: BoardCard; start: Point; point: Point; dragging: boolean; bounds: Bounds[] };
type Preview = { board: Rect; point: Point; title: string; marker?: Rect };

function contains(rect: Rect, point: Point) {
  return point.x >= rect.x && point.x < rect.x + rect.width && point.y >= rect.y && point.y < rect.y + rect.height;
}

function viewport({ bounds, point }: Session) {
  const panel = bounds.find((b) => b.kind === "panel");
  if (panel && contains(panel, point)) return panel;
  const days = bounds.find((b) => b.kind === "days");
  if (days && !contains(days, point)) return;
  const grid = bounds.find((b) => b.kind === "grid");
  if (!grid || !contains(grid, point)) return;
  // The vertical scroller spans the entire week inside the horizontal one.
  return days ? { ...grid, x: days.x, width: days.width } : grid;
}

function scrollAtEdge(active: Session) {
  const clip = viewport(active);
  if (!clip || !("scrollBy" in clip)) return;
  const { x, y } = active.point;
  const days = active.bounds.find((b) => b.kind === "days");
  if (clip.kind === "grid" && days?.kind === "days") {
    const dx = x - days.x;
    if (dx < 24 || dx > days.width - 24) days.scrollBy(dx < 24 ? -14 : 14);
  }
  const dy = y - clip.y;
  if (dy < 32 || dy > clip.height - 32) clip.scrollBy(dy < 32 ? -14 : 14);
}

function destination(active: Session) {
  const { bounds, point, card } = active;
  const clip = viewport(active);
  const shortcut = bounds.find((b) => b.kind === "shortcut" && contains(b, point)
    && (b.day === null || clip?.kind === "grid"));
  if (shortcut?.kind === "shortcut" && shortcut.day !== card.day) {
    return { marker: shortcut, drop: { ids: [card.id], day: shortcut.day, from: card.day, before: null } };
  }
  if (!clip) return;
  const backlog = clip.kind === "panel";
  const column = bounds.find((b) => b.kind === "column" && (b.day === null) === backlog && contains(b, point));
  if (column?.kind !== "column") return;
  const rows = bounds.filter((b): b is Bounds & { kind: "row" } => b.kind === "row" && b.card.day === column.day)
    .sort((a, b) => a.y - b.y);
  const next = rows.findIndex((row) => point.y < row.y + row.height / 2);
  const { gap, drop } = planDrop(card, column.day, rows.map((row) => row.card), next < 0 ? rows.length : next);
  if (!drop) return;
  const last = rows[rows.length - 1];
  const y = rows[gap]?.y ?? (last ? last.y + last.height : column.y + 6);
  const x = Math.max(clip.x, column.x);
  const right = Math.min(clip.x + clip.width, column.x + column.width);
  return {
    drop,
    marker: {
      x: x + 6, width: Math.max(0, right - x - 12), height: 3,
      y: Math.min(clip.y + clip.height - 3, Math.max(clip.y, y - 2)),
    },
  };
}

function position({ nativeEvent }: GestureResponderEvent) {
  return { x: nativeEvent.pageX, y: nativeEvent.pageY };
}

function dragController(show: (preview: Preview | null) => void, commit: (drop: CardDrop) => void) {
  const nodes = new Map<View, Target>();
  let session: Session | null = null;
  // RN Web dispatches a separate press after responder release, even on an
  // ancestor of the grip. Keep the gesture consumed until that press passes.
  let consumed = false;
  let measurement = 0;

  function paint(active: Session) {
    const board = active.bounds.find((b) => b.kind === "board");
    if (!board || !active.dragging) return;
    const hit = destination(active);
    const title = hit && hit.drop.ids.length > 1 ? `${hit.drop.ids.length} tasks · ${active.card.title}` : active.card.title;
    show({ board, point: active.point, title, marker: hit?.marker });
  }

  function measure() {
    const active = session;
    if (!active) return;
    // Take one snapshot per gesture or scroll, never one bridge call per pointer move.
    const bounds: Bounds[] = [];
    const count = nodes.size;
    const version = ++measurement;
    nodes.forEach((target, node) => {
      node.measure((_x, _y, width, height, x, y) => {
        if (active !== session || version !== measurement) return;
        bounds.push({ ...target, x, y, width, height });
        if (bounds.length === count) {
          active.bounds = bounds;
          paint(active);
        }
      });
    });
  }

  function cancel() {
    session = null;
    show(null);
  }

  return {
    register(target: Target) {
      let previous: View | null = null;
      return (node: View | null) => {
        if (previous) nodes.delete(previous);
        if (node) nodes.set(node, target);
        previous = node;
      };
    },
    measure,
    scroll() {
      if (session?.dragging) scrollAtEdge(session);
    },
    cancel,
    consumed: () => consumed,
    grip: (card: BoardCard, tap: () => void) => ({
      onStartShouldSetResponderCapture: () => true,
      onResponderGrant(event: GestureResponderEvent) {
        const start = position(event);
        consumed = false;
        session = { card, start, point: start, dragging: false, bounds: [] };
        measure();
      },
      onResponderMove(event: GestureResponderEvent) {
        if (!session) return;
        const point = position(event);
        const { start } = session;
        if (Math.hypot(point.x - start.x, point.y - start.y) >= 5) {
          consumed = true;
          session.dragging = true;
        }
        session.point = point;
        paint(session);
      },
      onResponderTerminationRequest: () => false,
      onResponderTerminate() {
        consumed = false;
        cancel();
      },
      onResponderRelease(event: GestureResponderEvent) {
        const active = session;
        if (consumed) setTimeout(() => { consumed = false; }, 0);
        cancel();
        if (!active) return;
        if (!active.dragging) {
          if (Platform.OS !== "web") tap();
          return;
        }
        const hit = destination({ ...active, point: position(event) });
        if (hit) commit(hit.drop);
      },
    }),
  };
}

const DragContext = createContext<ReturnType<typeof dragController> | null>(null);

export function useCardDrag() {
  const drag = useContext(DragContext);
  if (!drag) throw new Error("Missing drag surface");
  return drag;
}

export function DragSurface({ theme, children, onDrop, onWidth }: {
  onWidth(width: number): void;
  theme: PluginTheme;
  children: ReactNode;
  onDrop(drop: CardDrop): void;
}) {
  const [preview, show] = useState<Preview | null>(null);
  const commit = useRef(onDrop);
  commit.current = onDrop;
  const drag = useMemo(() => dragController(show, (drop) => commit.current(drop)), []);
  const boardRef = useMemo(() => drag.register({ kind: "board" }), [drag]);
  return (
    <DragContext.Provider value={drag}>
      <View ref={boardRef} collapsable={false} onLayout={(event) => onWidth(event.nativeEvent.layout.width)}
        style={{ flex: 1, backgroundColor: theme.colors.surface0, flexDirection: "row", overflow: "hidden" }}>
        {children}
        {preview ? <DragPreview theme={theme} preview={preview} /> : null}
      </View>
    </DragContext.Provider>
  );
}

function DragPreview({ theme, preview }: { theme: PluginTheme; preview: Preview }) {
  const drag = useCardDrag();
  useEffect(() => {
    const timer = setInterval(drag.scroll, 32);
    return () => clearInterval(timer);
  }, [drag]);
  const { board, marker, point, title } = preview;
  const width = Math.min(224, board.width);
  return (
    <View pointerEvents="none" style={{ position: "absolute", inset: 0, zIndex: 30 }}>
      {Platform.OS === "web" ? (
        <TextInput autoFocus inputMode="none" style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}
          onKeyPress={(event) => { if (event.nativeEvent.key === "Escape") drag.cancel(); }} />
      ) : null}
      {marker ? (
        <View style={{
          position: "absolute", left: marker.x - board.x, top: marker.y - board.y,
          width: marker.width, height: marker.height, borderRadius: 4,
          borderWidth: 2, borderColor: theme.colors.accent,
        }} />
      ) : null}
      <View style={{
        position: "absolute", width, padding: 9, borderWidth: 1, borderRadius: 8,
        left: Math.max(0, Math.min(board.width - width, point.x - board.x + 12)),
        top: Math.max(0, point.y - board.y - 52),
        backgroundColor: theme.colors.surface2, borderColor: marker ? theme.colors.accent : theme.colors.border,
      }}>
        <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 13 }}>{title}</Text>
      </View>
    </View>
  );
}

export function CardGrip({ theme, card, onPress, compact }: { compact: boolean; theme: PluginTheme; card: BoardCard; onPress(): void }) {
  const drag = useCardDrag();
  // Reserve touch gestures on the handle only. The rest of the card still scrolls.
  const style = { marginVertical: -5, marginHorizontal: -4, touchAction: "none" };
  return (
    <View {...drag.grip(card, onPress)} style={style}>
      <Pressable accessibilityRole="button" accessibilityLabel="Reorder card" accessibilityHint="Drag or press to pick up"
        onPress={() => { if (!drag.consumed()) onPress(); }} style={compact ? { width: 44, height: 44, justifyContent: "center", alignItems: "center" } : { padding: 5 }}>
        <Icon name="GripVertical" size={15} color={theme.colors.foregroundMuted} />
      </Pressable>
    </View>
  );
}

/** Keep the scroll position and hit testing in sync for wheel and edge scrolling. */
export function DragScrollView({ axis, scroller, ...props }: ScrollViewProps & {
  axis: Axis;
  scroller?: RefObject<ScrollView | null>;
}) {
  const drag = useCardDrag();
  const local = useRef<ScrollView>(null);
  const ref = scroller ?? local;
  const offset = useRef(0);
  const horizontal = axis === "days";
  function scrollBy(delta: number) {
    const next = Math.max(0, offset.current + delta);
    if (next === offset.current) return;
    ref.current?.scrollTo(horizontal ? { x: next, animated: false } : { y: next, animated: false });
  }
  return (
    <View ref={drag.register({ kind: axis, scrollBy })} collapsable={false} style={{ flex: 1, minHeight: 0 }}>
      <ScrollView
        {...props}
        ref={ref}
        horizontal={horizontal}
        scrollEventThrottle={16}
        onScroll={({ nativeEvent }) => {
          offset.current = horizontal ? nativeEvent.contentOffset.x : nativeEvent.contentOffset.y;
          drag.measure();
        }}
      />
    </View>
  );
}
