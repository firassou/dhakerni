# Shared Lists Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Shopping-style lists that the owner and their paired partner both add to and tick off, synced through an encrypted server-held document, with voice and typed capture.

**Architecture:** One encrypted Redis hash per couple holds lists and items as separate fields; each phone keeps a local copy in IndexedDB `meta` (key `sharedLists`), edits it instantly, queues changes, and syncs through one route, `POST /api/lists/sync`, merging by newest `updatedAt` with tombstones. Pairing, the pair token, `Kv`, crypto, rate limits and Web Push are reused unchanged.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Zod 4, `idb`, Upstash Redis via the `Kv` interface, Vitest, Playwright, Vercel AI SDK (parser).

**Spec:** `docs/superpowers/specs/2026-10-21-shared-lists-design.md`. Read it first; this plan only adds file names, signatures and tests.

## Global Constraints

- `AGENTS.md`: this Next.js has breaking changes. Before writing any route or page, read the relevant guide in `node_modules/next/dist/docs/` and match the existing `src/app/api/share/*/route.ts` and `src/app/bills/page.tsx` shapes.
- Work on branch `feat/shared-lists-0.15` (already created from `main`; the spec is its first commit). Never push to `main` or open a PR unless the user says so. Stop for the user to test when done.
- Version `0.15.0` in `package.json`; update `CHANGELOG.md`, `docs/decisions.md`, README status.
- Caps: 20 lists and 500 live items per couple, 200 changes per sync, item title 1-120 chars, list name 1-40 chars. Over a cap: reject with a clear error code, write nothing.
- Tombstones (`deleted: true`) are dropped after 30 days. Newest `updatedAt` wins per list or item; a tie keeps the first argument.
- Server values are AES-256-GCM encrypted with `src/lib/server/crypto.ts`; auth is the pair token via `openPaired`; the couple key is the sha256 of the two paired session ids, sorted and joined.
- Local state lives in IndexedDB `meta` key `sharedLists`. **No IndexedDB version bump** and no new object store (`public/sw.js` reads IndexedDB by hand). `backup.ts` only exports meta keys starting with its observation prefix, so the key is excluded by default; keep it that way.
- Push only when a sync created new items, one push per sync; ticks, edits, deletes send none. Phones poll about every 20 seconds while a list screen is open, and sync on open, focus and `online`.
- After unpairing (explicitly, or a 401 `not_paired`), each phone keeps its lists as local lists and stops syncing.
- All user-facing strings exist in `messages/en.json`, `fr.json`, `ar.json` (and the service worker's `TEXT` table). Honor reduced motion; Apple-style look as the rest of the app.
- Each task ends with `npm run typecheck && npm run lint && npx vitest run <its tests>` green before its commit. Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

- Two phones edit the same item offline (tick on one, delete on the other): both converge on the newest edit, no crash (Task 1).
- A person who is not paired speaks "add milk to groceries": no `listNames` is sent, the parser makes a normal task, nothing is lost (Task 7).
- A spoken list name that matches nothing, or matches two lists: a new list is created for no match; the first match by creation order for two (Task 2).
- The 21st list or 501st item: a clear error, nothing partially written, the screen says so (Tasks 3, 6).
- Offline queue survives a reload and a double sync adds no duplicates; empty, whitespace-only, very long and Arabic/RTL titles behave (Tasks 2, 5).

---

### Task 1: Types, caps and the merge rule

**Files:**
- Create: `src/lib/lists/schema.ts`, `src/lib/lists/merge.ts`
- Test: `src/lib/lists/merge.test.ts`

**Interfaces:**
- Produces (`schema.ts`): constants `MAX_LISTS=20`, `MAX_ITEMS=500`, `MAX_CHANGES=200`, `TOMBSTONE_DAYS=30`; Zod schemas and types `SharedList {id, name, updatedAt, deleted}`, `WireItem {id, listId, title, done, updatedAt, deleted}`, `SharedItem = WireItem & {by: "me"|"partner"}`, `ListsDoc<I extends WireItem = WireItem> {lists: SharedList[]; items: I[]}`, `SyncBody = {lists: SharedList[]; items: WireItem[]}` (max `MAX_CHANGES` combined), ids match `^[A-Za-z0-9-]{1,64}$`, `updatedAt` is `z.iso.datetime({offset:true})`.
- Produces (`merge.ts`): `mergeById<T extends {id: string; updatedAt: string}>(a: readonly T[], b: readonly T[]): T[]`; `mergeLists<I extends WireItem>(a: ListsDoc<I>, b: ListsDoc<I>): ListsDoc<I>`; `pruneTombstones<I extends WireItem>(doc: ListsDoc<I>, now: Date): ListsDoc<I>`; `liveItems(doc, listId)`.

- [ ] **Step 1: Write failing tests in `merge.test.ts`**: `newest updatedAt wins per id`; `a tie keeps the first argument's value`; `items present on one side only are kept`; `tick on one side and delete on the other converge on the newer edit, in either argument order` (assert `mergeLists(x,y)` and `mergeLists(y,x)` give equal results); `pruneTombstones drops deleted records older than 30 days and keeps newer tombstones and all live records`; `SyncBody rejects more than 200 changes, titles over 120 chars, empty titles and ids with spaces`.
- [ ] **Step 2:** Run `npx vitest run src/lib/lists/merge.test.ts`; expect FAIL (modules missing).
- [ ] **Step 3:** Implement `schema.ts` and `merge.ts` per the signatures above (a `Map` keyed by id).
- [ ] **Step 4:** Run the same command; expect PASS.
- [ ] **Step 5:** Commit `feat(lists): shared list types and merge rule`.

### Task 2: Local operations and list-name matching

**Files:**
- Create: `src/lib/lists/ops.ts`, `src/lib/lists/match.ts`
- Test: `src/lib/lists/ops.test.ts`, `src/lib/lists/match.test.ts`

**Interfaces:**
- Consumes: Task 1 types.
- Produces (`ops.ts`): `LocalLists {lists: SharedList[]; items: SharedItem[]; dirty: string[]; seen: string[]}`, `emptyLists(): LocalLists`; all pure, each takes `now: Date` last and returns the new state (and what it made): `createList(s, name, now): {state, list}`, `renameList(s, id, name, now)`, `removeList(s, id, now)` (tombstones the list and its items), `addItems(s, listId, titles: string[], now): {state, added: SharedItem[]}` (trims, drops empty, truncates to 120, `by: "me"`, `done: false`), `toggleItem(s, id, now)`, `removeItem(s, id, now)`, `clearTicked(s, listId, now): {state, cleared: string[]}`, `restore(s, ids: string[], now)` (un-deletes lists/items), `markSeen(s, ids)`, `applyRemote(s, remote: ListsDoc<SharedItem>): LocalLists`. Every change adds the record id to `dirty` and sets `updatedAt = now.toISOString()`. `applyRemote` merges with `mergeLists` and keeps `dirty`.
- Produces (`match.ts`): `normalizeListName(s: string): string`, `matchList(spoken: string, lists: readonly SharedList[]): SharedList | null`.

- [ ] **Step 1: Write failing tests.** `ops.test.ts`: `addItems trims, skips blanks, caps a title at 120 chars and marks them dirty`; `toggleItem flips done and bumps updatedAt`; `removeList tombstones its items too`; `restore brings back a removed item`; `clearTicked only touches done items of that list`; `applyRemote keeps a newer local edit and a dirty id stays dirty`; `Arabic and emoji titles are kept as typed`. `match.test.ts`: `matches ignoring case, accents and a leading article` (`"Les Courses"` -> list `"courses"`; `"الكورسة"` -> `"كورسة"`); `matches plural and singular` (`"grocery"` vs `"Groceries"`); `Derja/French/English aliases land on the same list` (`"courses"`, `"groceries"`, `"كورسة"`; `"pharmacie"`, `"pharmacy"`, `"صيدلية"`); `returns null when nothing matches`; `with two matches returns the earliest created`.
- [ ] **Step 2:** Run both files; expect FAIL.
- [ ] **Step 3:** Implement. `normalizeListName`: lowercase, NFD strip combining marks (including Arabic harakat), drop leading `al-`/`ال`/`le`/`la`/`les`/`l'`/`the`, trailing `s`, then map through a small alias table (groups of equivalent names, extendable by adding a test).
- [ ] **Step 4:** Run; expect PASS.
- [ ] **Step 5:** Commit `feat(lists): local operations and list name matching`.

### Task 3: Server-side sync

**Files:**
- Create: `src/lib/server/lists.ts`
- Modify: `src/lib/server/pairing.ts` (`leave` also deletes the couple's list hash)
- Test: `src/lib/server/lists.test.ts`; extend `src/lib/server/pairing.test.ts`

**Interfaces:**
- Consumes: `Kv` (`src/lib/server/kv.ts`), `encrypt`/`decrypt`, Task 1 schemas and `mergeLists`/`pruneTombstones`.
- Produces: `coupleKey(sidA: string, sidB: string): string` (`lists:` + sha256 of the sorted pair); `syncLists(kv: Kv, sid: string, partnerSid: string, incoming: SyncBody, now: Date): Promise<{doc: ListsDoc<SharedItem>; added: {list: string; count: number}[]} | {error: "lists_full" | "items_full"}>`. Fields are `l:<id>` and `i:<id>`; an item is stored with `side: 0|1` (0 when `sid` sorts first) and returned as `by: "me"|"partner"` relative to `sid`. `added` counts items that did not exist before this call and are not deleted. Items whose list does not exist (or is deleted) are dropped. Field TTL is the `PAIR_TTL_SEC` value used in `pairing.ts`.
- `pairing.leave` calls `coupleKey` and deletes that key.

- [ ] **Step 1: Write failing tests** (`memoryKv`, a fixed encryption key as in `pairing.test.ts`): `a change from A is returned to B with by "partner" and to A with by "me"`; `an older incoming edit does not replace a newer stored one`; `added reports only newly created live items, grouped by list name`; `a tick does not count as added`; `the 21st list is rejected with lists_full and nothing is written`; `the 501st live item is rejected with items_full`; `an item for an unknown list is dropped`; `tombstones older than 30 days are removed from storage`; `stored values are not readable without decrypting` (the raw hash values do not contain the item title); `leave deletes the couple's lists` (extend `pairing.test.ts`).
- [ ] **Step 2:** Run `npx vitest run src/lib/server/lists.test.ts src/lib/server/pairing.test.ts`; expect FAIL.
- [ ] **Step 3:** Implement per the interface: read all fields, merge with the incoming changes, check caps on the merged live counts, write only changed fields, prune tombstones, return the doc.
- [ ] **Step 4:** Run; expect PASS.
- [ ] **Step 5:** Commit `feat(lists): encrypted couple lists on the server`.

### Task 4: Route, push and service worker notification

**Files:**
- Create: `src/app/api/lists/sync/route.ts`
- Modify: `public/sw.js` (the `TEXT` table in all three languages; the `push` handler; a `showPartnerList(db, data)` next to `showPartnerTasks`; `notificationclick` must open `/lists` for this notification), `src/lib/server/pair-http.ts` (`STATUS` gets `lists_full: 409`, `items_full: 409`)
- Test: `src/lib/partner/sw-parity.test.ts` (extend)

**Interfaces:**
- Consumes: `openPaired`, `failure`, `syncLists`, `getStore().getSub`, `sendRaw`, `pushConfigured`, `Subscription` (copy the shape of `src/app/api/share/send/route.ts`).
- Produces: `POST /api/lists/sync`, body `SyncBody`, response `{doc}`; rate limit `{min: 30/60s}` and `{day: 2000/86400s}`; one push `{kind: "list", count: number, list: string}` (`list` is the list name when every added item went to one list, else `""`) when `added` is non-empty and the partner has a subscription; push failure is logged, never fails the sync.
- SW strings (en/fr/ar), keys `listAdded` ("added" / "a ajouté" / "أضاف") and `listItems` ("items" / "articles" / "عناصر"); title `${name} ${listAdded} ${count} ${listItems}`, body the list name, tag `partner-list`, `renotify: true`.

- [ ] **Step 1: Write the failing test** in `sw-parity.test.ts`: `every language in the service worker has the list notification strings` (read `public/sw.js`, assert `listAdded` and `listItems` appear once per locale block of `en`, `fr`, `ar`).
- [ ] **Step 2:** Run `npx vitest run src/lib/partner/sw-parity.test.ts`; expect FAIL.
- [ ] **Step 3:** Add the strings and the push branch in `public/sw.js`; implement the route (read the Next docs first, see Global Constraints). A route test is not practical (Redis, push): it is covered by Task 8's e2e through the same `syncLists`.
- [ ] **Step 4:** Run the parity test; expect PASS. Run `npm run typecheck && npm run lint`.
- [ ] **Step 5:** Commit `feat(lists): sync route and partner notification`.

### Task 5: Phone persistence, sync and hook

**Files:**
- Create: `src/lib/lists/store.ts`, `src/lib/lists/sync.ts`, `src/lib/lists/useSharedLists.ts`
- Test: `src/lib/lists/sync.test.ts` (use the same IndexedDB test setup as `src/lib/db/db.test.ts`)

**Interfaces:**
- Consumes: Task 2 `LocalLists`/ops; `getMeta`/`setMeta`/`getSessionId` from `src/lib/db`; `getPairing` and `PartnerError` from `src/lib/partner/partner.ts`.
- Produces (`store.ts`): `LISTS_KEY = "sharedLists"`, `loadLists(): Promise<LocalLists>`, `saveLists(s: LocalLists): Promise<void>`, `LISTS_CHANGED = "dhakerni:lists"` (a window event dispatched by `saveLists`).
- Produces (`sync.ts`): `syncNow(): Promise<"ok" | "offline" | "unpaired" | "lists_full" | "items_full">`. Sends only dirty records; after the response, reloads local state, applies the remote doc with `applyRemote`, and clears a dirty id only if its `updatedAt` still equals what was sent (an edit made during the request stays dirty). On 401 `not_paired` it keeps local state and returns `"unpaired"` (the pair token is cleared by `partner.ts`'s `call`; reuse it by exporting a `listsCall` wrapper there rather than duplicating fetch headers).
- Produces (`useSharedLists.ts`): `useSharedLists(): {state: LocalLists; paired: boolean; error: string | null; apply(fn: (s: LocalLists) => LocalLists): void; sync(): void}`. `apply` saves, then triggers a sync. The hook syncs on mount, `visibilitychange` to visible, `online`, and every 20 000 ms while mounted.

- [ ] **Step 1: Write failing tests** with a mocked `fetch`: `an offline edit stays dirty and is sent when the connection returns`; `a reload keeps the queue` (save, reload from IndexedDB, dirty ids intact); `syncing twice sends each record once and adds no duplicates`; `an edit made during the request stays dirty`; `a 401 not_paired returns "unpaired" and keeps every list and item`; `lists_full from the server surfaces as the return value and keeps the local items`.
- [ ] **Step 2:** Run `npx vitest run src/lib/lists/sync.test.ts`; expect FAIL.
- [ ] **Step 3:** Implement the three files per the interfaces.
- [ ] **Step 4:** Run; expect PASS. `npm run typecheck && npm run lint`.
- [ ] **Step 5:** Commit `feat(lists): on-device lists with offline queue and sync`.

### Task 6: Lists screen, navigation and copy

**Files:**
- Create: `src/app/lists/page.tsx`, `src/components/ListsScreen.tsx`
- Modify: `src/components/HomeScreen.tsx` (header link next to the Bills link at ~line 667, rendered only while paired, new icon in `src/components/Icon.tsx`), `messages/en.json`, `messages/fr.json`, `messages/ar.json` (new `lists.*` group and `nav.lists`; update `partner.privacy`), `README.md` (privacy bullet at ~line 97 and status line), `src/components/SettingsScreen.tsx` only if it repeats the privacy text
- Test: `e2e/lists.spec.ts` is Task 8; here add a render-level unit test only if the repo already has component tests (it does not: verify by running the screen in `npm run dev` with the browser tools).

**Interfaces:**
- Consumes: `useSharedLists`, Task 2 ops, `useUndoToast`, `useI18n`, the layout and Apple-style classes used by `src/components/BillsScreen.tsx` and `src/app/bills/page.tsx`.
- Produces: route `/lists`. Overview: lists with "N left", "New list" row, rename and delete per list. One list (state in the URL hash or component state, not a new route): add field with mic, unticked items, ticked items collapsed with "Clear ticked", animated ticking (transform/opacity only, reduced-motion path), Undo via `restore` after delete or clear, a small "partner" tag on items with `by: "partner"` not in `seen` (call `markSeen` when the list is open), a visible message for `lists_full`/`items_full`. The screen's mic only dictates into the add field, using the existing `transcribe` client in `src/lib/ai/client.ts`; it does not go through the parser (Task 7 covers the main-screen voice path).
- Accessible names that Task 8 relies on: button "New list", textbox "Add an item", one checkbox per item named by its title, button "Clear ticked".
- Copy: privacy text becomes "Shared lists stay on the server, encrypted, until you unpair." (all three languages) and keeps the existing inbox sentence.

- [ ] **Step 1:** Add the strings in all three message files first (keys identical across files; `npm test` has an i18n key-parity test if present, otherwise check by eye with a one-line `node` script comparing keys).
- [ ] **Step 2:** Build the page and screen; read the Next docs guide for pages first (Global Constraints).
- [ ] **Step 3:** Verify in the running app (`npm run dev`) with two profiles or the Task 8 fake server: create a list, add, tick, undo, clear; light and dark; reduced motion emulated; 360px width; Arabic RTL.
- [ ] **Step 4:** `npm run typecheck && npm run lint && npm test`; expect green.
- [ ] **Step 5:** Commit `feat(lists): lists screen and navigation`.

### Task 7: Voice and typed capture ("add milk to groceries")

**Files:**
- Modify: `src/lib/ai/schema.ts` (`ParseResult.listItems`, `ParseRequest.listNames`), `src/lib/ai/prompt.ts` (rule 18 and the request rendering in `src/lib/ai/parse.ts`), `src/lib/ai/understand.ts` (return `listAdds`), `src/lib/ai/useCapture.ts` (apply them), `scripts/eval.mts` and its `evals/` samples
- Create: `src/lib/lists/voice.ts`
- Test: `src/lib/lists/voice.test.ts`, extend `src/lib/ai/apply.test.ts` only if `toTasks` changes (it should not)

**Interfaces:**
- Consumes: Task 2 `matchList`, `createList`, `addItems`, `removeItem`, `removeList`; Task 5 `loadLists`/`saveLists`/`syncNow`.
- Produces (`schema.ts`): `ParseResult.listItems: {list: string (1..40); items: string[] (1..120 each, max 30)}[]`, required in the model's output, described as "empty unless the sentence puts things on a named shared list"; `ParseRequest.listNames?: string[]` (max 20, each max 40). The client tolerates a missing `listItems` (`?? []`) so older mocks keep working.
- Prompt rule 18: use `listItems` **only when the request carries `listNames`** (the person is paired); then, for sentences that add things to a named list ("زيد الحليب و البيض للكورسة", "ajoute du lait et des oeufs aux courses", "add milk to groceries"), return the list name as said and one clean item per thing, and **no task** for them. Without `listNames` the model must make normal tasks.
- Produces (`voice.ts`): `applyListAdds(adds: {list: string; items: string[]}[], now?: Date): Promise<{summary: {list: string; count: number}[]; undo: () => Promise<void>}>`: for each add, `matchList` against existing lists, else `createList`; `addItems`; `saveLists`; kick `syncNow()`. `undo` removes the added items and any list this call created.
- `understand` sends `listNames` only when `getPairing()` is non-null (names from `loadLists()`, live lists only) and returns `listAdds`. `useCapture.submitText`: when `listAdds` is non-empty call `applyListAdds` and show a toast "Added {count} to {list}" with Undo (`lists.addedVia`, all three languages); the "no task" message must not fire when only list items were made. Extend `CaptureOutcome` with optional `lists?: {list: string; count: number}[]` and make the voice result card show "Added N to <list>" (read `src/components/VoiceCard.tsx` and `HeardLine.tsx` for where the "Added" line renders).

- [ ] **Step 1: Write failing tests** in `voice.test.ts`: `adds the items to the list whose name matches the spoken one`; `creates a new list when nothing matches and undo removes both the items and that list`; `two items become two list items`; `matching is case and accent insensitive`. Add a case to `src/lib/ai/schema` tests if they exist: `ParseRequest accepts listNames and rejects 21 names`.
- [ ] **Step 2:** Run `npx vitest run src/lib/lists/voice.test.ts`; expect FAIL.
- [ ] **Step 3:** Implement `voice.ts`, then the schema, prompt, `understand` and `useCapture` changes.
- [ ] **Step 4:** Add eval cases to `scripts/eval.mts` (French, Arabic, English: "ajoute du lait et des oeufs aux courses", "زيد الحليب و البيض للكورسة", "add milk to groceries", "add paint to the hardware list" with no such list, and one ordinary task sentence that must produce no `listItems`, and one with `listNames` absent that must produce a task). Run `npm run eval`; expect the new cases pass (the known flaky case `m03` is unrelated).
- [ ] **Step 5:** `npm run typecheck && npm run lint && npm test`; commit `feat(lists): add to a list by voice or typing`.

### Task 8: End-to-end, two devices

**Files:**
- Create: `e2e/fake-server.ts` (move `fakeServer` and the two-context setup helpers out of `e2e/partner.spec.ts`, keep its behavior, add the lists route calling `syncLists` with the partner session id from `pairing.verify`), `e2e/lists.spec.ts`
- Modify: `e2e/partner.spec.ts` (import the moved helper)

**Interfaces:**
- Consumes: Task 3 `syncLists`, `memoryKv`, `pairing`; `pinMidday` from `e2e/clock.ts`; the pairing steps in `e2e/partner.spec.ts` (copy the sequence, do not change it).
- Produces: tests in `e2e/lists.spec.ts`: `a list made on one phone shows up on the other and ticking syncs back`; `edits made offline on both phones converge after reconnecting` (use `context.setOffline`); `adding by voice puts items on the matching list` (mock `/api/parse` returning `listItems`); `a sentence for a list while unpaired becomes a normal task` (no `listNames` in the request body: assert on `route.request().postDataJSON()`); `the 21st list shows the limit message`; `after unpairing each phone keeps its lists`. Call `pinMidday(page)` before the first `goto` in every spec.

- [ ] **Step 1:** Move the helper, run `npx playwright test e2e/partner.spec.ts`; expect still green (refactor only).
- [ ] **Step 2:** Write the new spec; run `npx playwright test e2e/lists.spec.ts`; expect FAIL where the feature is incomplete, then fix the feature (not the test) until PASS on both `mobile` and `desktop`.
- [ ] **Step 3:** Run the whole suite `npx playwright test`; expect green apart from the 3 known desktop-only skips.
- [ ] **Step 4:** Commit `test(lists): two-device end to end`.

### Task 9: Docs, version and final verification

**Files:**
- Modify: `package.json` (`0.15.0`), `CHANGELOG.md` (new `## [0.15.0]` section above `[0.14.0]`, user-facing wording like the earlier entries), `docs/decisions.md` (new entry: shared lists are the first long-lived server state; encrypted, per-couple, deleted on unpair; why the earlier "stateless server" rule changed; tombstones; last-write-wins), `README.md` (status line `v0.15.0`)

- [ ] **Step 1:** Make the edits.
- [ ] **Step 2:** Run `npm run typecheck && npm run lint && npm test && npx playwright test`; expect all green (report the counts honestly; if anything fails, say so).
- [ ] **Step 3:** Commit `chore: shared lists (0.15.0)`.
- [ ] **Step 4:** Stop. Tell the user what to test by hand (real push on a phone: add items on one device, see "Sami added 3 items" on the other; voice add in Derja; offline edit and reconnect; unpair) and wait. Open a PR only when they say "PR".
