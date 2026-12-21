import { expect, test, type Page } from "@playwright/test";
import { pinMidday } from "./clock";
import { fakeServer, pairTwo } from "./fake-server";

// Two pretend phones share lists through the real sync code (src/lib/server/lists.ts) in memory: no Redis,
// no push service, no AI (the parser is mocked where a test speaks).

const openList = async (page: Page, name: string) => {
  await page.goto("/lists");
  await page.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
};

/** Keeps looking (reloading, which syncs) until the other phone's change has arrived. */
const eventually = (page: Page, check: () => Promise<void>) =>
  expect(async () => {
    await page.reload();
    await check();
  }).toPass({ timeout: 20_000 });

async function makeList(page: Page, name: string, items: string) {
  await page.goto("/lists");
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByRole("textbox", { name: "New list" }).fill(name);
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  if (items) {
    await page.getByRole("textbox", { name: "Add an item" }).fill(items);
    await page.getByRole("button", { name: "Add", exact: true }).click();
  }
}

const listOnly = (list: string, items: string[]) => ({
  tasks: [],
  reminders: [],
  edits: [],
  listItems: [{ list, items }],
});

test.describe("shared lists", () => {
  test("a list made on one phone shows up on the other and ticking syncs back", async ({
    browser,
  }) => {
    const { a, b, close } = await pairTwo(browser);
    await Promise.all([pinMidday(a), pinMidday(b)]);

    // The way in is on the home screen once paired.
    await a.goto("/");
    await a.getByRole("link", { name: "Lists" }).click();
    await expect(a).toHaveURL(/\/lists$/);

    await makeList(a, "Groceries", "milk, eggs");
    await expect(a.getByRole("checkbox", { name: "milk" })).toBeVisible();
    await expect(a.getByRole("checkbox", { name: "eggs" })).toBeVisible();

    await b.goto("/lists");
    await eventually(b, () => expect(b.getByText("2 left")).toBeVisible({ timeout: 1000 }));
    await openList(b, "Groceries");
    // What the partner added carries a tag the first time it is seen.
    await expect(b.getByText("From Sami").first()).toBeVisible();
    await b.getByRole("checkbox", { name: "eggs" }).click(); // it moves into the collapsed "Ticked"
    await expect(b.getByRole("button", { name: "Ticked (1)" })).toBeVisible();

    await eventually(a, () =>
      expect(a.getByRole("button", { name: "Ticked (1)" })).toBeVisible({ timeout: 1000 }),
    );
    await expect(a.getByRole("checkbox", { name: "milk" })).not.toBeChecked();

    // Clear ticked, and Undo brings it back.
    await a.getByRole("button", { name: "Clear ticked" }).click();
    await expect(a.getByRole("button", { name: "Ticked (1)" })).toHaveCount(0);
    await a.getByRole("button", { name: "Undo" }).click();
    await expect(a.getByRole("button", { name: "Ticked (1)" })).toBeVisible();
    await close();
  });

  test("edits made offline on both phones converge after reconnecting", async ({ browser }) => {
    const { a, b, ctxA, ctxB, close } = await pairTwo(browser);
    await makeList(a, "Groceries", "milk");
    await b.goto("/lists");
    await eventually(b, () => expect(b.getByText("1 left")).toBeVisible({ timeout: 1000 }));
    await openList(b, "Groceries");

    await Promise.all([ctxA.setOffline(true), ctxB.setOffline(true)]);
    await a.getByRole("checkbox", { name: "milk" }).click();
    await expect(a.getByRole("button", { name: "Ticked (1)" })).toBeVisible();
    await b.getByRole("textbox", { name: "Add an item" }).fill("bread");
    await b.getByRole("button", { name: "Add", exact: true }).click();
    await expect(b.getByRole("checkbox", { name: "bread" })).toBeVisible();

    await Promise.all([ctxA.setOffline(false), ctxB.setOffline(false)]);
    await eventually(a, () =>
      expect(a.getByRole("checkbox", { name: "bread" })).toBeVisible({ timeout: 1000 }),
    );
    await eventually(b, () =>
      expect(b.getByRole("button", { name: "Ticked (1)" })).toBeVisible({ timeout: 1000 }),
    );
    // Nothing was lost or doubled on either side.
    await expect(a.getByRole("checkbox", { name: "bread" })).toHaveCount(1);
    await expect(b.getByRole("checkbox", { name: "bread" })).toHaveCount(1);
    await close();
  });

  test("adding by voice puts items on the matching list", async ({ browser }) => {
    const { a, b, close } = await pairTwo(browser);
    await makeList(a, "Groceries", "");

    let sent: { listNames?: string[] } | null = null;
    await a.route("**/api/parse", (route) => {
      sent = route.request().postDataJSON();
      return route.fulfill({ json: listOnly("groceries", ["yogurt", "dates"]) });
    });
    await a.goto("/");
    await a.getByLabel("Add a task").fill("add yogurt and dates to groceries");
    await a.getByRole("button", { name: "Add", exact: true }).click();
    await expect(a.getByText("Added 2 to Groceries")).toBeVisible();
    expect(sent!.listNames).toEqual(["Groceries"]);
    // It went on the list, not on the task list.
    await expect(a.getByText("yogurt")).toHaveCount(0);

    await openList(a, "Groceries");
    await expect(a.getByRole("checkbox", { name: "yogurt" })).toBeVisible();
    await expect(a.getByRole("checkbox", { name: "dates" })).toBeVisible();
    await b.goto("/lists");
    await eventually(b, () => expect(b.getByText("2 left")).toBeVisible({ timeout: 1000 }));
    await close();
  });

  test("a sentence for a list while unpaired becomes a normal task", async ({ page, context }) => {
    await fakeServer()(context);
    await pinMidday(page);
    let body: Record<string, unknown> | null = null;
    await page.route("**/api/parse", (route) => {
      body = route.request().postDataJSON();
      return route.fulfill({
        // Even a model that answers with a list must not lose the words.
        json: listOnly("groceries", ["milk"]),
      });
    });
    await page.goto("/");
    await page.getByLabel("Add a task").fill("add milk to groceries");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByText("add milk to groceries", { exact: true })).toBeVisible();
    expect(body).not.toBeNull();
    expect(body!).not.toHaveProperty("listNames");
    // No way into lists either: there are none and no partner.
    await expect(page.getByRole("link", { name: "Lists" })).toHaveCount(0);
  });

  test("the 21st list shows the limit message", async ({ browser }) => {
    const { a, close } = await pairTwo(browser);
    // 21 lists made on this phone (as if offline), all waiting to be sent. Written while the page is on
    // Settings, which does not touch the lists, so nothing in the page can save over them.
    await a.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open("dhakerni");
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const stamp = new Date().toISOString();
      const lists = Array.from({ length: 21 }, (_, i) => ({
        id: `seed-${String(i).padStart(2, "0")}`,
        name: `List ${i + 1}`,
        updatedAt: stamp,
        deleted: false,
      }));
      const doc = { lists, items: [], dirty: lists.map((l) => l.id), seen: [] };
      await new Promise<void>((res, rej) => {
        const tx = db.transaction("meta", "readwrite");
        tx.objectStore("meta").put(doc, "sharedLists");
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
    });
    await a.goto("/lists");
    const limit = a.getByText("That's the limit of 20 lists. Delete one to make another.");
    await expect(limit).toBeVisible();
    // Deleting one makes the rest fit, and the message goes.
    await a.getByRole("button", { name: "Options for List 21" }).click();
    await a.getByRole("button", { name: "Delete list" }).click();
    await expect(limit).toHaveCount(0, { timeout: 10_000 });
    await close();
  });

  test("after unpairing each phone keeps its lists", async ({ browser }) => {
    const { a, b, close } = await pairTwo(browser);
    await makeList(a, "Groceries", "milk");
    await b.goto("/lists");
    await eventually(b, () => expect(b.getByText("1 left")).toBeVisible({ timeout: 1000 }));

    await a.goto("/settings");
    await a.getByRole("button", { name: "Unpair" }).click();
    await a.getByRole("button", { name: "Unpair" }).last().click();
    await expect(a.getByRole("button", { name: "Invite someone" })).toBeVisible();

    for (const page of [a, b]) {
      await page.goto("/");
      await expect(page.getByRole("link", { name: "Lists" })).toBeVisible();
      await page.goto("/lists");
      await expect(page.getByRole("button", { name: /^Groceries/ })).toBeVisible();
    }
    // B learns on its next sync that the pairing is gone, and says the lists are only on this phone now.
    await eventually(b, () =>
      expect(b.getByText("Not paired: these lists are only on this phone.")).toBeVisible({
        timeout: 2000,
      }),
    );
    await openList(b, "Groceries");
    await expect(b.getByRole("checkbox", { name: "milk" })).toBeVisible();
    await close();
  });
});
