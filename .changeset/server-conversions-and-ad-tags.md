---
"@adminigloo/analytics": minor
---

Server-side ad conversions, and admin-editable ad tag IDs — both new, both optional.

**`@adminigloo/analytics/server-conversions` (new subpath, server-only — no React import):** `sendServerConversion` reports a sale, sign-up or lead to Meta's Conversions API, TikTok's Events API and GA4's Measurement Protocol, under the SAME event id the browser's `./ads` tag used, so a platform counts it once whichever copy (or both) got through — the point of sending it twice at all, since ad blockers and Safari's tracking prevention drop a real share of the browser-only copy. Never throws; one outcome per platform (`"sent"`, `"failed"`, or a final `"skipped"` with a plain reason: `no-consent`, `no-public-id`, `no-secret`, `internal-or-test`, `too-old`). Idempotent with a lease: one `analytics_ad_conversions` row per `(tenant_id, conversion_key, platform, event_name)` — tenant-scoped, so two tenants' own ids can never collide. Consent is read from the request itself (`adRequestFacts`), the same `kit_ads` cookie and privacy signals `./ads` honours, never from the database. `getServerConversionStatus` gives an admin page per-platform set/unset flags (never a secret's value) and the newest rows, plus a loud flag when a `*_TEST_EVENT_CODE` is live so real sales are never quietly diverted to a platform's Test Events tool.

**Admin-editable ad tag IDs:** a new `analytics_ad_tags` table (one row per tenant) and `getAdTagIds`/`saveAdTagIds`, for a `businessModel: "companies"` app that needs a different pixel ID per company — env vars can't do that. A saved field beats the environment; a blank one falls back to it; every value is re-validated against `AD_TAG_FIELD_RULES` at read time regardless of where it came from. `AD_TAG_FIELD_RULES`, `adTagFieldErrors` and `toPublicAdIds` are exported from `./ads` for an app's own settings form. A single-tenant app can ignore all of this and keep using env alone — nothing here is required.

Two new dashboard components, `<ServerConversionsPanel>` and `<AdTagSettingsForm>`, in `@adminigloo/analytics/dashboard`.

New SQL: `sql/analytics-0.9.0.sql` (the full schema) and `sql/upgrade-0.8-to-0.9.sql` (the two new tables; nothing else changed between 0.4 and 0.9). `forgetTenant` now also takes a company's ad-conversion rows and ad-tag row.
