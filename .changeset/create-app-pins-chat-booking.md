---
"@adminigloo/create-app": minor
---

Pins the in-chat booking pieces released beside it: `@adminigloo/booking` 0.6.0 (`proposeCallTimes`, `spreadOverDays`), `@adminigloo/booking-widget` 0.7.0 (`<QuickBook>`, `<BookingWidget initialStart>` reading `?start=`), `@adminigloo/site-assistant` 0.3.0 (the card's optional `booking` field) and `@adminigloo/assistant-widget` 0.5.0 (`renderBooking`, the panel's booking context, the phone-keyboard scroll fix, times in the visitor's locale). A caret on the old lines would leave a new project before them.

What a generated project does is otherwise unchanged by this changeset: `--site-assistant` still emits the link-only card with no times (`siteAssistantCallTimes`), and `--site-assistant --booking` does not yet wire `proposeCallTimes` or `<QuickBook>`. The one visible difference a new project gets from the pinned packages is the built-in card's times in the visitor's own locale rather than always en-US.
