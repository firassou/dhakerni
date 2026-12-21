import { mergeLists } from "./merge";
import {
  MAX_LIST_NAME,
  MAX_TITLE,
  newListId,
  type ListsDoc,
  type SharedItem,
  type SharedList,
} from "./schema";

/**
 * The phone's copy of the shared lists, and every change a person can make to it. All pure: each takes the
 * state and `now`, and returns the new state. A change stamps `updatedAt` and puts the record's id in
 * `dirty`, the queue of what still has to be sent (sync.ts). `seen` holds the partner's items already shown.
 */
export interface LocalLists {
  lists: SharedList[];
  items: SharedItem[];
  dirty: string[];
  seen: string[];
}

export const emptyLists = (): LocalLists => ({ lists: [], items: [], dirty: [], seen: [] });

const addDirty = (dirty: readonly string[], ids: readonly string[]) => [
  ...new Set([...dirty, ...ids]),
];

const cleanName = (name: string) => name.trim().slice(0, MAX_LIST_NAME).trim();

export function createList(
  s: LocalLists,
  name: string,
  now: Date,
): { state: LocalLists; list: SharedList } {
  const clean = cleanName(name);
  if (!clean) throw new Error("empty list name");
  const list: SharedList = {
    id: newListId(now),
    name: clean,
    updatedAt: now.toISOString(),
    deleted: false,
  };
  return { state: { ...s, lists: [...s.lists, list], dirty: addDirty(s.dirty, [list.id]) }, list };
}

function editLists(s: LocalLists, ids: Set<string>, fn: (l: SharedList) => SharedList) {
  const changed: string[] = [];
  const lists = s.lists.map((l) => {
    if (!ids.has(l.id)) return l;
    changed.push(l.id);
    return fn(l);
  });
  return { lists, changed };
}

function editItems(
  s: LocalLists,
  pick: (i: SharedItem) => boolean,
  fn: (i: SharedItem) => SharedItem,
) {
  const changed: string[] = [];
  const items = s.items.map((i) => {
    if (!pick(i)) return i;
    changed.push(i.id);
    return fn(i);
  });
  return { items, changed };
}

export function renameList(s: LocalLists, id: string, name: string, now: Date): LocalLists {
  const clean = cleanName(name);
  if (!clean) return s;
  const { lists, changed } = editLists(s, new Set([id]), (l) => ({
    ...l,
    name: clean,
    updatedAt: now.toISOString(),
  }));
  return { ...s, lists, dirty: addDirty(s.dirty, changed) };
}

/** Deletes the list and every item still on it (so Undo can bring both back with `restore`). */
export function removeList(s: LocalLists, id: string, now: Date): LocalLists {
  const stamp = now.toISOString();
  const l = editLists(s, new Set([id]), (x) => ({ ...x, deleted: true, updatedAt: stamp }));
  const i = editItems(
    s,
    (x) => x.listId === id && !x.deleted,
    (x) => ({ ...x, deleted: true, updatedAt: stamp }),
  );
  return {
    ...s,
    lists: l.lists,
    items: i.items,
    dirty: addDirty(s.dirty, [...l.changed, ...i.changed]),
  };
}

/** Trims each title, drops blank ones, caps the rest at MAX_TITLE. Returns the items it made. */
export function addItems(
  s: LocalLists,
  listId: string,
  titles: readonly string[],
  now: Date,
): { state: LocalLists; added: SharedItem[] } {
  const stamp = now.toISOString();
  const added: SharedItem[] = titles
    .map((t) => t.trim().slice(0, MAX_TITLE).trim())
    .filter(Boolean)
    .map((title) => ({
      id: newListId(now),
      listId,
      title,
      done: false,
      updatedAt: stamp,
      deleted: false,
      by: "me" as const,
    }));
  return {
    state: {
      ...s,
      items: [...s.items, ...added],
      dirty: addDirty(
        s.dirty,
        added.map((i) => i.id),
      ),
    },
    added,
  };
}

export function toggleItem(s: LocalLists, id: string, now: Date): LocalLists {
  const { items, changed } = editItems(
    s,
    (i) => i.id === id,
    (i) => ({ ...i, done: !i.done, updatedAt: now.toISOString() }),
  );
  return { ...s, items, dirty: addDirty(s.dirty, changed) };
}

export function removeItem(s: LocalLists, id: string, now: Date): LocalLists {
  const { items, changed } = editItems(
    s,
    (i) => i.id === id && !i.deleted,
    (i) => ({ ...i, deleted: true, updatedAt: now.toISOString() }),
  );
  return { ...s, items, dirty: addDirty(s.dirty, changed) };
}

/** Deletes the ticked items of one list. Returns their ids, for Undo. */
export function clearTicked(
  s: LocalLists,
  listId: string,
  now: Date,
): { state: LocalLists; cleared: string[] } {
  const { items, changed } = editItems(
    s,
    (i) => i.listId === listId && i.done && !i.deleted,
    (i) => ({ ...i, deleted: true, updatedAt: now.toISOString() }),
  );
  return { state: { ...s, items, dirty: addDirty(s.dirty, changed) }, cleared: changed };
}

/** Undo: brings deleted lists and items back. */
export function restore(s: LocalLists, ids: readonly string[], now: Date): LocalLists {
  const want = new Set(ids);
  const stamp = now.toISOString();
  const l = editLists(
    { ...s, lists: s.lists },
    new Set(s.lists.filter((x) => want.has(x.id) && x.deleted).map((x) => x.id)),
    (x) => ({ ...x, deleted: false, updatedAt: stamp }),
  );
  const i = editItems(
    s,
    (x) => want.has(x.id) && x.deleted,
    (x) => ({ ...x, deleted: false, updatedAt: stamp }),
  );
  return {
    ...s,
    lists: l.lists,
    items: i.items,
    dirty: addDirty(s.dirty, [...l.changed, ...i.changed]),
  };
}

export function markSeen(s: LocalLists, ids: readonly string[]): LocalLists {
  const fresh = ids.filter((id) => !s.seen.includes(id));
  return fresh.length ? { ...s, seen: [...s.seen, ...fresh] } : s;
}

/**
 * Takes in what the server holds. A local edit newer than the server's (or one the server has not seen yet)
 * is kept, and stays in `dirty` until it is sent. `seen` forgets items that no longer exist.
 */
export function applyRemote(s: LocalLists, remote: ListsDoc<SharedItem>): LocalLists {
  const merged = mergeLists<SharedItem>({ lists: s.lists, items: s.items }, remote);
  const ids = new Set(merged.items.map((i) => i.id));
  return { ...merged, dirty: s.dirty, seen: s.seen.filter((id) => ids.has(id)) };
}
