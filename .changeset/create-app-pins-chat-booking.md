---
"@adminigloo/create-app": minor
---

In-chat booking for `--site-assistant --booking`, one business (`--tenant-noun none`): the assistant's card books a call in place.

- `src/server/site-assistant.ts`: `siteAssistantCallTimes()` offers up to three of the booking page's own open times, one a day in the host's zone, from `@adminigloo/booking`'s `proposeCallTimes` on the booking glue's new `bookingContext()` (`src/server/booking.ts`), and marks the card `booking: { typeKey }`. The card carries the type's key and nothing else; where the booking API is stays the page's to know. With nothing to offer (no call type with someone taking calls, nothing open, a database that can't be read, anything that throws) it is the link-only card, as before.
- `src/components/SiteAssistantLauncher.tsx` passes `renderBooking`: `@adminigloo/booking-widget`'s `<QuickBook baseUrl="/api/calls" source="assistant" fallbackHref="/book">` with the panel's context (only the newest card holds a time, a booked call is remembered, status lines go through the panel's live region, its theme and its locale). A visitor's name and email go to `/api/calls`, the booking page's own API with its own limits, never into a chat request.
- The launcher's intro (`src/assistant/launcher.ts`) and the privacy page's chat paragraph say where a booking's name and email go. The README describes it, and `adminigloo.json` states `site-assistant.chat-booking`. A new unit test, `src/server/__tests__/site-assistant-booking.test.ts`, holds the card. `upgrade` from 0.50 says which files to fold.

Every other `--site-assistant` project is 0.50.0's, byte for byte (held by a digest of 0.50.0's own output, with the version pins masked). A companies project with `--booking` stays link-only: booking there is per company, and the public assistant is the platform's own page. The demo's vetted lines (`src/assistant/lines.ts`, `callTimes` and `book`) still say to choose a time on the booking page.

Pins the pieces released beside it: `@adminigloo/booking` 0.6.0, `@adminigloo/booking-widget` 0.7.0, `@adminigloo/site-assistant` 0.3.0 and `@adminigloo/assistant-widget` 0.5.0. A caret on the old lines would leave a new project before them. From the pinned packages alone, every `--site-assistant` project's built-in card shows times in the visitor's own locale rather than always en-US, and every `--booking` project's `/book` opens on a `?start=` time while it is still open.
