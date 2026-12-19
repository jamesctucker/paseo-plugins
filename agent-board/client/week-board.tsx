import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, Pressable, ScrollView, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { BoardCard } from "../shared/settings";
import { columnCards, dayGridLayout, dayLabel, doneOn, focusedDayOffset, formatWeekRange, weekDays, weekStart } from "../shared/week";
import { buildGroups, showHeader, type CardGroup } from "../shared/groups";
import { DragScrollView, useCardDrag } from "./card-drag";
import { Chip, monoFont, useReduceMotion } from "./ui";

/**
 * The week board: seven equal-width days, Monday first, with three visible
 * in a typical window and four on wide screens. Horizontal navigation reveals
 * the rest instead of compressing cards. Today is emphasized and its siblings
 * recede slightly. Presentational: the screen owns every move.
 *
 * Narrow layouts stack: a strip of day chips stands in for the grid and the
 * chosen day renders as one list. Backlog lives in the utility side panel.
 */

/** A tap inside a column. `rowIndex` names the row that was tapped; null is the column's empty space. */
export interface DropTarget {
  day: string | null;
  rowIndex: number | null;
}

export interface RenderCardOptions {
  dense: boolean;
  grouped: boolean;
}

const HEADER_HEIGHT = 34;
/** Struck-through rows a column shows before folding the rest behind "more". */
const DONE_PREVIEW = 6;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function ToolbarButton({
  compact,
  theme,
  label,
  onPress,
  children,
}: {
  compact: boolean;
  theme: PluginTheme;
  label: string;
  onPress(): void;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 3,
        justifyContent: "center",
        minWidth: compact ? 44 : undefined,
        minHeight: compact ? 44 : undefined,
        paddingHorizontal: compact ? 4 : 7,
        paddingVertical: 4,
        borderRadius: 7,
        backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
      })}
    >
      {children}
    </Pressable>
  );
}

/**
 * Week navigation. The arrows carry a quiet count when the neighboring week
 * holds live cards, because a week you cannot see should not look empty.
 */
