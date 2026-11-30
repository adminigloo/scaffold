# @adminigloo/feedback-widget

## 0.4.1

### Patch Changes

- 6cee5d1: Two fixes from the sibling project's (Riddler Go) own copy of the feedback UI, found by comparing its October-to-November fixes with this package. No action is needed by integrators.
  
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
