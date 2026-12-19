import { useCallback, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { reminderGroups } from "./reminder-groups";
import { remindersRpc } from "../shared/capture-rpc";
import { importedCards, referenceKey } from "../shared/imports";
import { newCardId } from "../shared/settings";
import { Action, CaptureModal, Choice, Field, useCaptureRead, type SheetProps } from "./capture-ui";

function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id];
}

export function RemindersSheet({ theme, board, onClose, onOpenCard, onImported }: SheetProps) {
  const { colors } = theme;
  const rpc = useRpc(remindersRpc);
  const [lists, setLists] = useState(board.values.reminderLists ?? []);
  const [setup, setSetup] = useState(!onOpenCard || !lists.length);
  const [selected, setSelected] = useState<string[]>([]);
  const [include, setInclude] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [listId, setListId] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [descending, setDescending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { data, error, retry } = useCaptureRead(useCallback(() => rpc({ setup }), [rpc, setup]));
  const groups = useMemo(
    () => (data && !setup ? reminderGroups(data, query, descending) : []),
    [data, setup, query, descending],
  );
  if (data?.permission) {
    const permission = data.permission;
    async function requestAccess() {
      setSaving(true);
      try {
        const result = await rpc({ setup: true, authorize: true });
        setFailure(result.permission?.message ?? null);
        if (!result.permission || !result.permission.requestable) retry();
      } catch {
        setFailure("Check the permission prompt on your Mac and retry.");
      } finally {
        setSaving(false);
      }
    }
    return (
      <CaptureModal
        theme={theme}
        title="Reminders access"
        onClose={onClose}
        footer={
          <>
            <Action
              theme={theme}
              label="Retry"
              disabled={saving}
              onPress={() => {
                setFailure(null);
                retry();
              }}
            />
            {permission.requestable && (
              <Action
                theme={theme}
                label={saving ? "Waiting for Mac…" : "Request access"}
                disabled={saving || board.offline}
                onPress={requestAccess}
                primary
              />
            )}
          </>
        }
      >
        <Text selectable style={{ color: colors.foreground, fontSize: 14, lineHeight: 21 }}>
          {failure ?? permission.message}
        </Text>
      </CaptureModal>
    );
  }
  const imported = importedCards(board.values.cards);
  const chosen = data?.lists.filter((list) => lists.includes(list.id)).map((list) => list.id) ?? [];
  const current = groups.find((group) => group.id === listId);
  const visible = (current ? [current] : groups).filter((group) => group.items.length);
  const count = groups.reduce((sum, group) => sum + group.items.length, 0);
  const options = [
    { id: "", title: "All lists", count },
    ...groups.map(({ id, title, items }) => ({ id, title, count: items.length })),
  ];
  const filterLabel = current ? current.title + " · " + current.items.length : "All lists · " + count;
  const picks = data?.items.filter((item) => selected.includes(item.id)) ?? [];
  const hidden = picks.length - visible.reduce(
    (sum, group) => sum + group.items.filter((item) => selected.includes(item.id)).length,
    0,
  );

  async function save() {
    setSaving(true);
    const reason = setup
      ? await board.saveReminderLists(chosen)
      : await board.importItems(
          picks.map(({ notes, listId: _listId, ...item }) => ({
            reference: include.includes(item.id) ? { ...item, notes } : item,
            cardId: newCardId(),
            title: item.title,
            createdAt: new Date().toISOString(),
          })),
        );
    setSaving(false);
    setFailure(reason);
    if (reason) return;
    if (setup && onOpenCard) {
      setLists(chosen);
      setSetup(false);
    } else {
      if (!setup) onImported?.();
      onClose();
    }
  }

  const muted = { color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 };
  return (
    <CaptureModal
      theme={theme}
      title={setup ? "Choose reminder lists" : "Apple Reminders"}
      onClose={onClose}
      error={failure || error}
      scrollKey={filterOpen ? "filter" : JSON.stringify([setup, listId, descending])}
      header={
        setup ? (
          <Text style={muted}>Choose lists on this Mac. Original reminders stay untouched.</Text>
        ) : (
          <>
            <Field theme={theme} label="Search reminders" value={query} onChangeText={setQuery} />
            {groups.length > 1 && (
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={"Filter by list, " + filterLabel}
                  aria-expanded={filterOpen}
                  onPress={() => setFilterOpen(!filterOpen)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    flexDirection: "row",
                    gap: 8,
                    alignItems: "center",
                    backgroundColor: colors.surface1,
                    borderWidth: 1,
                    borderRadius: 8,
                    borderColor: current || filterOpen ? colors.accent : colors.border,
                    paddingHorizontal: 12,
                  }}
                >
                  <Icon name="ListFilter" size={16} color={colors.foregroundMuted} />
                  <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground, fontSize: 14 }}>
                    {filterLabel}
                  </Text>
                  <Icon name={filterOpen ? "ChevronUp" : "ChevronDown"} size={15} color={colors.foregroundMuted} />
                </Pressable>
                {current && !filterOpen ? (
                  <Action theme={theme} label="All lists" onPress={() => setListId("")} />
                ) : (
                  <Action
                    theme={theme}
                    label={descending ? "Lists Z–A" : "Lists A–Z"}
                    onPress={() => setDescending(!descending)}
                  />
                )}
              </View>
            )}
            {hidden > 0 && !filterOpen && (
              <Text style={muted}>{hidden} selected outside this view</Text>
            )}
          </>
        )
      }
      footer={
        <>
          {!setup && (
            <Action
              theme={theme}
              label="Choose lists"
              disabled={saving}
              onPress={() => {
                setFilterOpen(false);
                setListId("");
                setQuery("");
                setExpanded([]);
                setSelected([]);
                setInclude([]);
                setFailure(null);
                setSetup(true);
              }}
            />
          )}
          {error ? (
            <Action theme={theme} label="Retry" onPress={retry} />
          ) : (
            <Action
              theme={theme}
              primary
              label={setup ? "Save lists" : "Add to Backlog" + (picks.length ? " (" + picks.length + ")" : "")}
              disabled={board.offline || saving || !(setup ? chosen.length : picks.length)}
              onPress={save}
            />
          )}
        </>
      }
    >
      {!data && !error && <Text style={muted}>Reading Reminders…</Text>}
      {setup &&
        data?.lists.map((list) => (
          <Choice
            key={list.id}
            theme={theme}
            label={list.title}
            checked={lists.includes(list.id)}
            onPress={() => setLists(toggle(lists, list.id))}
          />
        ))}
      {filterOpen && options.map((option) => (
        <Pressable
          key={option.id}
          accessibilityRole="button"
          aria-selected={option.id === listId}
          onPress={() => {
            setListId(option.id);
            setFilterOpen(false);
          }}
          style={({ pressed }) => ({
            flexDirection: "row",
            gap: 10,
            alignItems: "center",
            minHeight: 42,
            borderRadius: 8,
            paddingHorizontal: 12,
            backgroundColor: pressed || option.id === listId ? colors.surface2 : undefined,
          })}
        >
          <Text style={{ flex: 1, color: colors.foreground, fontSize: 14 }}>{option.title}</Text>
          <Text style={muted}>{option.count}</Text>
          {option.id === listId && <Icon name="Check" size={16} color={colors.accent} />}
        </Pressable>
      ))}
      {data && !filterOpen && (setup ? !data.lists.length : !visible.length) && (
        <Text style={muted}>{setup ? "No lists available on this Mac." : "No matching incomplete reminders."}</Text>
      )}
      {!filterOpen && visible.map((group) => (
        <View key={group.id}>
          {!current && groups.length > 1 && (
            <Text
              accessibilityRole="header"
              style={{ color: colors.foreground, fontWeight: "600", fontSize: 14, paddingVertical: 6 }}
            >
              {group.title} · {group.items.length}
            </Text>
          )}
          {group.items.map((item) => {
            const existing = imported.get(referenceKey(item));
            const detail = [
              groups.length === 1 && item.list,
              item.dueDate && "Due " + new Date(item.dueDate).toLocaleDateString(),
              existing?.archivedAt && "Archived, select to import again",
            ]
              .filter(Boolean)
              .join(" · ");
            const open = expanded.includes(item.id);
            const active = existing && !existing.archivedAt;
            return (
              <View key={item.id} style={{ gap: 6, paddingVertical: 8, borderBottomWidth: 1, borderColor: colors.border }}>
                {active ? (
                  <>
                    <Text style={{ color: colors.foreground }}>{item.title}</Text>
                    {detail ? <Text style={muted}>{detail}</Text> : null}
                    <Action
                      theme={theme}
                      label="Already added · Open card"
                      onPress={() => {
                        onClose();
                        onOpenCard?.(existing.id);
                      }}
                    />
                  </>
                ) : (
                  <Choice
                    theme={theme}
                    label={item.title}
                    subtitle={detail}
                    checked={selected.includes(item.id)}
                    onPress={() => setSelected(toggle(selected, item.id))}
                  />
                )}
                {item.notes && !active ? (
                  <>
                    <View style={{ alignSelf: "flex-start" }}>
                      <Action
                        theme={theme}
                        label={open ? "Hide notes" : "View notes"}
                        onPress={() => setExpanded(toggle(expanded, item.id))}
                      />
                    </View>
                    {open && (
                      <Text selectable style={muted}>
                        {item.notes}
                      </Text>
                    )}
                    {(open || include.includes(item.id)) && (
                      <Choice
                        theme={theme}
                        label="Include notes"
                        checked={include.includes(item.id)}
                        onPress={() => setInclude(toggle(include, item.id))}
                      />
                    )}
                  </>
                ) : null}
              </View>
            );
          })}
        </View>
      ))}
    </CaptureModal>
  );
}