export function WeekToolbar({
  compact,
  theme,
  week,
  today,
  focusedDay,
  focusToday,
  prevCount,
  nextCount,
  trailing,
  onFocusTodayChange,
  onNavigate,
  onNavigateDay,
  onThisWeek,
}: {
  compact: boolean;
  theme: PluginTheme;
  week: string;
  today: string;
  focusedDay: string;
  focusToday: boolean;
  prevCount: number;
  nextCount: number;
  trailing?: ReactNode;
  onFocusTodayChange(value: boolean): void;
  onNavigate(delta: number): void;
  onNavigateDay(delta: number): void;
  onThisWeek(): void;
}) {
  const current = weekStart(today) === week;
  if (compact) {
    const target = { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" } as const;
    return (
      <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 6, paddingVertical: 4 }}>
        {focusToday ? (
          <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: 16, fontWeight: "600", paddingLeft: 8 }}>{dayLabel(today)}</Text>
        ) : (
          <>
            <Pressable accessibilityRole="button" accessibilityLabel="Go to previous week" style={target} onPress={() => onNavigate(-1)}>
              <Icon name="ChevronLeft" size={18} color={theme.colors.foreground} />
            </Pressable>
            <Text style={{ fontSize: 16, color: theme.colors.foreground, fontWeight: "600", textAlign: "center", flexShrink: 1 }}>{formatWeekRange(week)}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Go to next week" style={target} onPress={() => onNavigate(1)}>
              <Icon name="ChevronRight" size={18} color={theme.colors.foreground} />
            </Pressable>
            <View style={{ flex: 1 }} />
          </>
        )}
        <Pressable accessibilityRole="button" accessibilityLabel={focusToday ? "Week" : "Today"}
          style={{ ...target, paddingHorizontal: 8 }} onPress={() => onFocusTodayChange(!focusToday)}>
          <Text style={{ fontSize: 14, color: theme.colors.foreground, fontWeight: "500" }}>{focusToday ? "Week" : "Today"}</Text>
        </Pressable>
        {trailing}
      </View>
    );
  }
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 8,
        paddingHorizontal: 12,
        justifyContent: "space-between",
        paddingTop: 8,
        paddingBottom: 6,
      }}
    >
      {focusToday ? (
        <>
          <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>Today</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{dayLabel(today)}</Text>
        </>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {/* "Go to" keeps the nav arrows' names clear of the MoveBar's slide
              actions, which are also "Next week" while a move is armed. */}
          <ToolbarButton compact={compact} theme={theme} label="Go to previous week" onPress={() => onNavigate(-1)}>
            <Icon name="ChevronsLeft" size={14} color={theme.colors.foreground} />
            {prevCount > 0 ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{prevCount}</Text> : null}
          </ToolbarButton>
          <ToolbarButton compact={compact} theme={theme} label="Go to previous day" onPress={() => onNavigateDay(-1)}>
            <Icon name="ChevronLeft" size={14} color={theme.colors.foreground} />
          </ToolbarButton>
          <Text style={{ textAlign: "center", color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
            {current ? "This week" : formatWeekRange(week)}
          </Text>
          {current ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{formatWeekRange(week)}</Text> : null}
          <ToolbarButton compact={compact} theme={theme} label="Go to next day" onPress={() => onNavigateDay(1)}>
            <Icon name="ChevronRight" size={14} color={theme.colors.foreground} />
          </ToolbarButton>
          <ToolbarButton compact={compact} theme={theme} label="Go to next week" onPress={() => onNavigate(1)}>
            {nextCount > 0 ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{nextCount}</Text> : null}
            <Icon name="ChevronsRight" size={14} color={theme.colors.foreground} />
          </ToolbarButton>
          {!current || focusedDay !== today ? (
            <Pressable accessibilityRole="button" accessibilityLabel={current ? "Back to today" : "Back to this week"} onPress={onThisWeek} hitSlop={6}>
              <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "600" }}>Today</Text>
            </Pressable>
          ) : null}
        </View>
      )}
      <View style={{ flex: 1 }} />
      <View
        style={{
          flexDirection: "row",
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderRadius: 7,
          backgroundColor: theme.colors.surface1,
          overflow: "hidden",
        }}
      >
        {[
          { label: "Week", value: false },
          { label: "Today", value: true },
        ].map(({ label, value }, index) => {
          const selected = focusToday === value;
          return (
            <Pressable
              key={label}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              onPress={() => onFocusTodayChange(value)}
              style={{
                justifyContent: "center",
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderLeftWidth: index === 0 ? 0 : 1,
                borderLeftColor: theme.colors.border,
                backgroundColor: selected ? theme.colors.surface2 : theme.colors.surface1,
              }}
            >
              <Text style={{ color: selected ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {trailing}
    </View>
  );
}

/**
 * The one line that says what is in hand and where it can go: a picked-up
 * card, or a multi-selection. Its buttons are the slides (following day,
 * following week, back to the backlog), so the common pushes never need a
 * second gesture.
 */
export function MoveBar({
  compact,
  theme,
  message,
  hint,
  actions,
  onCancel,
  cancelLabel,
}: {
  compact: boolean;
  theme: PluginTheme;
  message: string;
  /** How to place by hand; differs between the grid and the chip strip. */
  hint: string;
  actions: { label: string; onPress(): void }[];
  onCancel(): void;
  cancelLabel: string;
}) {
  return (
    <View
      style={{
        marginHorizontal: 12,
        marginTop: 2,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.accent,
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 8,
      }}
    >
      <Text style={{ maxWidth: "100%", color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }} numberOfLines={1}>
        {message}
      </Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, flexShrink: 1 }} numberOfLines={1}>
        {hint}
      </Text>
      {actions.map((action) => (
        <Pressable
          key={action.label}
          accessibilityRole="button"
          accessibilityLabel={action.label}
          onPress={action.onPress}
          style={{ minHeight: compact ? 44 : undefined, justifyContent: "center", backgroundColor: theme.colors.accent, borderRadius: 6, paddingHorizontal: 9, paddingVertical: 3 }}
        >
          <Text style={{ color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" }}>{action.label}</Text>
        </Pressable>
      ))}
      <Pressable accessibilityRole="button" accessibilityLabel={cancelLabel} onPress={onCancel} style={{ minHeight: compact ? 44 : undefined, minWidth: 44, justifyContent: "center" }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{cancelLabel}</Text>
      </Pressable>
    </View>
  );
}

/**
 * The once-a-week kinship moment, which replaced the daily migration prompt:
 * unfinished cards from before this week, carried onto Monday, parked back
 * in the backlog, or left where they are.
 */
export function RolloverBanner({
  theme,
  count,
  onAnswer,
}: {
  theme: PluginTheme;
  count: number;
  onAnswer(choice: "monday" | "backlog" | "leave"): void;
}) {
  return (
    <MovePrompt
      theme={theme}
      count={count}
      scope="from before this week"
      primaryLabel="To Monday"
      primaryAccessibilityLabel="Move the unfinished cards onto Monday"
      onPrimary={() => onAnswer("monday")}
      onBacklog={() => onAnswer("backlog")}
      onLeave={() => onAnswer("leave")}
    />
  );
}

export function CarryBanner({
  theme,
  count,
  onAnswer,
}: {
  theme: PluginTheme;
  count: number;
  onAnswer(choice: "today" | "backlog" | "leave"): void;
}) {
  return (
    <MovePrompt
      theme={theme}
      count={count}
      scope="from earlier this week"
      primaryLabel="Move to today"
      primaryAccessibilityLabel="Move unfinished cards to today"
      onPrimary={() => onAnswer("today")}
      onBacklog={() => onAnswer("backlog")}
      onLeave={() => onAnswer("leave")}
    />
  );
}

function MovePrompt({
  theme,
  count,
  scope,
  primaryLabel,
  primaryAccessibilityLabel,
  onPrimary,
  onBacklog,
  onLeave,
}: {
  theme: PluginTheme;
  count: number;
  scope: string;
  primaryLabel: string;
  primaryAccessibilityLabel: string;
  onPrimary(): void;
  onBacklog(): void;
  onLeave(): void;
}) {
  return (
    <View
      style={{
        marginHorizontal: 12,
        marginTop: 2,
        padding: 10,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        gap: 8,
      }}
    >
      <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{count} unfinished {scope}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={primaryAccessibilityLabel}
          onPress={onPrimary}
          style={{ minHeight: 44, justifyContent: "center", backgroundColor: theme.colors.accent, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 5 }}
        >
          <Text style={{ color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" }}>{primaryLabel}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Move the unfinished cards to the backlog"
          onPress={onBacklog}
          style={{ minHeight: 44, justifyContent: "center", backgroundColor: theme.colors.surface2, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 5 }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>To backlog</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Leave the cards on their days"
          onPress={onLeave}
          style={{ minHeight: 44, justifyContent: "center", paddingVertical: 5, paddingHorizontal: 4 }}
        >
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Leave them</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** The week's columns as chips: the stacked layout's stand-in for the grid. */
export function DayStrip({
  theme,
  week,
  today,
  selected,
  onSelect,
}: {
  theme: PluginTheme;
  week: string;
  today: string;
  selected: string;
  onSelect(day: string): void;
}) {
  const strip = useRef<ScrollView>(null);
  const [width, setWidth] = useState(0);
  const chipWidth = Math.max(44, Math.floor((width - 12) / 7));
  useEffect(() => {
    const index = weekDays(week).indexOf(selected);
    strip.current?.scrollTo({ x: Math.max(0, (index + 0.5) * (chipWidth + 2) - width / 2), animated: false });
  }, [week, selected, chipWidth, width]);
  return (
    <ScrollView ref={strip} horizontal onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2, paddingVertical: 4 }}>
        {weekDays(week).map((day, index) => (
          <StripChip
            width={chipWidth}
            key={day}
            day={day}
            theme={theme}
            label={WEEKDAYS[index]}
            aside={day.slice(8)}
            isToday={day === today}
            isSelected={selected === day}
            onPress={() => onSelect(day)}
          />
        ))}
      </View>
    </ScrollView>
  );
}

function StripChip({
  width,
  day,
  theme,
  label,
  aside,
  isSelected,
  isToday = false,
  onPress,
}: {
  theme: PluginTheme;
  label: string;
  day: string;
  width: number;
  aside: string | null;
  isSelected: boolean;
  isToday?: boolean;
  onPress(): void;
}) {
  const drag = useCardDrag();
  const textColor = isSelected ? theme.colors.accentForeground : isToday ? theme.colors.foreground : theme.colors.foregroundMuted;
  return (
    <Pressable
      accessibilityRole="button"
      ref={drag.register({ kind: "shortcut", day })}
      accessibilityState={{ selected: isSelected }}
      accessibilityLabel={aside ? `${isToday ? "Today" : label} ${aside}` : label}
      onPress={onPress}
      style={{
        width,
        minHeight: 48,
        justifyContent: "center",
        alignItems: "center",
        gap: 2,
        paddingVertical: 4,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: isSelected || isToday ? theme.colors.accent : "transparent",
        backgroundColor: isSelected ? theme.colors.accent : "transparent",
      }}
    >
      <Text style={{ color: textColor, fontSize: 12, fontWeight: "600" }}>{label}</Text>
      {aside ? <Text style={{ color: textColor, fontSize: 11 }}>{aside}</Text> : null}
    </Pressable>
  );
}

export interface ColumnBodyProps {
  theme: PluginTheme;
  /** Null is the backlog. */
  day: string | null;
  dense: boolean;
  /** A card is picked up or a selection is live: empty column space becomes a drop target. */
  droppable: boolean;
  /** Today's column with nothing live: show the cleared-day note. */
  cleared: { done: number } | null;
  renderCard(card: BoardCard, options: RenderCardOptions): ReactNode;
  onArchiveAll(group: CardGroup): void;
  onOpenCard(cardId: string): void;
  onDrop(day: string | null): void;
}

/**
 * One column's contents, shared by the grid's day columns and the stacked
 * layout's single list: groups under their issue header, then the struck-
 * through foot. The whole body is the column's drop target; a row's own tap
 * is handled by the row.
 */
export function ColumnBody({
  theme,
  day,
  live,
  done,
  dense,
  droppable,
  cleared,
  renderCard,
  onArchiveAll,
  onOpenCard,
  onDrop,
}: ColumnBodyProps & { live: BoardCard[]; done: BoardCard[] }) {
  const [hovered, setHovered] = useState(false);
  const [showAllDone, setShowAllDone] = useState(false);
  const groups = useMemo(() => buildGroups(live), [live]);
  const drag = useCardDrag();
  const foot = showAllDone ? done : done.slice(0, DONE_PREVIEW);
  const hidden = done.length - foot.length;

  return (
    <Pressable
      ref={drag.register({ kind: "column", day })}
      // Deliberately not role="button": cards inside are buttons, and a
      // button cannot wrap one. Rows already name the column for keyboard
      // and screen-reader users; this surface catches the empty space.
      // While a card is in hand the surface is the only way to place it on
      // an empty column, so it gets a name instead of staying hidden.
      accessibilityElementsHidden={!droppable}
      importantForAccessibility={droppable ? "yes" : "no"}
      accessibilityLabel={droppable ? (day === null ? "Place card in Backlog" : `Place card on ${dayLabel(day)}`) : undefined}
      // Out of the tab order: this surface is mouse/touch only.
      tabIndex={-1}
      // Not `disabled` when nothing is in hand: RN-web would put
      // aria-disabled on this wrapper and every card inside would read as
      // disabled to screen readers. The guard keeps the no-op tap instead.
      onPress={() => {
        if (droppable && !drag.consumed()) onDrop(day);
      }}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{
        flex: 1,
        paddingHorizontal: 2,
        paddingTop: 4,
        paddingBottom: 4,
        ...(droppable
          ? {
              marginHorizontal: 4,
              marginBottom: 6,
              borderWidth: 1,
              borderRadius: 8,
              borderColor: hovered ? theme.colors.accent : theme.colors.border,
              borderStyle: hovered ? "solid" : "dashed",
              backgroundColor: hovered ? theme.colors.surface1 : "transparent",
            }
          : {}),
      }}
    >
      {cleared ? <ClearedNote theme={theme} done={cleared.done} /> : null}
      {groups.map((group) => {
        const header = showHeader(group);
        return (
          <View key={group.key ?? group.cards[0].id}>
            {header ? <GroupHeader theme={theme} group={group} dense={dense} onArchiveAll={() => onArchiveAll(group)} /> : null}
            {group.cards.map((card) => renderCard(card, { dense, grouped: header }))}
          </View>
        );
      })}
      {foot.length > 0 ? (
        <View style={{ marginTop: 6, paddingHorizontal: 4 }}>
          <View style={{ height: 1, backgroundColor: theme.colors.border, marginBottom: 4 }} />
          {foot.map((card) => (
            <DoneRow key={card.id} theme={theme} card={card} onOpen={() => onOpenCard(card.id)} />
          ))}
          {hidden > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Show ${hidden} more finished cards`}
              onPress={() => setShowAllDone(true)}
              hitSlop={4}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, paddingVertical: 2 }}>+{hidden} more</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );
}

/** The issue anchor above a task group; in a day column it stacks key and title. */
function GroupHeader({
  theme,
  group,
  dense,
  onArchiveAll,
}: {
  theme: PluginTheme;
  group: CardGroup;
  dense: boolean;
  onArchiveAll(): void;
}) {
  const title =
    group.issueTitle !== group.key ? (
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, flexShrink: 1 }} numberOfLines={1}>
        {group.issueTitle}
      </Text>
    ) : null;
  const status = group.status ? <Chip theme={theme} text={group.status} color={theme.colors.foregroundMuted} style={{ flexShrink: 1 }} /> : null;
  return (
    <View style={{ paddingHorizontal: dense ? 6 : 12, paddingTop: dense ? 6 : 10, paddingBottom: 2, gap: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: monoFont, fontWeight: "600" }}>{group.key}</Text>
        {!dense ? title : null}
        {!dense ? status : null}
        <View style={{ flex: 1 }} />
        <Pressable accessibilityRole="button" accessibilityLabel={`Archive all tasks for ${group.key}`} onPress={onArchiveAll} hitSlop={6}>
          <Icon name="Archive" size={13} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
      {dense && (title || status) ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {title}
          {status}
        </View>
      ) : null}
    </View>
  );
}

/** A finished card at its day's foot: still openable, no longer in the way. */
function DoneRow({ theme, card, onOpen }: { theme: PluginTheme; card: BoardCard; onOpen(): void }) {
  const key = card.source === "github" ? `${card.github?.repo}#${card.github?.number}` : card.jiraKey;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${card.title}, finished`} onPress={onOpen} hitSlop={2} style={{ paddingVertical: 2 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, textDecorationLine: "line-through" }} numberOfLines={1}>
        {key ? `${key} ` : ""}
        {card.title}
      </Text>
    </Pressable>
  );
}

/**
 * Today's column with nothing live: a finished day, not a blank one. The
 * check lands with a single settle, then holds still. Clearing the board is
 * its one earned celebration, so it never loops and respects reduce-motion.
 */
export function ClearedNote({ theme, done }: { theme: PluginTheme; done: number }) {
  const reduceMotion = useReduceMotion();
  const settle = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) {
      settle.setValue(1);
      return;
    }
    const animation = Animated.spring(settle, { toValue: 1, friction: 6, tension: 140, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [settle, reduceMotion]);

  return (
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6, paddingHorizontal: 6, paddingVertical: 8 }}>
      <Animated.View
        style={{
          width: 16,
          height: 16,
          borderRadius: 8,
          backgroundColor: theme.colors.statusSuccess,
          alignItems: "center",
          justifyContent: "center",
          opacity: settle,
          transform: [{ scale: settle.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
        }}
      >
        <Icon name="Check" size={10} color={theme.colors.surface0} />
      </Animated.View>
      <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>Day's clear</Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{done} done</Text>
    </View>
  );
}

export interface WeekGridProps {
  theme: PluginTheme;
  /** Monday of the visible week. */
  week: string;
  today: string;
  focusToday: boolean;
  /** Every card; columns pick out their own. */
  cards: BoardCard[];
  /** Width the grid may occupy; three or four readable days fill the viewport. */
  available: number;
  /** The day centered by day/week navigation and keyboard card moves. */
  focusedDay: string;
  droppable: boolean;
  onFocusDay(day: string): void;
  renderCard(card: BoardCard, options: RenderCardOptions): ReactNode;
  onArchiveAll(group: CardGroup): void;
  onOpenCard(cardId: string): void;
  onDrop(target: DropTarget): void;
}

export function WeekGrid({
  theme,
  week,
  today,
  focusToday,
  cards,
  available,
  focusedDay,
  droppable,
  onFocusDay,
  renderCard,
  onArchiveAll,
  onOpenCard,
  onDrop,
}: WeekGridProps) {
  const days = useMemo(() => (focusToday ? [today] : weekDays(week)), [focusToday, today, week]);
  const layout = dayGridLayout(available);
  const scroller = useRef<ScrollView>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ x: focusedDayOffset(days, focusedDay, layout), animated: false });
  }, [days, focusedDay, layout.dayWidth, layout.visibleDays]);

  if (focusToday) {
    const live = columnCards(cards, today);
    const done = doneOn(cards, today);
    return (
      <View style={{ flex: 1 }}>
        <DayHeader theme={theme} day={today} weekday="" isToday width={available} done={done.length} />
        <DragScrollView axis="grid" style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }}>
          <ColumnBody
            theme={theme}
            day={today}
            live={live}
            done={done}
            dense={false}
            droppable={droppable}
            cleared={live.length === 0 && done.length > 0 ? { done: done.length } : null}
            renderCard={renderCard}
            onArchiveAll={onArchiveAll}
            onOpenCard={onOpenCard}
            onDrop={(day) => onDrop({ day, rowIndex: null })}
          />
        </DragScrollView>
      </View>
    );
  }

  return (
    <DragScrollView
      scroller={scroller}
      axis="days"
      style={{ flex: 1 }}
      contentContainerStyle={{ flexDirection: "row", paddingRight: (layout.visibleDays - 1) * layout.dayWidth }}
      onMomentumScrollEnd={(event) => {
        const first = Math.max(0, Math.min(days.length - 1, Math.round(event.nativeEvent.contentOffset.x / layout.dayWidth)));
        onFocusDay(days[first]);
      }}
    >
      <View style={{ width: layout.total }}>
        <View style={{ flexDirection: "row", height: HEADER_HEIGHT }}>
          {days.map((day, index) => (
            <DayHeader
              key={day}
              theme={theme}
              day={day}
              weekday={WEEKDAYS[index]}
              isToday={day === today}
              width={layout.dayWidth}
              done={doneOn(cards, day).length}
            />
          ))}
        </View>
        <DragScrollView axis="grid" style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }}>
          <View style={{ flexGrow: 1, flexDirection: "row", alignItems: "stretch" }}>
            {days.map((day) => (
              <Column
                key={day}
                theme={theme}
                cards={cards}
                day={day}
                width={layout.dayWidth}
                droppable={droppable}
                emphasized={day === today}
                // Today is the glance's landing spot; its siblings recede a step.
                dimmed={day !== today && !droppable}
                renderCard={renderCard}
                onArchiveAll={onArchiveAll}
                onOpenCard={onOpenCard}
                onDrop={onDrop}
              />
            ))}
          </View>
        </DragScrollView>
      </View>
    </DragScrollView>
  );
}

function DayHeader({
  theme,
  day,
  weekday,
  isToday,
  width,
  done,
}: {
  theme: PluginTheme;
  day: string;
  weekday: string;
  isToday: boolean;
  width: number;
  done: number;
}) {
  const date = day.slice(8);
  const tint = isToday ? theme.colors.foreground : theme.colors.foregroundMuted;
  return (
    <View
      style={{
        width,
        height: HEADER_HEIGHT,
        justifyContent: "flex-end",
        paddingHorizontal: 8,
        paddingBottom: 4,
        borderBottomWidth: isToday ? 2 : 1,
        borderBottomColor: isToday ? theme.colors.accent : theme.colors.border,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 5 }}>
        <Text style={{ color: tint, fontSize: 11, fontWeight: "600", letterSpacing: 0.3 }}>{isToday ? "Today" : weekday}</Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{date}</Text>
        {done > 0 ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
            <Icon name="Check" size={11} color={theme.colors.statusSuccess} />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{done} done</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

function Column({
  theme,
  cards,
  day,
  width,
  droppable,
  emphasized,
  dimmed,
  renderCard,
  onArchiveAll,
  onOpenCard,
  onDrop,
}: Omit<WeekGridProps, "week" | "today" | "focusToday" | "available" | "focusedDay" | "onFocusDay"> & {
  day: string | null;
  width: number;
  emphasized: boolean;
  dimmed: boolean;
}) {
  const live = useMemo(() => columnCards(cards, day), [cards, day]);
  const done = useMemo(() => (day === null ? [] : doneOn(cards, day)), [cards, day]);
  const cleared = emphasized && live.length === 0 && done.length > 0 ? { done: done.length } : null;
  return (
    <View
      style={{
        width,
        opacity: dimmed ? 0.8 : 1,
      }}
    >
      <ColumnBody
        theme={theme}
        day={day}
        live={live}
        done={done}
        dense={false}
        droppable={droppable}
        cleared={cleared}
        renderCard={renderCard}
        onArchiveAll={onArchiveAll}
        onOpenCard={onOpenCard}
        // Empty column space means "this column"; a row's own tap carries the row index.
        onDrop={(columnDay) => onDrop({ day: columnDay, rowIndex: null })}
      />
    </View>
  );
}

/** The stacked layout's column title: what the chip strip selected. */
export function ColumnHeading({
  theme,
  title,
  subtitle,
  done,
}: {
  theme: PluginTheme;
  title: string;
  subtitle: string | null;
  done: number;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4, gap: 8 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600", letterSpacing: 0.4 }}>{title}</Text>
      {subtitle ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{subtitle}</Text> : null}
      {done > 0 ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
          <Icon name="Check" size={11} color={theme.colors.statusSuccess} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{done} done</Text>
        </View>
      ) : null}
    </View>
  );
}

/** The first-run state: the board is empty, so teach the ritual instead of drawing eight empty columns. */
export function EmptyBoard({
  theme,
  channelName,
  onAddFromChannel,
  onNewPrompt,
}: {
  theme: PluginTheme;
  channelName: string | null;
  onAddFromChannel(): void;
  onNewPrompt(): void;
}) {
  return (
    <View style={{ padding: 24, gap: 8 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>What's this week?</Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
        Save a task to Backlog or choose Today as you type. To reschedule, tap the grip and choose a day.
      </Text>
      <EmptyDiagram theme={theme} />
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, paddingTop: 4 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={channelName ? `Add from ${channelName}` : "Choose integrations"}
          onPress={onAddFromChannel}
          style={{ minHeight: 44, justifyContent: "center", backgroundColor: theme.colors.accent, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 }}
        >
          <Text style={{ color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" }}>
            {channelName ? `Add from ${channelName}` : "Choose integrations"}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New prompt card"
          onPress={onNewPrompt}
          style={{ minHeight: 44, justifyContent: "center", paddingVertical: 6, paddingHorizontal: 8 }}
        >
          <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "600" }}>New prompt card</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** The core gesture in three boxes: a card leaves the Backlog and lands on Today. */
function EmptyDiagram({ theme }: { theme: PluginTheme }) {
  const column = {
    width: 52,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: 5,
    gap: 4,
  } as const;
  const card = { height: 12, borderRadius: 3, backgroundColor: theme.colors.surface2 } as const;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14 }}>
      <View style={column}>
        <Text style={{ fontSize: 8, color: theme.colors.foregroundMuted }}>Backlog</Text>
        <View style={card} />
        <View style={{ ...card, backgroundColor: theme.colors.accent }} />
        <View style={card} />
      </View>
      <Icon name="ChevronRight" size={16} color={theme.colors.foregroundMuted} />
      <View style={{ ...column, borderColor: theme.colors.accent }}>
        <Text style={{ fontSize: 8, color: theme.colors.foregroundMuted }}>Today</Text>
        <View style={{ ...card, backgroundColor: theme.colors.accent }} />
      </View>
    </View>
  );
}
