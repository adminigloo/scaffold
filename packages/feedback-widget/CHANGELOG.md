# @adminigloo/feedback-widget

## 0.7.3

### Patch Changes

- a628981: Comments and test fixtures name no earlier app, person or commit any more ("an earlier app" instead). No behavior change.

## 0.7.2

### Patch Changes

- c123a12: Comments, README examples and test fixtures name no client project, person or city any more ("Acme", "a client project", "the reference site" instead). No behavior change: the kit and the adminIgloo fork now carry the same neutral text.

## 0.7.0

### Minor Changes

- 9d80ba0: When the screenshot (or the marked-up one) couldn't be uploaded, the sent screen says so — "The screenshot didn't make it, so the team has your words and the page details, not the picture." — instead of passing the report off as complete; `uploadIssue` on the context says the same to a host's own screen. On phones (480px and under) the floating Feedback button takes a smaller footprint and sits above the home indicator (QA 2026-12-16: at 390px it covered page content). `CSS_TEXT` is exported.

## 0.6.0

### Minor Changes

- a0d03b5: The rest of an earlier app's feedback fixes, plus bugs a real browser and a review found. Additions only; no consumer action needed.
  
  - **The Text tool works.** In Chromium a click with it opened a text label and closed it in the same click (the browser's own mousedown moved focus away from the new label, and an empty label closes on blur). Proved in a real browser, `e2e/tests/feedback-0.6.spec.ts`. Placing a second label keeps the words typed in the first (they were dropped without asking).
  - **A checkbox or radio button shows as the person left it in the screenshot**, not as the page loaded it (the copy is drawn from markup, which only carries the loaded state).
  - **The page is photographed before the feedback window opens**, not just the open overlays: opening the window first moved focus, and a page that reacts to losing focus (a "required" message, a menu that closes) was photographed that way. The "Capturing your screen… Esc to cancel" badge shows meanwhile; the 12-second limit and Escape still apply.
  - **Unsaved work includes marks still being drawn**: a shape mid-drag, or a text label with something typed in it, now asks "Discard this feedback?" before closing. Escape in a text label cancels only that label.
  - **console.error is captured by new code** (`consoleCapture.ts`): the page's own log line goes out first and unchanged, the recorded copy reads the way devtools prints it (format directives applied, `%c` styling dropped, objects previewed briefly with cycles named; typed arrays, buffers, Maps and Sets by their size and first entries, so a 5 MB typed array costs 0.3 ms, not 400), and recording can never loop or break logging.
  - **A failed request keeps its `x-request-id`** (same-origin), so the platform can link the ticket to the exact server error.
  - **New: `recordFailedRequest` and `requestIdFromError`** — report the failures the fetch/XHR watch can't see (a tRPC batch answering 207, a GraphQL error inside a 200). Module-level and browser-only, the 20 most recent for 30 minutes; a report sends the 20 newest of these and the recorder's own, and a request both saw (same request id) once.
  - **Text is clipped on capture to what the platform keeps**: message 500, the stack's first whole lines up to 1,000, source 300, and a page address in the trail 200 (a long deep link used to refuse the whole report on a platform before 0.14). Half an emoji and a NUL character become U+FFFD (a platform before 0.14 refused the whole report for a NUL).
  - A README for the package.

## 0.5.1

### Patch Changes

- a7ff992: Screenshots work again on real pages. 0.5.0 paused the copy every 80 elements to stay cancellable, and that let the capture library's style sandbox (an iframe it loads with `srcdoc`) swap its document mid-copy, so every capture of a page with varied markup failed with "Taking a screenshot didn't work this time". The sandbox is now made up front with its document written synchronously, so it can't swap (from the Igloo, millatix/kit#6).

## 0.5.0

### Minor Changes

- faa7ea3: Ported the real fixes from an earlier app's screenshot/capture rewrite, onto this package's own (already more capable) overlay-stitching architecture:
  
  - **`<select>` shows the CHOSEN option in a screenshot**, not always the first one. `modern-screenshot` copies a form control's live value onto its clone as a `value` attribute — which an `<input>`/`<textarea>` render from, but a `<select>` has none, so every capture used to show whichever `<option>` the markup marks `selected`. The clone's `value` attribute still carries the right string; it is read back (`applySelectFix`) and used to select the matching cloned `<option>` directly. No reference to the live element, and the live page is never touched.
  - **Escape cancels an in-flight capture.** A "Capturing your screen… Esc to cancel" badge stands in for the dialog during step 1 (the overlay capture runs *before* the feedback window opens, so there is nothing to show it in yet); Escape at any point during capture closes the form cleanly with no screenshot. A capture that runs past 12 seconds (`CAPTURE_TIME_LIMIT_MS`) opens the form on its own, with a "took too long" message distinct from a capture that genuinely failed (`captureIssue: "timeout" | "failed" | null`).
  - **A capture yields every ~80 cloned elements** so a huge page stays responsive — and cancellable — instead of freezing the tab for the capture's whole duration.
  - **Closing with unsaved work asks first.** A description, or marks on the screenshot, still unsent now shows "Discard this feedback?" (`isDiscardPromptOpen`, `confirmDiscard`, `keepEditing`) instead of silently throwing them away. Closing mid-capture (nothing written yet) still cancels immediately, and resets cleanly enough that reopening right away works — closing mid-capture used to leave the form unable to reopen until a full remount.
  - **The click trail's listener moved to the capture phase** (`useSessionRecorder`): in the bubble phase, a step change can unmount the clicked element before the trail's own listener runs, and `[data-aif-modal]` is no longer there to find on an already-detached node — so the feedback window's own clicks ("Skip annotation", a priority option) were landing in the trail as if they were page clicks.
  - **A captured browser error is clipped (and surrogate-pair-safe) before it ever reaches the report**, not just truncated at the point of capture. One long `console.error` (a JSON dump, a deep stack) no longer risks the fields `@adminigloo/feedback`'s `capturedError` schema validates with a hard `.max()` and rejects the WHOLE report over.
  - **Screenshots no longer come out blank over a `<picture>`**: its `<source>` elements now stay out of both the page capture and a layer's own capture, so the `<img>` keeps the file the reporter actually saw.
  
  Every change is additive to `FeedbackContextValue` — existing consumers (apps built on an earlier 0.4.x) upgrade with no code changes.
  
  Not ported: the single-line `nowrap` fix and the off-screen "hollow" optimisation from that rewrite. Both need to compare a node's LIVE computed style/geometry against its clone, and `modern-screenshot`'s `onCloneEachNode` hands this package only the clone — the earlier rewrite could do it because it wrote its own capture from scratch. Doing it here would mean mutating the live page as a bridge (the opposite of this package's `redaction.ts` design, chosen for exactly the failure modes that caused), or correlating two different (and differently-ordered) traversal callbacks blind. Sticky elements were already handled, and already covered end to end by the e2e specs, by this package's existing overlay-layer capture — no change needed there.
  
  Kept from this fork's own 0.4.1: the dark-host canvas background fix (`pageBackground`) and the Cmd+Shift+B / PrintScreen shortcuts — neither overlaps with that port.

## 0.4.1

### Patch Changes

- 6cee5d1: Two fixes from a sibling project's own copy of the feedback UI, found by comparing its October-to-November fixes with this package. No action is needed by integrators.
  
  - **The screenshot's canvas now matches the page behind it, not a hardcoded white.** The bundled capture reads the page's own painted color (`body`'s `background-color`, else `documentElement`'s, else white) and fills with that. A dark host (a game screen, a dark dashboard) used to come back as dark content on a white rectangle wherever the capture library left something unpainted.
  - **Cmd+Shift+B now opens feedback on macOS, and Print Screen opens it anywhere.** The shortcut only matched `ctrlKey`, so a Mac reporter got nothing. `enableShortcut` now also matches `metaKey` with Shift+B, and a bare `PrintScreen` key.
  
  Two more items from the comparison were checked and are not ported, because a browser repro showed the bug doesn't exist in this package's capture library (`modern-screenshot`), only in the sibling's (`html-to-image`): a class-styled SVG descendant's colors already survive, and a scrolled inner pane or a same-origin iframe already captures at its current scroll position (`features.restoreScrollPosition`).
  
  General file attachments on a report stay out of this release: they're a feature (a file picker and multipart upload on the widget, a sniffed attachment purpose on the platform), already listed as a deliberate deferral in the design doc, and belong in their own minor version.

## 0.4.0

### Minor Changes

- 727041d: For a company's own feedback page (Tenancy 2b-2a).
  
  - **`clientKey` is optional.** A company's public feedback page names the
    company in its address (`/api/t/{web address}/feedback`) and sends no key.
    "My reports" keeps a keyed install's list where it always was, and gives
    each keyless page its own list (`reportsInstallId`).
  - **`screenshot: false`** opens the form straight onto "What happened?" — for
    a page whose whole purpose is the form, where nothing on screen is what the
    report is about.
  - **`askContact: true`** asks for the reporter's name and email (both
    optional), so the team can answer by email too.
  - **`FeedbackLauncher`**: "Send feedback" and "My reports (N)" inline on a
    page, where `FeedbackButton` floats in a corner. A closed form says why
    instead of offering to send, and still opens "My reports".
  - A refused request shows the server's own sentence, whatever its shape
    (`errorSentence`), and a closed form's sentence shows in the form.
  - The form carries a hidden field a person never fills (`website`), so the
    platform can refuse a report a script filled in.

## 0.3.1

### Patch Changes

- 0544dff: The feedback form no longer shuts the instant it opens under React StrictMode in development (every `next dev`, since Next turns StrictMode on by default). StrictMode's effect re-run called the dialog's `close()` then `showModal()`, and the queued `close` event arrived at the re-opened dialog; the form now acts only on a dialog that is actually closed. A platform close (a mobile back gesture), the Close button and Escape still close it. New e2e spec runs the widget on a development React build.

## 0.3.0

### Minor Changes

- c030a2f: Report a modal WITH the modal: the screenshot shows what was on screen, and the
  widget works while a host modal is open. Every behaviour below is pinned by a
  real-browser test in `scaffold/e2e` (48 tests), most of them written after an
  adversarial review reproduced the defect in Chromium.
  
  **The screenshot is what the reporter saw.**
  
  - Every fixed layer on screen — modals and their backdrops, AI chat panels,
    toasts, popovers, fixed headers — is found by computed style (plus the browser
    top layer and sticky elements), whatever library drew it, captured on its own,
    and stitched back in true paint order (full stacking-context path, so stacked
    toasts keep the newest on top). A layer the page's own content paints over (a
    fixed background under the page) is left to the page capture.
  - Centred dialogs are captured whole: `left:50%` plus a `-50%` shift (Tailwind
    v4's `translate` property, or v3's `transform`) left only the bottom-right
    corner; min/max sizes no longer squeeze a phone-width shadcn dialog.
  - Backdrops are painted in their real colour; native `<dialog>` `::backdrop`
    colours are honoured; a chat panel under a modal's backdrop is dimmed too.
  - Layers keep transparency (rounded corners), their scroll position (an AI chat
    shows its latest message), ancestor opacity, and nested fixed/sticky content
    (a fixed menu inside a modal). Open shadow roots and fixed SVGs are found.
  - **Scrolled pages are right.** The page capture used to show content from twice
    the scroll offset (or blank), and an app shell with a fixed inset-0 root threw
    and lost the screenshot. Fixed.
  - Slow images inside layers no longer hold the click for up to 30s; the button
    shows "Capturing…" while it works.
  
  **Privacy.** Redaction now happens on the capture CLONE and never touches the
  live page — the old value-swap could leak a React-controlled secret between
  layer captures and permanently replace a field that matched two rules with
  bullets. Secret field detection is case-insensitive (`apiKey`, `accessToken`),
  covers textareas and `autocomplete` secrets, and `[data-sensitive]` content is
  blacked out in every capture. The click trail no longer quotes
  `[data-sensitive]` / `data-feedback-ignore` content or the widget's own clicks.
  
  **Failed requests ride along.** fetch and XMLHttpRequest calls that answer
  >= 400 or never arrive are recorded as `failedRequest` entries in the report's
  `recentErrors` (method, path, status — never a body or query string; aborts and
  the widget's own platform calls are left out). A "the button did nothing" report
  now arrives with the 500 behind it. No platform change: `recentErrors` already
  accepts any error type.
  
  **The widget works over a host's open modal** (shadcn/Radix, Headless UI,
  native `<dialog>`, MUI click-away):
  
  - The button and the form live in widget-owned `<body>` containers that stop
    press/click/focus/wheel events from reaching host "outside click" and scroll
    lock listeners; the button stays clickable under a Radix body lock and does
    not dismiss the modal being reported.
  - The form is a native `<dialog>` in the top layer: always above the host modal,
    and the host's focus trap cannot pull focus out of it. Focus returns to where
    the reporter was on close; a platform-initiated close (mobile back) keeps
    React in sync; Escape closes the form (not the host modal), even with focus on
    `<body>`, and an IME's Escape is ignored. Host CSS for its own dialogs cannot
    reshape it.
  - New export `isFeedbackWidgetTarget(target)` for hosts whose modal library
    cannot be reached zero-config (the `focus-trap` library, Zag/Ark UI).
  
  `overlaySelectors` is still honoured as an opt-in marker list; `data-feedback-ignore`
  keeps an element out of every screenshot and the click trail.

