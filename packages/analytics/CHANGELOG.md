# @adminigloo/analytics

## 0.10.1

### Patch Changes

- bc7b410: LinkedIn fixes found while wiring 0.10 into a real app:
  
  - **A conversion with nothing to match the visitor on is skipped, not failed.** With no `li_fat_id` and email/IP matching off, LinkedIn would reject the send. It's now a final skip with its own reason, `"no-identifier"`, instead of a failed row that retried.
  - **LinkedIn's 90-day window.** A LinkedIn conversion up to 90 days old still sends (`LINKEDIN_CONVERSION_MAX_AGE_MS`, `conversionMaxAgeMs(platform)`). Meta, TikTok and GA4 keep 7 days. `conversionGateReason` takes an optional `maxAgeMs`.
  - **No row for a platform the app doesn't use.** A platform with no public id AND no secret still returns `"skipped"`/`"no-public-id"` but leaves no row. One conversion no longer writes a skipped LinkedIn line on an app that never turned LinkedIn on.
  - **LinkedIn spend carries campaign and creative names.** `runLinkedInAdSpendImport` batch-gets each campaign's and creative's `name` (`fetchLinkedInEntityNames`, the `adCampaigns` and `creatives` batch gets). The Paid Campaigns report joins spend to visits by name, so LinkedIn spend can now meet its visits. This needs the `r_ads` scope on `LINKEDIN_MARKETING_ACCESS_TOKEN` alongside `r_ads_reporting`. If a lookup fails, the spend still imports, names an earlier run stored are kept, and the summary's new `nameLookupError` says why, with the token redacted. A creative with no name of its own has a null `adName`.
  - **Runbook.** The LinkedIn section now says what LinkedIn collects on its own:
    - enhanced matching happens only through a `setUserData` call, which this bundle never makes;
    - keep Enhanced conversion tracking on;
    - Website Actions auto-records clicks, page visits and form submissions with no documented off switch, so the privacy text must cover it.
  
  Not verified against a live LinkedIn account.

## 0.10.0

### Minor Changes

