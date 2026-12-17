---
"@adminigloo/estimator-widget": patch
---

Letters where a number goes are said at once — "Enter a number from 3 to 12." under the field, as it is typed — instead of being left out of the price in silence until the field was left (QA 2026-12-16). A number out of range still waits for the field to be left, so "1" on the way to "12" isn't scolded.
