import "fake-indexeddb/auto";
import { deleteDB } from "idb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ParseRequest } from "../ai/schema";
import { DB_NAME, resetDBForTests } from "../db";
import { createList } from "./ops";
import { loadLists, saveLists } from "./store";
import { applyListAdds, listNamesForParse } from "./voice";

vi.mock("./sync", () => ({ syncNow: vi.fn(async () => "ok") }));

const live = async () => {
  const s = await loadLists();
  return {
    lists: s.lists.filter((l) => !l.deleted),
    items: s.items.filter((i) => !i.deleted),
  };
};

beforeEach(async () => {
  await resetDBForTests();
  await deleteDB(DB_NAME);
  const { state } = createList(await loadLists(), "Groceries", new Date(Date.UTC(2026, 11, 1)));
  await saveLists(state);
});
afterEach(() => vi.clearAllMocks());

describe("applyListAdds", () => {
  it("adds the items to the list whose name matches the spoken one", async () => {
    const r = await applyListAdds([{ list: "les courses", items: ["lait"] }]);
    const { lists, items } = await live();
    expect(lists).toHaveLength(1);
    expect(items.map((i) => [i.title, i.listId])).toEqual([["lait", lists[0].id]]);
    expect(r.summary).toEqual([{ list: "Groceries", count: 1 }]);
  });

  it("two items become two list items", async () => {
    await applyListAdds([{ list: "groceries", items: ["milk", "eggs"] }]);
    expect((await live()).items.map((i) => i.title)).toEqual(["milk", "eggs"]);
  });

  it("matching is case and accent insensitive", async () => {
    const { state } = createList(await loadLists(), "Pharmacie", new Date());
    await saveLists(state);
    const r = await applyListAdds([{ list: "PHARMACIE", items: ["doliprane"] }]);
    expect(r.summary).toEqual([{ list: "Pharmacie", count: 1 }]);
    expect((await live()).lists).toHaveLength(2);
  });

  it("creates a new list when nothing matches and undo removes both the items and that list", async () => {
    const r = await applyListAdds([
      { list: "hardware", items: ["paint"] },
      { list: "groceries", items: ["bread"] },
    ]);
    let now = await live();
    expect(now.lists.map((l) => l.name)).toEqual(["Groceries", "hardware"]);
    expect(now.items).toHaveLength(2);
    await r.undo();
    now = await live();
    expect(now.lists.map((l) => l.name)).toEqual(["Groceries"]);
    expect(now.items).toEqual([]);
  });

  it("an add with no usable item changes nothing", async () => {
    const r = await applyListAdds([{ list: "new one", items: ["  "] }]);
    expect(r.summary).toEqual([]);
    expect((await live()).lists).toHaveLength(1);
  });
});

describe("listNamesForParse", () => {
  it("is undefined when not paired, so the parser makes normal tasks", async () => {
    expect(await listNamesForParse()).toBeUndefined();
  });

  it("names the live lists when paired, and ParseRequest accepts them but not 21", async () => {
    const { setMeta } = await import("../db");
    await setMeta("pairToken", "tok");
    const names = await listNamesForParse();
    expect(names).toEqual(["Groceries"]);
    const base = { text: "x", now: new Date().toISOString(), timeZone: "UTC" };
    expect(ParseRequest.safeParse({ ...base, listNames: names }).success).toBe(true);
    const many = Array.from({ length: 21 }, (_, i) => `l${i}`);
    expect(ParseRequest.safeParse({ ...base, listNames: many }).success).toBe(false);
  });
});
