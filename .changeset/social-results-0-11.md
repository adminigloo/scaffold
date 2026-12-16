---
"@adminigloo/social": minor
---

social 0.11.0: how each post did.

- **The site's own numbers**: `createSocialAdminHandlers({ results })` answers, by post key, what the app measured from the post's tagged link (`PostResults`); shown on posted cards as "From this post, on the site" (`QueueWire.results`, `<PostResultsBlock>`).
- **The platform's own numbers, typed in**: reach, likes, comments, shares and saves at 24 hours and 7 days per posted platform (`<PostNumbers>`, `POST v1/admin/posts/{post}/metrics`, `store.setMetrics`, the new nullable `metrics` jsonb column, `sql/social-0.11.0.sql` for an existing table); the boxes open when a reading is due (`readingDue`).
- **What worked** (`<WhatWorked>`, `GET v1/admin/results?days=`, `ResultsWire`): posts that went out lately, ordered by visits, reach or date.
- `results.ts` at the root: `readPostNumbers`, `postMetricsOf`, `latestReading`, `readingDue`, `METRIC_FIELDS`, `METRIC_TIMES`.
