import { getMeta, setMeta } from "../db";
import { emptyLists, type LocalLists } from "./ops";

/**
 * The phone's copy of the shared lists: one record in IndexedDB `meta`, so no new store and no version bump
 * (public/sw.js opens the database by hand). Not exported with a backup: backup.ts only takes the meta keys
 * it names.
 */
export const LISTS_KEY = "sharedLists";
/** A window event sent after every save, so every screen showing lists reloads. */
export const LISTS_CHANGED = "dhakerni:lists";

export async function loadLists(): Promise<LocalLists> {
  const raw = await getMeta<Partial<LocalLists>>(LISTS_KEY);
  if (!raw || typeof raw !== "object") return emptyLists();
  return {
    lists: Array.isArray(raw.lists) ? raw.lists : [],
    items: Array.isArray(raw.items) ? raw.items : [],
    dirty: Array.isArray(raw.dirty) ? raw.dirty : [],
    seen: Array.isArray(raw.seen) ? raw.seen : [],
  };
}

export async function saveLists(s: LocalLists): Promise<void> {
  await setMeta(LISTS_KEY, s);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(LISTS_CHANGED));
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Read, change, save, one at a time: a sync that lands while the person ticks an item cannot overwrite the
 * tick (or the other way round). Every change to the stored lists goes through here.
 */
export function updateLists(fn: (s: LocalLists) => LocalLists): Promise<LocalLists> {
  const run = queue.then(async () => {
    const next = fn(await loadLists());
    await saveLists(next);
    return next;
  });
  queue = run.catch(() => {});
  return run;
}
