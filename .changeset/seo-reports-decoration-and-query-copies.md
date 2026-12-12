---
"@adminigloo/seo-reports": patch
---

Ported from the Igloo (millatix-kit 57dea20, @millatix/seo-reports 0.4.1), found on Stonelight's own search check (2026-12-12):

- **"Describe your pictures" no longer counts pictures marked as decoration**: an empty `alt=""` on a picture hidden from screen readers (`aria-hidden="true"` or `role="presentation"`/`"none"` on itself, or inside an `aria-hidden="true"` element) is left out of the count and named in the evidence. An empty `alt` screen readers can reach still counts as undescribed, a missing `alt` always does, and the check fails toward "warn": an unclosed hidden element hides nothing; text in comments, scripts, styles, templates, textareas or attribute values never hides a picture. One linear pass.
- **A page that is its own path with a query, naming that path as its main address** (`/estimate?trade=glass` → `/estimate`), passes the main-address check and is left out of the duplicate-title and duplicate-summary comparison. A page naming a different page still warns. New export: `queryCopyOf(canonical, pageUrl)`.
