# Decisions

## D1. Stack

Next.js 16.4 (App Router) + React 19.3, TypeScript strict, Tailwind v4, `idb` for IndexedDB, Zod 4,
Vercel AI SDK 7, Vitest 5, Playwright 1.64. Versions were taken from `npm` at install time on 2026-10-08.

## D2. i18n without URL prefixes

Locale lives on the device (localStorage) and defaults to `navigator.languages`. The app has no
server-rendered, locale-specific content, so URL routing would add cost without benefit. Messages are
JSON in `messages/`. An inline script sets `lang`/`dir` before first paint to avoid flashes.
Server and first client render both use English, and the real locale applies right after hydration.

## D3. Hand-written service worker

Serwist's Next plugin targets webpack; this project builds with Turbopack. A small `public/sw.js`
covers the offline shell and, from v0.6, push handlers.

## D4. Web Push: platform state (researched 2026-10-08), what is built, and the fallback

- **Android / desktop (Chrome, Edge, Firefox):** Web Push works in the browser and in an installed PWA.
- **iOS / iPadOS:** only for a PWA added to the Home Screen, with permission requested from a tap. Not in a
  normal Safari tab. iOS has no background sync, and storage may be evicted after inactivity.
- **Notification buttons (Done, Snooze, Open):** supported in Chrome, Edge and Android. **Desktop Firefox shows
  no action buttons**; clicking the notification opens the app, which then shows the reminder with Done and
  Snooze. The Settings screen says so.
- **Chrome refuses Web Push in incognito.** Automated tests therefore use a persistent profile.

What is built (v0.5):

1. The app schedules and shows reminders itself while open (alert card with Done / Snooze / Open, and a system
   notification when the tab is in the background). This needs no server.
2. With notifications on, the app syncs future reminders to `/api/reminders`. The server stores only the push
   subscription, the anonymous session id, the fire time and a title cut to 80 characters, all AES-256-GCM
   encrypted, in Upstash Redis. A scheduler calls `/api/cron/fire` every minute; due reminders are claimed
   atomically (so none is sent twice), pushed, and deleted. A dead subscription (404/410) is forgotten.
3. The service worker shows the notification, marks the task as notified in IndexedDB (so the app does not alert
   again), and handles Done and Snooze by editing IndexedDB directly, so they work with the app closed.
   Snooze also re-schedules on the server.
4. Turning notifications off sends `forget`, which deletes the subscription and every scheduled reminder.
5. Subscription endpoints are checked against known push services only (FCM, Mozilla, Apple, Windows), so the
   server cannot be made to call arbitrary URLs.

Fallbacks, in order: in-app alerts while the app is open; server push when subscribed; on iOS in a Safari tab, an
install guide; if push is blocked or unsupported or the server is not configured, Settings says so plainly and
reminders still appear while the app is open and as the overdue chip.

**Scheduler.** Vercel Cron on the Hobby plan runs at most once a day, which is too slow for reminders. Use a free
external pinger every minute (see README) or Vercel Pro cron. Locally: `npm run dev:cron`.

**Manual triggers instead of location.** Tasks waiting on an event ("after I leave work") show a one-tap button
("I'm leaving work"). Pressing it fires those reminders now and records the time as a low-confidence fact; it only
affects behavior after the same time repeats. No geofencing or location is used.

## D5. Speech-to-text and parser model (v0.3)

**Decision: ElevenLabs Scribe v2 for speech-to-text** (`STT_PROVIDER=elevenlabs`, the default), chosen from a
real-voice comparison on 2026-10-08 with the dev page `/dev/stt`. The parser model is a separate choice (below).

Real-voice result (one 11-second sentence, Derja mixed with French, spoken by the project owner):

- **Scribe v2** kept the Derja as spoken ("بش ناخو عصير… حاب نمشي للدار") and kept French words in Latin
  script ("shampooing", "gazoz"). The only candidate that obeyed "do not translate".
