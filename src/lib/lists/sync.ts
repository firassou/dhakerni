import { getPairing, listsCall, PartnerError } from "../partner/partner";
import { applyRemote, type LocalLists } from "./ops";
import { MAX_CHANGES, type ListsDoc, type SharedItem, type SyncBody } from "./schema";
import { loadLists, updateLists } from "./store";

export type SyncOutcome = "ok" | "offline" | "unpaired" | "lists_full" | "items_full";

const MAX_ROUNDS = 5;

/** The dirty records, as the server takes them (lists first, so their items find them), at most MAX_CHANGES. */
function changes(s: LocalLists): { body: SyncBody; sent: Map<string, string> } {
  const dirty = new Set(s.dirty);
  const lists = s.lists.filter((l) => dirty.has(l.id)).slice(0, MAX_CHANGES);
  const items = s.items
    .filter((i) => dirty.has(i.id))
    .slice(0, MAX_CHANGES - lists.length)
    .map((i) => ({
      id: i.id,
      listId: i.listId,
      title: i.title,
      done: i.done,
      updatedAt: i.updatedAt,
      deleted: i.deleted,
    }));
  const sent = new Map([...lists, ...items].map((r) => [r.id, r.updatedAt]));
  return { body: { lists, items }, sent };
}

async function round(token: string): Promise<SyncOutcome | "more"> {
  const { body, sent } = changes(await loadLists());
  let doc: ListsDoc<SharedItem>;
  try {
    ({ doc } = await listsCall<{ doc: ListsDoc<SharedItem> }>("/api/lists/sync", body, token));
  } catch (e) {
    const code = e instanceof PartnerError ? e.code : "network";
    if (code === "not_paired") return "unpaired";
    if (code === "lists_full" || code === "items_full") return code;
    return "offline"; // the network, a busy server or a rate limit: the queue waits for the next try
  }
  const next = await updateLists((now) => {
    const merged = applyRemote(now, doc);
    // Sent and not changed since: done. Edited again during the request: still to send.
    const changedSince = (id: string) => {
      const r = now.lists.find((l) => l.id === id) ?? now.items.find((i) => i.id === id);
      return !r || r.updatedAt !== sent.get(id);
    };
    return { ...merged, dirty: now.dirty.filter((id) => !sent.has(id) || changedSince(id)) };
  });
  return next.dirty.length && sent.size === MAX_CHANGES ? "more" : "ok";
}

let running: Promise<SyncOutcome> | null = null;
let again = false;

async function once(): Promise<SyncOutcome> {
  const p = await getPairing().catch(() => null);
  if (!p) return "unpaired";
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "offline";
  for (let i = 0; i < MAX_ROUNDS; i++) {
    const r = await round(p.token);
    if (r !== "more") return r;
  }
  return "ok";
}

/**
 * Sends what changed here and takes in what the partner changed. Safe to call any time and often: a call
 * made while one is running waits for it, and one more pass then sends what changed meanwhile. Without a
 * pairing (or after the partner ended it) nothing is sent and every list stays on the phone as it is.
 */
export function syncNow(): Promise<SyncOutcome> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    let r: SyncOutcome;
    do {
      again = false;
      r = await once();
    } while (again && r === "ok");
    return r;
  })().finally(() => {
    running = null;
  });
  return running;
}
