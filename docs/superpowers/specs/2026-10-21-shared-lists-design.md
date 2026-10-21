# Shared lists (0.15.0)

## Goal

Shopping-style lists that the owner and their paired partner both add to and tick off, with both phones staying in
sync. Several named lists (Groceries, Pharmacy, ...). Items are light: a title and a ticked/unticked state.
Items are added by voice (also in Derja) or by typing. Built on the existing pairing; the two paired people are the
only users.

Said by the user: shopping-style lists, several named lists, add by voice and typing, quiet sync with a
notification when items are added.
Decisions made on their behalf ("you decide"): after unpairing, each phone keeps its copy as ordinary local lists.

Out of scope: quantities as separate fields (they stay in the title), per-item reminders or times, more than two
people, per-list privacy (both people see every list).

## 1. Data and server

**Model.** A list has `id`, `name`, `updatedAt`, `deleted`. An item has `id`, `listId`, `title`, `done`,
`updatedAt`, `deleted` (tombstone), and `by` (who added it, `"me"` or `"partner"`, set per phone, not stored on the
server as a name).

**Storage.** One Redis hash per couple. The key is derived from the two paired session ids sorted and hashed. Each
list and each item is its own field with an AES-256-GCM encrypted JSON value (same `src/lib/server/crypto.ts` as
the inbox), through the existing `Kv` interface (`putField`, `fields`, `delFields`). Authentication is the pair
token via `openPaired`, as the share routes do. Separate fields mean concurrent edits to different items never
overwrite each other.

**Merge.** Newest `updatedAt` wins per list or item. The server reads the field and writes only if the incoming
value is newer. A same-millisecond race on one item is accepted.

**API.** `POST /api/lists/sync`: body `{ changes: [list | item, ...] }` (capped), response the full current state
of the couple's lists. No cursor. Caps: about 20 lists and 500 items per couple, change batch size, title length;
over-cap changes are rejected with a clear error. Rate-limited like the other routes. When a sync contains newly
added items, the server sends one Web Push to the partner (`src/lib/server/push.ts`), batched per sync:
"{name} added N items to {list}". Ticks, edits and deletes send no push.

**Cleanup.** Tombstones older than 30 days are dropped on sync. A phone offline for longer can bring a deleted item
back; accepted. Unpairing (`leave`) also deletes the couple's list hash.

**Privacy text.** Settings and README change from "nothing stays on the server beyond a short-lived inbox" to
"shared lists stay on the server, encrypted, until you unpair". New entry in `docs/decisions.md`.

## 2. On the phone

**Storage.** One record `sharedLists` in the existing IndexedDB `meta` store (lists, items, tombstones, a queue of
unsent changes). No new object store and no version bump, so `public/sw.js`'s raw IndexedDB reader is unaffected.
Excluded from backup exports by default, like the pair token.

**Sync hook.** `useSharedLists` next to `usePartner`. It applies changes locally first (instant, works offline),
queues them, and sends them on `POST /api/lists/sync` when online and paired. It syncs on app open, on tab focus,
when connectivity returns, and about every 20 seconds while a list screen is open. A 401 (not paired) stops syncing
and keeps the local copy. `mergeLists(local, remote)` is one pure function used by the server and the phone, and is
the main unit-test target.

**Push.** `public/sw.js` gets a notification type for "added N items to {list}" with strings in ar/fr/en in its
`TEXT` table, mirrored by `src/lib/partner/sw-parity.test.ts`. The service worker writes nothing to IndexedDB;
tapping the notification opens the list and the app syncs on open.

## 3. Screens and voice

**Screen.** `/lists`, built like `/bills` and `/memory`, linked from the same place as Bills and shown only while
paired. Overview: each list with "N left", a "New list" row, rename and delete in each list's menu. One list: an
add field with a mic at the top, unticked items, ticked items collapsed below with "Clear ticked", animated
ticking, Undo after delete or clear, Apple-style look, reduced motion honored. Items added by the partner carry a
small tag until seen.

**Voice and parser.** The parse response gets a top-level `listItems: [{ list, items[] }]`, default `[]`
(`src/lib/ai/schema.ts`), with a prompt rule in `src/lib/ai/prompt.ts`: when the person says to put things on a
list ("زيد الحليب و البيض للكورسة", "ajoute du lait et des oeufs aux courses", "add milk to groceries"), return the
list name as said and one clean item per thing, and no task. The parse request also sends the existing list names.
Code does the matching: a spoken name matches an existing list after normalising case, accents, plurals and a few
Derja aliases; with no match, a new list is created (auto-create with Undo, as for tasks). The main screen shows
the usual result card ("Added 2 to Groceries") with Undo.

## 4. Testing and rollout

**Unit:** `mergeLists` (newest wins, tombstones, resurrection after 30 days), list-name matching, the offline
queue, server sync with the in-memory `Kv`, caps and rate limits, 401, unpair cleanup. **Service worker:** parity
test extended to the new strings. **Parser:** `listItems` cases in `scripts/eval.mts` (fr/ar/en, including a list
that does not exist yet). **End to end:** two browser contexts as two devices: pair; create a list on A; add on B;
tick on A and see it on B; offline edits on both then reconnect and converge; unpair and each keeps its copy. Parser
mocked, clock pinned with `pinMidday`. **Manual:** a real push on the user's phone.

**Rollout:** version 0.15.0 on branch `feat/shared-lists-0.15` from `main`; update `CHANGELOG.md`,
`docs/decisions.md`, README status. Stop for the user to test; open a PR only when told.

**Risks:** the `meta` blob growing (hence caps); `public/sw.js` duplicated strings; iOS has no background sync, so
lists update when the app is open.
