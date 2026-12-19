import type { RpcOutput } from "@getpaseo/plugin";
import type { remindersRpc } from "../shared/capture-rpc";

type Results = RpcOutput<typeof remindersRpc>;

export function reminderGroups({ lists, items }: Results, query: string, descending: boolean) {
  const search = query.trim().toLowerCase();
  const byList = new Map<string, Results["items"]>();
  for (const list of lists) byList.set(list.id, []);
  for (const item of items) {
    if (search && ![item.title, item.list, item.notes].join(" ").toLowerCase().includes(search)) continue;
    byList.get(item.listId)?.push(item);
  }

  // Number duplicate names before sorting so the labels stay stable when the order changes.
  const occurrences = new Map<string, number>();
  const groups = lists.map(({ id, title }) => {
    const ordinal = (occurrences.get(title) ?? 0) + 1;
    occurrences.set(title, ordinal);
    return { id, title: ordinal === 1 ? title : title + " (" + ordinal + ")", items: byList.get(id) ?? [] };
  });
  return groups.sort((a, b) => (descending ? -1 : 1) * a.title.localeCompare(b.title, undefined, { numeric: true }));
}