- 6ff3e41: LinkedIn added throughout the marketing-pro ad stack — the Insight Tag, a Conversions API send, ad spend import, and admin-editable ids — alongside the existing Meta/Google/TikTok/Pinterest support. Entirely optional: with no LinkedIn id configured anywhere, nothing LinkedIn loads, sends or imports, same contract as every other platform here.
  
  **`./ads` (the Insight Tag):** `<AdTags linkedin={partnerId} linkedinConversions={toLinkedInConversions(ids)}>` loads LinkedIn's base code (confirmed verbatim against LinkedIn's own deduplication doc) under the SAME consent rules as Meta/Google/TikTok/Pinterest, and fires `window.lintrk("track", { conversion_id, event_id })` for a kind only when that kind has its own conversion rule id — LinkedIn requires a SEPARATE conversion rule per event type (Purchase/Sign-up/Lead), unlike every other platform's one shared pixel/property id, which is why `AdTagField` gained a Partner ID plus three per-kind conversion-id fields (`linkedinPartnerId`, `linkedinPurchaseConversionId`, `linkedinSignUpConversionId`, `linkedinLeadConversionId`) instead of one shared id. `toLinkedInConversions` (new, alongside `toGoogleAdsConversions`) builds the per-kind id map; `AD_TAG_FIELD_RULES`/`adTagFieldErrors` validate all four, with the same "a conversion id needs its Partner ID beside it" rule Google Ads' labels already have.
  
  **`./server-conversions` (new platform, `"linkedin"`):** `sendServerConversion` now also posts to LinkedIn's Conversions API (`POST /conversionEvents`, `Linkedin-Version`/`X-Restli-Protocol-Version` headers), under `LINKEDIN_CAPI_ACCESS_TOKEN`. `AdRequestFacts` gained `liFatId`, read from the `li_fat_id` cookie the Insight Tag itself writes on an ad click (confirmed against LinkedIn's own "Enabling Click IDs" doc) and sent as the `LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID` user identifier — ungated, like `fbp`/`fbc`/`ttp`/`ttclid`. The hashed email and plaintext IP follow the SAME `sendHashedEmail` opt-in switch as Meta/TikTok. `buildLinkedInPayload` returns `null` (recorded "failed", never sent) when there's no user identifier at all to send — LinkedIn rejects an empty `userIds`. **LinkedIn has no test-event-code / sandbox concept** (confirmed against its own docs): `getServerConversionStatus`'s loud test-code warning never fires for it, and there is deliberately no `LINKEDIN_CAPI_TEST_EVENT_CODE`.
  
  **Two sets of LinkedIn conversion rule ids: one for the Insight Tag, one for the Conversions API.** LinkedIn's deduplication doc requires a conversion rule created for EACH data source (browser and server), paired only by `eventId`. One rule fired from both places is not supported, and a Conversions API rule has exactly one `conversionMethod`. So besides the Insight Tag's three ids there are three Conversions API ids, `linkedinPurchaseCapiConversionId`/`linkedinSignUpCapiConversionId`/`linkedinLeadCapiConversionId`. `ServerConversionIds.linkedin` comes from `toLinkedInCapiConversions`, which reads them; `toLinkedInConversions` is the Insight Tag's. Both are exported from `./server-conversions` as well as `./ads`, so server code never imports the client entry. The Conversions API ids read server-only env vars (`LINKEDIN_PURCHASE_CAPI_CONVERSION_ID` etc., never `NEXT_PUBLIC_*`) and `saveAdTagIds` stores them. **For the platform's own site tenant, every LinkedIn id counts only once `NEXT_PUBLIC_LINKEDIN_PARTNER_ID` is set**, saved or env alike. The Insight Tag and the privacy row both key off the Partner ID, so a Conversions API id alone never starts a server send to LinkedIn that the privacy page doesn't name. A customer tenant's row is trusted on its own, as for every platform. **The two-rule design is still NOT verified against a live LinkedIn account**: see `docs/marketing-bundle.md`'s "What's still manual" section and its LinkedIn runbook step 3 for what the first real test must confirm.
  
  **`./ad-spend`:** `runLinkedInAdSpendImport`, mirroring `runMetaAdSpendImport` — LinkedIn's Marketing API ad analytics (Statistics Finder, campaign+creative pivot, daily), under `LINKEDIN_AD_ACCOUNT_ID`/`LINKEDIN_MARKETING_ACCESS_TOKEN`, re-reading and reconciling the last 7 days same as Meta's. **LinkedIn must approve the app for this reporting access first** — a review with no fixed timeline in LinkedIn's own docs; `{ status: "skipped", reason: "not_configured" }` until then, and manual entry (`recordManualAdSpend`, which already took `"linkedin"` as a platform) covers the gap. Campaign and creative display names aren't resolved (LinkedIn's analytics endpoint returns only their ids) — flagged in the function's own doc comment, not silently guessed.
  
  **`./ad-platforms`:** `"linkedin"` added to `AD_PLATFORMS`/`PLATFORM_LABELS`, and `linkedin`/`linkedin_ads`/`li` map to it in `platformFromUtmSource` — `getPaidCampaigns()` and `<PaidCampaigns>` pick it up with no further change. LinkedIn is deliberately left OUT of `AD_LINK_TAGS` (its dynamic UTM macros are real but need a `PUT /adTrackingParameters` API call, not a pasteable Campaign Manager field like Meta's/TikTok's) — the dashboard's help card and `docs/marketing-bundle.md`'s LinkedIn runbook both say so, with the hand-tagging fallback.
  
  **`./readiness`:** `AdTagIds`/`MarketReadiness`'s ad-tag check now also names LinkedIn when its id is set.
  
  **Dashboard (`./dashboard`):** `<ServerConversionsPanel>` and `<AdTagSettingsForm>` show LinkedIn's fields; `<AdSpendPanel>` takes an optional `linkedinStatus` prop (shown only when passed) beside the existing `metaStatus`.
  
  New SQL: `sql/analytics-0.10.0.sql` (the full schema) and `sql/upgrade-0.9-to-0.10.sql` (seven new nullable columns on `analytics_ad_tags` — four for the Insight Tag's Partner ID and three per-kind ids, three more for the Conversions API's own per-kind ids; nothing else changed since 0.9).
  
  Also updated: `scripts/marketing-doctor` (LinkedIn's Partner ID env name joins the privacy-clause and privacy-contradiction checks; deliberately excluded from the domain-verification check, which LinkedIn doesn't need) and `docs/marketing-bundle.md` (a LinkedIn platform runbook, env var table, and "what's still manual" notes).
  
  **Not independently verified against a live LinkedIn account**: the exact Conversions API payload shape, the Insight Tag base-code snippet, and the ad-analytics response shape are all built from LinkedIn's own published docs and sample requests (cited in the code's own comments) rather than a working integration test against a real ad account — see `docs/marketing-bundle.md`'s "What's still manual" section for the specifics worth double-checking on the first real send.

### Patch Changes

- 6ff3e41: marketing-pro fixes from the private kit's 0.9.1–0.9.3:
  
  - **Ad link tags:** double-encoded ones ("Utah+Deck+-+...", "Advantage%2B") are stored as their names. Some in-app browsers send them that way.
  - **Server-safe helpers:** AD_TAG_FIELDS and the ad-tag validators now come from `./server-conversions`. `./ads` is a client entry.
  - **Meta pixel:** automatic setup is off (`autoConfig` false).
  - **Meta Conversions API:**
    - every send needs `sourceUrl` and always carries the visitor's user agent;
    - the IP address and hashed email stay behind `sendHashedEmail`;
    - the token travels in the POST body;
    - Graph API v25.0.
  - **GA4 server copy:** sent only for a purchase with a transaction id, or when `webhookOnly` is set, so it never double counts the browser's own copy.
  - **Consent:** `<AdTags>` records its automatic US allow in the `kit_ads_auto` cookie. `adRequestFacts` treats only that cookie or an explicit "granted" as allowed. List `kit_ads_auto` in your privacy page's cookie list.
  - **Ad tag IDs:** `getAdTagIds` falls back to env only for the platform's own site tenant, or with `envFallback: true`.
  - **Exports:** `./ad-platforms` is a real export now.
  - **Manual ad spend:** a date that doesn't exist on the calendar ("2027-02-30") is refused.
  - **create-app conversion route:** it accepts only `{kind, eventId}`, looks up a real paid order, and refuses sign_up/lead. A lead's server copy belongs in the sign-up server action.
  - **Doctor:** it reads the privacy page.

