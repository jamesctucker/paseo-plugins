import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { projectsRpc } from "../shared/capture-rpc";
import { importedCards, referenceKey, type ProjectAction } from "../shared/imports";
import { newCardId } from "../shared/settings";
import { Action, CaptureModal, Choice, Field, useCaptureRead, type SheetProps } from "./capture-ui";

export function ProjectsSheet({ theme, board, onClose, onOpenCard, onImported }: SheetProps) {
  const config = board.values.projectFolder;
  const [workspaceId, setWorkspace] = useState(config?.workspaceId ?? "");
  const [folder, setFolder] = useState(config?.folder ?? "");
  const [setup, setSetup] = useState(!config);
  const [item, setItem] = useState<ProjectAction>();
  const [title, setTitle] = useState("");
  const [attach, setAttach] = useState(false);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const rpc = useRpc(projectsRpc);
  const { data, error, retry } = useCaptureRead(useCallback(() => rpc({ setup }), [rpc, setup]));
  const { colors } = theme;
  const muted = { color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 };
  const imported = importedCards(board.values.cards);
  const matches = (text: string) => text.toLowerCase().includes(query.toLowerCase().trim());
  const cards = board.values.cards.filter((card) => !card.archivedAt && matches([card.jiraKey, card.title].join(" ")));
  const workspaces = data?.workspaces.filter((w) => matches(w.path)) ?? [];
  const items = data?.items.filter((ref) => matches(ref.project + " " + ref.title)) ?? [];

  async function save(target?: string, source = { workspaceId, folder: folder.trim() }) {
    setSaving(true);
    try {
      if (item) {
        const reason = await board.importItems([
          {
            cardId: target ?? newCardId(),
            title: title.trim(),
            createdAt: new Date().toISOString(),
            attach: !!target,
            reference: item,
          },
        ]);
        if (reason) setFailure(reason);
        else {
          onImported?.(target);
          onClose();
        }
        return;
      }
      await rpc({ setup: true, validate: source });
      const reason = await board.saveProjectFolder(source.workspaceId, source.folder);
      if (reason) setFailure(reason);
      else {
        setWorkspace(source.workspaceId);
        setFolder(source.folder);
        setQuery("");
        setFailure(null);
        setSetup(false);
      }
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  }

  const back = (
    <Action
      theme={theme}
      label="Back"
      disabled={saving}
      onPress={() => {
        setFailure(null);
        setQuery("");
        if (attach) setAttach(false);
        else setItem(undefined);
      }}
    />
  );

  if (item)
    return (
      <CaptureModal
        theme={theme}
        title={attach ? "Attach to existing card" : item.project}
        onClose={onClose}
        error={failure}
        footer={
          <>
            {back}
            {!attach && (
              <Action
                theme={theme}
                primary
                label="Add to Backlog"
                disabled={saving || board.offline || !title.trim()}
                onPress={() => save()}
              />
            )}
          </>
        }
      >
        <Text selectable style={muted}>
          {item.path}
        </Text>
        <Text selectable style={{ color: colors.foreground, fontSize: 14 }}>
          {item.title}
        </Text>
        {attach ? (
          <>
            <Field theme={theme} label="Search active cards" value={query} onChangeText={setQuery} />
            {!cards.length && <Text style={muted}>No matching active cards.</Text>}
            {cards.map((card) => (
              <Action
                key={card.id}
                theme={theme}
                label={[card.jiraKey, card.title].filter(Boolean).join(" · ")}
                disabled={saving || board.offline}
                onPress={() => save(card.id)}
              />
            ))}
          </>
        ) : (
          <>
            <Text style={muted}>Task title</Text>
            <Field theme={theme} label="Task title" value={title} onChangeText={setTitle} />
            <Action
              theme={theme}
              label="Attach to existing card"
              disabled={saving}
              onPress={() => {
                setQuery("");
                setAttach(true);
              }}
            />
          </>
        )}
      </CaptureModal>
    );

  return (
    <CaptureModal
      theme={theme}
      title={setup ? "Markdown projects" : "Project next actions"}
      onClose={onClose}
      error={failure || error}
      header={
        <>
          {setup && (
            <>
              <Text style={muted}>
                Choose a suggested project folder below or select a workspace and enter a relative path.
              </Text>
              <Field theme={theme} label="Relative project folder" value={folder} onChangeText={setFolder} />
            </>
          )}
          <Field
            theme={theme}
            label={setup ? "Find workspace" : "Search next actions"}
            value={query}
            onChangeText={setQuery}
          />
        </>
      }
      footer={
        <>
          {error && <Action theme={theme} label="Retry" onPress={retry} />}
          {setup ? (
            <Action
              theme={theme}
              label="Save and show projects"
              primary
              disabled={saving || board.offline || !folder.trim() || !data?.workspaces.some((w) => w.id === workspaceId)}
              onPress={() => save()}
            />
          ) : (
            <Action
              theme={theme}
              label="Change folder"
              onPress={() => {
                setQuery("");
                setSetup(true);
              }}
            />
          )}
        </>
      }
    >
      {!data && !error && <Text style={muted}>Reading projects…</Text>}
      {data && setup && !workspaces.length && <Text style={muted}>No matching open workspaces.</Text>}
      {setup && workspaces.some((w) => w.suggestedFolder) && (
        <>
          <Text style={muted}>Suggested project folders</Text>
          {workspaces.map(
            ({ id, path, suggestedFolder }) =>
              suggestedFolder && (
                <View key={id} style={{ gap: 4, paddingBottom: 8 }}>
                  <Text style={muted}>{path}</Text>
                  <Action
                    theme={theme}
                    label={"Use " + suggestedFolder}
                    primary
                    disabled={board.offline || saving}
                    onPress={() => save(undefined, { workspaceId: id, folder: suggestedFolder })}
                  />
                </View>
              ),
          )}
          <Text style={muted}>Or select a workspace</Text>
        </>
      )}
      {setup &&
        workspaces.map((w) => (
          <Choice
            key={w.id}
            theme={theme}
            label={w.path}
            checked={w.id === workspaceId}
            onPress={() => setWorkspace(w.id)}
          />
        ))}
      {data && !setup && (
        <Text style={muted}>
          {folder} · {items.length} active {items.length === 1 ? "project" : "projects"} with a next action
        </Text>
      )}
      {data && !setup && !items.length && (
        <Text style={muted}>
          {query ? "No matching projects." : "Check the folder and the status and next-action fields in 00 Top Note.md."}
        </Text>
      )}
      {!setup &&
        items.map((ref) => {
          const existing = imported.get(referenceKey(ref));
          return (
            <View key={ref.path} style={{ paddingVertical: 10, gap: 6, borderBottomWidth: 1, borderColor: colors.border }}>
              <Text style={{ color: colors.foreground, fontWeight: "600" }}>
                {[ref.project, ref.priority].filter(Boolean).join(" · ")}
              </Text>
              <Text style={{ color: colors.foreground, fontSize: 14 }}>{ref.title}</Text>
              <Text selectable style={muted}>
                {ref.path}
              </Text>
              {existing && !existing.archivedAt ? (
                <Action
                  theme={theme}
                  label="Already added · Open card"
                  onPress={() => {
                    onClose();
                    onOpenCard?.(existing.id);
                  }}
                />
              ) : (
                <Action
                  theme={theme}
                  label={existing ? "Archived · Import again" : "Use next action"}
                  onPress={() => {
                    setItem(ref);
                    setTitle(ref.title);
                  }}
                />
              )}
            </View>
          );
        })}
    </CaptureModal>
  );
}
