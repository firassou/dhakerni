import "fake-indexeddb/auto";
import { deleteDB } from "idb";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DB_NAME, getMeta, resetDBForTests, setMeta } from "../db";
import { memoryKv } from "../server/memory-kv";
import { syncLists } from "../server/lists";
import { addItems, createList, toggleItem } from "./ops";
import { SyncBody } from "./schema";
import { loadLists, saveLists, updateLists } from "./store";
import { syncNow } from "./sync";

const ME = "11111111-1111-4111-8111-111111111111";
const PARTNER = "22222222-2222-4222-8222-222222222222";
const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 10, min));

beforeAll(() => {
  process.env.REMINDER_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
});

let server: ReturnType<typeof memoryKv>;
let bodies: SyncBody[];
let mode: "up" | "down" | "unpaired" | "lists_full";
let beforeReply: (() => Promise<void>) | null;

/** A fake /api/lists/sync backed by the real server code. */
function fakeFetch() {
  return vi.fn(async (_url: string, init: RequestInit) => {
    if (mode === "down") throw new TypeError("network");
    const json = (status: number, v: unknown) =>
      new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    if (mode === "unpaired") return json(401, { error: "not_paired" });
    if (mode === "lists_full") return json(409, { error: "lists_full" });
    const body = SyncBody.parse(JSON.parse(String(init.body)));
    bodies.push(body);
    const r = await syncLists(server.api, ME, PARTNER, body, new Date());
    if (beforeReply) await beforeReply();
    return "error" in r ? json(409, r) : json(200, { doc: r.doc });
  });
}

beforeEach(async () => {
  await resetDBForTests();
  await deleteDB(DB_NAME);
  await setMeta("sessionId", ME);
  await setMeta("pairToken", "tok");
  server = memoryKv();
  bodies = [];
  mode = "up";
  beforeReply = null;
  vi.stubGlobal("fetch", fakeFetch());
});
afterEach(() => vi.unstubAllGlobals());

async function seed(titles: string[]) {
  const made = createList(await loadLists(), "Groceries", at(0));
  const { state, added } = addItems(made.state, made.list.id, titles, at(1));
  await saveLists(state);
  return { listId: made.list.id, added };
}

describe("syncNow", () => {
  it("an offline edit stays dirty and is sent when the connection returns", async () => {
    await seed(["milk"]);
    mode = "down";
    expect(await syncNow()).toBe("offline");
    expect((await loadLists()).dirty).toHaveLength(2);
    mode = "up";
    expect(await syncNow()).toBe("ok");
    expect((await loadLists()).dirty).toEqual([]);
    expect(bodies[0].items.map((i) => i.title)).toEqual(["milk"]);
  });

  it("a reload keeps the queue", async () => {
    await seed(["milk", "eggs"]);
    const before = (await loadLists()).dirty;
    await resetDBForTests();
    expect((await loadLists()).dirty).toEqual(before);
  });

  it("syncing twice sends each record once and adds no duplicates", async () => {
    await seed(["milk"]);
    await syncNow();
    await syncNow();
    expect(bodies[0].lists).toHaveLength(1);
    expect(bodies[1]).toEqual({ lists: [], items: [] });
    const s = await loadLists();
    expect(s.items).toHaveLength(1);
    expect(s.items[0].by).toBe("me");
  });

  it("an edit made during the request stays dirty", async () => {
    const { added } = await seed(["milk"]);
    beforeReply = async () => {
      beforeReply = null;
      await updateLists((s) => toggleItem(s, added[0].id, new Date(Date.now() + 1000)));
    };
    await syncNow();
    const s = await loadLists();
    expect(s.items[0].done).toBe(true);
    // the tick made mid-request was sent by the extra pass, or is still queued: never lost
    const sentTick = bodies.some((b) => b.items.some((i) => i.done));
    expect(sentTick || s.dirty.includes(added[0].id)).toBe(true);
  });

  it("takes in what the partner added, as theirs", async () => {
    const { listId } = await seed(["milk"]);
    await syncNow();
    await syncLists(
      server.api,
      PARTNER,
      ME,
      SyncBody.parse({
        lists: [],
        items: [
          {
            id: "zz-bread",
            listId,
            title: "bread",
            done: false,
            updatedAt: at(5).toISOString(),
            deleted: false,
          },
        ],
      }),
      at(5),
    );
    await syncNow();
    const bread = (await loadLists()).items.find((i) => i.id === "zz-bread");
    expect(bread?.by).toBe("partner");
  });

  it('a 401 not_paired returns "unpaired" and keeps every list and item', async () => {
    await seed(["milk", "eggs"]);
    mode = "unpaired";
    expect(await syncNow()).toBe("unpaired");
    const s = await loadLists();
    expect(s.lists).toHaveLength(1);
    expect(s.items).toHaveLength(2);
    expect(await getMeta("pairToken")).toBeUndefined();
    // and with no pairing it no longer calls the server
    const calls = (fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    expect(await syncNow()).toBe("unpaired");
    expect((fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(calls);
  });

  it("lists_full from the server surfaces as the return value and keeps the local items", async () => {
    await seed(["milk"]);
    mode = "lists_full";
    expect(await syncNow()).toBe("lists_full");
    const s = await loadLists();
    expect(s.items).toHaveLength(1);
    expect(s.dirty).toHaveLength(2);
  });

  it("more than 200 changes go in several requests", async () => {
    await seed(Array.from({ length: 250 }, (_, i) => `item ${i}`));
    expect(await syncNow()).toBe("ok");
    expect(bodies.length).toBeGreaterThanOrEqual(2);
    expect((await loadLists()).dirty).toEqual([]);
    expect((await loadLists()).items).toHaveLength(250);
  });
});