## 0.9.0

### Minor Changes

- 6d2f882: Ad spend import, manual entry, and a Paid Campaigns / ROAS report — joined to the package's own attribution, never a new one.
  
  **`analytics_ad_spend_daily`** (new table, tenant-scoped): one row per (tenant, platform, day, level, entity) — Meta's Insights import at the "ad" level, or a hand-entered total at the "manual" level for a platform with no import yet (TikTok, Google, Pinterest).
  
  **`@adminigloo/analytics/ad-spend`** (new subpath, server-only — no React import): `runMetaAdSpendImport(db, tenantId, { adAccountId, accessToken, ... })` ports TrailDek's already-correct Meta Marketing API import verbatim in spirit — the 7-day re-read window (late corrections land), paging, dollars→cents mapping, an upsert-then-remove-stale run so a corrected-away day doesn't linger, and token redaction in every error message. `recordManualAdSpend(db, { tenantId, platform, date, spendCents })` is the hand-entry half. Both skip cleanly (`{ status: "skipped", reason: "not_configured" }`) when their env vars are unset — an unconfigured project shows a clean cron, not a nightly failure.
  
  **`analytics.getPaidCampaigns(query)`** (new report, on the main entry): platform → campaign (`utm_campaign`) → ad (`utm_content`), each with visits, a rough free conversion count, spend and — only once the host passes `query.conversions` (the kit keeps no orders table of its own) — real revenue and ROAS. Spend joins visits by the NORMALIZED campaign/ad NAME (`nameKey`, case/spacing-insensitive) — the only thing a tagged link and an ad platform's own spend share — documented loudly as a requirement, not a hidden assumption: a name that doesn't match shows as two separate rows instead of silently failing to join, covered by its own integration test with a deliberately mismatched fixture.
  
  **`@adminigloo/analytics/ad-platforms`** (new, zero-dependency, shared by `./reports` and `./dashboard`): `platformFromUtmSource`, `AD_PLATFORMS`, `PLATFORM_LABELS`, and `AD_LINK_TAGS` — the exact URL tags to paste into an ad's tracking settings, for Meta and TikTok only (the two with a verified macro syntax); Google Ads and Pinterest are left to hand-tagging rather than guessing their template syntax.
  
  Two new dashboard components, `<PaidCampaigns>` (the report, drawn — reuses `<DataTable>`'s own CSV escaping) and `<AdSpendPanel>` (Meta's import status, manual entry, the ad-link-tags help card), in `@adminigloo/analytics/dashboard`.
  
  New SQL: both new table's statements added to `sql/analytics-0.9.0.sql` and `sql/upgrade-0.8-to-0.9.sql` (the same, still-unreleased 0.9 as the server-side conversions and ad-tag-IDs changeset — no second migration file). `forgetTenant` now also takes a company's ad-spend rows.
  
  **Not included in this pass** (left for a `create-app` feature flag, per the design's own dependency order): a cron route or CLI wiring to turn ad-spend import on for a generated project — the package capability is complete and tested; an app wires the cron and env vars once that feature exists.
- 6d2f882: Server-side ad conversions, and admin-editable ad tag IDs — both new, both optional.
  
  **`@adminigloo/analytics/server-conversions` (new subpath, server-only — no React import):** `sendServerConversion` reports a sale, sign-up or lead to Meta's Conversions API, TikTok's Events API and GA4's Measurement Protocol, under the SAME event id the browser's `./ads` tag used, so a platform counts it once whichever copy (or both) got through — the point of sending it twice at all, since ad blockers and Safari's tracking prevention drop a real share of the browser-only copy. Never throws; one outcome per platform (`"sent"`, `"failed"`, or a final `"skipped"` with a plain reason: `no-consent`, `no-public-id`, `no-secret`, `internal-or-test`, `too-old`). Idempotent with a lease: one `analytics_ad_conversions` row per `(tenant_id, conversion_key, platform, event_name)` — tenant-scoped, so two tenants' own ids can never collide. Consent is read from the request itself (`adRequestFacts`), the same `kit_ads` cookie and privacy signals `./ads` honours, never from the database. `getServerConversionStatus` gives an admin page per-platform set/unset flags (never a secret's value) and the newest rows, plus a loud flag when a `*_TEST_EVENT_CODE` is live so real sales are never quietly diverted to a platform's Test Events tool.
  
  **Admin-editable ad tag IDs:** a new `analytics_ad_tags` table (one row per tenant) and `getAdTagIds`/`saveAdTagIds`, for a `businessModel: "companies"` app that needs a different pixel ID per company — env vars can't do that. A saved field beats the environment; a blank one falls back to it; every value is re-validated against `AD_TAG_FIELD_RULES` at read time regardless of where it came from. `AD_TAG_FIELD_RULES`, `adTagFieldErrors` and `toPublicAdIds` are exported from `./ads` for an app's own settings form. A single-tenant app can ignore all of this and keep using env alone — nothing here is required.
  
  Two new dashboard components, `<ServerConversionsPanel>` and `<AdTagSettingsForm>`, in `@adminigloo/analytics/dashboard`.
  
  New SQL: `sql/analytics-0.9.0.sql` (the full schema) and `sql/upgrade-0.8-to-0.9.sql` (the two new tables; nothing else changed between 0.4 and 0.9). `forgetTenant` now also takes a company's ad-conversion rows and ad-tag row.

## 0.8.2

### Patch Changes

- 061732a: "Your privacy choices" on a site with no ad tags no longer says "Ad tags are on for you" under "This site has no ad tags right now". The state is worded for when the site adds them ("If it adds them, they'll be on for you unless you turn them off here."), and the button reads "Keep ad tags off". Sites with ad tags, and visitors sending Global Privacy Control, see the same words as before.
- a628981: Comments, the README and test fixtures name no client project or earlier app any more ("an earlier app", "the reference site", a made-up `acme` tenant); the README's crawler-only section is now "The crawler half alone (an app with its own visitor analytics)". No behavior change.
- Updated dependencies [a628981]
  - @adminigloo/audience@0.3.3

## 0.8.1

### Patch Changes

- c123a12: Comments, README examples and test fixtures name no client project, person or city any more ("Acme", "a client project", "the reference site" instead). No behavior change: the kit and the adminIgloo fork now carry the same neutral text.

## 0.5.1

### Patch Changes

- c8e6b64: Visible text now uses American spelling; no identifiers, stored values or event names changed. The admin note about a browser that couldn't be recognized says "recognized".

## 0.5.0

### Minor Changes

- 5125945: A conversion that counts once: `recordConversion({ …, once: "<key>" })` records at most one conversion per key for the tenant — a second call with a key already recorded writes no event, leaves the visit alone and returns null. Without `once` every call counts, as before. The key is kept on the event row (in `metric_id`, which only web vitals used), so no table changes. create-app 0.39 counts a sign-up and a first payment once per person with it.

### Patch Changes

- @adminigloo/db@0.2.3

## 0.4.0

### Minor Changes

- ed86e90: Past visits brought in from records: `analytics.importVisits({ tenantId, visits })` (server-side only, no route). Each visit once by the importer's own `key` (unique per company; a new `import_key` column and index on sessions), filed under a visitor key hashed from the old tool's visitor id with the company (the raw id is never stored), its source classified by the live rules, its pages in order. Tracking-since moves back to the earliest visit, never forward. The audience still decides what counts: reports leave an imported visit out exactly as a live one, and with `userId` the audience's people rules are applied to it. A date in the future, before 2000 or older than `limits.retentionDays`, another company's website, or a missing key, visitor or page is refused per visit, in words; at most 1000 a call.
  
  Delete a company (create-app 0.37): `forgetTenant(db, tenantId, { tables })` takes every visit, page view, event, crawler visit, rate counter, website, chart note and the tracking-since row of one company, children first (the day salts are no company's).
  
  **Upgrading from 0.3:** run `sql/upgrade-0.3-to-0.4.sql` (one nullable column and its index; safe twice) or `pnpm db:generate`. A fresh install without drizzle-kit runs `sql/analytics-0.4.0.sql`.

### Patch Changes

- 2de60cb: No "Something went wrong" where the cause is knowable. An answer that isn't the package's own (a platform's error page, a proxy, a timeout) is read by its status — signed out (401), no permission (403), not here any more (404), too big (413), too many tries (429), the site not answering (502, 503) or too slow (504) — instead of "Unexpected answer from the server (502)." or the generic line; the generic sentence is left for a truly unknown failure. A dropped connection on the customer's invoice page says so, and "Couldn't reach the server." tells the person to check their internet connection.
- Updated dependencies [ed86e90]
- Updated dependencies [2de60cb]
  - @adminigloo/audience@0.3.0

## 0.3.0

### Minor Changes

- 3a02598: Every company's websites, one deployment (0.3.0).
  
  - **The site register.** `addWebsite`, `listWebsites`, `findWebsite`, `updateWebsite`, `removeWebsite` on the instance (table `analytics_websites`): a company's websites, each with its web addresses (typed any way, normalised; `www.` and the bare name both count) and a public site key (`aws_…`). Every function is scoped to the tenant; another tenant's website id is "not found". `limit` refuses past a plan's websites (`limit_reached`), with a sentence for the form.
  - **One endpoint for every website.** `createHandler({ resolveSite })` asks per request whose beacon it is; `analytics.siteResolver({ admit })` finds the website by its key (cached a minute, misses included) and counts the visit only when the page is on one of that website's addresses — a copied snippet on another site counts nothing. Sessions carry `site_id` (null: the tenant's own pages here), and a visit is kept within its website.
  - **The snippet**: `BEACON_SCRIPT` (plain JavaScript for a website that isn't this app: page views, in-page navigation, foreground time, outbound/mail/phone and `data-track` clicks; nothing under GPC, DNT, automation or `?analytics=off`) and `websiteSnippet(scriptUrl, key)`.
  - **Company handlers**: `createAnalyticsAdminHandlers` (report, one website's report, websites, add, rename, remove, "these are my visits" and "count them again") and `createAnalyticsPublicHandlers` (`v1/collect`, `v1/beacon.js`), with `ANALYTICS_ADMIN_ROUTES`, `ANALYTICS_PUBLIC_ROUTES` and the permission fragment `analyticsPermissions` (`analytics.view`: owner, admin, member, viewer; `analytics.manage`: owner, admin). Seams: `resolveTenant`, `authorize`, `timeZone`, `websiteLimit`, `ownPages`, `clientIp`. Plain-word errors.
  - **Reports per company and website**: every report takes `siteId` (a website, `null` for the tenant's own pages, or omitted for all); `getExcludedBreakdown` takes the same. `buildWebsiteReport` is the whole screen's data as JSON (the adapter a host app calls from its own routes), with the left-out line in an owner's words.
  - **Drop-in screens** on `./dashboard`: `<WebsiteTraffic>` (range, website filter, left-out line and "count everyone", visits, sources with search engines and AI assistants by name, pages, other sites, AI crawlers, health) and `<WebsitesSettings>` (the websites with the line to paste, adding and removing, "these are my visits"), over `createAnalyticsTransport` or any transport. 44px controls; the faint ink now meets AA in both themes.
  - **Server-side conversions leave staff out**: `recordConversion` asks the tenant's audience about the person (`userId`) and the visit (`classifyActor`).
  - `ANALYTICS_PLATFORM_SITE` ("*") for the site's own numbers beside its companies'.
  - Ships `sql/analytics-0.3.0.sql` and `sql/upgrade-0.2-to-0.3.sql` (one nullable column, one index, one table; safe twice).
  - The audience peer is now `^0.2.0`.
  - **The register can't be raced or confused**: a website add counts, checks and inserts in one transaction under a per-company lock (three adds at once against a limit of one save one); an address another of the company's websites has is refused, and `refuse` (`addressRules` on the handlers) refuses the app's own address and, on a deployed app, localhost. `websiteLimitSentence`, `isLocalHost`.
  - **Is the line working?** `lastVisits(tenantId)` and each website's `lastVisitAt` on the wire: "No visits yet. Paste the line, then open your site once", then "Counting — last visit …". `limitMessage` carries the plan's sentence once the websites are all used.
  - **Plain words on the screens**: paste steps for WordPress, Wix, Squarespace and "something else"; "Stop counting" asks first and warns that adding the site back means a new line; the websites list shows its error with "Try again"; "Leave out your own visits" links open each website with `?analytics=off` (this device left out from then on) and point an office to its internet connection; "Visits that stayed", "Took action" (shown once any conversion is recorded), "nothing to compare yet", "only a few so far", "confirmed" / "not confirmed"; a new company's trend starts on the day it started counting; no setup message for the operator on the owner's screen (it goes to `onError` once).
  - `ResolvedSite.pathPrefix`: only pages at or under it count (a company's `/t/{web address}`). `recordConversion({ siteId })` lands on that website's visit.
  - The package description's dashes and arrows are no longer double-encoded.

### Patch Changes

- Updated dependencies [3a02598]
  - @adminigloo/audience@0.2.0

## 0.2.0

### Minor Changes

- Staff, testers, automation and named people no longer count. Polluted numbers can be cleaned through `@adminigloo/audience`. The package also gains table prefixes, AI traffic by engine and configurable limits.

  **An instance instead of module globals**
  - `createAnalytics({ db, tables?, audience?, limits?, license?, excludeBots?, crawlerVerifier?, onError? })` returns the whole API without the `db` argument. That covers the handler, conversions, the crawler log, maintenance, every report, `reclassifySources` and `getExcludedBreakdown`.
  - Each instance has its own caches: the daily salts, "tracking started" and an optional crawler-range verifier. 0.1 kept the first two at module level, so two table sets in one process shared them. That was also why a rolled-back test needed a fresh tenant.
  - `defineAnalyticsTables({ prefix })` builds every table, index, primary-key and foreign-key name from a prefix.
  - The default prefix, `analytics_`, reproduces 0.1's names exactly. A test pins every name against the founder site's migration 0025, and drizzle-kit 0.31 generates only the three column additions below.
  - Under a long prefix (`aig_analytics_`), a foreign-key name Drizzle would derive past Postgres' 63-character limit gets a short form (`aig_analytics_page_views_session_fk`).
  - `audienceSessionsSource({ tenantId, tables })` is the sessions table as `createAudience({ sessions })` should count it. Under a prefix, pass `tables`: without it the source names the default `analytics_sessions`.

  **The internal audience, out of every report**
  - With `audience` (the instance `createAudience(...)` returns, or a function from tenant id to one), every read of sessions, page views and events applies the audience's `NOT EXISTS` predicate.
    - The session reports apply it in `sessionWindow`.
    - Top pages, clicks, event visits and Web Vitals apply it through an `EXISTS` on the visit, using the visit's visitor key, start time and id.
    - So do the AI traffic report and the public snapshot.
    - Analytics rows are never rewritten. Adding a rule cleans history at once, and removing it restores the numbers exactly.
  - `includeInternal: true` on a `ReportQuery` counts everyone, for that call only. Nothing stores it.
  - `getPublicSnapshot` always leaves the internal audience out, whatever the caller passes.
  - Without an audience nothing is filtered, so reports return 0.1's numbers.
  - `getExcludedBreakdown({ tenantId, from, to })` asks the audience for "Excluded: N (by reason)" over this instance's sessions and tenant. It returns exactly the difference between a report with and without `includeInternal`, or null without an audience.
  - `getPipelineHealth` stays unfiltered on purpose: it checks liveness.
  - The audience is held to one tenant. When it says it belongs to another tenant (`audience.tenantId`), a report throws `AnalyticsError("invalid_config")` rather than apply marks that could never match. The founder's site has `"site"` in production and `"site:local"` locally.
  - Three guard layers:
    - per file, `@adminigloo/audience/testing`'s `assertCountedReads` over the package's own source;
    - per function, over every non-exempt source file, catching reads through `ctx.t`, the 0.1 named exports or a destructuring;
    - per SQL statement, every statement every report sends under two prefixes. Each read of sessions must carry visitor marks, session marks and the "only from" date, and each read of page views or events a tenant-scoped counted `EXISTS`.

  **A signed-out device, about 48 hours back: `markVisitorInternal`**
  - On the cookieless key a device's key changes daily, and the audience's `markVisitor` refuses rotating ids. So a device nobody signed in on that day could not be left out at all.
  - `analytics.markVisitorInternal({ tenantId, ip, userAgent, by?, timeZone?, at? })` marks the device's keys for today and yesterday through the audience's `mark` (reason `device`). Its signed-out visits of about the last 48 hours, and the rest of today, stop counting at once.
  - It returns `{ visitorIds, subjectsChanged }`, is idempotent, and is undone with the audience's `unmark`.
  - It needs an audience (`invalid_config` otherwise). Call it from a staff-only "These are my visits" button on that device.
  - The README now says plainly what a mark on a daily key covers. It covers everyone sharing that IP and user agent that day. It does not cover the device's signed-out visits on other days. A device never signed in to is left out only by a network or user-agent rule, or dropped by the beacon's `?analytics=off`.

  **Intake: the `onSession` hook**
  - The handler takes `onSession(visit)`, called once per recorded page view. The visit carries `sessionId`, `visitorId` (the visit's stored visitor key), `isNewSession`, `path`, `host`, `userAgent`, `headers`, `req` and `ip`. That is everything `audience.observe(...)` needs.
  - The IP is passed in memory only. Analytics never stores it.
  - The hook can never fail or hold a beacon:
    - It is awaited for at most `onSessionTimeoutMs` (default 3000, `DEFAULT_ON_SESSION_TIMEOUT_MS`). A hung hook is reported and the request answers 204 with the page view recorded. A failure after the deadline is reported too.
    - An error goes to `onError`. A reporter that throws is itself ignored, so the request still answers 204.
    - A failed verdict write is reported as `onSession:write`, not as a lost beacon.
  - Its answer, a reason or `{ reason, actorKey }`, is recorded on the session; the first non-null answer wins. A session whose answer is already recorded is not written again, so a staff member's every page view no longer costs a no-op `UPDATE`.
  - What it returns is checked before it is stored:
    - a reason must be one word (`[A-Za-z0-9_.:-]`, at most 64);
    - an actor key must look like a keyed digest (40 to 128 characters of hex or base64url, like the audience's `userKey`). A Clerk id, a UUID or an email is refused and reported (`onSession:actorKey`) without echoing it;
    - an actor key is never stored for a request carrying GPC or DNT (`honorPrivacySignals: false`).
  - Not called for dropped requests, events or leaves.
  - `recordConversion` on the instance returns `{ sessionId, visitorId }` or null, ready for `audience.classifyActor`. It takes the request's `headers` (or `privacyOptOut`). An opted-out request records nothing and returns null, as the beacon drops it (`honorPrivacySignals: false` to count it anyway). The 0.1 `recordConversion(db, …)` takes the same fields.

  **The beacon body is capped in bytes.** A declared `Content-Length` over `maxBodyBytes` is dropped without reading a byte, and a longer stream stops being read at the cap. 0.1 read the whole body and compared its length in characters.

  **Sessions gain three nullable columns.** Regenerate your migration. drizzle-kit produces:

  ```sql
  ALTER TABLE "analytics_sessions" ADD COLUMN "internal_reason" text;
  ALTER TABLE "analytics_sessions" ADD COLUMN "actor_key" text;
  ALTER TABLE "analytics_sessions" ADD COLUMN "classifier_version" integer;
  ```

  - `internal_reason` is the intake verdict, kept as a record and never used as a filter.
  - `actor_key` is written only when your hook returns one, and nothing in 0.2 reads it.
  - `classifier_version` is the source classifier that bucketed the session: 2 from now on, null for 0.1 rows.

  **AI assistants by name**
  - `aiEngineOf(referrer | utm | { referrerHost, utmSource })` returns `chatgpt`, `perplexity`, `claude`, `gemini`, `copilot`, `you`, `phind`, `poe`, `meta`, `mistral`, `deepseek`, `grok`, `duckai`, `qwen`, `kimi`, `pi`, or null.
  - It matches hostnames, Android app packages and exact utm sources (`utm_source=chatgpt.com`). It never reads a path.
  - `AI_ENGINES` and `AI_ENGINE_LABELS` are exported. `AI_ASSISTANT_DOMAINS` and `AI_ASSISTANT_UTM_SOURCES` are now derived from `AI_ENGINES`.
    - **Type change:** both are readonly arrays (0.1: fixed tuples). Their element type is still the literal union (`AiAssistantDomain`, `AiAssistantUtmSource`), so `(typeof AI_ASSISTANT_DOMAINS)[number]` keeps working.
    - Code that relied on a tuple's length or positions does not compile.
  - New AI-assistant sources:
    - hosts: Microsoft 365 Copilot (`copilot.cloud.microsoft`), AI Studio, NotebookLM, Duck.ai, Qwen, Kimi and Pi
    - Android apps: Claude, Perplexity, Gemini and Copilot
    - utm sources: `perplexity.ai`, `claude.ai`, `gemini.google.com` and `copilot.microsoft.com`
  - **Two hosts narrowed.** Every subdomain of a listed host matches, so 0.1 counted OpenAI's forum, help centre and API platform as ChatGPT, and DeepSeek's developer pages as DeepSeek.
    - `openai.com` is now only `chatgpt.com` and `chat.openai.com`.
    - `deepseek.com` is now `chat.deepseek.com`.
    - `m365.cloud.microsoft` is deliberately not listed. It is the Microsoft 365 app hub, where Copilot Chat is only a path, and the path is never read.
  - These changes make this classifier version 2 (`SOURCE_CLASSIFIER_VERSION`).
  - `getAiAssistantTraffic(query)` reports visits, engaged rate, conversions and landing pages per engine. Each page sits beside the live fetches of that engine's assistant bot (ChatGPT-User, Claude-User and others).
    - Fetches are User-Agent claims. `assistantFetchesVerified` (per engine and per page) and `verifiedHits` (per bot) count those inside the operator's published ranges.
  - `reclassifySources({ tenantId, from?, to? }, { force?, dryRun?, batchSize?, maxBatches? })` re-runs the classifier over stored sessions below the current version (`force`: up to it). It never touches a session a newer classifier stored. It is batched by id and idempotent, and reports each move ("referral → aiAssistant: 12").

  **The crawler list, shared with robots.txt**
  - `./crawlers` exports `KNOWN_CRAWLERS`: every crawler `classifyCrawler` names, in match order, each with its current robots.txt tokens. It also exports `ROBOTS_CONTROL_TOKENS` (Google-Extended and Applebot-Extended, the training opt-outs that are never User-Agents) and the `KnownCrawler` type.
  - @adminigloo/seo builds its robots.txt groups from this list, so the bots a site lets in or keeps out and the bots the crawler log counts are one list. No robots group is written for the retired `Claude-Web` or `anthropic-ai`, which `classifyCrawler` still counts as ClaudeBot.
  - **New crawlers, from the operators' own pages.** Each was recorded as a human visit before.
    - Amazon: Amzn-SearchBot (AI search) and Amzn-User (assistant).
    - Google: Google-CloudVertexBot (AI search).
    - Meta: Meta-WebIndexer (AI search) and FacebookBot (training).
    - Training crawlers: AI2Bot, Timpibot, PanguBot and TikTokSpider.
    - ImagesiftBot is named as "other".
  - **GoogleOther is "other", not "ai-training".** It is Google's general fetcher for product teams' one-off and research crawls; Google's training control is the Google-Extended token. New GoogleOther hits leave the AI-crawler reports; rows already stored keep their kind.
  - **The catch-all counts CamelCase bots.** `\bbot\b` never matched a token such as `SomeSearchBot/1.0`; a case-sensitive `…Bot` now files it as "Other bot". A phone whose model name ends in "BOT" and a page-running monitor such as UptimeRobot are still visits.
  - Every other user agent classifies exactly as 0.1 did.

  **The site's own SEO audit**
  - `adminigloo-seo-reports` was already never a visitor: it is a crawler, so its beacon is dropped.
  - Its crawler rows are now left out of the crawler reports (bot list, kinds, top paths, AI reads and coverage, the trend's crawler line) unless `includeInternal`. The public window never shows them.
  - The rows are still recorded.
  - `excludeBots` replaces the list. `SEO_AUDIT_BOT_NAME` and `DEFAULT_EXCLUDED_BOTS` are exported.

  **Limits are configuration**
  - `limits: { maxHitsPerNetworkHour, maxSessionsPerNetworkHour, maxPageViewsPerSession, maxDurationDeltaMs, maxBodyBytes, maxUtmLength, maxLabelLength, crawlerBucketMs, retentionDays }`. Each defaults to 0.1's value (`DEFAULT_LIMITS`).
  - A limit that is not a positive whole number, or one the package does not know, throws `AnalyticsError("invalid_config")`.
  - `runMaintenance({ crawlersOnly: true })` serves an install that migrated only the crawler half (`crawlerHits` and `sites`).

  **License gate**
  - `license: { key, publicKey, mode }` checks feature `"analytics"` with `@adminigloo/license`. It is a new dependency, already published, and the founder's site already installs it.
  - It guards the reports (every `get…` but `getPipelineHealth`, and `reclassifySources`), which throw `AnalyticsError("unlicensed")` (402). That includes `getPublicSnapshot`: a public page must catch `isAnalyticsError`.
  - It never guards the ingest, the crawler log, conversions, maintenance, `markVisitorInternal`, annotations or the pipeline health. A lapsed license loses no visit, retention keeps deleting, and the health strip still shows data arriving.
  - Mode `"off"` (the default) never denies. `"warn"` never denies, and tells `onError` once per instance (`where: "license"`) that the license is not valid.

  **Packaging**
  - `require` resolves to the CommonJS types (`.d.cts`) and `import` to the ESM types (`.d.ts`). 0.1 gave CommonJS consumers the ESM types.
  - `@adminigloo/audience ^0.1.0` is an optional peer dependency (never a dependency).
  - The audience's shape (`AnalyticsAudience`) uses property syntax, so a mismatched audience release fails to compile.
  - `onError` defaults to `console.warn` at most once a minute for the same failure. A deploy with a broken database logs a line a minute, not one per beacon.

  **Compatibility (read before upgrading)**
  - **The 0.1 functions still work and are deprecated.** `createAnalyticsHandler(options)`, `recordConversion(db, …)` (still a boolean), `recordCrawlerHit`, `runAnalyticsMaintenance`, `resolveVisitorKeys` and every `get…(db, …)` are thin wrappers over a default instance per `db` object. That instance has the 0.1 tables, the default limits, no audience and no license.
  - The wrappers and the `MAX_*` / `CRAWLER_BUCKET_MS` constants (now `DEFAULT_LIMITS`) will be removed in 1.0. A test makes the founder site's 0.1 calls, in the same shapes, against 0.2.
  - **The wrappers never see an instance you build.** In an app with `createAnalytics({ db, audience, license })`, `getOverview(db, q)` still counts staff and is never gated. Move every call to the instance in the change that wires the audience.
  - Behaviour changes for 0.1 callers:
    - The SEO audit bot leaves the crawler reports.
    - New sessions record `classifier_version`, and the new AI hosts bucket as "AI assistants" for new visits. `openai.com` subdomains other than `chat.openai.com`, and `deepseek.com` other than `chat.deepseek.com`, become "Referral". Run `reclassifySources` once to move history.
    - A failure the beacon swallows is now passed to `onError` (default `console.warn`, once a minute per failure) instead of vanishing.
    - A beacon body is capped in bytes, not characters.
    - Caches are per `db` object, not per process.
    - `AI_ASSISTANT_DOMAINS` / `AI_ASSISTANT_UTM_SOURCES` are readonly arrays of the literal union, not tuples, without `"openai.com"` and `"deepseek.com"`.
  - `PipelineHealth` moved to its own module (the type is still exported from the root).
  - The README is new: install recipes, what is not included, and exactly what is stored.

## 0.1.0

### Minor Changes

- First release: first-party, cookieless traffic analytics for an app's own site, kept in the app's own Postgres.
  - A beacon (`./client`) and its endpoint: page views, clicks, outbound links, conversions, Web Vitals and foreground time.
    - The endpoint always answers 204. It throttles per network in Postgres and honours Global Privacy Control and Do Not Track.
    - It stores no IP, user agent, cookie or query string.
    - The visitor key is an HMAC under a daily salt that is deleted the day after next.
  - Attribution: one source bucket per visit (offline, paid, email, AI assistant, search, social, referral, direct), UTM tags, and which ad click id was present, never its value.
  - The crawler log (`./crawlers`, `recordCrawlerHit`): AI assistants, AI search, AI training, search, link previews and SEO tools, by user agent, optionally verified against the operators' published IP ranges.
  - Reports:
    - overview with honest comparisons
    - daily trend
    - sources, referrers and campaigns
    - device, browser and country breakdowns
    - engagement by source and an activity heatmap
    - top and landing pages, clicks and event funnels
    - Web Vitals p75 per page load
    - crawlers, AI reads and AI coverage
    - pipeline health and annotations
    - a public snapshot safe for a homepage
  - `./dashboard`: the report components.
  - Daily maintenance: salts, throttle windows, 13-month retention.
