# Changelog

All notable changes to this project are documented here. Format: Keep a Changelog; versions: SemVer.

## [Unreleased]

## [0.15.0] - 2026-12-21

### Added

- **Shared lists.** Lists you and your partner both add to and tick off: groceries, the pharmacy, anything. Open
  them from the list button at the top of the home screen. Each list shows how many things are left; inside, type
  an item (or several, separated by commas), or tap the mic to say it. Ticked items fold away under "Ticked", with
  "Clear ticked" to remove them; deleting an item, a list or the ticked ones can be undone.
- Both phones stay in step: a change shows up on the other phone when the app is opened, brought back to the
  front or gets its connection back, and every 20 seconds while a list is open. Changes made offline are kept and
  sent when the connection returns; when both of you changed the same item, the later change wins.
- When your partner adds things, you get one notification ("Sami added 3 items"), even with the app closed.
  Ticking, editing and deleting are quiet. What they added carries a "From Sami" tag the first time you see it.
- **Say it to add it.** "Add milk and eggs to groceries", "ajoute du lait aux courses" or "زيد الحليب للكورسة"
  puts the things on that list instead of making a task, with Undo. The list is found whatever the wording (case,
  accents, "the", plural, and a few Derja/French/English names for the same list); a list that does not exist yet
  is made. This only happens while you are paired; otherwise the sentence is a task as before. A sentence typed
  offline goes on the list when the connection returns.

### Changed

- Privacy: shared lists stay on the server, encrypted, until you unpair (Settings -> Partner says so). Each list
  and item is stored separately, under a key made from both of your anonymous IDs; the server knows which of you
  added an item, never your names. Unpairing deletes them from the server, and each phone keeps its own copy as
  ordinary lists.
- Up to 20 lists and 500 items; past that, the screen says what to delete.
- The large "Dhakerni" title on the home screen no longer breaks onto two lines on narrow phones.

## [0.14.1] - 2026-12-21

### Security

- Next.js 16.4.0 -> 16.4.6. It fixes two critical flaws that let anyone run code on the server (one through image
  optimization with SVG files, one through `use cache` functions) and a denial of service through Server Actions.
- zod 4.6.7 (memory exhaustion on oversized input), undici (two denial-of-service flaws and a Subresource Integrity
  bypass), and cross-spawn, vite, minimatch, semver and typescript-eslint, which are used only for linting and tests.
  `npm audit` now reports no vulnerabilities.

### Changed

- Reminders sent by the GitHub workflow no longer stop after 60 days without a commit. GitHub switches
  scheduled workflows off then; a new workflow (`.github/workflows/keepalive.yml`) re-enables them twice a
  month, which restarts that count.
- The end-to-end tests no longer depend on the time of day. Specs that add a task "in N minutes" used to fail
  between about 23:35 and midnight, when the due time fell on tomorrow; they now start the browser clock at
  midday (`e2e/clock.ts`).

## [0.14.0] - 2026-10-21

### Added