- **Groq Whisper large-v3 and v3-turbo** rewrote the Derja into formal Arabic ("نريد أن نأخذ عصير…"),
  changing the words. Fast (about 2 s) and free, but wrong for this app.
- **Gemini 3.5 Transcribe** returned empty text on browser-recorded audio in two tries (cause not found).
  **Gemini 3.5 Flash** was out of free quota.
- This is one speaker and a few sentences, not a benchmark. Keep using `/dev/stt` to re-check, and note
  Scribe's free credits are limited: check usage before launch.

What the research found (2026-10-08):

- No public benchmark compares commercial STT on Tunisian Arabic. The only Derja study found
  (TuniSpeech-21h, Jan 2026) put its best open model, Whisper large-v2, at about 25% WER.
- `TuniSpeech-AI/whisper-tunisian-dialect` (Hugging Face) is the one Tunisian-specific model. It is CC-BY-NC
  (non-commercial), 2B parameters, not hosted by any inference provider, and tuned for short clips. Not usable
  in this app now; revisit only for self-hosting.
- Candidates wired in behind `STT_PROVIDER`: `groq` (Whisper large-v3 / turbo), `gemini`
  (`gemini-3.5-transcribe`, a dedicated model that answers in `audioTranscription.text`), `elevenlabs`
  (Scribe v2). The browser Web Speech API is not used.

What happened when I tried to benchmark:

- Before the real-voice test, synthetic clips failed: Gemini TTS free tier allows 10 requests/day and
  ElevenLabs free accounts cannot use TTS via API. A first clip batch was also invalid (the TTS read my
  instruction aloud). Those numbers were discarded; nothing from them is used here.
- `/dev/stt` (dev only) records one sentence and shows what every candidate heard.

Free-tier reality (checked): Google AI Studio free tier allows about 20 requests/day per Gemini model, which is
exhausted by one eval run, so Google needs billing for real use. Groq's free plan allows Whisper at 2,000
requests/day and its chat models (`openai/gpt-oss-120b`, Qwen) at 1,000/day.

Parser eval (`npm run eval`, 48 cases, text input, strict: every field of a case must be right):

- `gemini-3.5-flash-lite`: 48/48. `gemini-3.5-flash`: 20/20 of the cases it could run before the daily quota
  ended.
- **Read this number with care.** The cases and the prompt were written together and the prompt contains a few
  of the same example phrases, so this is not an independent test. It also excludes speech-to-text errors.
  It shows the pipeline and resolver work, not how well the app understands any given person. Expect lower
  accuracy on real speech; add misses from real use to `evals/cases.json`.

## D7. The model describes time; code resolves it

The parser returns a structured `when` (kind, day, time, dayPart, offset, vague word, anchor) and never
computes dates. `src/lib/time/resolve.ts` turns it into an instant in the device's time zone. This keeps date
math deterministic and testable, lets learned profile values (v0.5) override defaults, and lets one reminder be
shared by several tasks. "Today" with no clock time, once the morning has passed, resolves to "Needs time"
instead of a time already in the past.

## D8. Rate limiting

`/api/parse` and `/api/transcribe` require a session id header and allow 20 calls/minute and 400/day per
session, plus a looser per-IP cap (5x) so a made-up session id does not buy unlimited calls. Counters live in
Upstash Redis when configured, in memory otherwise.

## D6. Secrets

Keys live in `.env.local` (gitignored) and are read only in server routes. `.env.example` lists names.

## D9. Learning: what is learned, when it counts, how it is corrected

Everything learned is a row in the `profile` store (key, value, source, confidence, updatedAt), visible and
editable on the "What Dhakerni knows about you" screen. Nothing is learned while the learning switch is off;
facts already saved are still used until deleted.

