import type { ParsedListAdd } from "../ai/schema";
import { getPairing } from "../partner/partner";
import { matchList } from "./match";
import { addItems, createList, removeItem, removeList } from "./ops";
import { MAX_LISTS } from "./schema";
import { loadLists, updateLists } from "./store";
import { syncNow } from "./sync";

/** The names the parser may put things on: only while paired (else such a sentence is a normal task). */
export async function listNamesForParse(): Promise<string[] | undefined> {
  if (!(await getPairing().catch(() => null))) return undefined;
  const s = await loadLists();
  return s.lists
    .filter((l) => !l.deleted)
    .map((l) => l.name)
    .slice(0, MAX_LISTS);
}

/**
 * "Add milk and eggs to groceries": each thing goes on the list the spoken name stands for, or on a new list
 * made with that name. One Undo takes the items off and removes the lists this made.
 */
export async function applyListAdds(
  adds: readonly ParsedListAdd[],
  now: Date = new Date(),
): Promise<{ summary: { list: string; count: number }[]; undo: () => Promise<void> }> {
  const madeLists: string[] = [];
  const madeItems: string[] = [];
  const summary: { list: string; count: number }[] = [];
  await updateLists((start) => {
    let s = start;
    for (const add of adds) {
      if (!add.items.some((i) => i.trim())) continue;
      let list = matchList(add.list, s.lists);
      if (!list) {
        if (!add.list.trim()) continue;
        const made = createList(s, add.list, now);
        s = made.state;
        list = made.list;
        madeLists.push(list.id);
      }
      const r = addItems(s, list.id, add.items, now);
      s = r.state;
      madeItems.push(...r.added.map((i) => i.id));
      const prev = summary.find((x) => x.list === list.name);
      if (prev) prev.count += r.added.length;
      else summary.push({ list: list.name, count: r.added.length });
    }
    return s;
  });
  if (summary.length) void syncNow().catch(() => {});
  const undo = async () => {
    await updateLists((start) => {
      const at = new Date();
      let s = start;
      for (const id of madeItems) s = removeItem(s, id, at);
      for (const id of madeLists) s = removeList(s, id, at);
      return s;
    });
    void syncNow().catch(() => {});
  };
  return { summary, undo };
}