- **Partner sharing.** Settings -> Partner: make an invitation (a link and an 8-character code, single use, ten
  minutes) or enter one, and say what you call the other person. No accounts. Once paired, any task can be sent
  from its editor ("Send to Sami"), and saying it works too: "tell Sami to buy bread" (or "قول لمراتي تجيب
  الخبز") makes the task and sends it. It lands on their list by itself, with a "From ..." label and a
  notification, even with their app closed; if they were offline it arrives the next time the app is open.
  Your copy shows "Sent to ...".
- Nothing is shared unless you send it. A sent task waits in an encrypted inbox on the server until their phone
  takes it, then it is deleted (it also expires after 14 days). Bills are sent as plain tasks: the amount and
  reference stay on your phone. The name you give your partner stays on your phone too.
- **Finishing is shared.** Once a task has been sent, ticking it off on either phone ticks the other copy too, and
  reopening it reopens both. The sender gets a "Sami finished: ..." notification. It works the same when the
  other app is closed (the notification updates their list), and a change made offline is sent when the
  connection returns.
- Either person can unpair at any time; it ends the pairing for both and empties both inboxes.

## [0.13.0] - 2026-10-21

### Added

- **Bills.** Add a bill from a photo, a screenshot, a PDF or a pasted SMS (paperclip in the dock, or Bills ->
  "Photo or file" / "Paste a message"; a photo pasted anywhere also works). The AI reads French and Arabic bills
  (STEG, SONEDE, telecoms, insurers...) and you check provider, amount in DT (three decimals), due date and
  reference before saving; anything it was unsure about is highlighted. The result is a normal task, due at 09:00
  on the date, with a reminder two days before and an optional monthly repeat.
- **Bills screen** (`/bills`): this month's remaining and paid totals (counting up), what is due this week, later
  bills and paid ones, with a "Paid" stamp. Paying a monthly bill moves it to next month and keeps a paid copy.
  Paid bills are kept for this month and the previous one.
- The picture never leaves memory: it is shrunk on the phone, sent once to be read and thrown away. Offline,
  the bill can be filled in by hand.

### Changed

- Finishing a bill from Home pays it too. The Done list still looks back one day only.

## [0.12.0] - 2026-10-20

### Changed

- **iOS look and feel.** Apple's system colours (grouped greys, label colours, orange accent) in light and
  dark, the system font (San Francisco on Apple devices, Readex Pro elsewhere), a large title on Home, an iOS
  segmented control for the filters, and tasks in one inset grouped list with hairline separators. All text
  clears WCAG AA; orange text uses Apple's accessible orange.
- **New logo.** A white checklist and bell on an orange tile, redrawn as a vector (`assets/logo.svg`). The app
  icons (rounded where shown as is), the header mark and the opening animation all come from it.
- **Speaking no longer fills a text box.** After you talk, the words you said appear one by one in an "I heard"
  card, followed by the task they became. The task is already saved: Undo is on the card. A wrong word is fixed
  by tapping it; the task is replaced (not duplicated) and the fix is learned like before. Typing is unchanged.
- **Motion everywhere, and it respects reduced motion.** A sliding thumb on the filters, springy toasts, sparks
  when a task is finished, rows that arrive one after another, screens that fade in, a mic that breathes while
  idle, and a result card that morphs in.

### Fixed

- The mic ring and the dock glow followed the old colours and ignored dark mode; they now use tokens.

## [0.11.0] - 2026-10-20

### Added

- **Works offline.** The app opens and runs without internet, including Settings and Memory (the offline
  shell now covers them). An "Offline" note says what still works; the mic is off while offline because speech
  recognition needs the network.
- **Typing offline is not lost.** A task typed with no connection is saved as written and, once you are back
  online, the AI fills in its time and details on its own, with an Undo.
- Reminders still ring while the app is open offline; background alerts resume when the device reconnects.

## [0.10.0] - 2026-10-08

### Added

- **Repeating tasks repeat.** Finishing a task that repeats ("كل يوم", "chaque lundi", every month) moves it to
  its next date with its checklist and steps cleared, instead of putting it away for good. The card shows
  "Daily", "Weekly" or "Monthly", the toast says when it comes back, and Undo restores it. Done on the
  notification does the same and books the next reminder on the server at once.
- **A reminder before the time.** "موعد الطبيب 15h، فكرني ساعة قبل" gives two reminders: one an hour ahead (its
  notification shows the time of the appointment) and one at the time. Also settable in the editor. Snoozing
  the early one does not move the appointment.
- **Before a prayer.** "قبل المغرب" is 15 minutes before; "قبل المغرب بربع ساعة" and "ساعة بعد العصر" use the
  distance that was said.
- **Ramadan.** In Ramadan "بعد الفطور" means after iftar (after Maghrib), not after breakfast. Followed from the
  calendar, or switched by hand in Settings, Prayer times. "الإفطار" and "السحور" are understood all year.
- **Triggers for any event.** "9bal ma tji Sami" now gets a one-tap button in your own words ("Now: tji Sami"),
  not only the seven events the app knew.
- **Add again.** A task you have added three times or more is offered as a one-tap chip, with the checklist it
  had last time, whenever it is not already on your list.
- **Learns what the microphone gets wrong.** A word you fix in the transcript before sending is remembered; after
  the same fix three times it is made for you. Listed, editable and deletable under "Your words".
- **Say it about a task you already have.** "خلصت التقرير" finishes it, "خلّي الدوا لغدوة" moves it, "شريت الخبز"
  checks it off its list, instead of adding a new task. One Undo puts it back.
- **One shopping list.** Things you name while a checklist of the same category is open are added to that
  list ("زيد حليب"), not made into a second task.
- **Share into Dhakerni.** On Android, share a message from another app to Dhakerni and it lands in the text
  field, to be checked and sent.
- **Evening summary** (off by default; Settings, Notifications): one notification at 21:00 saying how many tasks
  tomorrow holds and how many still need a time.

### Changed

- To let a sentence change an existing task, each request to the AI may now carry the titles (and unchecked
  item names) of at most 5 open tasks that share a word with that sentence, and the category names of open
  checklists. The rest of the list still never leaves the device. See D23.
- A task given a new, later time after its reminder was shown is reminded again at the new time.

## [0.9.0] - 2026-10-08

### Added

- The text field takes several lines and grows as you type. With a keyboard Enter sends and Shift+Enter breaks
  the line; on a phone Enter breaks the line and the button sends.
- Tapping anywhere on a task card opens the editor, not only the title.
- Long-press (or long-click) a card to pick several, then delete them together, with one Undo.
- Swipe a card with a finger: right finishes it (or reopens it in the Done list), left deletes it. Both show what
  will happen behind the card, need about a third of its width or a quick flick, and can be undone.
- An Install button in the header, shown only while the browser offers to install the app.
- Settings, Reset everything: wipes tasks, what was learned, settings and the server's copy of the reminders.
- A reminder nobody answers is sent again twice, 3 minutes apart, and each copy vibrates. Done, Snooze or opening
  the app stops the repeats. On Android, Settings explains how to stop the phone holding reminders back.

### Changed

- Notifications are asked for on the first visit, as soon as the app opens, instead of waiting in Settings
  until a task has a reminder.
- Voice no longer creates tasks directly: what was heard is written into the text field so it can be checked and
  corrected before it is sent.
- Finished tasks are kept for one day, then removed.

- The installed app's short name is "Dhakerni", capitalized.

### Fixed

- **Reminders did not arrive with the app closed.** Nothing was triggering the server to send them. It is now
  triggered once a minute by a GitHub Actions workflow, daily by Vercel, on every app sync, and (with
  `QSTASH_TOKEN`) at the exact minute of each reminder. Settings warns in red when reminders are not going out,
  and "Send a test" now also sends one through the whole server path a minute later.
- A reminder that became due while the app was alive in the background was deleted before it was sent.
- A push the push service refused for a passing reason was dropped; it is now retried.
- A task added just before locking the phone could miss the server; the app now syncs on the way out.
- A long list typed under a heading ("8odwa sba7:" then one action per line) was saved as one plain task: the
  backup model's answer was cut off. Each line is now its own task, in order, on the heading's day.
- The Done list showed its tasks for a moment and then they faded away.

## [0.8.0] - 2026-10-08

### Added

- A smarter parser: clean short titles with the full idea in the description, quantities and checkable items
  ("two juice" becomes Buy juice, 2x juice), grouping of things bought together, optional suggested steps for big
  goals, and decision help with a clearly labelled suggestion you can disagree with.
- Items, steps, suggestions and decisions on the task card and in the editor (check items off straight from the card).
- A casual time hint on upcoming tasks: "in 25 minutes", "tomorrow", "in 3 days".
- An opening animation: the list-and-bell icon draws itself, the bell rings, the blue collapses toward the mic.
  Once per session, tap or any key skips it, off for reduced motion. The installed app's launch colour matches it.
- The "Dhakerni" header links home (and returns to Today), on Home, Settings and Memory.
- Clear feedback for dragging: lifted card, placeholder, gliding neighbours, drop highlight, vibration and spoken
  announcements. Deleted and completed cards now animate out.

### Fixed

- The favicon: production served the framework's default icon first. Now the real icon, with cache-busting URLs.
- A crash ("task.items is undefined") on tasks saved by older versions.
- Dragging only snapped at the end because an entrance animation overrode the drag movement.
- Settings could reset a just-chosen city or learning switch (a stale read landing late).
- The parser sometimes translated Derja titles, dropped Latin-letter time words like "ghodwa", and merged two
  actions into one task.

## [0.7.0] - 2026-10-08

### Added

- Prayer-time words: pick a Tunisian city in Settings and "بعد العصر" or "عند المغرب" become real times
  (computed on the device with `adhan`, Tunisian Ministry angles). Shows today's five times.
- Recording can always be cancelled without sending anything to the AI: a cancel button while recording, drag the
  held mic away and let go, or press Escape.
- Accessibility checks (axe, WCAG AA) in the test suite for every screen in light, dark, English and Arabic.
- Keyboard-only and speed tests.

### Fixed

- The recording timer never counted past 0:00.
- Pressing Escape while the microphone was still starting did not cancel the recording.
- Closing the task editor left keyboard focus on the page body instead of the task you opened.
- The Next.js dev badge covered the dock's cancel button during development.

## [0.6.0] - 2026-10-08

### Added

- "What Dhakerni knows about you": every learned fact in plain words with its source and age, edit, delete with
  undo, "not used yet" for facts that have not repeated, and "Forget everything" with a confirmation.
- Learning switch (Settings and the memory screen).
- Passive learning with a trust threshold: usual time per category, typical priority per category, snooze habit,
  language mix, repeated titles. Nothing noticed from behavior is used until it repeats.
- Corrections: changing a time the app assumed lowers trust in the old value; the same correction twice replaces it.
- Snooze length picker on reminders.
- Each parse request sends only the trusted facts relevant to that sentence.
- Backup: export and import (merge or replace) of tasks, the profile and settings, with validation.

## [0.5.0] - 2026-10-08

### Added

- Reminders: due tasks alert inside the app (Done, Snooze, Open), and as a system notification when the tab is in
  the background. Each reminder shows once.
- Web Push for a closed app: encrypted server store (Upstash), VAPID, atomic claim-and-delete firing,
  `/api/cron/fire` for a scheduler, `npm run dev:cron` locally. Verified end to end with real Chrome.
- Service worker notification buttons (Done, Snooze with the learned or default minutes, Open) that work with the
  app closed; desktop Firefox falls back to click-to-open.
- Settings: notification status and controls with honest messages (blocked, unsupported, server not set up,
  iPhone needs the Home Screen), a test notification, and a stricter privacy text.
- One-tap triggers for event-based reminders ("I'm leaving work"), no location tracking.
- Settings footer: version number and "Made with love by Firas".

### Security

- Push subscription endpoints are accepted only from known push services.

## [0.4.0] - 2026-10-08

### Added

- Clarifying questions for imprecise times: a vague word ("بعد شوية") or an event ("after work") creates the
  task in "Needs time" and asks one short question in your language, once per group of tasks, with 3-4
  tappable answers, a custom time and a voice answer. Plain tasks with no time cue are never asked about.
- Answers save a profile fact (source, time, confidence) in IndexedDB: "شوية" = 20 min, leaves work at 17:00.
  The first save shows "Saved: ... Change anytime."; later uses are silent and show an editable chip.
  A correction replaces the old value. Facts are not saved when learning is off.
- Ignored questions collapse after 20 minutes and return exactly once, 3 hours after creation, with a Show button.
- Tapping a task's "Needs time" chip asks again on demand.

### Changed

- Parser writes the task category in the same language as the task.

## [0.3.0] - 2026-10-08

### Added

- Hold-to-talk and tap-to-talk recording with live waveform; typed text goes through the same parser.
- `/api/transcribe` and `/api/parse` with session rate limits. Speech-to-text: ElevenLabs Scribe v2 (chosen after a real-voice comparison; Groq and Gemini adapters kept). Parser: Gemini flash-lite with automatic fallback to Groq.
- New app icon (list and bell on door-blue).
- Structured parser output (Zod): several tasks per utterance, shared reminders, uncertain fields.
- Time resolver and "Needs time" state with reason; parse failures still save the text.
- Eval set of 48 utterances and `npm run eval`; dev-only `/dev/stt` provider comparison page.

## [0.2.0] - 2026-10-08

### Added

- Task list with filters (Today, Upcoming, Needs time, All, Done); overdue tasks surface under Today.
- Quick add from the dock; new tasks start in "Needs time" until the parser arrives.
- Task cards with animated completion, live editor sheet (title, due, priority, list, notes), delete.
- Undo toasts for add, complete and delete; optimistic updates persisted to IndexedDB.
- Drag and keyboard reorder that keeps hidden tasks in place.
- 24-hour times in Arabic and French.

## [0.1.0] - 2026-10-08

### Added

- Next.js 16 app shell, design tokens (light/dark), Readex Pro for Arabic and Latin.
- Arabic (ar-TN), French and English with system detection, manual override and full RTL.
- IndexedDB schema (tasks, profile, meta), Zod schemas, anonymous session id.
- Installable PWA manifest, icons and offline app shell.
- Settings screen with language picker and privacy summary.
- Docs: design notes, decisions. Vitest and Playwright set up.