| Fact                          | Learned from                                                                      | Used for                                   |
| ----------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------ |
| `vague.<word>` (minutes)      | answering a question                                                              | resolving that word silently               |
| `anchor.<event>` (clock time) | answering a question; pressing a trigger at a repeatable time                     | resolving that event silently              |
| `usual.time.<category>`       | 3+ clock times the person said or set for that category, mostly within 45 minutes | the time for "tomorrow" with no clock time |
| `priority.<category>`         | 3 of the last 4 manual priority edits agree                                       | default priority when the parser gave none |
| `snooze.default`              | the same non-default snooze chosen 3 times in a row                               | the Snooze button and notification         |
| `language.mix`                | every 10 tasks, if both Arabic and Latin script are common                        | one hint sentence to the parser            |
| `frequent.<title>`            | the same title added 3, 5, 10 times                                               | shown on the screen only (not used yet)    |

**Trust threshold.** A first answer is saved at confidence 0.75 and used at once (the person just told us).
Anything noticed from behavior starts at 0.4 and is ignored until it repeats and reaches 0.6 (+0.15 per
confirmation). Times from defaults ("tomorrow morning" = 08:00) or relative phrases ("in 10 minutes") never
teach anything, so the app cannot reinforce its own guesses.

**Corrections outweigh older data.** If the person changes a time the app assumed, the learned value loses 0.25
confidence, so it may drop below the threshold and the app asks again. The same new value twice in a row
replaces the old one; a different second value does not. Typing a value on the memory screen sets confidence 1.

**What the AI sees.** Each parse request carries only trusted facts that matter for that sentence (a vague word
that appears in it, the language mix). Anchors, usual times, titles and everything else stay on the device.

**Since v0.10:** `frequent.<title>` drives the "Add again" chips and `heard.<word>` holds fixed mis-hearings
(D22). Still not learned: abbreviations and personal vocabulary beyond these.

## D10. Backup

Export writes one JSON file: tasks, profile facts, the observations behind them, learning switch and language.
It leaves out the anonymous session id and the push subscription, which belong to one device. Import validates
every item with the same Zod schemas and skips damaged ones (and says how many). Merge keeps current data and
lets the newer copy win; Replace makes the device match the file.

## D11. Prayer-time words

`adhan` (maintained, MIT) computes the five prayers on the device from a city the person picks in Settings
(the 24 governorate capitals, a fixed list: no location lookup, nothing detected or sent). Method: Fajr and Isha
at 18 degrees (Tunisia's Ministry of Religious Affairs), Asr with the standard shadow (Maliki, Shafi'i, Hanbali).
The parser maps a prayer name used as a moment ("عند المغرب") to `prayer_<name>` and "بعد العصر" to
`after_prayer_<name>` (the adhan plus 20 minutes). With a city set these resolve to a real time, shown as an
editable chip ("After Asr ≈ 16:12"), recomputed per day so winter and summer are right. Without a city the app
asks, and the question offers a link to Settings. "العشاء" alone near the evening means dinner; the Isha prayer is
used only when the prayer is clearly meant. Prayer anchors never create "I'm leaving..." trigger buttons and never
become learned facts, because they come from the clock.

## D12. Accessibility and speed: what is checked, and how

- **axe-core** (WCAG 2.0/2.1/2.2 A and AA) runs in the e2e suite on the home screen (empty and with tasks, an open
  question), Settings, the memory screen and the task editor, in light, dark, English and Arabic. A guard test
  injects a deliberate contrast failure and requires the scanner to catch it, so a green run means something.
  axe finds roughly a third of accessibility problems automatically; it does not replace testing with a screen reader.
- **Keyboard:** one test does the main flow with the keyboard alone (add, complete, undo, edit, filter, record and
  cancel). Focus rings are asserted to be visible. Closing the editor or the import dialog returns focus to the
  button that opened it.
- **Speed:** measured in the page from the click event to the result on screen, dev build: completing a task
  about 6 ms, opening the editor about 23 ms, a typed task appearing about 70 ms including a mocked parse and the
  IndexedDB write. The 100 ms budget is asserted for the first two.
