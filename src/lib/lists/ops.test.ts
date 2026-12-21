import { describe, expect, it } from "vitest";
import {
  addItems,
  applyRemote,
  clearTicked,
  createList,
  emptyLists,
  markSeen,
  removeItem,
  removeList,
  renameList,
  restore,
  toggleItem,
  type LocalLists,
} from "./ops";
import type { SharedItem } from "./schema";

const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 10, min));

function withList(): { s: LocalLists; listId: string } {
  const { state, list } = createList(emptyLists(), "Groceries", at(0));
  return { s: state, listId: list.id };
}

describe("lists", () => {
  it("createList trims the name, caps it at 40 chars and marks it dirty", () => {
    const { state, list } = createList(emptyLists(), `  ${"x".repeat(50)}  `, at(0));
    expect(list.name).toHaveLength(40);
    expect(state.dirty).toEqual([list.id]);
    expect(() => createList(emptyLists(), "   ", at(0))).toThrow();
  });

  it("renameList changes the name and bumps updatedAt", () => {
    const { s, listId } = withList();
    const next = renameList(s, listId, "Courses", at(3));
    expect(next.lists[0]).toMatchObject({ name: "Courses", updatedAt: at(3).toISOString() });
  });

  it("removeList tombstones its items too", () => {
    const { s, listId } = withList();
    const { state } = addItems(s, listId, ["milk", "eggs"], at(1));
    const next = removeList(state, listId, at(2));
    expect(next.lists[0].deleted).toBe(true);
    expect(next.items.every((i) => i.deleted)).toBe(true);
    expect(new Set(next.dirty)).toEqual(new Set([listId, ...state.items.map((i) => i.id)]));
  });
});

describe("items", () => {
  it("addItems trims, skips blanks, caps a title at 120 chars and marks them dirty", () => {
    const { s, listId } = withList();
    const { state, added } = addItems(s, listId, ["  milk ", "", "   ", "y".repeat(130)], at(1));
    expect(added.map((i) => i.title)).toEqual(["milk", "y".repeat(120)]);
    expect(added.every((i) => i.by === "me" && !i.done && i.listId === listId)).toBe(true);
    expect(state.dirty).toEqual(expect.arrayContaining(added.map((i) => i.id)));
    expect(new Set(added.map((i) => i.id)).size).toBe(2);
  });

  it("Arabic and emoji titles are kept as typed", () => {
    const { s, listId } = withList();
    const { added } = addItems(s, listId, ["حليب", "🥖 pain"], at(1));
    expect(added.map((i) => i.title)).toEqual(["حليب", "🥖 pain"]);
  });

  it("toggleItem flips done and bumps updatedAt", () => {
    const { s, listId } = withList();
    const { state, added } = addItems(s, listId, ["milk"], at(1));
    const next = toggleItem(state, added[0].id, at(4));
    expect(next.items[0]).toMatchObject({ done: true, updatedAt: at(4).toISOString() });
    expect(toggleItem(next, added[0].id, at(5)).items[0].done).toBe(false);
  });

  it("restore brings back a removed item", () => {
    const { s, listId } = withList();
    const { state, added } = addItems(s, listId, ["milk"], at(1));
    const removed = removeItem(state, added[0].id, at(2));
    expect(removed.items[0].deleted).toBe(true);
    const back = restore(removed, [added[0].id], at(3));
    expect(back.items[0]).toMatchObject({ deleted: false, updatedAt: at(3).toISOString() });
  });

  it("clearTicked only touches done items of that list", () => {
    const { s, listId } = withList();
    const other = createList(s, "Pharmacy", at(1));
    let st = addItems(other.state, listId, ["milk", "eggs"], at(2)).state;
    st = addItems(st, other.list.id, ["aspirin"], at(2)).state;
    for (const i of st.items) st = toggleItem(st, i.id, at(3));
    const milk = st.items.find((i) => i.title === "milk")!;
    st = toggleItem(st, milk.id, at(4)); // milk back to not done
    const { state, cleared } = clearTicked(st, listId, at(5));
    expect(cleared).toEqual([st.items.find((i) => i.title === "eggs")!.id]);
    const by = (t: string) => state.items.find((i) => i.title === t)!;
    expect(by("eggs").deleted).toBe(true);
    expect(by("milk").deleted).toBe(false);
    expect(by("aspirin").deleted).toBe(false);
  });

  it("markSeen remembers ids once", () => {
    const { s, listId } = withList();
    const { state, added } = addItems(s, listId, ["milk"], at(1));
    const seen = markSeen(markSeen(state, [added[0].id]), [added[0].id]);
    expect(seen.seen).toEqual([added[0].id]);
  });
});

describe("applyRemote", () => {
  it("keeps a newer local edit and a dirty id stays dirty", () => {
    const { s, listId } = withList();
    const { state, added } = addItems(s, listId, ["milk"], at(1));
    const local = toggleItem(state, added[0].id, at(9)); // ticked here, not sent yet
    const remoteItem: SharedItem = {
      ...added[0],
      title: "milk 2L",
      updatedAt: at(5).toISOString(),
    };
    const partnerItem: SharedItem = {
      ...added[0],
      id: "zzz-partner",
      title: "bread",
      by: "partner",
      updatedAt: at(6).toISOString(),
    };
    const next = applyRemote(local, { lists: local.lists, items: [remoteItem, partnerItem] });
    expect(next.items.find((i) => i.id === added[0].id)).toMatchObject({
      title: "milk",
      done: true,
    });
    expect(next.items.find((i) => i.id === "zzz-partner")?.by).toBe("partner");
    expect(next.dirty).toEqual(local.dirty);
  });
});

describe("order", () => {
  it("items added together keep their order once sorted by id", () => {
    const { s, listId } = withList();
    const { added } = addItems(s, listId, ["a", "b", "c", "d", "e", "f"], at(1));
    expect([...added].sort((x, y) => (x.id < y.id ? -1 : 1)).map((i) => i.title)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
      "f",
    ]);
  });
});
