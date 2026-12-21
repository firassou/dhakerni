import { TOMBSTONE_DAYS, type ListsDoc, type WireItem } from "./schema";

const time = (s: string) => Date.parse(s);
const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * One record per id, the one edited last. A tie keeps `a`'s. The result is sorted by id (creation order, see
 * `newListId`), so merging the same two sides in either order gives the same array.
 */
export function mergeById<T extends { id: string; updatedAt: string }>(
  a: readonly T[],
  b: readonly T[],
): T[] {
  const out = new Map<string, T>();
  for (const r of a) out.set(r.id, r);
  for (const r of b) {
    const cur = out.get(r.id);
    if (!cur || time(r.updatedAt) > time(cur.updatedAt)) out.set(r.id, r);
  }
  return [...out.values()].sort(byId);
}

export function mergeLists<I extends WireItem>(a: ListsDoc<I>, b: ListsDoc<I>): ListsDoc<I> {
  return { lists: mergeById(a.lists, b.lists), items: mergeById(a.items, b.items) };
}

/**
 * Forgets deletions older than TOMBSTONE_DAYS. A phone offline for longer than that can bring such a record
 * back; accepted (see the design notes).
 */
export function pruneTombstones<I extends WireItem>(doc: ListsDoc<I>, now: Date): ListsDoc<I> {
  const cutoff = now.getTime() - TOMBSTONE_DAYS * 86_400_000;
  const keep = (r: { deleted: boolean; updatedAt: string }) =>
    !r.deleted || time(r.updatedAt) >= cutoff;
  return { lists: doc.lists.filter(keep), items: doc.items.filter(keep) };
}

export function liveItems<I extends WireItem>(doc: ListsDoc<I>, listId: string): I[] {
  return doc.items.filter((i) => i.listId === listId && !i.deleted);
}
