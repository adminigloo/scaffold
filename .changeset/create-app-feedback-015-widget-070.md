---
"@adminigloo/create-app": patch
---

A generated project installs `@adminigloo/feedback` 0.15.0 and `@adminigloo/feedback-widget` 0.7.0: the feedback button offers "Whole page" beside the visible screen, every picture fits the upload, and a screenshot that fails is reported to the project's own error log (through the `reportFeedbackError` its intake already passes as `onError`), with only the page's route words; the project's own token links (`/invite/…`, `/invoice/…`, `/quote/…`, `/visit/…`) are among the package's secret-link words. The ticket panel counts repeated browser errors and marks a whole-page picture. The generated isolation proof drives feedback's new `capture-failure` public route from `FEEDBACK_PUBLIC_ROUTES` with no new rows.
