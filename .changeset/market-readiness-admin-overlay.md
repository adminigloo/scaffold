---
"@adminigloo/create-app": patch
---

The "ready to market" checklist (`@adminigloo/analytics`'s `<MarketReadiness>`, built in 0.7) is now actually rendered: the `analytics-admin` overlay's `/admin/analytics` page calls `analytics.getMarketReadiness` for the last 30 days and draws it above the website-numbers report, in both a single business and a companies project. It ships with `expected`, `adTags` and `searchConsole` left out — the kit has no orders, sign-ups, pixel IDs or Search Console status of its own to offer generically — so those lines read "manual" or sit out, exactly as `readiness.ts` already degrades to; the page's own doc comment says how a project wires its real ones in once it has commerce, sign-ups, ad tags or `@adminigloo/search-console` installed.