- **Motion:** every animation is switched off by `prefers-reduced-motion`.
- **Not verified:** real screen readers (VoiceOver, TalkBack, NVDA), 60 fps on low-end phones, and iOS Safari.

## D13. A smarter parser: understanding, not extracting

The parser's job is to turn a loose spoken idea into a clear, usable task. For each task it returns:

- **title**: a short action (verb + object), clearer than the raw words but in the person's own dialect and script
  ("nelbess labsa 9bal ma tji x" becomes "nbadel 7wayji").
- **description**: the full idea restated, keeping every detail (order, conditions, people, places, reasons).
  Stored in the task's description field. Never adds facts. With several tasks from one sentence, each gets only
  its own part.
- **items** with quantity and unit ("ill bought two juice" gives title "Buy juice" and 2x juice). Things bought or
  prepared together become ONE task with a checklist; different actions stay separate tasks.
- **steps** (explicit sequence words only) and **suggested steps** (at most 4, only for big multi-part goals).
  Suggestions are never steps until the person adds them.
- **decision** when the person is undecided: the options, plus a recommendation and one-sentence reason only when
  what they said tips the balance (null otherwise, always null for medical, legal or investment questions). The
  UI labels it "Suggestion" and the person picks freely.
- **priority** also from consequences (a bill that will be cut off), and "low" from "if I have time".

Guardrails in the prompt, each added after a real failure in the eval: never translate or formalize Derja; never
drop a time cue (Latin-letter Derja like "ghodwa" included); a plain "and" between two actions is two tasks; a
repeating task does not get "today" as its day.

**Honest limits.** The eval cases (68) are written by us, so a high score is not a promise about real speech.
Quantities, items and decisions are model judgments and can be wrong, which is why each is editable, and
suggestions and recommendations are labelled as suggestions. Task data saved by older versions is normalized when
loaded (missing fields get safe defaults), after an early build crashed on tasks saved before items existed.

## D14. Feedback for every action

Whenever the person does something, the screen shows what is happening. Dragging to reorder: the card lifts (shadow,
ring, slight tilt) and follows the pointer, a dashed placeholder marks where it will land, neighbours glide aside,
the card eases into its slot on release and its landing spot flashes briefly, with a small vibration on pick-up and
drop, and spoken announcements for screen readers. Deleting: the card slides away before it is removed, with Undo.
Completing: the check draws, then the card fades. Adding: the card springs in. Recording: live waveform, a running
clock, a cancel button. A bug found here: an entrance animation that kept its end state overrode the drag library's
movement, so cards only snapped at the end. Entrance animations must not keep `transform` after they finish.

## D15. Reminders that are hard to miss, without a native app

The app stays a PWA installed from Chrome (no APK). A web app cannot ring like an alarm: no full-screen wake, no
alarm sound, no scheduling on the device. A push can also be delayed or dropped while the phone sleeps, most
often when Android restricts Chrome's battery use. What is done instead:

- **Repeat until answered.** After sending, the server schedules the same reminder again 3 minutes later, twice
  (`REPEATS`, `REPEAT_MS` in `src/lib/server/reminders.ts`). Done on the notification sends `cancel`; Snooze
  replaces the record; opening the app syncs a list that no longer contains it. Any of these stops the repeats.
- **Each copy buzzes** (`renotify` and a long `vibrate` pattern), instead of silently replacing the first.
- **Settings tells Android users** to set Chrome's battery use to Unrestricted. The app cannot change that.

Not verified on a real phone: where the missed reminders were lost (Chrome restricted, or the every-minute
scheduler skipping runs). If reminders are still missed with Chrome unrestricted, check the scheduler first.

## D16. Voice is checked before it is understood

Typed sentences are understood well; spoken Derja often is not, because the speech-to-text step gets words wrong
and the person never saw what was heard. The transcript now goes into the text field (a toast says to check it)
and nothing is created until it is sent. This costs one tap and makes every speech-to-text mistake visible and
fixable. It does not make the speech-to-text itself more accurate; `/dev/stt` is still the place to compare
providers. Voice answers to a clarifying question are unchanged.

