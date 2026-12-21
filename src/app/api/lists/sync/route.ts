import { SyncBody } from "@/lib/lists/schema";
import { decrypt } from "@/lib/server/crypto";
import { syncLists } from "@/lib/server/lists";
import { failure, openPaired } from "@/lib/server/pair-http";
import { pushConfigured, sendRaw } from "@/lib/server/push";
import { Subscription } from "@/lib/server/reminders";
import { getStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";

/**
 * A phone sends what it changed in the shared lists and gets back everything the couple has. When the
 * sync added items, the partner gets one push ("Sami added 3 items"); ticks, edits and deletes are quiet.
 */
export async function POST(req: Request) {
  const o = await openPaired(req, "lists-sync", [
    { name: "min", max: 30, windowSec: 60 },
    { name: "day", max: 2000, windowSec: 86_400 },
  ]);
  if (o instanceof Response) return o;
  const body = SyncBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return failure("bad_request");

  const r = await syncLists(o.kv, o.sid, o.partnerSid, body.data, new Date());
  if ("error" in r) return failure(r.error);

  const store = getStore();
  if (r.added.length && store && pushConfigured()) {
    try {
      const enc = await store.getSub(o.partnerSid);
      if (enc) {
        const sub = Subscription.parse(JSON.parse(decrypt(enc)));
        const count = r.added.reduce((n, a) => n + a.count, 0);
        const list = r.added.length === 1 ? r.added[0].list.slice(0, 40) : "";
        await sendRaw(sub, { kind: "list", count, list });
      }
    } catch (e) {
      console.error("partner push failed", e instanceof Error ? e.message : e);
    }
  }
  return Response.json({ doc: r.doc });
}
