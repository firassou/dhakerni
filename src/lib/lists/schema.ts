import { z } from "zod";

/**
 * Shared lists: shopping-style lists that two paired people both add to and tick off. The server holds one
 * encrypted copy per couple; each phone keeps its own and the two are merged by `mergeLists` (merge.ts),
 * newest edit wins per list or item. A deletion is kept as a tombstone (`deleted: true`) so it can win too.
 */

export const MAX_LISTS = 20;
export const MAX_ITEMS = 500;
export const MAX_CHANGES = 200;
export const TOMBSTONE_DAYS = 30;
export const MAX_TITLE = 120;
export const MAX_LIST_NAME = 40;

/**
 * Ids are made on the phone (`newListId`). They start with the creation time, so sorting by id is sorting by
 * when a list or item was made, on either phone.
 */
export const RecordId = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);
const Stamp = z.iso.datetime({ offset: true });

export const SharedList = z.object({
  id: RecordId,
  name: z.string().trim().min(1).max(MAX_LIST_NAME),
  updatedAt: Stamp,
  deleted: z.boolean().default(false),
});
export type SharedList = z.infer<typeof SharedList>;

export const WireItem = z.object({
  id: RecordId,
  listId: RecordId,
  title: z.string().trim().min(1).max(MAX_TITLE),
  done: z.boolean().default(false),
  updatedAt: Stamp,
  deleted: z.boolean().default(false),
});
export type WireItem = z.infer<typeof WireItem>;

/** An item as a phone keeps it: who added it, from this phone's point of view. */
export type SharedItem = WireItem & { by: "me" | "partner" };

export interface ListsDoc<I extends WireItem = WireItem> {
  lists: SharedList[];
  items: I[];
}

/** What a phone sends: only the records it changed since the last sync. */
export const SyncBody = z
  .object({
    lists: z.array(SharedList).max(MAX_CHANGES),
    items: z.array(WireItem).max(MAX_CHANGES),
  })
  .refine((b) => b.lists.length + b.items.length <= MAX_CHANGES, {
    message: `at most ${MAX_CHANGES} changes`,
  });
export type SyncBody = z.infer<typeof SyncBody>;

let seq = 0;

/**
 * A new id: base-36 creation time (fixed width, so ids sort by time), a counter so ids made in the same
 * millisecond keep their order ("milk, eggs, bread" said at once), and a random tail.
 */
export function newListId(now: Date = new Date()): string {
  const time = now.getTime().toString(36).padStart(9, "0");
  seq = (seq + 1) % 1_679_616; // 36^4
  return `${time}-${seq.toString(36).padStart(4, "0")}-${crypto.randomUUID().slice(0, 6)}`;
}