## D17. The Done list is a short look back

Finished tasks are deleted 24 hours after they were completed (`DONE_KEEP_MS`), checked on load and every 30
seconds while the app is open. There is no setting for the length yet.

## D18. Why reminders did not arrive with the app closed, and what guarantees them now

**Found on 2026-10-08, with evidence.** Reminders due 5 to 7 minutes earlier were still sitting in the
production store, and stayed there while watched. Calling `/api/cron/fire` once by hand sent them at once
(`sent: 2, failed: 0`). So push worked; nothing was calling the endpoint. The every-minute pinger the design
relied on (cron-job.org, set up by hand) was not running, and nothing in the app said so: Settings showed
"On. Reminders arrive even when the app is closed."

What changed:

- **Callers that need no manual setup.** A GitHub Actions workflow calls once a minute (each run keeps going for most of an hour and the next one
  takes over, because GitHub starts scheduled runs late and skips some); a daily Vercel cron is
  a safety net; every app sync also sends whatever is due. With `QSTASH_TOKEN` set, the server books a call
  for the exact minute of each reminder (`src/lib/server/schedule.ts`), including repeats and retries.
- **No silent failure.** `/api/push/key` reports `background: "stalled"` when a reminder has waited more than
  2 minutes, or when nothing has triggered the server lately and QStash is not set up. Settings shows it in red.
- **A real test.** "Send a test" also books a reminder through the whole server path one minute later. If it
  arrives with the phone locked, background reminders work.
- **A due reminder is never deleted by a sync.** The app lists only future reminders, so a reminder that had
  just become due looked "no longer wanted" and was removed: with the app alive in the background, it was gone
  before the server sent it. Now a due reminder ends only by itself (after its last repeat) or when the
  person answers (Done sends `cancel`, Snooze replaces it).
- **A failed send is retried** a minute later, up to 5 times, instead of the reminder being deleted.
- **The app does not let go of a sync.** It retries failed syncs, re-syncs every 10 minutes, and syncs at
  once when the page is hidden or closed (`keepalive`), so "add a task, lock the phone" still reaches the
  server.
- **A replaced push address is reported at once** by the service worker (`pushsubscriptionchange`).
- **The page always posts a system notification** for a due reminder, visible or not, so it is in the
  notification list even with no server.

Still true: a web app cannot make Android deliver a push to a browser it has put to sleep. Settings tells
Android users to set Chrome's battery use to Unrestricted (D15).

## D19. An Android app was tried and removed

On 2026-10-08 a Capacitor shell around the live site was built, with reminders as Android alarms set on the
phone. It was removed the same day, before any release: for the person using it, it was the same as the web
notifications, and not worth a second thing to install and keep signed. The app stays a PWA (D15). The work
is in the git history (merge `feat/android-and-reliable-reminders`) if it is ever wanted again.

## D20. Notifications are asked for on the first visit

The offer used to wait until a task had a reminder, as a banner, with the real switch in Settings. Now the
browser's permission prompt opens on the very first visit, once, as soon as the intro is over
(`PushBanner`). Safari and Firefox only prompt after a tap, so the banner is also shown from the start,
whether or not there is a reminder yet. "Not now" hides it for good; Settings still has the switch.

## D21. Repeating tasks move forward; they are not copied

