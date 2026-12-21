import { describe, expect, it } from "vitest";
import { liveItems, mergeById, mergeLists, pruneTombstones } from "./merge";
import { MAX_CHANGES, SyncBody, type ListsDoc, type SharedList, type WireItem } from "./schema";

const t = (min: number) => new Date(Date.UTC(2026, 11, 1, 10, min)).toISOString();
const list = (id: string, name: string, min = 0, deleted = false): SharedList => ({
  id,
  name,
  updatedAt: t(min),
  deleted,
});
const item = (id: string, over: Partial<WireItem> = {}): WireItem => ({
  id,
  listId: "l1",
  title: id,
  done: false,
  updatedAt: t(0),
  deleted: false,
  ...over,
});

describe("mergeById", () => {
  it("newest updatedAt wins per id", () => {
    const a = [item("x", { title: "old", updatedAt: t(1) })];
    const b = [item("x", { title: "new", updatedAt: t(2) })];
    expect(mergeById(a, b)[0].title).toBe("new");
    expect(mergeById(b, a)[0].title).toBe("new");
  });

  it("a tie keeps the first argument's value", () => {
    const a = [item("x", { title: "first" })];
    const b = [item("x", { title: "second" })];
    expect(mergeById(a, b)[0].title).toBe("first");
    expect(mergeById(b, a)[0].title).toBe("second");
  });

  it("compares instants, not strings, when offsets differ", () => {
    const a = [item("x", { title: "utc", updatedAt: "2026-12-01T10:30:00.000Z" })];
    const b = [item("x", { title: "tunis", updatedAt: "2026-12-01T11:00:00.000+01:00" })];
    expect(mergeById(a, b)[0].title).toBe("utc");
  });
});

describe("mergeLists", () => {
  it("items present on one side only are kept", () => {
    const a: ListsDoc = { lists: [list("l1", "Groceries")], items: [item("a")] };
    const b: ListsDoc = { lists: [list("l2", "Pharmacy")], items: [item("b")] };
    const m = mergeLists(a, b);
    expect(m.lists.map((l) => l.id)).toEqual(["l1", "l2"]);
    expect(m.items.map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("tick on one side and delete on the other converge on the newer edit, in either argument order", () => {
    const base = { lists: [list("l1", "Groceries")] };
    const ticked: ListsDoc = { ...base, items: [item("milk", { done: true, updatedAt: t(5) })] };
    const deleted: ListsDoc = {
      ...base,
      items: [item("milk", { deleted: true, updatedAt: t(6) })],
    };
    expect(mergeLists(ticked, deleted)).toEqual(mergeLists(deleted, ticked));
    expect(mergeLists(ticked, deleted).items[0].deleted).toBe(true);

    const laterTick: ListsDoc = { ...base, items: [item("milk", { done: true, updatedAt: t(7) })] };
    expect(mergeLists(laterTick, deleted)).toEqual(mergeLists(deleted, laterTick));
    expect(mergeLists(deleted, laterTick).items[0]).toMatchObject({ deleted: false, done: true });
  });
});

describe("pruneTombstones", () => {
  it("drops deleted records older than 30 days and keeps newer tombstones and all live records", () => {
    const now = new Date(Date.UTC(2027, 0, 15));
    const old = new Date(Date.UTC(2026, 11, 1)).toISOString(); // 45 days before
    const recent = new Date(Date.UTC(2027, 0, 1)).toISOString(); // 14 days before
    const doc: ListsDoc = {
      lists: [
        { id: "gone", name: "Old", updatedAt: old, deleted: true },
        { id: "kept", name: "Kept", updatedAt: old, deleted: false },
      ],
      items: [
        item("old-tomb", { deleted: true, updatedAt: old }),
        item("new-tomb", { deleted: true, updatedAt: recent }),
        item("old-live", { updatedAt: old }),
      ],
    };
    const p = pruneTombstones(doc, now);
    expect(p.lists.map((l) => l.id)).toEqual(["kept"]);
    expect(p.items.map((i) => i.id).sort()).toEqual(["new-tomb", "old-live"]);
  });
});

describe("liveItems", () => {
  it("returns the list's items that are not deleted", () => {
    const doc: ListsDoc = {
      lists: [list("l1", "G")],
      items: [item("a"), item("b", { deleted: true }), item("c", { listId: "l2" })],
    };
    expect(liveItems(doc, "l1").map((i) => i.id)).toEqual(["a"]);
  });
});

describe("SyncBody", () => {
  it(`rejects more than ${MAX_CHANGES} changes, titles over 120 chars, empty titles and ids with spaces`, () => {
    const ok = { lists: [list("l1", "G")], items: [item("a")] };
    expect(SyncBody.safeParse(ok).success).toBe(true);
    const many = Array.from({ length: MAX_CHANGES }, (_, i) => item(`i${i}`));
    expect(SyncBody.safeParse({ lists: [list("l1", "G")], items: many }).success).toBe(false);
    expect(SyncBody.safeParse({ lists: [], items: many }).success).toBe(true);
    expect(
      SyncBody.safeParse({ lists: [], items: [item("a", { title: "x".repeat(121) })] }).success,
    ).toBe(false);
    expect(SyncBody.safeParse({ lists: [], items: [item("a", { title: "  " })] }).success).toBe(
      false,
    );
    expect(SyncBody.safeParse({ lists: [], items: [item("a b")] }).success).toBe(false);
    expect(SyncBody.safeParse({ lists: [list("l1", "")], items: [] }).success).toBe(false);
  });

  it("keeps Arabic and emoji titles as typed", () => {
    const r = SyncBody.parse({ lists: [], items: [item("a", { title: "حليب 🥛" })] });
    expect(r.items[0].title).toBe("حليب 🥛");
  });
});
