---
"@adminigloo/feedback-widget": minor
---

When the screenshot (or the marked-up one) couldn't be uploaded, the sent screen says so — "The screenshot didn't make it, so the team has your words and the page details, not the picture." — instead of passing the report off as complete; `uploadIssue` on the context says the same to a host's own screen. On phones (480px and under) the floating Feedback button takes a smaller footprint and sits above the home indicator (QA 2026-12-16: at 390px it covered page content). `CSS_TEXT` is exported.