## 0.2.1

### Patch Changes

- The glacier re-skin. Both embedded surfaces — the widget's `aif-` styles and
  the board's `aib-` styles — now carry their own complete token set as custom
  properties, including a dark theme decided by `prefers-color-scheme`: they
  render inside apps whose themes they cannot know, and a hardcoded white
  dialog in a dark host reads as a foreign object. Visuals move to the glacial
  teal brand accent (the FAB now wears it), softer radii, a real shadow scale,
  and status chips as pills. Class names are unchanged, so nothing consuming
  either surface needs to change.

## 0.2.0

### Minor Changes

- Reporter-side replies — the support loop closes. The platform mints a
  per-ticket reporter token at submit (`aft_…`, returned once, hash stored),
  and two new key-authenticated endpoints serve the follow-up: `POST
  /v1/thread` returns the ticket with its reporter-visible conversation
  (system messages withheld) and the board's configured status label; `POST
  /v1/reply` appends a reporter message attributed to the ticket's own
  reporter — the request body cannot claim a name. All failures on the pair
  answer one indistinguishable 404, so a client key is not an enumeration
  oracle. The widget grows a "My reports" view: reports this browser sent
  (localStorage, capability-model — no reporter accounts), each opening its
  thread with staff replies and a reply box. Against a pre-0.4 platform the
  widget degrades to exactly its old behaviour. Consumers need only the
  migration for `feedback_tickets.reporter_token_hash`; the staff board
  renders reporter replies with no changes.
