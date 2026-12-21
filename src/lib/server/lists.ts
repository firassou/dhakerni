import { createHash } from "node:crypto";
import { mergeById, pruneTombstones } from "../lists/merge";
import {
  MAX_ITEMS,
  MAX_LISTS,
  SharedList,
  WireItem,
  type ListsDoc,
  type SharedItem,
  type SyncBody,
} from "../lists/schema";
import { decrypt, encrypt } from "./crypto";
import type { Kv } from "./kv";

/**
 * The couple's shared lists, the first state the server keeps for as long as two people are paired (the
 * inbox only holds a task until it is taken). One Redis hash per couple: each list (`l:<id>`) and each item
 * (`i:<id>`) is its own field, AES-256-GCM encrypted, so two phones editing different items never overwrite
 * each other. Deleted with the pairing (`pairing.leave`).
 *
 * An item records which of the two added it as `side` (0 for the session id that sorts first), never a name:
 * the names people give each other stay on their phones.
 */

/** As long as the pairing itself (PAIR_TTL_SEC in pairing.ts); kept fresh by every sync. */
const LISTS_TTL_SEC = 3650 * 86_400;

type Stored = WireItem & { side: 0 | 1 };

export type ListsError = "lists_full" | "items_full";

export interface SyncResult {
  doc: ListsDoc<SharedItem>;
  /** Items this sync created, by list: what the partner's notification says. */
  added: { list: string; count: number }[];
}

export function coupleKey(sidA: string, sidB: string): string {
  const pair = [sidA, sidB].sort().join("|");
  return `lists:${createHash("sha256").update(pair).digest("hex")}`;
}

const fieldOf = (kind: "l" | "i", id: string) => `${kind}:${id}`;
const newer = (a: { updatedAt: string }, b: { updatedAt: string } | undefined) =>
  !b || Date.parse(a.updatedAt) > Date.parse(b.updatedAt);

async function read(kv: Kv, key: string) {
  const lists = new Map<string, SharedList>();
  const items = new Map<string, Stored>();
  const broken: string[] = [];
  for (const [field, enc] of Object.entries(await kv.fields(key))) {
    try {
      const v = JSON.parse(decrypt(enc)) as unknown;
      if (field.startsWith("l:")) {
        const l = SharedList.parse(v);
        lists.set(l.id, l);
      } else if (field.startsWith("i:")) {
        const raw = v as { side?: unknown };
        const i = WireItem.parse(v);
        items.set(i.id, { ...i, side: raw.side === 1 ? 1 : 0 });
      } else broken.push(field);
    } catch {
      broken.push(field);
    }
  }
  return { lists, items, broken };
}

const liveListCount = (m: Map<string, SharedList>) =>
  [...m.values()].filter((l) => !l.deleted).length;
const liveItemCount = (m: Map<string, Stored>) => [...m.values()].filter((i) => !i.deleted).length;

export async function syncLists(
  kv: Kv,
  sid: string,
  partnerSid: string,
  incoming: SyncBody,
  now: Date,
): Promise<SyncResult | { error: ListsError }> {
  const key = coupleKey(sid, partnerSid);
  const mySide: 0 | 1 = [sid, partnerSid].sort()[0] === sid ? 0 : 1;
  const { lists, items, broken } = await read(kv, key);
  const before = new Set(items.keys());
  const listsBefore = liveListCount(lists);
  const itemsBefore = liveItemCount(items);
  const dirty = new Set<string>();

  for (const l of incoming.lists) {
    if (newer(l, lists.get(l.id))) {
      lists.set(l.id, l);
      dirty.add(fieldOf("l", l.id));
    }
  }
  const liveList = (id: string) => {
    const l = lists.get(id);
    return l && !l.deleted ? l : null;
  };

  for (const i of incoming.items) {
    const cur = items.get(i.id);
    // An item must belong to a list this couple has; a new one, to a list that is still there.
    if (!lists.has(i.listId) || (!cur && !liveList(i.listId))) continue;
    if (newer(i, cur)) {
      items.set(i.id, { ...i, side: cur?.side ?? mySide });
      dirty.add(fieldOf("i", i.id));
    }
  }

  // A deleted list takes its items with it, whichever phone added them.
  for (const [id, item] of items) {
    const l = lists.get(item.listId);
    if (!item.deleted && (!l || l.deleted)) {
      items.set(id, { ...item, deleted: true, updatedAt: l?.updatedAt ?? now.toISOString() });
      dirty.add(fieldOf("i", id));
    }
  }

  // Over a cap: refuse the whole sync and write nothing. Only a change that adds counts, so a couple already
  // at the limit can still tick and delete.
  if (liveListCount(lists) > Math.max(MAX_LISTS, listsBefore)) return { error: "lists_full" };
  if (liveItemCount(items) > Math.max(MAX_ITEMS, itemsBefore)) return { error: "items_full" };

  const pruned = pruneTombstones({ lists: [...lists.values()], items: [...items.values()] }, now);
  const keptLists = new Set(pruned.lists.map((l) => l.id));
  const keptItems = new Set(pruned.items.map((i) => i.id));
  const gone = [
    ...broken,
    ...[...lists.keys()].filter((id) => !keptLists.has(id)).map((id) => fieldOf("l", id)),
    ...[...items.keys()].filter((id) => !keptItems.has(id)).map((id) => fieldOf("i", id)),
  ];

  const writes: Record<string, string> = {};
  for (const field of dirty) {
    if (gone.includes(field)) continue;
    const id = field.slice(2);
    const value = field.startsWith("l:") ? lists.get(id) : items.get(id);
    writes[field] = encrypt(JSON.stringify(value));
  }
  await kv.putFields(key, writes, LISTS_TTL_SEC);
  if (gone.length) await kv.delFields(key, gone);

  const counts = new Map<string, number>();
  for (const i of pruned.items) {
    if (before.has(i.id) || i.deleted) continue;
    const name = lists.get(i.listId)?.name ?? "";
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }

  return {
    doc: {
      lists: mergeById(pruned.lists, []),
      items: mergeById(
        pruned.items.map(({ side, ...i }) => ({
          ...i,
          by: side === mySide ? ("me" as const) : ("partner" as const),
        })),
        [],
      ),
    },
    added: [...counts].map(([list, count]) => ({ list, count })),
  };
}
