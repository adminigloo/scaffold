---
"@adminigloo/analytics": minor
---

Ad spend import, manual entry, and a Paid Campaigns / ROAS report — joined to the package's own attribution, never a new one.

**`analytics_ad_spend_daily`** (new table, tenant-scoped): one row per (tenant, platform, day, level, entity) — Meta's Insights import at the "ad" level, or a hand-entered total at the "manual" level for a platform with no import yet (TikTok, Google, Pinterest).

**`@adminigloo/analytics/ad-spend`** (new subpath, server-only — no React import): `runMetaAdSpendImport(db, tenantId, { adAccountId, accessToken, ... })` ports TrailDek's already-correct Meta Marketing API import verbatim in spirit — the 7-day re-read window (late corrections land), paging, dollars→cents mapping, an upsert-then-remove-stale run so a corrected-away day doesn't linger, and token redaction in every error message. `recordManualAdSpend(db, { tenantId, platform, date, spendCents })` is the hand-entry half. Both skip cleanly (`{ status: "skipped", reason: "not_configured" }`) when their env vars are unset — an unconfigured project shows a clean cron, not a nightly failure.

**`analytics.getPaidCampaigns(query)`** (new report, on the main entry): platform → campaign (`utm_campaign`) → ad (`utm_content`), each with visits, a rough free conversion count, spend and — only once the host passes `query.conversions` (the kit keeps no orders table of its own) — real revenue and ROAS. Spend joins visits by the NORMALIZED campaign/ad NAME (`nameKey`, case/spacing-insensitive) — the only thing a tagged link and an ad platform's own spend share — documented loudly as a requirement, not a hidden assumption: a name that doesn't match shows as two separate rows instead of silently failing to join, covered by its own integration test with a deliberately mismatched fixture.

**`@adminigloo/analytics/ad-platforms`** (new, zero-dependency, shared by `./reports` and `./dashboard`): `platformFromUtmSource`, `AD_PLATFORMS`, `PLATFORM_LABELS`, and `AD_LINK_TAGS` — the exact URL tags to paste into an ad's tracking settings, for Meta and TikTok only (the two with a verified macro syntax); Google Ads and Pinterest are left to hand-tagging rather than guessing their template syntax.

Two new dashboard components, `<PaidCampaigns>` (the report, drawn — reuses `<DataTable>`'s own CSV escaping) and `<AdSpendPanel>` (Meta's import status, manual entry, the ad-link-tags help card), in `@adminigloo/analytics/dashboard`.

New SQL: both new table's statements added to `sql/analytics-0.9.0.sql` and `sql/upgrade-0.8-to-0.9.sql` (the same, still-unreleased 0.9 as the server-side conversions and ad-tag-IDs changeset — no second migration file). `forgetTenant` now also takes a company's ad-spend rows.

**Not included in this pass** (left for a `create-app` feature flag, per the design's own dependency order): a cron route or CLI wiring to turn ad-spend import on for a generated project — the package capability is complete and tested; an app wires the cron and env vars once that feature exists.
