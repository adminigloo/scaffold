---
"@adminigloo/create-app": minor
---

One new feature, `marketing-pro` (`--marketing-pro`, `create-app add marketing-pro`), turning the whole marketing bundle on with one flip: `@adminigloo/analytics`'s `./server-conversions` and `./ad-spend`, `@adminigloo/seo`'s `./catalog-feed`, and the Meta/Pinterest verification tags shipped in `@adminigloo/seo` 0.7.

**IMPLIES ADS** (`adsOn`, `answers.ts`): there is nothing to send a server copy of without the browser pixels this bundle extends, so turning marketing-pro on turns ads on too — one derived boolean, the same shape `adsOn` already used for `hasPublicSite`, not a second feature flag flipped behind the scenes. `add.ts`'s one-feature-one-boolean invariant is untouched: `marketing-pro` is one new `FeatureName` mapped to one new `Answers` field (`includeMarketingPro`), same as every other addable feature.

What it emits, unconditionally once the project has it:
- `app/api/tracking/conversion` (POST): a server-side copy of an ad conversion, with the same event id the browser's `<AdConversion>` tag used — wired next to the one place a generated app already fires one (the lead-signup form's server action, which now returns the shared id instead of each side inventing its own).
- `app/api/cron/ad-spend` (daily, `vercel.json`): re-imports Meta's last 7 days of ad spend, `CRON_SECRET`-guarded like every other generated cron.
- `app/feeds/catalog.csv`, only with a catalog (`--store`, or `--model one-time`/`both`): this site's active, priced, photographed products, for Meta/Instagram Shop and Google Merchant Center.
- With an admin panel: `/admin/marketing` — ad tag IDs (`AdTagSettingsForm`), server-event status (`ServerConversionsPanel`), ad spend + Paid Campaigns (`AdSpendPanel`, `PaidCampaigns`), and Market Readiness. The last two need `--analytics` too (they read through the analytics client, which only exists with it); without it the page says so and shows the other three.
- With `--seo`: `src/seo.ts`'s verification gains `facebookDomain`/`pinterest`, read from `NEXT_PUBLIC_FACEBOOK_DOMAIN_VERIFICATION`/`NEXT_PUBLIC_PINTEREST_DOMAIN_VERIFICATION`.
- `src/legal.ts`'s ad-tag subprocessor rows (`adsOn`, 0.49) now also disclose the server-side copy (a hashed email, IP address, user agent for match quality), and gain a read-only Meta ad-spend-import row — the privacy page picks both up with no edit of its own, the same way it already reads every other feature's rows.

Every secret this bundle reads (`META_CAPI_ACCESS_TOKEN`, `TIKTOK_EVENTS_ACCESS_TOKEN`, `GA4_API_SECRET`, `META_AD_ACCOUNT_ID`, `META_MARKETING_ACCESS_TOKEN`, and the two verification tokens) is optional: unset, that platform's send or import is skipped, named on the admin page, and never thrown — a project can ship this on before a single ad account exists.

**Known limitation, flagged for a reviewer:** `@adminigloo/analytics` keeps every table (visit-counting and ad-tracking alike) in one `defineAnalyticsTables()` call, so a project with `--marketing-pro` and no `--analytics` still migrates the unused visit/page-view/crawler tables alongside the three it actually needs (`analytics_ad_conversions`, `analytics_ad_tags`, `analytics_ad_spend_daily`). Splitting that into two schema modules is a change to `@adminigloo/analytics` itself, out of scope here.

**Not done in this pass:** a companies-mode catalog feed (today's shop overlay is single-business only — `CATALOG_TENANT_ID = FIRM_WIDE` — so the feed route is too, and says so in its own comment); a CLI wrapper that sequences several `add` calls — this ships as one atomic `ADDABLE_FEATURES` entry instead, which is simpler and keeps `add.ts`'s tested invariant intact; `docs/marketing-bundle.md` and a Claude skill walking the per-platform owner-only setup (Meta Business, TikTok, Pinterest, GA4 accounts and tokens) — a follow-up, the same two-document pattern already built for SEO.
