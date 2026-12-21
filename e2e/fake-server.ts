import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { SyncBody } from "../src/lib/lists/schema";
import { SharedTask } from "../src/lib/partner/shared";
import { syncLists } from "../src/lib/server/lists";
import { memoryKv } from "../src/lib/server/memory-kv";
import * as pairing from "../src/lib/server/pairing";

// The real pairing and inbox logic, behind the API routes of two pretend devices: it checks the screens, the
// pair token on every call, and the whole send -> inbox -> list path without a Redis or a push service.
process.env.REMINDER_ENCRYPTION_KEY ??= Buffer.alloc(32, 5).toString("base64");

export function fakeServer() {
  const { api } = memoryKv();
  const json = (body: unknown, status = 200) => ({ status, json: body });
  const fail = (error: string, status: number) => json({ error }, status);

  async function handle(path: string, method: string, h: Record<string, string>, body: unknown) {
    const sid = h["x-session-id"];
    if (path === "/api/pair/create") {
      const made = await pairing.createInvite(api, sid);
      return "error" in made ? fail(made.error, 409) : json(made);
    }
    if (path === "/api/pair/join") {
      const joined = await pairing.joinInvite(api, sid, (body as { code: string }).code);
      return "error" in joined ? fail(joined.error, 404) : json(joined);
    }
    if (path === "/api/pair/status") return json(await pairing.status(api, sid));
    const partner = await pairing.verify(api, sid, h["x-pair-token"] ?? "");
    if (!partner) return fail("not_paired", 401);
    if (path === "/api/pair/leave") {
      await pairing.leave(api, sid, partner);
      return json({ ok: true });
    }
    if (path === "/api/share/send") {
      const task = SharedTask.parse((body as { task: unknown }).task);
      const sent = await pairing.send(api, partner, task, new Date());
      return "error" in sent
        ? fail(sent.error, 429)
        : json({ ok: true, notified: false, id: sent.id });
    }
    if (path === "/api/share/status") {
      const { shareId, done } = body as { shareId: string; done: boolean };
      await pairing.sendStatus(api, partner, shareId, done, new Date());
      return json({ ok: true });
    }
    if (path === "/api/share/inbox") return json({ items: await pairing.inbox(api, sid) });
    if (path === "/api/lists/sync") {
      const parsed = SyncBody.safeParse(body);
      if (!parsed.success) return fail("bad_request", 400);
      const r = await syncLists(api, sid, partner, parsed.data, new Date());
      return "error" in r ? fail(r.error, 409) : json({ doc: r.doc });
    }
    if (path === "/api/share/ack") {
      await pairing.ack(api, sid, (body as { ids: string[] }).ids);
      return json({ ok: true });
    }
    return fail("not_found", 404);
  }

  return async (context: BrowserContext) => {
    await context.route(/\/api\/(pair|share|lists)\//, async (route) => {
      const req = route.request();
      const body = req.method() === "POST" ? req.postDataJSON() : null;
      const out = await handle(new URL(req.url()).pathname, req.method(), req.headers(), body);
      await route.fulfill(out);
    });
  };
}

/**
 * Two pretend phones, paired through the screens exactly as people do it: A calls the other person
 * "Lina", B calls A "Sami". Both start on Settings.
 */
export async function pairTwo(browser: Browser, serve = fakeServer()) {
  const opts = { baseURL: "http://localhost:3000" };
  const [ctxA, ctxB] = await Promise.all([browser.newContext(opts), browser.newContext(opts)]);
  await Promise.all([serve(ctxA), serve(ctxB)]);
  const [a, b] = await Promise.all([ctxA.newPage(), ctxB.newPage()]);

  await a.goto("/settings");
  await a.getByPlaceholder("e.g. Sami").fill("Lina");
  await a.getByRole("button", { name: "Invite someone" }).click();
  const code = (await a.getByTestId("invite-code").textContent())!.trim();

  await b.goto(`/join/${code}`);
  await b.getByPlaceholder("e.g. Sami").fill("Sami");
  await b.getByRole("button", { name: "Join", exact: true }).click();
  await expect(b.getByText("Paired with Sami")).toBeVisible();
  await expect(a.getByText("Paired with Lina")).toBeVisible({ timeout: 10_000 });

  return { a, b, ctxA, ctxB, serve, close: () => Promise.all([ctxA.close(), ctxB.close()]) };
}

export type { Page };
