import { expect, test, type Page } from "@playwright/test";
import { fakeServer } from "./fake-server";

const parseOneTask = (page: Page) =>
  page.route("**/api/parse", (route) => {
    const { text } = route.request().postDataJSON() as { text: string };
    return route.fulfill({
      json: {
        tasks: [
          {
            title: text,
            notes: null,
            priority: null,
            list: null,
            reminderId: null,
            recurrence: null,
            subtasks: [],
            uncertain: [],
          },
        ],
        reminders: [],
      },
    });
  });

test.describe("partner sharing", () => {
  test("pair with a code, send a task, it lands on the other device, then unpair", async ({
    browser,
  }) => {
    const serve = fakeServer();
    const opts = { baseURL: "http://localhost:3000" };
    const [ctxA, ctxB] = await Promise.all([browser.newContext(opts), browser.newContext(opts)]);
    await Promise.all([serve(ctxA), serve(ctxB)]);
    const [a, b] = await Promise.all([ctxA.newPage(), ctxB.newPage()]);
    await parseOneTask(a);

    // A makes an invitation, naming the partner.
    await a.goto("/settings");
    await a.getByPlaceholder("e.g. Sami").fill("Lina");
    await a.getByRole("button", { name: "Invite someone" }).click();
    const code = (await a.getByTestId("invite-code").textContent())!.trim();
    expect(code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);

    // B opens the link, names A, joins.
    await b.goto(`/join/${code}`);
    await b.getByPlaceholder("e.g. Sami").fill("Sami");
    await b.getByRole("button", { name: "Join", exact: true }).click();
    await expect(b.getByText("Paired with Sami")).toBeVisible();

    // A notices on its own, without a reload.
    await expect(a.getByText("Paired with Lina")).toBeVisible({ timeout: 10_000 });

    // The code is single use.
    const ctxC = await browser.newContext(opts);
    await serve(ctxC);
    const third = await ctxC.newPage();
    await third.goto(`/join/${code}`);
    await third.getByRole("button", { name: "Join", exact: true }).click();
    await expect(third.getByText("That code doesn't work")).toBeVisible();
    await ctxC.close();

    // A sends a task from its editor.
    await a.goto("/");
    await a.getByLabel("Add a task").fill("Buy bread");
    await a.getByRole("button", { name: "Add", exact: true }).click();
    await a.getByRole("button", { name: "Edit task", exact: false }).first().click();
    await a.getByTestId("send-to-partner").click();
    await expect(a.getByText("Sent to Lina").first()).toBeVisible();
    await a.keyboard.press("Escape");

    // It is on B's list, marked as from A, without B accepting anything.
    await b.goto("/");
    await expect(b.getByText("Buy bread", { exact: true })).toBeVisible();
    await expect(b.getByTestId("partner-badge")).toHaveText("From Sami");

    // Delivered once: the server's copy is gone, so a reload does not duplicate it.
    await b.reload();
    await b.getByRole("tab", { name: "All" }).click();
    await expect(b.getByText("Buy bread", { exact: true })).toHaveCount(1);

    // B finishes it: A's copy is finished too, without A doing anything but opening the app.
    await b.getByRole("tab", { name: "All" }).click();
    await b.getByRole("button", { name: "Mark as done" }).click();
    await expect(async () => {
      await a.goto("/");
      await a.getByRole("tab", { name: "Done" }).click();
      await expect(a.getByText("Buy bread", { exact: true })).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });

    // A takes it back: B's copy is open again, and nothing bounces back to A.
    await a.getByRole("button", { name: "Mark as not done" }).click();
    await expect(async () => {
      await b.goto("/");
      await b.getByRole("tab", { name: "All" }).click();
      await expect(b.getByRole("button", { name: "Mark as done" })).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });

    // A unpairs. B finds out the next time it looks, and the screen goes back to "not paired".
    await a.goto("/settings");
    await a.getByRole("button", { name: "Unpair" }).click();
    await a.getByRole("button", { name: "Unpair" }).last().click();
    await expect(a.getByRole("button", { name: "Invite someone" })).toBeVisible();
    await b.goto("/");
    await b.getByRole("tab", { name: "All" }).click();
    await expect(b.getByText("Buy bread", { exact: true })).toBeVisible(); // what was already delivered stays
    await b.goto("/settings");
    await expect(b.getByRole("button", { name: "Invite someone" })).toBeVisible();

    await Promise.all([ctxA.close(), ctxB.close()]);
  });
});
