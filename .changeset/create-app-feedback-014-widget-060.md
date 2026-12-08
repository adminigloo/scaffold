---
"@adminigloo/create-app": patch
---

A generated project installs `@adminigloo/feedback` 0.14.0 and `@adminigloo/feedback-widget` 0.6.0: a report is never refused for long browser errors, click trails or a NUL character in them, the ticket panel lists browser errors readably (newest first, with time, source and stack), the widget's Text tool works, ticked boxes show in the screenshot, the page is photographed before the form opens, and failed requests keep their `x-request-id`. The generated isolation proof drives feedback's new `server-errors` route from `FEEDBACK_ADMIN_ROUTES` with the ticket row it already plants. Linking tickets to server errors (`findServerErrors`) is available but not wired into generated projects yet.
