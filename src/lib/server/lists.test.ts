import { beforeAll, describe, expect, it } from "vitest";
import {
  MAX_ITEMS,
  MAX_LISTS,
  type SharedList,
  type SyncBody,
  type WireItem,
} from "../lists/schema";
import { memoryKv } from "./memory-kv";
import { coupleKey, syncLists } from "./lists";

beforeAll(() => {
  process.env.REMINDER_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
});

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 10, min));
const now = at(30);

const list = (id: string, name = id, min = 0, deleted = false): SharedList => ({
  id,
  name,
  updatedAt: at(min).toISOString(),
  deleted,
});
const item = (id: string, over: Partial<WireItem> = {}): WireItem => ({
  id,
  listId: "l1",
  title: id,
  done: false,
  updatedAt: at(1).toISOString(),
  deleted: false,
  ...over,
});
const body = (lists: SharedList[] = [], items: WireItem[] = []): SyncBody => ({ lists, items });

async function ok(r: ReturnType<typeof syncLists>) {
  const v = await r;
  if ("error" in v) throw new Error(v.error);
  return v;
}

describe("syncLists", () => {
  it('a change from A is returned to B with by "partner" and to A with by "me"', async () => {
    const { api } = memoryKv();
    const a = await ok(syncLists(api, A, B, body([list("l1", "Groceries")], [item("milk")]), now));
    expect(a.doc.items[0]).toMatchObject({ id: "milk", by: "me" });
    const b = await ok(syncLists(api, B, A, body(), now));
    expect(b.doc.lists.map((l) => l.name)).toEqual(["Groceries"]);
    expect(b.doc.items[0]).toMatchObject({ id: "milk", by: "partner" });
    // B ticks it: it is still A's item
    const tick = item("milk", { done: true, updatedAt: at(2).toISOString() });
    await ok(syncLists(api, B, A, body([], [tick]), now));
    const again = await ok(syncLists(api, A, B, body(), now));
    expect(again.doc.items[0]).toMatchObject({ done: true, by: "me" });
  });

  it("an older incoming edit does not replace a newer stored one", async () => {
    const { api } = memoryKv();
    await ok(
      syncLists(
        api,
        A,
        B,
        body([list("l1")], [item("milk", { title: "new", updatedAt: at(5).toISOString() })]),
        now,
      ),
    );
    const r = await ok(
      syncLists(
        api,
        B,
        A,
        body([], [item("milk", { title: "old", updatedAt: at(4).toISOString() })]),
        now,
      ),
    );
    expect(r.doc.items[0].title).toBe("new");
  });

  it("added reports only newly created live items, grouped by list name", async () => {
    const { api } = memoryKv();
    const r = await ok(
      syncLists(
        api,
        A,
        B,
        body(
          [list("l1", "Groceries"), list("l2", "Pharmacy")],
          [
            item("milk"),
            item("eggs"),
            item("aspirin", { listId: "l2" }),
            item("gone", { deleted: true }),
          ],
        ),
        now,
      ),
    );
    expect(r.added).toEqual([
      { list: "Groceries", count: 2 },
      { list: "Pharmacy", count: 1 },
    ]);
    const again = await ok(syncLists(api, A, B, body([], [item("milk")]), now));
    expect(again.added).toEqual([]);
  });

  it("a tick does not count as added", async () => {
    const { api } = memoryKv();
    await ok(syncLists(api, A, B, body([list("l1")], [item("milk")]), now));
    const r = await ok(
      syncLists(
        api,
        B,
        A,
        body([], [item("milk", { done: true, updatedAt: at(3).toISOString() })]),
        now,
      ),
    );
    expect(r.added).toEqual([]);
  });

  it(`the ${MAX_LISTS + 1}st list is rejected with lists_full and nothing is written`, async () => {
    const { api, hashes } = memoryKv();
    const lists = Array.from({ length: MAX_LISTS }, (_, i) => list(`l${i}`));
    await ok(syncLists(api, A, B, body(lists), now));
    const size = hashes.get(coupleKey(A, B))!.size;
    const r = await syncLists(api, A, B, body([list("extra")], [item("x", { listId: "l0" })]), now);
    expect(r).toEqual({ error: "lists_full" });
    expect(hashes.get(coupleKey(A, B))!.size).toBe(size);
    // a full couple can still delete one and add another
    await ok(syncLists(api, A, B, body([list("l0", "l0", 5, true), list("extra")]), now));
  });

  it(`the ${MAX_ITEMS + 1}st live item is rejected with items_full`, async () => {
    const { api } = memoryKv();
    await ok(syncLists(api, A, B, body([list("l1")]), now));
    for (let start = 0; start < MAX_ITEMS; start += 200) {
      const batch = Array.from({ length: Math.min(200, MAX_ITEMS - start) }, (_, i) =>
        item(`i${start + i}`),
      );
      await ok(syncLists(api, A, B, body([], batch), now));
    }
    expect(await syncLists(api, B, A, body([], [item("one-more")]), now)).toEqual({
      error: "items_full",
    });
    // ticking at the limit still works
    await ok(
      syncLists(
        api,
        B,
        A,
        body([], [item("i0", { done: true, updatedAt: at(9).toISOString() })]),
        now,
      ),
    );
  });

  it("an item for an unknown list is dropped", async () => {
    const { api } = memoryKv();
    const r = await ok(
      syncLists(api, A, B, body([list("l1")], [item("x", { listId: "nope" })]), now),
    );
    expect(r.doc.items).toEqual([]);
    expect(r.added).toEqual([]);
  });

  it("deleting a list deletes its items on the server too", async () => {
    const { api } = memoryKv();
    await ok(syncLists(api, A, B, body([list("l1")], [item("milk")]), now));
    const r = await ok(syncLists(api, B, A, body([list("l1", "l1", 5, true)]), now));
    expect(r.doc.items[0].deleted).toBe(true);
    // and a late new item for it from the other phone does not come back to life
    const late = await ok(
      syncLists(api, A, B, body([], [item("late", { updatedAt: at(6).toISOString() })]), now),
    );
    expect(late.doc.items.find((i) => i.id === "late")).toBeUndefined();
  });

  it("tombstones older than 30 days are removed from storage", async () => {
    const { api, hashes } = memoryKv();
    await ok(syncLists(api, A, B, body([list("l1")], [item("milk"), item("bread")]), now));
    await ok(
      syncLists(
        api,
        A,
        B,
        body([], [item("milk", { deleted: true, updatedAt: at(2).toISOString() })]),
        now,
      ),
    );
    expect(hashes.get(coupleKey(A, B))!.has("i:milk")).toBe(true);
    const later = new Date(at(2).getTime() + 31 * 86_400_000);
    const r = await ok(syncLists(api, B, A, body(), later));
    expect(r.doc.items.map((i) => i.id)).toEqual(["bread"]);
    expect(hashes.get(coupleKey(A, B))!.has("i:milk")).toBe(false);
  });

  it("stored values are not readable without decrypting", async () => {
    const { api, hashes } = memoryKv();
    await ok(
      syncLists(
        api,
        A,
        B,
        body([list("l1", "Secret list")], [item("x", { title: "Cough syrup" })]),
        now,
      ),
    );
    const raw = JSON.stringify([...hashes.get(coupleKey(A, B))!.values()]);
    expect(raw).not.toContain("Cough syrup");
    expect(raw).not.toContain("Secret list");
    expect(coupleKey(A, B)).toBe(coupleKey(B, A));
    expect(coupleKey(A, B)).not.toContain(A);
  });

  it("a value that cannot be read is dropped, not returned", async () => {
    const { api, hashes } = memoryKv();
    await ok(syncLists(api, A, B, body([list("l1")], [item("milk")]), now));
    hashes.get(coupleKey(A, B))!.set("i:bad", "not encrypted");
    const r = await ok(syncLists(api, A, B, body(), now));
    expect(r.doc.items.map((i) => i.id)).toEqual(["milk"]);
    expect(hashes.get(coupleKey(A, B))!.has("i:bad")).toBe(false);
  });
});
