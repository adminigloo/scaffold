---
"@adminigloo/analytics": patch
---

LinkedIn fixes found while wiring 0.10 into a real app:

- **A conversion with nothing to match the visitor on is skipped, not failed.** With no `li_fat_id` and email/IP matching off, LinkedIn would reject the send. It's now a final skip with its own reason, `"no-identifier"`, instead of a failed row that retried.
- **LinkedIn's 90-day window.** A LinkedIn conversion up to 90 days old still sends (`LINKEDIN_CONVERSION_MAX_AGE_MS`, `conversionMaxAgeMs(platform)`). Meta, TikTok and GA4 keep 7 days. `conversionGateReason` takes an optional `maxAgeMs`.
- **No row for a platform the app doesn't use.** A platform with no public id AND no secret still returns `"skipped"`/`"no-public-id"` but leaves no row. One conversion no longer writes a skipped LinkedIn line on an app that never turned LinkedIn on.
- **LinkedIn spend carries campaign and creative names.** `runLinkedInAdSpendImport` batch-gets each campaign's and creative's `name` (`fetchLinkedInEntityNames`, the `adCampaigns` and `creatives` batch gets). The Paid Campaigns report joins spend to visits by name, so LinkedIn spend can now meet its visits. This needs the `r_ads` scope on `LINKEDIN_MARKETING_ACCESS_TOKEN` alongside `r_ads_reporting`. If a lookup fails, the spend still imports, names an earlier run stored are kept, and the summary's new `nameLookupError` says why, with the token redacted. A creative with no name of its own has a null `adName`.
- **Runbook.** The LinkedIn section now says what LinkedIn collects on its own:
  - enhanced matching happens only through a `setUserData` call, which this bundle never makes;
  - keep Enhanced conversion tracking on;
  - Website Actions auto-records clicks, page visits and form submissions with no documented off switch, so the privacy text must cover it.

Not verified against a live LinkedIn account.
