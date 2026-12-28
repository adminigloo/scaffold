# @adminigloo/assistant-widget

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
