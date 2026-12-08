---
"@adminigloo/feedback": minor
---

Browser errors and server errors on a ticket (the rest of Ask Lou's cb11e5b6). Additions only; no table changes.

- **A report is never refused for its browser errors or click trail.** One long stack, message or page address used to fail the submit schema's hard limits, and the whole report was lost. The lists are now trimmed before validation (the submit schema's own preprocess step) and again in `createTicket`: message 500 characters, the stack's first whole lines up to 1,000, source 300, half an emoji left by a cut repaired (Postgres's JSON refuses it), tRPC's logged request details left out, the 20 newest errors kept newest first, the 50 latest clicks (each up to 500 characters), page address 2,000 / path 500, and a malformed row dropped instead of the report. `trimBrowserErrors` and `trimClickTrail` are exported.
- **Browser errors read as a list on the ticket panel**: newest first, the time to the second, a plain label (Script error, Unhandled promise, Console error, Failed request), the message, a failed request's id, and the source line and stack folded away. `BrowserErrorList` is exported from `./board` for a ticket page of your own; `TicketErrorView` gains `stack`, `timestamp`, `id` and `requestId`.
- **Server errors on a ticket** (optional): pass `findServerErrors` to `createFeedbackAdminHandlers` and an opened ticket shows the server errors behind the report — those logged under its failed requests' ids first ("Same request"), else those logged in the 15 minutes before it ("Around the time"), at most 10. Nothing is stored; a lookup that throws or takes over 4 seconds costs the section, never the ticket. Without it the ticket route answers exactly as before. `linkServerErrors` is the rule on its own.
- A failed request's `requestId` (from feedback-widget 0.6) is accepted and kept.

Consumer action: none. Stored browser errors are newest first from 0.14 (0.13 stored them oldest first) — a screen of your own that reads `recentErrors` should sort by `timestamp`. See "Upgrading from 0.13" in the README.