Finishing a task that repeats and has a time moves the same task to its next date (`src/lib/tasks/recur.ts`):
same clock time, the next day its rule allows, strictly in the future, checklist and steps cleared. One task,
one card, one server reminder; Undo is simply the task as it was. A repeating task with no time is finished
like any other, because there is nothing to move it to. The service worker has the same rule in plain
JavaScript (it cannot import the app's code), so Done on a notification books the next reminder even if the
app is never opened; the two copies must be kept in step, and the tests are on the app's copy.
**Limits:** there is no history of past rounds (D17), and a repeating task tied to a prayer keeps the clock
time it first resolved to instead of following the prayer through the year.

## D22. An earlier reminder is a distance, not a second time

"Remind me an hour before" is stored as `remindBefore` (minutes) next to `dueAt`, which stays the time of the
thing itself. Every place that moves `dueAt` (editor, snooze, repeat, reschedule) therefore keeps the two
consistent for free. The server holds it as a second entry, `<taskId>~early`, sent once and titled with the
appointment's clock time. A reminder counts as shown when the task was notified up to a minute before it,
since the server's clock and the phone's differ a little. Snoozing during the early phase shortens the
distance and leaves `dueAt` alone.

## D23. What a sentence may say about tasks that already exist, and what leaves the device for it

Two mechanisms, deliberately separate:

- **Edits by the AI** (`src/lib/ai/edits.ts`). The request carries at most 5 open tasks that share a word
  with the sentence (common words like "the", "باش", "pour" do not count), under short refs: title and
  unchecked item names. The parser may answer with `complete`, `reschedule` or `check_item` for a ref. An
  unknown ref, an unresolvable time or an item not on the list is skipped, never guessed. This is a change
  to the privacy model (README): before, no task text other than the sentence itself was sent.
- **Joining an open checklist, in code** (`mergeIntoOpenLists`). A freshly parsed task that is only things
  (has items), has no time and no repeat, and shares its category with an open checklist is merged into the
  most recently touched one: no duplicates, a checked-off item comes back unchecked, quantities add up. The
  parser only gets one sentence saying a checklist is open in that category, so a single thing ("add milk")
  comes back as an item.

**Limits:** matching is by shared words, so "move my appointment" will not find "طبيب الأسنان"; a wrong match
by the model changes the wrong task (one Undo restores it). The eval set has no cases for edits yet.

## D24. Fixed transcripts teach, slowly on purpose

Since D16 the person corrects the transcript before sending. `corrections()` compares what was heard with what
was sent and keeps only one-for-one word swaps where most of the word survived (edit distance at most half
its length): that is a mis-hearing; "bread" changed to "milk" is a change of mind and teaches nothing. Each
pair is a `heard.<word>` fact from behavior, so it is applied to new transcripts only after the same fix has
been made three times (0.4, 0.55, 0.7 against the 0.6 threshold). Slow, but a wrong automatic replacement in
every future transcript would be worse than fixing a word twice more.

## D25. Ramadan and the prayers around it

`iftar` is Maghrib and `suhoor` is shortly before Fajr all year. In Ramadan `after_breakfast` is treated as
`after_prayer_maghrib` (`src/lib/prayer/ramadan.ts`); the question and the chip then speak of Maghrib, and a
city is needed as for any prayer word. Ramadan is read from the Umm al-Qura calendar through `Intl`, which can
differ by a day from the date announced in Tunisia, so Settings has Follow the calendar / On / Off.
`before_prayer_<name>` is 15 minutes ahead unless a distance was said.

## D26. Smaller choices in v0.10

- **Triggers for any event.** The parser names an unknown event with its own key and returns the person's
  words for it (`anchorLabel`), shown on the button. Events that come from the clock (prayers, iftar, suhoor)
  get no button. Tasks saved earlier under the generic key `before_event` share one button.
- **Add again.** A title is offered once it has been added 3 times (when its `frequent.` fact appears; three
  additions are the repetition, so this fact is not held back by the trust threshold), from a template saved
  at each addition after that, at most 3 chips, never for a title already open.
- **Share target.** `GET /?title=&text=&url=` fills the field and cleans the address. Android only: iOS does
  not support share targets for web apps.
- **Evening summary.** Off by default. Composed during a sync and booked as one more reminder (`digest`, sent
  once, no buttons). It says what the device knew at the last sync: tasks finished from notifications since
  then are still counted. Fixed at 21:00.

## D27. Speaking creates the task; the words are shown, not edited (v0.12)

Voice used to put the transcript in the text field to be checked and sent. It now goes straight on: the words
animate into an "I heard" card, the task is created and the card offers Undo (`VoiceCard`, `HeardLine`).
Derja speech-to-text is still wrong often enough to matter, so each word is a button: fixing one undoes what
the wrong words made, re-runs the corrected sentence (so there is never a duplicate) and teaches the fix with
`observeHeard`, exactly as editing the field did. Speech-to-text is still one batch request (Scribe v2, D5),
so "live words" is a reveal after release, not a stream. Typing keeps the field and the Undo toast.

## D28. Apple's system look (v0.12)

The palette is Apple's system colours; `--door*` became `--brand*`. Orange (`#ff9500`) fails AA as text on white
(2.2:1), so it is only a fill, with `--brand-text` (`#bf3000`, dark `#ffb340`) for text, `--brand-ink` for text on an
orange fill and `--brand-glyph` (white) for icons on it. Red and orange are close in hue, so danger always comes
with an icon or a word. Tasks sit in one inset grouped list (rows keep swipe, drag and the leave animations; the
separator is a pseudo-element). San Francisco is not licensed for the web outside Apple devices, so the font
stack falls back to Readex Pro, which keeps Arabic and Derja looking right. The logo is `assets/logo.svg`.

## D29. Bills are tasks with a `bill` field; the picture is never kept (v0.13)

A bill is an ordinary task (`list: "bills"`) with `bill: { provider, amountMillimes, reference, paidAt }`, so the
reminder, push and backup pipelines work unchanged and IndexedDB needs no version bump. Money is whole millimes;
`parseMillimes` reads what is printed ("45,300", "45.300", "٤٥٫٣٠٠") with the Tunisian convention that a lone
separator followed by three digits is the decimal point. Following D7 the model only reports what is printed
(amount and date as text, plus its own YYYY-MM-DD guess); the code resolves them, trusts a printed day-first date
over the model's conversion, and drops a date more than 400 days from today so the person is asked instead.
`POST /api/bill` takes a multipart photo/PDF (4 MB cap) or text, has its own tight rate limit, and stores nothing.
Images need the Gemini vision model (the Groq fallback cannot see); pasted text can fall back. The client shrinks
photos to 1800 px JPEG before upload. Every extraction goes through a review sheet: a wrong amount in a reminder
is worse than one more tap. Paying a monthly bill advances the task (`completeTask`) and leaves a paid copy, so the
month's totals stay right; paid bills older than the previous month are removed. Push titles are unchanged: the
amount is not added to them.

## D30. Partner sharing: pair token, encrypted inbox, nothing shared by default (v0.14)

Identity is still a self-generated session id, which anyone can claim, so pairing cannot rest on it. Pairing is a
single-use 8-character code (no 0/O/1/I, 10 minutes, taken atomically with `GETDEL`). Joining mints a 256-bit
**pair token** for each device; the server keeps only its SHA-256 and every `/api/share/*` and `/api/pair/leave`
call must present it, so knowing someone's session id buys nothing. The inviter collects their token from
`GET /api/pair/status` and it stays available until they use it once (a lost response must not lose the pairing).
Joining is throttled to 8 a minute and 40 an hour per device.

What the server holds about a pair: the two links, the token hashes, and an inbox of tasks sent and not yet taken.
All encrypted with the existing AES-256-GCM key; an item is deleted when the partner's device acknowledges it and
expires after 14 days; the inbox holds at most 50. It never holds the partner's name (each side names the other
locally) or anything that was not sent. Unpairing deletes both links, both tokens and both inboxes.

