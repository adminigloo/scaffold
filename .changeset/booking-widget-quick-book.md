---
"@adminigloo/booking-widget": minor
---

**`<QuickBook>`: book in place, in a narrow column (a chat card).** A few times as buttons in the visitor's zone, named once; a tap holds the time for ten minutes with a quiet countdown and opens a short form (name, email, how to meet only when there is a choice, the phone only for a phone call, notes, the honeypot); Confirm books it and the card shows the booking server's own confirmation. It speaks the same routes as `<BookingWidget>`, so it adds no new way in, and no URL it builds carries anything a person typed.

- A time taken meanwhile brings fresh times from the slots route, spread over days in the host's zone, and keeps the form as typed. A hold refused for anything else (429, 403, a 5xx, offline) shows no form: the reason and "Finish on the booking page", a link to `fallbackHref?start=<the time>&type=<typeKey>` (the time and the type it belongs to, the only values any link here carries). A refused booking keeps the form and gives the same link. A hold that lapsed and was cleared is taken again once at Confirm. `already_booked` says the first try worked; Confirm is disabled while a booking is in flight.
- One hold at a time across cards: `readOnly` shows the times as text and gives back the hold; `booked={{ start, manageUrl }}` shows "You're booked for … · manage or move it" instead of times. Unmounting or leaving the page releases the hold. `onBooked({ start, manageUrl, sandbox, result? })` fires once.
- One status line per event for screen readers, through `onStatus` (a host's live region outside a busy log) or the card's own; the countdown speaks only in its last two minutes. Focus moves only after the visitor acts.
- `theme` (pass `"light"` inside a light-only frame), container queries (it lays out by its own width, not the window's), 16px text fields, held at two classes (`.aibk-root .aibk-input`) so a host's own one-class reset (a chat panel's `font: inherit`) can't shrink them whichever stylesheet loads last.
- Props: `baseUrl`, `typeKey`, `times`, `fallbackHref`, `locale`, `theme`, `source` (default `"assistant"`), `readOnly`, `booked`, `onBooked`, `onStatus`, `copy`, `count`, `defaultTimezone`, `defaultCallingCode`, `clientKey`, `className`, `style`. New exports: `QuickBook`, `DEFAULT_QUICKBOOK_COPY`, `quickTimeLabels`, `safeHref`, `withStart(href, start, typeKey?)`, and the types `QuickBookProps`, `QuickBookBooking`, `QuickBookCopy`.

**`<BookingWidget initialStart>`**: opens held on a start when it is one of the type's open times (the slots route is asked for that minute first), and otherwise says "That time isn't open any more" and offers the rest. Default: the page URL's `?start=`, read in the browser after load, so a page that links there stays static; `null` ignores the URL. New export `startFromSearch`.

**`<BookingWidget initialType>`**: opens on that booking type when the server offers it (its config's list), before the page's `typeKey`; anything else is ignored and the page opens as it would without it. Default: the page URL's `?type=` (a type key's shape, or nothing), read in the browser after load, so a linked time is checked and held on its own type; `null` ignores the URL. The visitor's own pick of a type still wins. New export `typeFromSearch`.

**`spreadOverDays(slots, { zone, count })`**, pure: the first open start on each of the next days, a day in `zone`, up to `count`; never throws. `@adminigloo/booking` runs a word-for-word copy on the server, held to it by a parity test and the same cases.

BookingWidget's form fields moved into an internal component shared with QuickBook; its markup is unchanged (pinned by snapshots written before the move).
