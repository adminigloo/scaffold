# @adminigloo/assistant-widget

## 0.5.0

### Minor Changes

- c9c2c9d: **Booking in the card.** The public wire's copy gains the call-times card's `booking?: { typeKey }` (the `WIRE:BEGIN/END` block, parity-tested). `SiteAssistantPanel` takes `renderBooking(card, context)`: when the server's card carries `booking`, the built-in `CallTimesCard` draws the app's booking UI (`@adminigloo/booking-widget`'s `<QuickBook>`, say) under its title, in place of the list and the link. This package depends on no booking code, and the app passes its own booking route; the answer only names the type.
  
  - **The panel's context** (`SiteAssistantCardContext`, also passed to `renderCard` as a second argument): `newest` (only the chat's newest card may hold a time, so one hold per chat), `booked` (a booking made in the panel, `{ start, manageUrl }`; later cards show it instead of new times), `onBooked` (only the start and the manage link are kept, in memory), `announce` (the panel's live region, outside the busy log, for the card's status lines), `bookHref` (the card's booking page through the panel's link check), `theme` (the panel's, resolved) and `locale`.
  - **Start a new chat** after a booking keeps a note of it ("You're booked for …" with **Manage or move it**, or a pointer to the confirmation email) instead of wiping it.
  - **The phone keyboard:** when focus is on a field inside the log (a card's form), the visible viewport's resize no longer scrolls the log to its end; the focused field is brought into view inside the log instead (`revealInLog`, exported).
  - **Locale-aware times:** `formatCallTime(start, { locale?, timeZone? })` and the panel's `locale` prop; the default is now the browser's own locale (it was always en-US). `runtimeLocale()` is exported.
  - New copy: `callTimesBookingNote` (under the newest bookable card), `bookedKept`, `bookedManage`, `bookedByEmail`. New types: `BookableCallTimesCard`, `SiteAssistantBooked`, `SiteAssistantCardContext`.
  - **The card's booking slot is the app's:** the panel's resets (`font: inherit` on its form controls, margins and padding off its lists, paragraphs and fieldsets, its focus ring), its answer paragraphs' `white-space` and spacing, and its list of times stop at `.aia-card-book`, at no added specificity. They were as specific as the booking widget's own rules, so whichever stylesheet the page loaded last decided the card's look: with the booking sheet first, `<QuickBook>`'s fields were 15px (a phone zooms in on focus) and Confirm wasn't bold. The panel's own elements are styled as before.
  - **Fix, reduced motion:** the launcher's frame no longer rises into view under `prefers-reduced-motion`. Its reduced-motion rule came before the frame's own `animation` and lost to it (same specificity, later in the sheet), at every width since 0.4. A stylesheet test now holds every animation to a reduced-motion rule after it.
  
  Tests for what was already true: the log is no live region, answer keys are stable (a card keeps what was typed across turns), and Enter in a card's field never sends the chat.

## 0.4.0

### Minor Changes

- 78246aa: The public site assistant's screens, and the thread underneath every chat.
  
  - **`./site`** (new entry): **`SiteAssistantPanel`**, the public chat drawn inline in your own frame, speaking `@adminigloo/site-assistant`'s JSON wire (the browser sends the whole signed chat each turn; the answer comes back whole, checked first, never streamed). Plain paragraphs only (no Markdown, no HTML), the server's links as chips under the answer (an external one opens in a new tab with a screen-reader note), a card slot (`renderCard`; the built-in `CallTimesCard` draws open first-call times in the visitor's zone), per-page starters that dock above the question box and hide once asked (`startersPlacement: "log"` puts them in the empty log), follow-up chips from the server's optional `followUps` list, the answers-left note, the end of a chat with focus on **Start a new chat**, **Copy chat**, an `empty` slot for a recorded example, no focus on load (the box is focused when a starter, a follow-up or Start a new chat is used), a screen-reader-only live region that reads each answer (a repeated one too) with each message naming its speaker, reduced motion respected, and the phone keyboard tracked through `visualViewport`. **`SiteAssistantLauncher`**: a floating button opening the panel as a corner card with **expand** (640 wide, 90 % tall), **minimize** (a pill that keeps the chat; its name is its visible words) and close; full screen on a phone; not modal, Escape closes, focus returns to the button; reopening an ended chat puts focus on Start a new chat.
  - **A visitor's failures.** Never "You don't have permission": each code has a tone (busy, resting, too long, off, trouble), the server's own sentence or `PUBLIC_ERROR_COPY`'s, and **Retry** (re-sends the last question) where sending again can help; the question goes back into the box, after a failed Retry too. The wait the server named is shown beside the sentence in a visitor's words (`describeWait`: seconds under a minute, else "in about 3 minutes", "in about 2 hours", "tomorrow") and said once when the failure lands and once more when Retry becomes available; the alert itself never changes. A send with no answer for 30 seconds is stopped and says "No response yet" with Retry (an abort while the body is still being read is reported as that, not as "Something went wrong"). A 503 with no code in its body is trouble to retry, not the switch being off.
  - **The headless core.** `useAssistantThread(transport, options)` is the thread every chat here sits on (messages, busy, the streamed text, the failure with `retryIn` and `canRetry`, `send` / `retry` / `stop` / `reset` / `load`), over a pluggable `ThreadTransport`: `sseThreadTransport` (the staff assistant's stream, moved out of `AssistantChat`, which now sits on the hook) and `jsonThreadTransport` (the public wire). `useSiteAssistant` is the public thread with `answersLeft`, `ended`, `followUps`, `tone`, `retryable` and `transcript()`, for a site that renders its own look. `createSiteAssistantClient` is the fetch wrapper with typed results.
  - **Three changes in the staff chat** from sitting on the hook (its existing tests are unchanged and pass; each change has a test of its own): a stream that closes with neither `done` nor `error` now says "Couldn't reach the server" and marks the partial answer as cut short (before: a silent end); a send that finishes after **New conversation** no longer appends its answer into the new conversation; and opening an earlier conversation from **History** while an answer streams now stops that stream (before: it kept going and appended into the opened conversation).
  - The public wire types are copied from `@adminigloo/site-assistant/wire` between `WIRE:BEGIN/END` markers, with a parity test. The source is published beside `dist`, for `create-app eject`.

### Patch Changes

- Updated dependencies [bbcc744]
  - @adminigloo/assistant@0.12.0

## 0.3.3

### Patch Changes

- Updated dependencies [7b42cc0]
  - @adminigloo/assistant@0.11.0

## 0.3.2

### Patch Changes

- Updated dependencies [ed86e90]
  - @adminigloo/assistant@0.10.0

## 0.3.1

### Patch Changes

- 3c427cc: Dates read in en-US, never in the browser's locale.

## 0.3.0

### Minor Changes

- b525490: The assistant's screens (0.3.0).
  
  - **`AssistantLauncher`** (new): a floating "Ask the assistant" button that opens the chat as a slide-over panel — full screen under 640 px — as a real dialog: labelled, focus moved in and trapped (Tab and Shift+Tab cycle), Escape or the scrim closes it, focus returns to the button, the page behind doesn't scroll. The conversation is kept while it's closed.
  - **`AssistantChat`** speaks the company handler (`config.baseUrl`, e.g. `/api/app/${company.id}/assistant`): starter questions (the site's, then the business's own FAQ questions, answered without AI), streamed answers with tool activity, **Stop**, history (your own earlier conversations, to read or carry on), **safely rendered Markdown** (bold, lists, code, links to http(s)/mail/phone/this site only — never HTML), and the **"ask before acting" card**: "Yes, do it" / "No", locked on the first click, with the server's sentence after. When the month's allowance is used up it says so in the server's words (FAQ answers still work); a refusal shows its own sentence, never a raw error. 0.2's `chatUrl`/`confirmUrl` still work.
  - After an independent review: the card shows **exactly what will be saved, in full, as plain text**, with **Change it** to edit before "Yes, do it" (the edits are what's saved); an answer the business saved is shown with its links as plain text (only this site's paths stay links); an answer that broke off says "This answer was cut short"; when the month is used up only the business's own answers are offered as starters; a closed plan or a suspended company is said the moment the chat opens.
  - **`./admin`** (new): `AssistantSettings` — the owner's screen: about your business, answers to common questions, house rules, words you use, this month's AI use (figures from the server) and recent changes.
  - Follows the host page's light or dark theme (`resolveHostTheme`, the notifications widget's rules), WCAG AA pairs in both, 44 px controls on a phone, nothing sideways at 360 px. The wire types are a byte-for-byte copy of @adminigloo/assistant's (`ChatMessageWire`, `ActionWire`, `AssistantStatusWire`, `AssistantSettingsWire`, …), checked by a parity test.

### Patch Changes

- Updated dependencies [b525490]
  - @adminigloo/assistant@0.9.0
