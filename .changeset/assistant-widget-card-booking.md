---
"@adminigloo/assistant-widget": minor
---

**Booking in the card.** The public wire's copy gains the call-times card's `booking?: { typeKey }` (the `WIRE:BEGIN/END` block, parity-tested). `SiteAssistantPanel` takes `renderBooking(card, context)`: when the server's card carries `booking`, the built-in `CallTimesCard` draws the app's booking UI (`@adminigloo/booking-widget`'s `<QuickBook>`, say) under its title, in place of the list and the link. This package depends on no booking code, and the app passes its own booking route; the answer only names the type.

- **The panel's context** (`SiteAssistantCardContext`, also passed to `renderCard` as a second argument): `newest` (only the chat's newest card may hold a time, so one hold per chat), `booked` (a booking made in the panel, `{ start, manageUrl }`; later cards show it instead of new times), `onBooked` (only the start and the manage link are kept, in memory), `announce` (the panel's live region, outside the busy log, for the card's status lines), `bookHref` (the card's booking page through the panel's link check), `theme` (the panel's, resolved) and `locale`.
- **Start a new chat** after a booking keeps a note of it ("You're booked for …" with **Manage or move it**, or a pointer to the confirmation email) instead of wiping it.
- **The phone keyboard:** when focus is on a field inside the log (a card's form), the visible viewport's resize no longer scrolls the log to its end; the focused field is brought into view inside the log instead (`revealInLog`, exported).
- **Locale-aware times:** `formatCallTime(start, { locale?, timeZone? })` and the panel's `locale` prop; the default is now the browser's own locale (it was always en-US). `runtimeLocale()` is exported.
- New copy: `callTimesBookingNote` (under the newest bookable card), `bookedKept`, `bookedManage`, `bookedByEmail`. New types: `BookableCallTimesCard`, `SiteAssistantBooked`, `SiteAssistantCardContext`.
- **Fix, reduced motion:** the launcher's frame no longer rises into view under `prefers-reduced-motion`. Its reduced-motion rule came before the frame's own `animation` and lost to it (same specificity, later in the sheet), at every width since 0.4. A stylesheet test now holds every animation to a reduced-motion rule after it.

Tests for what was already true: the log is no live region, answer keys are stable (a card keeps what was typed across turns), and Enter in a card's field never sends the chat.