A shared task carries only its content (`SharedTask`): title, notes, time, priority, list, checklist, steps,
repeat. No ids, reminders or learned guesses; a bill goes as a plain task (list `inbox`, no amount or reference).
The inbox id becomes the task id on the receiving side, so a delivery taken twice (service worker and open app)
is one task. A task is saved before it is acknowledged: a crash delivers it again, never loses it.

**Delivery.** `POST /api/share/send` stores the task and pushes `{kind: "assigned", title}` to the partner's
subscription. The service worker answers by draining the inbox itself and writing the tasks straight into
IndexedDB ("lands directly", no accept step), then notifies; the open app drains on start, on focus, when back
online and every minute, so a lost push or an offline phone only delays it. `public/sw.js` has its own copy of the
task builder; `src/lib/partner/sw-parity.test.ts` fails if it drifts from `fromShared`.

**Voice.** `assignTo: "partner"` in the parse schema plus a prompt rule; when paired, the partner's name goes to
the AI as a hint ("The person's partner is called Sami."), which is the only place the name leaves the device.
A task that cannot be delivered stays as the person's own, with a toast.

**Finishing.** A shared task carries `share: { id, done }` on both copies (`id` is the delivery's inbox id).
`done` is the state both copies last agreed on, so `task.done !== share.done` means "this was changed here, tell the
partner" (`useShareSync`, retried when back online and every minute). The note travels as a status entry in the
partner's inbox, keyed `st-<id>` so a burst of toggles is one message; applying it sets `done` and `share.done`
together, which is what stops it echoing back. A finish also pushes `{kind: "finished"}`; the service worker applies
the status and notifies. Reopening syncs silently. Last change wins; nothing else about the task is synced, and a
repeating task that rolls to its next date is not a finish. The unlinked case (deleting a copy) is not synced.

**Not done.** Edits to a shared task are not synced (only done and reopened), and there are no tombstones for
deletes. Only two people per pairing.

## D31. Shared lists: the first long-lived server state, per couple, merged by newest edit (v0.15)

Until now the server held nothing for long: a reminder is deleted once sent, an inbox entry once taken. Shared lists
cannot work that way, because two phones edit the same items over weeks, often while one is offline, and each must
be able to catch up on what the other did. So the couple's lists live on the server until they unpair.

**Storage.** One Redis hash per couple, key `lists:` + SHA-256 of the two session ids sorted and joined. Each list
(`l:<id>`) and item (`i:<id>`) is its own field, AES-256-GCM encrypted like everything else, so two phones editing
different items never overwrite each other. An item records `side` (0 or 1, which session id sorts first), returned
as `by: "me" | "partner"`; names never reach the server. `pairing.leave` deletes the hash; each phone keeps its copy
as local lists. A sync writes all its fields in one `putFields` (one HSET and one EXPIRE), not one call per field.

**Merge.** Newest `updatedAt` wins per list or item (`mergeLists`, shared by the server and the phone and the main
test target); a tie keeps the stored value. A deletion is a tombstone (`deleted: true`) so it can win too, and is
dropped after 30 days: a phone offline for longer can bring a deleted item back, accepted. Deleting a list
tombstones its items on the server as well, and a new item for a deleted list is refused. Ids start with the
base-36 creation time and a counter, so sorting by id is creation order on either phone (it also decides which
list wins when a spoken name matches two).

**Sync.** `POST /api/lists/sync` takes only what changed (at most 200 records) and returns the whole state. The phone
keeps lists, items and a queue of unsent ids in one IndexedDB `meta` record (`sharedLists`; no new store and no
version bump, since `public/sw.js` opens the database by hand), and every change goes through one serialized
read-change-save, so a sync landing while the person ticks cannot undo the tick. An id leaves the queue only if it
was not edited again during the request. The phone syncs on open, focus, `online`, after each change, and every
20 s while a list is on screen; there is no background sync (iOS has none), the push only notifies.

**Caps.** 20 lists and 500 live items per couple, checked on the merged result before anything is written. Only a
change that raises a count can fail, so a couple at the limit can still tick and delete.

**Voice.** The parse request carries `listNames` only while paired, and rule 18 asks for `listItems` only then.
Matching a spoken name to a list is done in code (`matchList`: case, accents, harakat, articles, plurals and a
small alias table), not by the model. If the model returns list items while unpaired, the sentence becomes a task
anyway, so the words are never lost.
