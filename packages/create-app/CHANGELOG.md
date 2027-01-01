# create-adminigloo-app

## 0.55.2

### Patch Changes

- 59de180: Pins `@adminigloo/site-assistant` 0.4.1: the visitor's own "N grand" said back in a refusal stays, the starting prices after a colon start, and "starting price sheet" isn't a starting price. All three are read only with published figures, which the emitted profile doesn't set, so its check answers as 0.4.0's did; no generated file changes beyond the pin.

## 0.55.1

### Patch Changes

- bc7b410: Pins `@adminigloo/booking-widget` 0.8.0, whose `timeZones="north-america"` names Manitoba, Alberta and British Columbia Time. Those provinces keep one clock all year from November 2026.
- 38e78a4: Pins scheduling 0.7.5, invoicing 0.8.1 and comms-widget 0.2.3, the releases whose comms peer moved to `^0.7.0` beside comms 0.7. Pins analytics 0.10.1.

## 0.55.0

### Minor Changes

- 688c82e: New projects install `@adminigloo/comms` 0.7 and `@adminigloo/estimator` 0.11 (and `@adminigloo/tenancy` 0.9.3, which records the logo's size): every estimate and quote email arrives designed, with the company's logo (drawn at its recorded size, so Outlook for Windows shows it too), color and address, the quote's lines and totals, and a button instead of a raw link. No generated file changes: the comms senders already pass comms' `html` part to the mailer, and the estimator's `company` seam (`tenancy.companyProfile`) already hands over the company's address and, from tenancy 0.9.3, the logo's size.

### Patch Changes

- 688c82e: Pins `@adminigloo/site-assistant` 0.4.0 (published starting prices and the site's own turn notes, both optional), the minor released beside it; `^0.3.0` would leave a new project on the line before it. The emitted profile sets neither, so no generated file changes beyond the pin.
- 688c82e: **The customer's copy of a lead no longer carries the quote's terms.** A starter's quote wording may name the change rate (`{rate}`), which is for the office and for a quote staff send. Since 0.10 the automatic copy a visitor gets on submitting an estimate (`estimate_lead_customer`) put that wording, rate included, in its estimate line, and 0.11's designed HTML showed it in the estimate card too.
  
  - **estimator**: the event snapshot carries the starter's public wording beside the quote's (`EstimateSnapshot.publicStarter`, filled from the estimate's own kept terms, only when `starter` is set). For a customer, about an estimate no quote has gone out for, `estimatorEmailVars` / `estimatorEmailParts` say the starter in those public words (what the price card showed), or say no starter sentence when the snapshot has none; the text part and the designed card follow. The office's new-lead notice, the quote page, the quote email and every later quote email keep the quote's wording, unchanged. `estimateStarter(…, "public")` is null for a stored public wording that names `{rate}` (the rules already refuse one). A host that writes its own customer emails from the snapshot should use `publicStarter` before a quote is sent.
  - **estimator**: the inbox's preview line (the designed email's hidden preheader) of the quote, its follow-up, the thank-you and the office's quote notice writes the total with the same formatter, from the same quote, as the card's bold total ("Quote EST-2026-0001 for $5,000.00."), never from the text's `totalText` / `headline` variables, which had shown "$5000.00" in Gmail's preview while the card said "$5,000.00". The amount is the total alone (the card shows the tax).
  - **create-app**: pins `@adminigloo/estimator` 0.11.0.

## 0.54.0

### Minor Changes

- 6ff3e41: LinkedIn is now scaffolded into every generated project's own files, not just available as a package import: `src/components/SiteAdTags.tsx`/`SiteAdTagsSlot.tsx` read `NEXT_PUBLIC_LINKEDIN_PARTNER_ID` beside Meta/Google/TikTok/Pinterest, `/privacy-choices` names LinkedIn once it's set, and `src/env.ts`/`.env.example` carry the var — all under the existing `--ads` flag, no marketing pro required, same contract as every other platform's base pixel.
  
  With `--marketing-pro`: `src/server/marketing-pro.ts`'s `sendSiteConversion` now also sends LinkedIn's per-kind conversion ids through `sendServerConversion`; `app/api/cron/ad-spend` now runs `runLinkedInAdSpendImport` beside Meta's, cleanly inert until `LINKEDIN_AD_ACCOUNT_ID`/`LINKEDIN_MARKETING_ACCESS_TOKEN` are set **and** LinkedIn has approved this app's reporting access (no fixed timeline in LinkedIn's own docs — `recordManualAdSpend`'s platform list grows to include `"linkedin"` so the admin's manual-entry form covers the gap until then); `/admin/marketing`'s ad-tag form gains LinkedIn's Partner ID and SIX conversion-rule-id fields (from the package's own `<AdTagSettingsForm>` — see the correction paragraph below for why six, not three), and its Ad Spend panel now also shows LinkedIn's import status (`<AdSpendPanel linkedinStatus>`) beside Meta's. `src/env.ts`/`.env.example` gain `LINKEDIN_CAPI_ACCESS_TOKEN` (no test-event-code equivalent exists for LinkedIn), the three `NEXT_PUBLIC_LINKEDIN_*_CONVERSION_ID` vars, and three more server-only `LINKEDIN_*_CAPI_CONVERSION_ID` vars, all optional.
  
  **The server-side LinkedIn send uses the Conversions API's own ids.** `sendSiteConversion` passes `toLinkedInCapiConversions(ids)` (imported from `./server-conversions`) as `ServerConversionIds.linkedin`, never the Insight Tag's `toLinkedInConversions`: LinkedIn needs a separate conversion rule per data source (see the `@adminigloo/analytics` changeset). The admin form has three "(Conversions API)" fields for them, and the three `LINKEDIN_*_CAPI_CONVERSION_ID` env vars above are their env fallback. `src/legal.ts`'s "Ad tags and your choice" paragraph now names both choice cookies, `kit_ads` and `kit_ads_auto`.
  
  `src/legal.ts` (the generated privacy/terms record) now names LinkedIn in its ad-tags subprocessor row (gated on `--ads`, wording grows with marketing pro's server-side copy the same way Meta's/TikTok's already do) and gains a "LinkedIn (ad spend import)" row (gated on `--marketing-pro`) — the generator keeps the policy accurate about what the code actually does, the same rule it already applies to the other four platforms.
  
  New `upgrade-notes.ts` entry (crossing 0.54.0) tells an upgrading project what to run — `node_modules/@adminigloo/analytics/sql/upgrade-0.9-to-0.10.sql` before the code reading it deploys — and repeats the LinkedIn reporting-access approval caveat so nobody mistakes the ad-spend cron's clean no-op for a bug.
  
  `.claude/skills/add-marketing/SKILL.md` now walks LinkedIn as the fifth (and last) platform in its owner-handoff sequence, and names its two LinkedIn-specific "not independently verified" caveats in the finish report.
  
  Depends on the `@adminigloo/analytics` minor in this same release (LinkedIn's `./ads`, `./server-conversions` and `./ad-spend` additions) and the sibling changeset moving `PACKAGE_VERSIONS.analytics` to `0.10.0`.
- 6ff3e41: `PACKAGE_VERSIONS.analytics` moves to `0.10.0` (LinkedIn added throughout marketing-pro's ad stack: the Insight Tag, a Conversions API send, ad spend import, and admin-editable ids) — a generated project now resolves the release carrying `linkedinConversions`/`toLinkedInConversions`, the LinkedIn platform in `sendServerConversion`, and `runLinkedInAdSpendImport`, instead of the previous minor's range excluding it.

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

## 0.53.0

### Minor Changes

- 6d2f882: `PACKAGE_VERSIONS.analytics` moves to `0.9.0` (server-side ad conversions, admin-editable ad tag IDs) — a generated project now resolves the release carrying `./server-conversions`, `getAdTagIds`/`saveAdTagIds` and the two new dashboard panels, instead of the previous minor's range excluding it.
- 6d2f882: Pins `@adminigloo/seo` 0.7.0 (Meta/Pinterest domain-verification tokens, the `./catalog-feed` subpath), released beside it. A caret on the old line (`^0.6.1`) would leave a new project before it.
  
  What a generated project does is otherwise unchanged by this changeset: no overlay or emitted file imports `verification.facebookDomain`, `verification.pinterest` or `./catalog-feed` yet. Both are available to a project's own `src/seo.ts` and feed route the moment it upgrades.
- 6d2f882: One new feature, `marketing-pro` (`--marketing-pro`, `create-app add marketing-pro`), turning the whole marketing bundle on with one flip: `@adminigloo/analytics`'s `./server-conversions` and `./ad-spend`, `@adminigloo/seo`'s `./catalog-feed`, and the Meta/Pinterest verification tags shipped in `@adminigloo/seo` 0.7.
  
  **IMPLIES ADS** (`adsOn`, `answers.ts`): there is nothing to send a server copy of without the browser pixels this bundle extends, so turning marketing-pro on turns ads on too — one derived boolean, the same shape `adsOn` already used for `hasPublicSite`, not a second feature flag flipped behind the scenes. `add.ts`'s one-feature-one-boolean invariant is untouched: `marketing-pro` is one new `FeatureName` mapped to one new `Answers` field (`includeMarketingPro`), same as every other addable feature.
  
  What it emits, unconditionally once the project has it:
  - `app/api/tracking/conversion` (POST): a server-side copy of an ad conversion, with the same event id the browser's `<AdConversion>` tag used — wired next to the one place a generated app already fires one (the lead-signup form's server action, which now returns the shared id instead of each side inventing its own).
  - `app/api/cron/ad-spend` (daily, `vercel.json`): re-imports Meta's last 7 days of ad spend, `CRON_SECRET`-guarded like every other generated cron.
  - `app/feeds/catalog.csv`, only with a catalog (`--store`, or `--model one-time`/`both`): this site's active, priced, photographed products, for Meta/Instagram Shop and Google Merchant Center.
  - With an admin panel: `/admin/marketing` — ad tag IDs (`AdTagSettingsForm`), server-event status (`ServerConversionsPanel`), ad spend + Paid Campaigns (`AdSpendPanel`, `PaidCampaigns`), and Market Readiness. The last two need `--analytics` too (they read through the analytics client, which only exists with it); without it the page says so and shows the other three.
  - With `--seo`: `src/seo.ts`'s verification gains `facebookDomain`/`pinterest`, read from `NEXT_PUBLIC_FACEBOOK_DOMAIN_VERIFICATION`/`NEXT_PUBLIC_PINTEREST_DOMAIN_VERIFICATION`.
  - `src/legal.ts`'s ad-tag subprocessor rows (`adsOn`, 0.49) now also disclose the server-side copy, worded conditionally for the one-way hashed email/IP/user agent it can carry once a project turns on analytics 0.9's off-by-default "send hashed email for matching" switch — and gain a read-only Meta ad-spend-import row — the privacy page picks both up with no edit of its own, the same way it already reads every other feature's rows.
  
  Every secret this bundle reads (`META_CAPI_ACCESS_TOKEN`, `TIKTOK_EVENTS_ACCESS_TOKEN`, `GA4_API_SECRET`, `META_AD_ACCOUNT_ID`, `META_MARKETING_ACCESS_TOKEN`, and the two verification tokens) is optional: unset, that platform's send or import is skipped, named on the admin page, and never thrown — a project can ship this on before a single ad account exists.
  
  **Known limitation, flagged for a reviewer:** `@adminigloo/analytics` keeps every table (visit-counting and ad-tracking alike) in one `defineAnalyticsTables()` call, so a project with `--marketing-pro` and no `--analytics` still migrates the unused visit/page-view/crawler tables alongside the three it actually needs (`analytics_ad_conversions`, `analytics_ad_tags`, `analytics_ad_spend_daily`). Splitting that into two schema modules is a change to `@adminigloo/analytics` itself, out of scope here.
  
  **Not done in this pass:** a companies-mode catalog feed (today's shop overlay is single-business only — `CATALOG_TENANT_ID = FIRM_WIDE` — so the feed route is too, and says so in its own comment); a CLI wrapper that sequences several `add` calls — this ships as one atomic `ADDABLE_FEATURES` entry instead, which is simpler and keeps `add.ts`'s tested invariant intact.

### Patch Changes

- 6d2f882: The "ready to market" checklist (`@adminigloo/analytics`'s `<MarketReadiness>`, built in 0.7) is now actually rendered: the `analytics-admin` overlay's `/admin/analytics` page calls `analytics.getMarketReadiness` for the last 30 days and draws it above the website-numbers report, in both a single business and a companies project. It ships with `expected`, `adTags` and `searchConsole` left out — the kit has no orders, sign-ups, pixel IDs or Search Console status of its own to offer generically — so those lines read "manual" or sit out, exactly as `readiness.ts` already degrades to; the page's own doc comment says how a project wires its real ones in once it has commerce, sign-ups, ad tags or `@adminigloo/search-console` installed.

## 0.52.0

### Minor Changes

- 8265cce: New projects install `@adminigloo/estimator` 0.10 and `@adminigloo/estimator-widget` 0.12 (software features, estimate rules, several features priced together, monthly lines on the quote). An invoice made from an accepted quote bills the lines the customer accepted, `invoiceInputFromEstimate(found.estimate, customerLinesOf(found.items))`: a modifier the customer wasn't shown is spread over the features, so the invoice matches the quote to the cent. For every estimate without estimate rules, `customerLinesOf` returns its lines as they are, so its invoice is unchanged. An existing project runs estimator 0.10's `upgrade-0.10-sql` before installing it. A company's public page never shows a feature "from" a price below the business's estimate minimum: with estimate rules, each service reads "Builds from $X" (the smallest build with it, estimator 0.10's `startingPrices` `basis: "build"`), and the base product and the add-ons aren't listed as services; every other business still reads "From $X" (`CompanyService.fromLabel`).

## 0.51.0

### Minor Changes

- 6234d41: In-chat booking for `--site-assistant --booking`, one business (`--tenant-noun none`): the assistant's card books a call in place.
  
  - `src/server/site-assistant.ts`: `siteAssistantCallTimes()` offers up to three of the booking page's own open times, one a day in the host's zone, from `@adminigloo/booking`'s `proposeCallTimes` on the booking glue's new `bookingContext()` (`src/server/booking.ts`), and marks the card `booking: { typeKey }`. The card carries the type's key and nothing else; where the booking API is stays the page's to know. With nothing to offer (no call type with someone taking calls, nothing open, a database that can't be read, anything that throws) it is the link-only card, as before.
  - `src/components/SiteAssistantLauncher.tsx` passes `renderBooking`: `@adminigloo/booking-widget`'s `<QuickBook baseUrl="/api/calls" source="assistant" fallbackHref="/book">` with the panel's context (only the newest card holds a time, a booked call is remembered, status lines go through the panel's live region, its theme and its locale). A visitor's name and email go to `/api/calls`, the booking page's own API with its own limits, never into a chat request.
  - The launcher's intro (`src/assistant/launcher.ts`) and the privacy page's chat paragraph say where a booking's name and email go. The demo's vetted lines (`src/assistant/lines.ts`, `callTimes` and `book`) say a time is picked and confirmed in the card under the answer or at /book; the assistant still books nothing itself, and `book` says so first. Each passes the check unchanged and covers its own topic, held in the kit for both variants (`site-assistant-lines.test.ts`) and in the project by its own `profile.test.ts`. The README describes it, and `adminigloo.json` states `site-assistant.chat-booking`. A new unit test, `src/server/__tests__/site-assistant-booking.test.ts`, holds the card. `upgrade` from 0.50 says which files to fold.
  
  Every other `--site-assistant` project is 0.50.0's, byte for byte (held by a digest of 0.50.0's own output, with the version pins masked). A companies project with `--booking` stays link-only: booking there is per company, and the public assistant is the platform's own page. Their vetted lines, `callTimes` and `book` included, still name the booking page only.
  
  Pins the pieces released beside it: `@adminigloo/booking` 0.6.0, `@adminigloo/booking-widget` 0.7.0, `@adminigloo/site-assistant` 0.3.0 and `@adminigloo/assistant-widget` 0.5.0. A caret on the old lines would leave a new project before them. From the pinned packages alone, every `--site-assistant` project's built-in card shows times in the visitor's own locale rather than always en-US, and every `--booking` project's `/book` opens on a `?start=` time while it is still open, on the `?type=` beside it when that type is offered.

### Patch Changes

- 3362774: Pins `@adminigloo/site-assistant` 0.3.0 (the voice kit's majority mode), the minor released beside it; `^0.2.0` would leave a new project on the line before it.
- e289a3e: **`eject site-assistant` writes the copy's license.** `src/vendor/adminigloo/site-assistant/LICENSE.md` is the Igloo source copy license, marked DRAFT (a lawyer should review it before the first paid copy): plain English, one page, with the licensee, licensor, version and date filled in. The licensee may use and change the copy for its own business only; no resale, sharing or sublicensing; the licensor keeps ownership of the Igloo; updates after the eject are billed by the hour; no warranty; liability capped at the fees paid; it ends on a breach. `VENDORED.md`'s License section points at it, where it said the license wasn't chosen yet.
  
  The kit names no licensor. The project sets the parties in `package.json` (`"adminigloo": { "licensor": "...", "licensee": "..." }`, kept through the eject) or with the new `--licensor` and `--licensee` flags, which win. Without them the licensee is the project's name in words and the licensor is "the licensor named in your agreement", and the next steps say where each name came from. A name that isn't one line of words (empty, more than 120 characters, a line break) is refused and nothing is changed. `--dir`, `--licensee` or `--licensor` with no value after it is now refused instead of ignored. The next steps' count of copied files counts only the source.

## 0.50.0

### Minor Changes

- 9e9de4f: **The public site assistant, and owning its code.** `--site-assistant` (part of the `--ai` configuration; `create-app add site-assistant` later) puts a visitor's chat on the public pages: `/api/assistant`, one JSON route on `@adminigloo/site-assistant`'s `createSiteAssistantRoute`; the corner launcher from `@adminigloo/assistant-widget/site`, drawn by a new slot every `(site)` layout renders (`src/components/SiteAssistantSlot.tsx`, nothing without the flag); the four config files of a made-up demo business in `src/assistant/` (persona, facts with "what we don't do (yet)", capabilities, lines) and its profile; the glue in `src/server/site-assistant.ts` (the switch, the signing key, Claude Sonnet 5, the fail-closed limiter and network key injected, each answer's worst case booked in `ai_usage`, a warning when deployed without a shared limiter); tests on the fake provider; a privacy paragraph and launcher copy naming the model provider; `docs/assistant-testing.md`; `pnpm assistant:prompt`. It ships dark: `SITE_ASSISTANT_PUBLIC` unset, so the route answers 503 and the launcher stays hidden until it is exactly `on`; `SITE_ASSISTANT_SECRET` has no fallback on any host (missing, the route answers 503; shorter than 32 characters, the env check stops the build and the server), and `.env.local` gets a random one for the laptop. `src/server/ai.ts`'s `MODEL_RATES` gains Claude Sonnet 5.
  
  `create-app eject site-assistant` copies the installed package's source into `src/vendor/adminigloo/site-assistant/`, rewrites the project's imports of it to the copy at any depth (refusing, by name, one of a path the package doesn't export), points the generated docs at the copy, records the eject in `adminigloo.json` (`ejected`), takes the package out of `package.json`, writes `src/vendor/adminigloo/VENDORED.md` (the version, the date, what is lost, that it still imports `@adminigloo/ai` and `@adminigloo/provider` from the private registry, and that its license is the owner's decision, not yet chosen), refuses if anything outside the copy still names the package, and runs `next build` with the package moved out of `node_modules` (put back if the build fails). `upgrade` and `add` leave a package recorded as ejected out of `package.json`, say so, and point the files they write at the copy.
  
  README and help fixes: `--assistant` ships the routes (each company's and the site's own), not only config and a prompt function; the assistant's monthly cents cap is `assistantCentsCap` (no `ASSISTANT_MONTHLY_CENTS` exists); the site's own staff handler (`buildPlatformAssistantHandlers`) is documented.

### Patch Changes

- c5fd518: Comments in the generator, and in the files it writes (the admin layout and role editor overlays, the Stripe webhook route, the Stripe checkout mode and its test, the CI workflow, globals.css, src/seo.ts, the proxy, the IndexNow script and the answer-engine writing guide), name no client project any more. Only comment and guide wording changes in a generated project; no code or behavior changes.

## 0.49.1

### Patch Changes

- A generated project installs the newest assistant (0.12, the model seam now in @adminigloo/provider), assistant-widget (0.4, the public panel and launcher) and the patch releases of analytics, billing, booking, dashboard, email, feedback-widget, notifications-widget, reviews and signups (neutral names in comments and fixtures).

## 0.45.1

### Patch Changes

- 5e91c7b: The generated customers timeline's invoice map is a `Partial` record, with "sent" and "voided" entries, so a project on invoicing 0.8 (which adds `invoice.sent` and `invoice.voided`) still typechecks and shows both on the customer's timeline. The pins follow the minors this release makes: aeo 0.4, booking 0.4, customers 0.4, feedback 0.15, feedback-widget 0.7, invoicing 0.8, seo-reports and storage one minor up, estimator-widget one patch up.

## 0.45.0

### Minor Changes

- df347f0: Admin: Resolve on Errors, an Audit log in plain words. Every unresolved row on `/admin/errors` has a Resolve button (`admin.resolveError`, on the page's own `staff.audit.view` key): it stamps `resolved_at` in one transaction with an `error.resolved` audit row, a second press changes nothing, and the row says it comes back on its own if the error happens again, which the observability package's upsert already did. The page's description and empty state are plain words instead of a code comment. On `/admin/audit`, each row now says what happened in words (`src/server/audit-words.ts`: a rename, the first administrator, a permission override with the catalog's label and the reason, an error resolved, and the tenancy package's own actions), names the person it was done to when their account still exists (`recentAudit` joins `users` a second time), reads "The site itself" instead of "system", and keeps the raw action key, target and metadata behind a "Raw detail" disclosure. Two new tests ship in the project: `admin-errors.test.ts` (on an in-process Postgres) and `audit-words.test.ts`.

## 0.44.8

### Patch Changes

- c8e6b64: Visible text now uses American spelling; no identifiers, stored values or event names changed. Emitted app text: "License key(s)", "canceled"/"canceling", "catalog", "Payment authorized", "recognize", "Customized", "organization", "Colors", "behavior"; the founder dashboard's "Canceled this month" tile; the customer timeline's "canceled for" summary (its stored action stays `cancelled`); an estimate's linked-visit status word "canceled"; seed and migrate console output. Generated README.md, DEPLOYMENT.md, SCAFFOLD.md and upgrade notes are not changed by this release.

## 0.44.7

### Patch Changes

- cb5f33d: A generated project installs `@adminigloo/estimator-widget` 0.7.1, whose fill-time wait is met by the clock rather than one timer, so a customer who finishes faster than the server's floor is no longer refused as spam by a millisecond.
  
  This release is 0.44.7 rather than 0.44.6 because 0.44.3 to 0.44.6 on the registry were published on 2026-12-03 and 12-04 from an unmerged observability branch, so main's 0.44.5 and 0.44.6 were skipped at publish and never reached the registry.

## 0.44.6

### Patch Changes

- c5e5d7b: An `--estimator --ai` project typechecks again. The photo reading's spend in the generated `src/server/estimator-services.ts` now records `cachedWriteTokens` and `feesMicros`, which `ModelSpend` in `src/server/ai.ts` requires; the nightly generator matrix's estimator-field-service build failed on their absence.

## 0.44.5

### Patch Changes

- a0d03b5: A generated project installs `@adminigloo/feedback` 0.14.0 and `@adminigloo/feedback-widget` 0.6.0: a report is never refused for long browser errors, click trails or a NUL character in them, the ticket panel lists browser errors readably (newest first, with time, source and stack), the widget's Text tool works, ticked boxes show in the screenshot, the page is photographed before the form opens, and failed requests keep their `x-request-id`. The generated isolation proof drives feedback's new `server-errors` route from `FEEDBACK_ADMIN_ROUTES` with the ticket row it already plants. Linking tickets to server errors (`findServerErrors`) is available but not wired into generated projects yet.

## 0.44.4

### Patch Changes

- A generated project installs `@adminigloo/feedback-widget` 0.5.1, whose screenshots work on real pages again.

## 0.44.3

### Patch Changes

- faa7ea3: A generated project installs `@adminigloo/feedback-widget` 0.5.0: "Capturing your screen… Esc to cancel", a 12-second cap on capture, a `<select>` that shows its chosen option in the screenshot, "Discard this feedback?" before unsent work is lost, and screenshots that keep the image a `<picture>` shows.

## 0.44.2

### Patch Changes

- d8d1ae0: A generated project installs `@adminigloo/feedback-widget` 0.4.1, whose screenshot keeps the page's own background and whose shortcut also answers Cmd+Shift+B and Print Screen.

## 0.44.1

### Patch Changes

- 17d6551: Fixes from the 2026-11-16 audit of two earlier apps:
  
  - stripe 0.7.1: `STRIPE_SECRET_KEY` takes a restricted key (`rk_…`) as well as a secret one (`sk_…`). Stripe recommends restricted keys for live accounts, and 0.7.0's `sk_`-only check stopped a fan site's production build. The mode check is unchanged: an `rk_live_…` key still can't run outside production.
  - create-app 0.44.1: checkout won't take a payment it can't record. With `STRIPE_SECRET_KEY` set and no `STRIPE_WEBHOOK_SECRET`, `checkoutMode()` is `unavailable` and says why, and `checkout.createIntent`, `billing.subscribeToPlan`, `changePlan` and `addLine` refuse the same way. Before, the card was charged and the webhook refused every delivery, so the order or plan was never written.
  - create-app 0.44.1: `.github/workflows/ci.yml` runs on pull requests and by hand only. A push to `staging` or `main` is checked once, by `deploy.yml`'s `verify` job, instead of twice (about 40% of a month's Actions minutes on a fan site).

## 0.44.0

### Minor Changes

- 309e357: "The key pays only for the live site" (create-app 0.44, for `--ai` and `--assistant` projects): installs ai 0.5's `mayCallModels`, so the generated `src/server/ai.ts` builds its Anthropic client only inside the running app — a script, an eval or a coding agent's test harness gets the same null a missing key gives.
  
  - New: `src/__tests__/no-unmetered-ai.test.ts`, which fails if any file in the project (dot-folders included, `node_modules`/`.next`/`.git` skipped) builds its own client or reads `ANTHROPIC_API_KEY`, outside `src/server/ai.ts` and `src/env.ts`.
  - New: `CLAUDE.md` tells every Claude agent working in the project to test and grade with Claude Code itself, never the project's own key; to keep the key out of a laptop's `.env.local`; to never set the override; and to ask the owner, with a cost, before any model call.
  - `.env.example` now notes that `ANTHROPIC_API_KEY` belongs only in the deployment environment.
- 7b42cc0: New projects install assistant 0.11. The site's own assistant editor (/admin/assistant) marks a guardrail whose text an owner edited ("edited — not the default") and offers "Use the default text", which puts the package's text back as the package's (a new `assistant.resetSection` staff procedure over `resetSectionToCode`; the text comes from `DEFAULT_SECTIONS`, never the request), so a later release's improved default reaches it again. The editor words a publish whose base is past the head (`base_ahead`) correctly instead of saying the section no longer exists. The upgrade note covers the one new column (`pnpm db:generate`) and marking versions a project's own code signed.
- 2387ed3: Keep one address in search, verify the site and announce new pages with IndexNow, and give a fan site its disclaimer (found building one).
  
  - With `--seo`, a production page read on any other host (www., the `*.vercel.app` aliases) gets a 308 to `NEXT_PUBLIC_APP_URL`'s host, and `INDEXABLE` also needs a real public app URL, so a site never has two indexable copies.
  - With `--seo`, `GOOGLE_SITE_VERIFICATION` and `BING_SITE_VERIFICATION` write the engines' verification meta tags. `INDEXNOW_KEY` is served at `/indexnow-key.txt`, and `pnpm seo:indexnow --origin https://your-domain` announces every page the live sitemap lists.
  - Every project's `src/seo.ts` has `SITE_DISCLAIMER`, shown in the footer (and, with `--seo`, in both llms files).
  - `docs/content-for-answer-engines.md` (with `--seo`) has the writing habits that get pages quoted.
  - CI's build step sets a placeholder `NEXT_PUBLIC_APP_URL`, so a new project's first CI run no longer fails with "Invalid URL".
  - `app/globals.css` says how to bring in an existing stylesheet without it overriding Tailwind's utilities.
- c3ed1fa: Refunds, disputes and a staff orders list (create-app 0.44), for every shop (`--model one-time` or `both`).
  
  - **Refunds come back from Stripe.** `/api/webhooks/stripe` handles `charge.refunded`: `refundPurchase` (src/server/fulfilment.ts) records Stripe's running refunded total on the order (a part refund leaves it paid with `refunded_minor` set, a whole one marks it refunded) and takes back the refunded share of what it granted. Credits come out of the buyer's wallet pro rata, rounded down, never below zero (`refundWallet`), once per step of the refunded total, so a redelivered event or two refunds arriving out of order take nothing twice. A whole refund also ends the order's entitlements (their rows stay as the record) and marks its licence keys revoked (`licenseRevokedAt` on the line; the key is kept, and checking it is the app's own code). Shipping is untouched: what was sent was sent. A refund on anything the shop didn't book is ignored.
  - **Disputes are treated as a full refund.** `charge.dispute.created` (`disputePurchase`) flags the order "disputed" and takes back everything it granted that a refund hadn't already, once per dispute. Winning the dispute later restores nothing by itself; staff adjust by hand.
  - **Staff see the orders.** `/admin/orders` (Catalog → Orders, `shop.orders.view` from commerce 0.5's new staff fragment) lists every order the shop booked, newest first, filtered by all, paid, refunded, disputed or simulated and searched by email or order number. An order's page shows its lines, the credits it moved, its entitlements, its licence keys and its audit trail, with a link to the payment in Stripe. New: `src/server/routers/orders.ts`, the two pages, `src/components/admin/orderBits.tsx`, the `commerce.refunds` and `admin.orders` capabilities.
  - **DEPLOYMENT.md lists the Stripe webhook's events** for both endpoints (test and live), for the project's model. Upgrading: enable `charge.refunded` and `charge.dispute.created` on both, and run `pnpm db:seed` for the new key.

## 0.43.0

### Minor Changes

- ffc99af: Credits (create-app 0.43): every shop (`--model one-time` or `both`) can sell spendable balances. A variant's Credits grant (`{ unit, amount }`, catalog 0.5) credits the BUYER's wallet (@adminigloo/wallet 0.1) inside the booking transaction, scaled by quantity, once per order however often the payment arrives; the order line carries `credits:<unit>`. A guest can't buy credits: `checkout.simulate` asks them to sign in first and fulfilment refuses a buyer-less booking (`account_required`), rolling the order back. The product builder edits the grant (unit and amount), the catalog router accepts every kind from `GRANT_KINDS`, `/account` shows "Your credits", and `/admin/credits` (Catalog → Credits, `credits.balances.view`) lists balances and the ledger with an audited, sensitive adjustment (`credits.balances.adjust`, a note required). New: `src/server/routers/credits.ts`, `src/credits.ts` (unit labels), the wallet's tables in the schema module, its permission fragment, and the `wallet.credits` capability.

## 0.42.9

### Patch Changes

- 4840249: Fixes from building a fan site (a consumer one-time shop with AI, SEO and the assistant):
  
  - AI costs: `src/server/ai.ts`'s `ModelSpend` carries cache-write tokens and fees, `spendFromUsage` copies everything the provider bills (cache reads and writes, web searches at $10 per 1,000), and the chat route uses it. With ai 0.4.2 the row's reported snapshot (`claude-haiku-4-5-20251001`) is priced from the alias's row instead of written with a null cost.
  - `--audience consumers`: the generated `permissions.integration.test.ts` seeds the member's own personal account, which every membership gate admits. Its company fixture failed five tests in every consumers project.
  - `/sign-out` is disallowed in robots.txt and private in `src/seo-paths.ts`.
  - `next dev` opened as `http://127.0.0.1` hydrates: `next.config.ts` lists it in `allowedDevOrigins`, and DEPLOYMENT.md's troubleshooting table names the localhost Clerk-cookie clash that sends you there.

## 0.42.8

### Patch Changes

- 80298be: See every card format's videos start afresh in another look: a video made in one look no longer stays under another look's cards.
  
  - create-app pins social 0.7.5.

## 0.42.7

### Patch Changes

- 2b3df86: Each platform's panel starts afresh when its tab is chosen: a video made on one platform (TikTok's 9:16) no longer shows on the next (Instagram) as "Send video to Instagram", and neither do its shared pictures.
  
  - create-app pins social 0.7.4.

## 0.42.6

### Patch Changes

- 1186637: The look's switch is back as its own button beside the dropdown, as in 0.7 (0.7.2's single dropdown undone; its `toggle.label` is gone).
  
  - create-app pins social 0.7.3.

## 0.42.5

### Patch Changes

- 3d62199: The look is one dropdown: the backgrounds, then the entry that turns the switch on or off.
  
  - `<LookControls>` is a single dropdown: the options, and (under the switch's name) "Turn on confetti" / "Turn off confetti". The chosen option reads "Blue + confetti" when the switch is on (`toggle.label`, new and optional). There is no separate button.
  - create-app pins social 0.7.2.

## 0.42.4

### Patch Changes

- d492c64: The Look controls are switched off, saying where, on a post whose pictures this server can't redraw.
  
  - The handler's `canRestyle(images, { tenantId })`: false for pictures another server made. The queue marks each such row (`QueuePostView.canRestyle`), and the post's Background and confetti controls show switched off with "Its pictures were drawn by <site>, so its look can be changed there, not here." instead of offering a change and refusing it.
  - The refusal, when a redraw still can't happen, says why: the pictures were made somewhere else.
  - create-app pins social 0.7.1.

## 0.42.3

### Patch Changes

- 9762f4c: A look is two choices: a background and a switch over it (confetti); See every card format shows one look at a time.
  
  - `LookChoices` (`label`, `options`, `toggle?: { suffix, turnOn, turnOff }`) replaces 0.6's flat list from the handler's `looks()` and in `QueueWire.looks` (pass `{ label, options }` for 0.6's picker). A look's key is an option's, plus the toggle's suffix when it's on. `lookKeys`, `lookKey`, `lookParts`, `firstLook` (root).
  - `<LookControls>` (./ui): the dropdown and the switch's button, on each post and at the top of See every card format.
  - See every card format shows every format in the chosen look: `cardFormats(tenantId, { look })`, `GET v1/admin/card-formats?look=` (an unknown look is refused), `client.cardFormats(look)`, `sampleCardSets(brand, { look })`. It opens on the first option with the switch on.
  - create-app pins social 0.7.0.

## 0.42.2

### Patch Changes

- a3b23ec: Switch a post's look from the queue, and let a look's pieces rain.
  
  - The Look picker: the handler's `looks(tenantId)` (their keys and names) and `restyle(images, look, { tenantId })` (the app re-signs each card), `POST v1/admin/posts/{post}/look` (every platform of the post not posted or skipped; words and their edit stamp untouched), `QueueWire.looks`, `QueueActions.restyle`, `<PostQueue looks>`, and `lookOf(images)`. A handler given looks without restyle throws.
  - Rain: `enter: "rain"` with `fall`, `sway` and `spin` on a piece; the motion sheet carries them; `rainAt` and `RainClip` in `./video`; `MotionLayer.time`, the frame's own time in the clip. Rain falls on the clip's clock, outside the ground's push-in, and repeats a whole number of times in the clip.
  - Each platform with pictures says how to post something that moves: the video, in place of the picture.
  - create-app pins social 0.6.0.

## 0.42.1

### Patch Changes

- 018a674: Social cards wear looks and move in video; the posts screen's pictures open in a viewer.
  
  - Looks: `CardAssets.looks` by key, and a spec's signed `look`. A look's colours over the theme (and `theme.button` / `onButton` for the call), its pieces around the words per card size (`decor(frame)`: a picture, a ball with a face or a word, a bit of confetti), and a picture behind the small capitals (`eyebrow`). A company's card never wears the app's look; a look the app doesn't have draws the plain card. `LineBlock.measured` is a line's own width.
  - The card route's parts for a video, outside the signature: `&layer=ground`, `words`, `piece-N` and `motion` (the motion sheet, JSON). `cardLayerUrl`, `splitCardLayer`, `cardMotion`, `CardMotion` and `CardMotionPiece`.
  - Make a video on every platform with pictures, at their own size: `makeCardVideo` brings each piece on its own way (`enter`: pop, spray, fall, fade; `bob`; `stays`), the words on as each card crosses in (`words`: rise, slide, fade), the ground pushing in, and loops with no seam. Falls back to the slideshow for a card route without parts.
  - `<ImageViewer>`, `useImageViewer()` and `viewOnPlainClick()`: a picture opens in a pop-up, one at a time or side by side, in the queue and in See every card format.
  - `sampleCardSets(brand, { looks })` adds a set per look, and See every card format makes a video of each of its sizes.
  - create-app pins social 0.5.0.

## 0.42.0

### Minor Changes

- 2e673ec: People: invite someone to a staff role by email, and edit a person's name.
  
  - tenancy 0.9: `inviteStaff` (an address with one account gets the role at once; any other waits in the new `staff_invitations` table for 14 days, emailed at most once per 10 minutes), taken up on the verified address at `provisionUser` and at the /admin gate's new `ensureStaffAccess`, with the inviter's authority; `listStaffInvitations`, `revokeStaffInvitation`; `setPersonName`, written to the app's identity provider first. New operator routes and handler options (`deliverStaffInvitation`, `staffSignUpUrl`); `AdminPerson.canRename`. One new table: generate a migration.
  - tenancy-widget: `<StaffPeople>` gets the Invite form, the invitations waiting with Withdraw, and Edit name.
  - create-app: every project wires it: `src/server/staff-invitation-mail.ts`, Clerk as the name's identity provider, the operator handlers' mailer and sign-up link, and `ensureStaffAccess` in the /admin layout.

## 0.41.6

### Patch Changes

- a2f40a9: Social cards take the brand's whole logo.
  
  - `brand.logo` (`{ src, width, height }`, any width: a wordmark or a lockup, as the brand's site and emails show it) is the cards' header: top left of every slide in place of the mark and the name, and on the brand's own quote card in place of the avatar and the name, with the handle under it. It keeps its shape at 88px tall and narrows to its room. The mark stays in the footers; a company's card and a quote card a named author posted never show it.
  - New exports: `cardLogo(spec, assets)`, `logoSize` and `LOGO`.
  - create-app pins social 0.4.0.

## 0.41.5

### Patch Changes

- 901aad6: Social posts 0.3.0: TikTok pictures or a video, one-command setup, any AI.
  
  - Send to TikTok (phone share sheet, the caption on the clipboard) and Download images on every card with pictures.
  - Make a video: a TikTok draft's slides as an MP4 made in the browser (H.264, 1080 x 1920, 30 fps, push-in, crossfades, a seamless loop), to send or download; the same clip is a Reel or a Short. `@adminigloo/social/video` for your own screens.
  - `npx adminigloo-social init`: finds the app's directory, Drizzle db, schema and AI library, writes the glue, routes and page, adds the table and a card key, never overwrites, and stays closed until the staff check is wired.
  - `@adminigloo/social/ai-sdk` (the Vercel AI SDK, any provider) and `openAIFetchClient` (OpenAI with no SDK) beside Claude, all metered the same way.
  - From an earlier app: hashtags per platform, Bluesky link cards, hook-first opening lines, strict approval, posts that go stale and expire, tagged links and the AI-smell check.
  - create-app `--social`: tagged links, the AI-smell check and stale posts on by default; pins social 0.3.0.

## 0.41.4

### Patch Changes

- a81413e: Social posts 0.2.3: any AI provider. New `@adminigloo/social/openai` (`createOpenAIComplete`): the metered call for OpenAI, or any service that speaks its Chat Completions API (Azure OpenAI, OpenRouter, Groq, Together, a local server), with the same rules as Claude's: the worst case held before the call and settled at what the provider reported, Structured Outputs (strict), no retries, a refusal or a cut-off answer turned into the app's own words. The app names the model and its price; there's no SDK import (hand it `new OpenAI()` or any client with `chat.completions.create`). The meter's types and `worstCaseMicros` now live in a shared module, still exported from `./anthropic` as before. Projects made with `--social` get 0.2.3.

## 0.41.3

### Patch Changes

- 4ffcfed: Social posts 0.2.2, from running 0.2.1 with the real model (Claude Haiku 4.5) and in dark mode. A typed post no longer says its first fact twice where a platform opens with the hook (LinkedIn, Facebook, Instagram, TikTok): it opens with the person's own first sentence and goes on with the rest (`PostSource.openingLine`), and Reddit's title is that sentence whole. Dark mode: native scrollbars and controls follow it (`color-scheme`), a plain link is the accent rather than the browser's blue, and the posts page paints its own ground so its titles read on any host. The AI-smell check refuses "has a way of". Projects made with `--social` get 0.2.2.

## 0.41.2

### Patch Changes

- 01b9f93: Social posts 0.2.1, from running 0.2.0 in a browser: a long tagged link no longer pushes the posts page sideways on a phone; the compose form's hashtag field says which platforms take them; a Bluesky draft's link card has a Copy link button; and a company's card is drawn in the company's name only, never one of the app's own characters. Projects made with `--social` get 0.2.1.

## 0.41.1

### Patch Changes

- 927fa93: Social posts 0.2, from an earlier app's month of posting by hand: one card per post with a tab per platform and Approve all; posts that go stale (a `life` on the handler, an Expired section, the day kept as first built); hashtags on X (2), LinkedIn (5), Bluesky (3), Threads (1) and Facebook (2), given up one at a time before any fact; Bluesky's link as a link card; tagged links; the AI-smell check; six-candidate asides, fixed asides and banter; an opt-in strict approval. Projects made with `--social` get 0.2 (pin `social` in create-app's versions.ts to the released version). Breaking for 0.1 code: see the README's "New in 0.2". No migration.

## 0.41.0

### Minor Changes

- 42e3996: Social posts (`--social`, `add social`), through `@adminigloo/social` 0.1: posts written by the app and posted by a person. With companies, each company's own at /app/posts over /api/app/{id}/posts (social.view, social.manage), its cards drawn in its own name and brand colour and pointing at its own page; this site's own (and one business's) at /admin/posts over /api/admin/posts on staff keys (staff.social.view, staff.social.manage). The page: today's drafts with Approve all, earlier drafts, what's ready to post with the posting session's list as JSON (GET …/posts/v1/admin/approved), a launch or announcement from the person's own facts, the history, and "See every card format". One draft per platform in its own format (X, LinkedIn, Instagram, Facebook, TikTok, Threads, Bluesky, Telegram, Discord, Reddit — `SOCIAL_PLATFORMS` in src/server/social.ts). Code writes every fact; with `--ai` Claude Haiku 4.5 writes only the line on the images and a short sign-off, checked against the generic honesty list and held against the month on the AI ledger (`SOCIAL_AI_POSTS_A_MONTH`, operation `social_post`). Every image comes from the public, signed /api/social/card (`SOCIAL_CARD_SECRET`, else a key made from `CLERK_SECRET_KEY`). The migration (`social_posts`), the nav entries, the permissions, the isolation proof over `SOCIAL_ADMIN_ROUTES`, and the company deletion's `forgetTenant`. Nothing posts by itself and no platform's API is called. A single business needs an admin panel for it.

### Patch Changes

- 0ba7e63: The storefront (`/products`) no longer answers 500 when the database is set
  but doesn't answer (an outage, a wrong password). It says "The products can't
  be shown right now" and reports the error; a project with no database still
  gets "The shop isn't open yet". CI's route sweep found it: its placeholder
  DATABASE_URL is configured and refused, and this was the one public page
  that read the database.

## 0.40.0

### Minor Changes

- ad0405a: Each person's own emails, and SEO by default (create-app 0.40, from the review of the founder's consumer app). **Each person's own emails** (`--audience consumers --email`, @adminigloo/digest 0.1): every person chooses their own emails at **/account/email** (a new Email tab; the whole account area in a project that sells nothing) — each digest and alert kind in the project's own **src/digests.ts**, every one OFF until they tick it — and the local hour their digests come in their own zone (7 AM; the zone from their browser at sign-up, else `SITE_TIME_ZONE`). The sign-up page offers each digest beside Clerk's form, UNTICKED (`<SignUpEmailSlot />`, nothing in any other project), and **/welcome** keeps what was ticked and the browser's zone, once. A digest is SECTIONS the project registers — each a server function `(person, day) => { title, text, html } | null`, html from the escaping `html` tag; with plans, a real sample section ships (what needs the person on their own account, in the plan banner's words, null on every other day), and a digest with no section is offered nowhere. **/api/cron/digest** sends one email per person per local day at or after their hour — claimed in a ledger before anything is built, so a replay sends nobody anything; ends by 50 seconds and reports who is still waiting; "skipped", never "failed" or reported, with no email provider; daily at 15:00 UTC in vercel.json (hourly on Pro, DEPLOYMENT.md). Every email carries RFC 8058's one-click `List-Unsubscribe` / `List-Unsubscribe-Post` and a signed link to **/unsubscribe** (no sign-in, asks first, undo; stops only that email; another person's link is refused); `digests.sendAlert(…)` emails only the people who chose an alert kind, once per key; staff with the new "Preview people's emails" key (admin, cs_lead) see anybody's digest for any day at **/api/email/v1/preview**, never sent. src/server/mail.ts sends `headers` and an `idempotencyKey` (email 0.5) and answers `{ status, error, retryable }` on a failure. Proved in every such project by src/server/__tests__/digest.test.ts (two people in two zones, the replay, no provider, unsubscribe by the header and by the link, a forged link, the preview staff-only). `EMAIL_LINK_SECRET` (optional; else a key made from CLERK_SECRET_KEY). **SEO by default**, in every project: a tab icon, home-screen icons and **/manifest.webmanifest** drawn from the name and src/brand.ts, the site's share card at a FIXED address (**/og.png**; Next 16 hashes a root opengraph-image), ONE public-page list (**src/site-pages.ts**) for the sitemap, **/llms.txt** and the new **/llms-full.txt**, with **`dynamicPages()`** (src/dynamic-pages.ts) adding database-backed pages to all three, which are cached for an hour instead of frozen at build; **proxy.ts** is generated and sends **X-Robots-Tag** on every private route (sign-in, sign-up, /account, /admin, /api, /setup, /welcome, /unsubscribe) from **src/seo-paths.ts**, the list robots.txt reads, and with --analytics logs every AI crawler's read of any page after the answer from a module loaded only then (a person's request costs one user-agent test; app/llms.txt no longer logs its own); every generated public page exports `metadataFor({ path, title, description })` (src/seo.ts; @adminigloo/seo's `pageMetadata` with --seo). With --seo (seo 0.3): the path list moved to src/seo-paths.ts (src/seo.ts re-exports `paths`), robots.txt is ONE group, llms files are the package's from the site record with the plans, and `dataset()` / `pageMetadata({ ownImage })` are there for pages that publish data or have their own card. Needs @adminigloo/digest 0.1, @adminigloo/email 0.5 and @adminigloo/seo 0.3.

## 0.39.0

### Minor Changes

- 5125945: Consumer fit (create-app 0.39). **`create-app upgrade --audience consumers`** and **`upgrade --set <answer>=<value>`** (tenantNoun, audience, businessModel/model, adminShell/admin, or a feature on or off, repeatable) switch a project's answers while upgrading — re-planned with the new answers by the same three-way as a version upgrade: new files written, untouched files rewritten, untouched retired files deleted, `<file>.new` beside every changed one; on an untouched project the result is byte for byte a fresh generation with the new answers (but src/plans.ts, which a switch never rewrites — the new sample goes beside it as src/plans.ts.new, since its tiers are the ones people pay for), and a project already at this version gets only the switch. **Nothing is lost without being asked:** an upgrade or a switch that would DROP tables (a feature or a model switched off, a package this version no longer uses — read off the two src/db/schema.ts files), change what an account is (companies or one person each) or stop a plan check is refused before it writes anything, with every loss listed, until `--allow-data-loss` is given — and then the dropped tables are printed by name, `pnpm db:migrate` is never a routine step (read the migration first), a kept page is said to still be served, and a companies project asked for `--audience consumers` is told why not without being pointed at a tenantNoun switch. Every "did you change this file?" comparison (upgrade and add) ignores line endings, so a CRLF file an older create-app wrote and `git checkout` turned into LF is still untouched. **Plans are not a shop:** `--model subscription` installs stripe and billing only — no /products, /checkout, /account/orders, admin Products, licence keys, seed-shop, catalog or commerce packages, or their tables (the stripe overlay is the plans' half; the shop is the new `shop`, `account-shop` and `shop-admin` overlays, for one-time and both). **Consumers are one person:** no /settings/team, /members, /invite pages or invitation email; the seat limit of one; no role, the owner included, holds the invite, remove, change-role or hand-over keys (`HELD_BY_NOBODY`, sealed — and `pnpm db:seed` takes them back from a role that held them, with permissions 0.4); each person is a member of their own account only (src/server/membership.ts), so a membership left from the --audience business days is refused everywhere — `requireEntitlement` included — and `pnpm db:seed` suspends it, naming it (src/permissions/shared-accounts.ts); access, billing and the account pages read the person's OWN account (src/server/tenant.ts); a sender for the site's own emails (src/server/mail.ts) with --email. **Crawlable pages:** the group-wide app/(site)/loading.tsx is gone (it turned redirects and not-founds into 200s and hid every page behind "Loading"); the account pages keep a loading boundary below their heading; a generated test (`pnpm build && pnpm test:pages`) checks every sitemap page answers a real 200 with its h1 in the first HTML, a missing page 404 and a signed-in page a real 307. **Founder lockout:** the no-access page names `pnpm admin:grant <your email>` (the GitHub workflow only for a project that deploys from GitHub), its wording chosen by `isLocalRun`. The first administrator is BOOTSTRAP_ADMIN_EMAIL whenever it is set, on any machine; with it unset, the first sign-in only on the dev server — never on a production build, whose localhost app URL a self-hosted server shares (src/server/__tests__/first-administrator.test.ts). **One plan presentation** (`PlanCard`, from billing's `planColumns`) on /pricing, the landing page's plans and /account/billing: `free:` and `onSale` in src/plans.ts (checkout refuses anything not on sale, the plans aren't published to Stripe, and a refusal names only plans on sale), /account and /account/billing reading what you're on — the tier marked yours, Free, the features listed — from the plan check's own standing (never the row's status: ended free months and unfinished checkouts are not a plan), no "No …" lines, "Everything in Free, plus:", a Free column, whole-dollar prices, yearly first, "Most popular" only where the record sets it, "your account" wording for people, the operator checklist for staff only, and the pricing page's buttons go to the plan chooser (`?plan=`) through sign-up. **A consumer dashboard** at /admin: subscribers by plan and line, monthly vs yearly, MRR and ARR at what each subscription is actually charged, new (first paid — never a trial) and cancelled (never a conversion) this month, failed payments, free to paid, free months only until they end (src/server/subscriber-numbers.ts, tested there and on the mirror's own rows), and the shop's tiles only with a shop. **Conversions** with --analytics: a NEW account's sign-up (via /welcome) and its first payment (back from Stripe's checkout, /account/billing/return, judged on Stripe's own Checkout Session — paid, more than nothing, so never a free trial) mark the visit converted, once per person (analytics' `once`). Needs @adminigloo/billing 0.6, @adminigloo/env 0.4, @adminigloo/permissions 0.4, @adminigloo/stripe 0.7 and @adminigloo/analytics 0.5.

## 0.38.0

### Minor Changes

- 70f7cf7: Billing 0.5: product lines and personal plans. **`--audience consumers`** (with `--tenant-noun none`; asked when there are no companies, `business` by default, so every existing project is unchanged): the people who sign up are the customers. With `--model subscription` or `both`, each person's own workspace pays for its plans — src/server/plan-gate.ts's personal variant (a free account stays open; an optional Stripe-side trial with BILLING_TRIAL_DAYS), a banner about the person's own plans, two sample product lines in src/plans.ts with no team members, the proof src/server/__tests__/personal-plans.test.ts — and in every consumers project nobody can share an account (a seat limit of one; the team page says the account is just yours, and no nav links to it). The founder sees who pays for which line and tier, and gives free months, at **/admin/billing/subscribers**. Wherever plans are sold, **src/server/access.ts** answers one question for any paid feature — `requireEntitlement(feature)` (tRPC), `withEntitlement(feature, handler)` (route handlers), `pageEntitlement` and `<Entitled feature>` (pages) — with the sentence to show when the plan doesn't include it. **Product lines** (`definePlans({ lines })`) stack on ONE Stripe subscription: `/account/billing` shows a card per line, `billing.previewAddLine` / `billing.addLine` add a line to the plan already paid (server-priced, prorated, idempotent, refused when it's already on it at Stripe — read item by item the way the mirror reads them — and a line added back after a drop is a real new add, mirrored from a fresh read), a tier change swaps the line's own item, cancelling one of several lines removes its item with the unused time kept as credit on the account, free months are refused only on a line already paid by card, and every Stripe-sourced write mirrors the whole subscription one line per item (src/server/subscription.ts's `mirrorStripeSubscription`: an item resolves by its price, its Price's own stamp, its metadata, or our own row for it), ending a line whose item is gone — never one whose item Stripe still bills. A shop's recurring product now ends what it granted when its subscription ends; in a person's own workspace plan and shop checkouts share one Stripe customer (a shop subscription never counts as a plan), and in a company a member's own purchases stay on their own customer. The money paths are proved in every project that takes money (src/server/__tests__/product-lines.test.ts, product-grants.test.ts).

## 0.37.1

### Patch Changes

- A generated project's unit tests no longer read keys from .env.local: the unit project's new src/test/setup-unit.ts copies only plain settings (NEXT_PUBLIC_APP_URL and the like) and never a key, token, secret or database address, so `pnpm test` behaves on a laptop as in CI. The integration project still loads all of it. Before, a developer's Stripe test keys reached the isolation proof and its Connect route called Stripe for real.

## 0.37.0

### Minor Changes

- ed86e90: History and housekeeping. **Delete a company** at /admin/companies/{id} (staff with "Delete companies for good", admin by default): src/server/forget-company.ts calls every installed package's `forgetTenant` on tenancy's deletion transaction, children first, deletes the company's files once it commits, and names a plan the company is still paying for; tenancy keeps one audit row. The proof (src/server/__tests__/forget-company.test.ts) plants a row for two companies in every table with a company column — read from the database, so a new table can't be missed — deletes one through the real service and checks that nothing of it is left (outside `COMPANY_ROWS_KEPT`, each with its reason) and nothing of the other is gone. The per-company coverage test requires every per-company package to say how its rows are forgotten. A Stripe event for a deleted company (a forced delete leaves the subscription live at Stripe) writes nothing back: src/server/subscription.ts acknowledges it (`tenantGone`) and the webhook logs a warning to cancel it there; the proof replays one. **Past records with their real dates** reach the generated projects through the packages' staff routes (estimator `occurredAt`, invoicing `issuedAt`/`paidAt`, scheduling `bookedAt`/`occurredAt`), behind their own "Enter past records" keys (a single business maps them to staff.estimates.settings, staff.invoices.manage and staff.schedule.settings) and `analytics.importVisits`. **The store's sales by hand** (`POST …/store/v1/admin/sales`) are told to the store's `onOrder`, so they reach the customer's timeline and the receipt goes the same way.

### Patch Changes

- 2de60cb: Polish round 3, from walking a real back office. Connect Stripe on a site not signed up for Stripe Connect showed only "Something went wrong" and logged nothing: every failed Stripe call on the payments screen, Pay now and Check out is now a log line (Stripe's words, its request id) and a row on /admin/errors, the owner reads "Card payments aren't switched on for this site yet. We've told whoever runs it." (or a try-again sentence when Stripe isn't answering), the site's staff also read Stripe's own message with the link to fix it, and a customer whose payment page can't open is told nothing was charged. The payments screen's other messages say what happened. Every work page's primary action sits in its header beside the title — New invoice, New estimate, New visit, Add customer / Import / Export, New epic, See your store, Open the booking page — and the store page offers changes only to someone with store.manage. The dashboard's "See all" opens the page on the same list: Overdue invoices on `/app/invoices?status=overdue`, Newest leads on `/app/estimates?filter=leads`, today's visits on today's day (`/app/schedule?date=…&view=day`); the invoices page takes any `?status=`, the schedule `?view=day|week`.
  
  The header links match: "See your store" and "Open the booking page" are both secondary buttons with ↗, "(opens in a new tab)" for screen readers and rel="noopener noreferrer"; the estimates header's Price book and Estimate settings are secondary buttons beside New estimate.

## 0.36.1

### Patch Changes

- 72afe9f: The dashboard shows the business, even before setup is finished.
  
  - **The numbers always show.** Today, New leads, Money owed and Paid this week render whether or not setup is done. An unfinished setup list is one compact card above them ("2 things left to set up", how far along, and a chevron) that opens into the list, and it's gone once everything is done or skipped, or the list is hidden. A brand-new company (nothing to count yet) gets the card open and its zeros come with one plain sentence on what fills them in.
  - **Up to three short lists under the numbers**, for what's installed and what the person's role may open: Today's visits (time, customer, address, crew; opens the visit on the schedule), Newest leads (name, what they asked for, price range, how long ago; opens the estimate) and Overdue invoices (number, customer, amount owed, days overdue; opens the invoice). At most five lines each, "See all →", one quiet line when empty. Two columns at lg, one on a phone, in the stat cards' card.
  - Read by `dashboardOverview` in the generated src/server/dashboard.ts through the packages' own reads (the calendar, the estimates queue's search, the ledger's overdue rule), company-scoped and permission-filtered, in the company's locale, currency and time zone ("today" is the company's day). `dashboardNumbers` still answers the numbers alone. Drawn by src/components/Dashboard.tsx.
  - New leads now counts exactly what the Estimates page's Leads shows, and Money owed's "N overdue" follows the overdue list's rule (past due with money still owed), so a number and its list always agree.
  - The project's isolation proof gains a dashboard pass: two companies each with a visit today, a lead and an overdue invoice; neither's dashboard shows the other's rows, each shows its own, and each list appears only with its page's permission.

## 0.36.0

### Minor Changes

- 3c427cc: The showroom: every generated project looks finished to the business owners who judge it.
  
  - **One setup card per page.** A page's setup and missing-service notices collapse into one calm, dismissible "N things to finish" card (`<SetupNotices>` in src/components/ui, and the same card inside every package widget). The operator's jobs (email provider, photo storage, photo reading, Stripe keys) read as one plain sentence for owners; staff of the site also see the technical detail. No environment variable, file path or /setup link is shown to anyone else (src/server/operator.ts, `<OperatorOnly>`).
  - **Plans in owner language.** Each plan's description is its one-line promise; the plans pages lead with "Everything included" and the 3–4 numbers in `HEADLINE_FEATURES` (src/plans.ts), with the rest under "What's included". "1 websites" reads "1 website". "This plan is not sold monthly in USD" is "Talk to us". The sample prices list USD first.
  - **One page shape.** `WorkPage` / `WORK_MAIN`: max-w-6xl in the work area, the same header (title, one line, primary action on the right) on every company page; package widgets draw no second title (`title={false}`). One card radius and shadow, handed to the widgets too. Buttons are 44px.
  - **Empty states that sell the screen**: estimates, schedule, invoices, customers, calls, store, payments, messages and files say what they do once in use, with one primary action.
  - **A company's public page is a mini website** (/t/[slug]): name and logo, tagline, service area, phone, email and hours (new company settings: "Your public page" and "Dates and money"), a big "Get an instant estimate", services from the price book with "from $X" priced by the estimator's own pricing, booking and Shop, feedback as a footer link. The LocalBusiness JSON-LD carries the tagline, area served and opening hours.
  - **The landing page is for business owners**: three outcomes, how it works in three steps, a plans teaser, product screenshot slots (public/screenshots/*.png, shown only when present), and "Go to your dashboard" when signed in. Every word is in src/marketing-copy.ts, the one file a project edits to speak its trade.
  - **The dashboard** shows the compact setup checklist until setup is done, then Today, New leads, Money owed and Paid this week from the company's own rows (src/server/dashboard.ts) — no grid of links repeating the sidebar.
  - **Dates and money use the company's locale**, en-US by default (CompanyGate hands `locale` to every widget).
  - With no email provider set up, a company's emails no longer use up its sending allowance, so nothing is held, logged as failed or raised as an alert.
  - The payments screen uses the theme's tokens (it used stock Tailwind colours the theme deletes).

## 0.35.2

### Patch Changes

- The site's name in words ("Igloo Backoffice", `__DISPLAY_NAME__`) on the landing page, the privacy and terms pages, the error page, the email setup page and the assistant's prompt, instead of the slug.
- 49e6931: A company's work area gets a left sidebar instead of one header row of every link (a companies project with every feature put 18+ links in one row, scrolled sideways and put the switcher on top of Dashboard). The links sit under plain-word headings (Work, Customers, Money, Website, Company), only for what was installed and what the person's role opens, with the company switcher at the top; below `lg` the sidebar is a drawer behind a Menu button (Escape closes it, focus returns, 44px rows). The top bar keeps the bell, Your account and the account button. Epics is no longer a nav entry (the Feedback board's toolbar links to it), the site's own Home / Products / Pricing stay on the public site, and a companies project that sells plans gets "Plan and billing" (/account/billing). The site's name is shown in words (`SITE_NAME`, the project name title-cased) in the header, footer and admin sidebar instead of the slug in tiny mono capitals; inside a company the company's own name and logo. `src/nav.ts`'s `SiteLink` gains `group` and `bar`. A single business keeps its one-row header.
  
  The free-trial banner now shows: it looked a company up by the Clerk sign-in id instead of the app's own user id, found nobody and stayed blank (found walking Igloo Back Office).

## 0.35.1

### Patch Changes

- dba20d8: A project with every feature compiles: the isolation proof's helper declared `const rule` twice (the assistant's house rule and the website visits rule). New test: every emitted TypeScript file of the all-features projects (companies and one business) parses and declares no name twice in one scope, on every `pnpm test`.

## 0.35.0

### Minor Changes

- 452e94a: The customer list (`--customers`, on by default with any field feature; `--no-customers` turns it off): each company's customers at /app/customers (one business's at /admin/customers) through `@adminigloo/customers`, with every quote, visit, invoice, call, order and message on one timeline. Generated glue (`src/server/customer-activity.ts`) on each feature's own seam — the estimator's and scheduling's LISTENERS, invoicing's `onEvent` (and the card webhook's), booking's `onEvent`, the store's `onOrder`, comms' `onSent` — finds or creates the customer inside the company and links the record. "Customer: Mrs Lee →" on a company's estimate and invoice pages and one business's invoice page. `pnpm customers:backfill` links what each company already has. The isolation proof drives `CUSTOMERS_ADMIN_ROUTES`; customers.view and customers.manage on both ladders.
- The glue tells the customer list whether staff or the public made each record, so a stranger's form never changes a customer. Upgrade order: `create-app upgrade`, then `add customers`, then run `sql/customers-0.1.0.sql` (five tables), then `pnpm customers:backfill`.

## 0.34.0

### Minor Changes

- f73f6cf: Getting paid, part 2: `--store` (and `create-app add store`). With companies, each company's products and orders at /app/store, its store at /t/{web address}/store with the cart and the thank-you page, paid into its own connected Stripe account (direct charges, PLATFORM_FEE_BPS) and recorded by the Connect webhook for the company that owns the account; store payments that need the owner on /app/payments beside invoices'. One business: /admin/store and /store on its own Stripe keys, through its payments webhook (/api/webhooks/stripe-invoices). Order emails "{company} via {site}" reply to the owner. Plans sell "products in your store" (Starter 20, Pro 200). The isolation proof drives the store's routes; `store.view` and `store.manage` are company keys (staff keys for one business). No new Stripe webhook events. The site's own checkout now refuses any product that isn't the site's own.
  
  The store's settings ("How customers get it": I ship it — a flat shipping price and the countries — or pickup/digital only; prices include any sales tax) are on /app/store and /admin/store; shipped orders show the address. Product photos are the company's own files, counted in its storage allowance, 30 uploads an hour. A trial company sends at most 20 store receipts a day. The admin dashboard counts only this site's own orders and products. Every public throttle (store, booking, invoicing, estimator, scheduling) now gives a caller with no forwarded address one shared "unknown" budget instead of none.

## 0.33.0

### Minor Changes

- 17ca6ea: Getting paid, part 1: customers pay invoices and deposits online. With --invoicing in a companies project, each company connects its own Stripe account at /app/payments (status, this site's fee, a link to its Stripe dashboard, disconnect; `payments.view` for owners and admins, `payments.manage` for owners), its /t invoice pages show Pay now, and /api/webhooks/stripe-connect (STRIPE_CONNECT_WEBHOOK_SECRET) records the money for the company that owns the account. PLATFORM_FEE_BPS sets this site's cut (default 0). One business (`--tenant-noun none`) uses its own Stripe keys and /api/webhooks/stripe-invoices (STRIPE_INVOICE_WEBHOOK_SECRET), no Connect. With the estimator too, an accepted quote offers "Pay the deposit": the quote becomes its invoice through the existing accepted-quote flow and the customer pays the company's usual deposit.
  
  The isolation proof drives the payments routes (STRIPE_CONNECT_ADMIN_ROUTES) and invoicing's new pay and deposit routes, with each company's Stripe account and checkouts planted. Upgrade notes say which SQL to run and what to set in Stripe. Pins stripe ^0.4.0, invoicing ^0.5.0, invoicing-widget ^0.2.0, estimator-widget ^0.5.0.
  
  Review fixes: card-payment problems go to the company's owners through alerts (`alertOnCardPayment`, with notifications) as well as /admin/errors; the accepted quote's button follows the stage ("Pay the deposit", "Pay the balance", "Pay now"), never publishes staff's draft ("Your invoice is on its way."), is pressed once, and accepts only this site's own form; disconnecting closes open pages; the platform webhook ignores connected-account events; the Connect webhook rate-limits per account and applies `account.updated` in order; README and DEPLOYMENT get "Taking card payments" (Connect, platform profile and branding, the endpoint listening to connected accounts and every event, the variables) for both modes.
  
  Owners are told with or without --notifications: /app/payments always shows "Needs your attention" (each card problem in plain words, its Stripe link, Mark as handled), the header shows a count on "Card payments" while any is open (src/server/nav-badges.ts, in every project), and a single business gets the same list on /admin/invoices. With notifications the bell and email come too. The isolation proof drives both new routes with each company's planted problem.

## 0.32.0

### Minor Changes

- 00e66a7: Book a call (create-app 0.32.0, Tenancy 2b-4c): `--booking` and `create-app add booking`.
  
  - **Companies mode**: each company's calls are at `/app/calls` (the package's `<BookingAdmin>` over `/api/app/{id}/calls`, through `companyAuthorizer`). Its booking page is at `/t/{web address}/book`, with the manage page at `/t/{web address}/book/manage/[token]`, over `/api/t/{web address}/calls`, through `resolvePublicTenant` and `admitPublic`. A suspended company, or one whose plan ended, takes no new bookings. Links it already sent stay open while its plan is closed. "Book a call" is on the company's public home and "Calls" is in its nav. Only the company's members can take calls (their user id is linked).
  - **Single business**: `/admin/calls` on the package's staff keys, and `/book` with `/book/manage/[token]`.
  - **Permissions**: `bookingCompanyPermissions` (tenant) for companies and `bookingPermissions` (staff) for a single business. Plans sell "people taking calls" (`booking_hosts`: 1 / 5 / unlimited) through `bookingHostLimit`.
  - **Emails** (with `--email`) go out as the company, with its name and its reply-to: the confirmation, a move, a cancel, the host's notice, and a reminder the day before. The reminder comes from the daily `/api/cron/booking` (CRON_SECRET), which also clears abandoned holds and ends by 50 seconds.
  - The isolation proof drives `BOOKING_ADMIN_ROUTES` and `BOOKING_PUBLIC_ROUTES` as another company, with a host, hours, a day off, a holiday, a call type, a call, a hold and a feed planted for each.
  - Robots and search: `/book/manage/` and `/t/*/book/manage` stay out. A single business's `/book` is in the sitemap.
  - `--booking --tenant-noun none --admin none` is refused (nobody could see a call).
  - Versions: booking 0.2.0, booking-widget 0.2.0. Upgrade notes for 0.32.
  - **Review fixes:**
    - **Emails:** a company's booking emails go through `platformBookingEmails` ("{company} via {site}", replies to the owner's sign-in address only), and a company on a trial sends at most 20 booking emails a day.
    - **Hosts:** a host whose person left the company is off, and "Add a person" picks from `tenancy.listMemberPeople`.
    - **Rate limits:** callers on IPv6 are rate-limited by /64.
    - **Reminders:** reminders that fail are retried, and no reminder starts unless it and a margin fit before 50 s.

## 0.31.0

### Minor Changes

- a4d0708: Website reports per company (create-app 0.31.0, Tenancy 2b-4b): the search check (`--seo-reports`) and AI mentions (`--aeo`).
  
  - **Companies mode**: `/app/website` gains "Search check" (`seo_reports.view`; Check now on `seo_reports.run`) and "AI mentions" (`aeo.view`; questions and Check now on `aeo.manage`), over `/api/app/{id}/search-check` and `/api/app/{id}/ai-mentions` through the company seams. The Website page is generated with the sections the project has (it exists with any of `--analytics`, `--seo-reports`, `--aeo`). A check reads only the company's own pages here and its websites from the analytics register.
  - **This site's own** at `/admin/seo` and `/admin/aeo` on new staff keys (`staff.seo_reports.view/.run`, `staff.aeo.view/.manage`), over `/api/admin/search-check` and `/api/admin/ai-mentions`, in both modes. The tRPC `seo` and `aeo` routers and `src/server/aeo-asker.ts` are gone.
  - **With `--ai`**: checks ask Claude Haiku 4.5 with web search, every answer held and settled on the AI ledger as `aeo_check` (web searches priced in), inside the company's month, its share of the day and `AI_SITE_DAILY_CENTS`; rate limited. Without `--ai` questions are kept and Check now says checking isn't switched on.
  - **Plans**: "search checks a month" (`site_checks`, 4 / 20 / unlimited) and, with `--ai`, "AI mention checks a month" (`ai_mention_checks`, 50 / 250 / unlimited), through `planLimit` (`siteCheckLimit`, `aiMentionCheckLimit`); `companyPlanOpen` keeps a closed plan from starting paid work, from routes and crons alike.
  - **Crons** (vercel.json, CRON_SECRET): `/api/cron/search-check` and `/api/cron/ai-mentions`, daily, each address and question re-checked once a week inside a time budget.
  - The isolation proof drives `SEO_REPORTS_ADMIN_ROUTES` (on a stand-in network) and `AEO_ADMIN_ROUTES` (on a scripted engine with `--ai`) as another company, with a check, a profile, a question and an answer planted for each.
  - Single-business mode: the site's own only, on staff keys.
  - Versions: seo-reports 0.2.0, aeo 0.2.0, ai 0.3.0. Upgrade notes for 0.31: the two upgrade SQL files, moving 0.1's fixed-business questions to the site's own.
  - Review fixes: both crons are timed from their start and end by 50 seconds (an item starts only when a whole one fits); AI mentions holds dead reservations released; the weekly search check is free ("Check now presses a month (a weekly search check is included)"); plans sell "questions tracked by AI mentions" (5 / 15 / 25) beside "AI mention checks a month" (40 / 100 / unlimited); AI mentions has its own day, AI_MENTIONS_DAILY_CENTS ($1.50, at most half of AI_SITE_DAILY_CENTS); a website is checked only once its visits line has counted a visit; /admin/aeo shows the measured average cost per check.

## 0.30.0

### Minor Changes

- 3a02598: Website visits and search basics per company (create-app 0.30.0, Tenancy 2b-4a).
  
  - **`--analytics`** (brings `@adminigloo/audience`) and **`--seo`**, and `create-app add analytics` / `add seo`.
  - **Companies mode**: `/app/website` (`analytics.view`, in the company nav) — the company's visits to its pages here and its own website, sources with search engines and AI assistants by name, pages, AI crawlers, its websites with the one line to paste, who is left out (`audience.manage`) and "these are my visits"; routes `/api/app/{id}/website` and `/api/app/{id}/audience`; the beacon and the crawler log on every `/t/{web address}` page (`<PublicCompanyGate>`), counted for that company (`/api/t/{web address}/website`); every company's own website through `/api/w`. Its own team is left out of its numbers. A closed plan keeps the numbers readable and stops counting; a project that sells plans gets "websites of your own counted" (1 / 3 / unlimited, `websiteQuota` in src/server/plan-gate.ts).
  - **This site's own numbers** at `/admin/analytics` on `staff.analytics.view`, `staff.analytics.manage` and `staff.audience.manage`, from the beacon every `(site)` page mounts (`src/components/SiteAnalyticsSlot.tsx`, two variants; signed-in screens not counted). A single business is one site.
  - **`--seo`**: `src/seo.ts`, `app/robots.ts` and `app/sitemap.ts` on `@adminigloo/seo` from one path list, robots.txt naming the AI crawlers (the analytics list when installed); each company's public pages get their own title, canonical address and LocalBusiness details from its company settings and join the sitemap; token pages stay out; nothing indexed off production.
  - The isolation proof drives `ANALYTICS_ADMIN_ROUTES`, `ANALYTICS_PUBLIC_ROUTES` and `AUDIENCE_ADMIN_ROUTES` as another company (with a website, a visit and a rule planted for each) and checks that a website's key pasted on another company's site counts nothing.
  - `/api/cron/analytics` daily (salts, retention, each audience's rules re-applied); `AUDIENCE_SECRET` optional (made from `CLERK_SECRET_KEY`).
  - Versions: analytics 0.3.0, audience 0.2.0, seo 0.2.0.
  - **A company's people are its own**: who a company leaves out is looked up among its members and invitations only (`companyPeople` in src/server/website.ts), and the isolation proof checks it from the other company's side.
  - **A company that isn't taking requests** — suspended, or its trial ended or no plan where plans are sold — is shut on its pages (`<PublicCompanyGate>` asks the plan's standing too): no widget, counter or crawler log, noindex, and out of the sitemap; the sitemap lists `/estimate` only once the estimator is set up.
  - A company's pages-here beacon counts only `/t/{its web address}` pages; the Host header is trusted only in development; a website can't be the app's own address or (deployed) localhost.
  - `openGraph.locale` is `en_US`.
  - Upgrade notes for 0.30: move `@adminigloo/audience` to 0.2 together with analytics 0.3 and run `upgrade-0.2-to-0.3.sql` (adminigloo.com included).

## 0.29.0

### Minor Changes

- b525490: An AI assistant for each company (create-app 0.29.0, Tenancy 2b-3).
  
  - **Companies mode** (`--tenant-noun …` with `--assistant`): an "Ask the assistant" button on every page of a company's area (/app/…, `app/(site)/app/layout.tsx` over the generated `src/components/AssistantLauncherSlot.tsx`), over `/api/app/{id}/assistant/…`; and **/app/assistant**, the owner's settings — the business profile, answers to common questions, house rules, words, and this month's AI use against the allowance. The company's keys (`assistant.use`, `assistant.settings.manage`) are in the tenant catalog; /app/assistant is in the company nav.
  - **Starter tools wired to the installed features**, through each package's own read and permission (`src/server/assistant-tools.ts`): "What's on the schedule tomorrow?" (scheduling), "Which invoices are overdue?" (invoicing), the price book (estimator) — reads only, figures worked out in code — and one offered change: remember an answer as an FAQ, saved only on "Yes, do it".
  - **Spend**: with `--ai`, Claude Haiku 4.5 (`ASSISTANT_MODEL` to change it), each company's month (`ASSISTANT_MONTHLY_MESSAGES` 300 / `ASSISTANT_MONTHLY_CENTS` 300 in src/server/assistant.ts) and the site's day (`AI_SITE_DAILY_CENTS` 500 in src/server/ai.ts), checked before every question and failing closed, every question metered in ai_usage. A project that sells plans gets "AI assistant messages a month" on each plan (src/plans.ts, enforced through `assistantMessageLimit` in src/server/plan-gate.ts). Without `--ai` the settings work and the chat says it isn't switched on.
  - **This site's own assistant** stays at /admin/assistant (now on `staff.assistant.manage`), with its chat at /admin/assistant/chat over `/api/admin/assistant` (`staff.assistant.use`, with `--ai`). A single business keeps one assistant: the site's, with the feature tools on their staff keys.
  - **The isolation proof** drives `ASSISTANT_ADMIN_ROUTES` (B with A's conversation, offered-change, rule, word and answer ids gets "not found"; A's rows are unchanged; each role is refused what it doesn't hold) with a scripted model, and checks B's assistant tools never return A's rows.
  - **`--ai`** now calls Claude Haiku 4.5 by default, caps each answer at 2,000 tokens, records usage through `@adminigloo/ai/server`, and /api/ai/chat also checks the company's month (`AI_CHAT_MONTHLY_CENTS`) and the site's day.
  - After an independent review: each question's place is held before the model is called (`reserveAiAllowance`) and settled with its real cost, a stopped answer included; a per-person (10 a minute) and per-company (30 a minute) rate limit on the shared limiter; every company has a cents safety cap — 7¢ × its questions (the worst case a question can cost at Haiku prices, worked out in a comment), $50 for unlimited — and at most a quarter of the site's day (`ASSISTANT_DAILY_SHARE_CENTS`); the site owner is told in /admin/errors when the site's day is spent, and the estimator's photo reading checks the same ceiling; the saved-answer card shows question and answer and can be edited; the schedule and invoice tools aren't "authoritative" (customers' words); overdue invoices past 200 say "at least 200"; the price-book starter names one of the company's own products. A companies project whose only field feature is invoicing passes its isolation proof again (the mixed pass is required only where a route names two rows).
  - Versions: assistant 0.9.0, assistant-widget 0.3.0, ai 0.2.0.

## 0.28.0

### Minor Changes

- d06cde5: Epics on the feedback boards (feedback 0.12), with `--feedback`:
  
  - **Each company's epics** at `/app/feedback/epics` and `/app/feedback/epics/{id}`,
    and **this site's own** at `/admin/feedback/epics` (and `/{id}`) — thin pages
    over `@adminigloo/feedback/epics`, on the board's own keys (`feedback.view`
    to look, `feedback.manage` to change; `staff.feedback.view` /
    `staff.feedback.manage` on this site's own board). Nav entries for both.
  - **On the boards:** each card shows its epic, the toolbar filters by epic
    ("No epic" too), the ticket panel and New ticket pick one, and the toolbar
    links to the epics page.
  - **The isolation proof drives the epic routes** from the package's route
    table: company B with A's epic ids, A's ticket put into B's epic, A's
    person as the owner of B's epic, A's epic on B's ticket — each "not found"
    or refused, with A's epics in the snapshot that must not change.
  - Pins `@adminigloo/feedback` 0.12.0. Upgrading a 0.27 project: `pnpm
    db:generate` and `pnpm db:migrate` (additions only — the epics table, a
    ticket's epic, a column's "waiting" flag).
  
  Not included: sprints, swimlanes by epic, saved views per person.

## 0.27.0

### Minor Changes

- fd0b0fc: The complete feedback board (feedback 0.11), with `--feedback`:
  
  - **Search and filters on every board** — each company's `/app/feedback` and
    this site's own `/admin/feedback`: status, priority, category, who it's
    assigned to (Mine and Unassigned in one click), where it came from and when
    it was sent, kept in the page's address and remembered per browser, with
    "Showing X of Y". **New ticket** for the team, and a **+** on each column.
    The ticket panel edits the title, priority, category and assignee, and shows
    the ticket's activity trail.
  - **The reply box never promises an email that won't go**: a company's board
    is told by the generated `FEEDBACK_EMAILS_REPORTERS` (true with `--comms`),
    this site's own board emails nobody.
  - **The assignee picker lists the right people**: a company's active members
    on its board, this site's staff on its own (`listPeople` in
    `src/server/feedback.ts`), by their display name — never a sign-in address.
    An assignee from anywhere else is refused.
  - **The settings pages are the package's own screens**:
    `/app/feedback/settings` and `/admin/feedback/settings` render
    `@adminigloo/feedback/admin`'s `FeedbackSettingsPanel` (columns — a column
    with tickets asks where they go before it's deleted — categories and website
    keys). `src/components/FeedbackSettings.tsx` is no longer generated.
  - **The isolation proof drives the new routes** from the package's route
    table: New ticket, editing, the activity trail, the people list, and the
    board with another company's search, category and assignee. Company A's
    planted ticket is filed under its category and assigned to its person, so a
    filter that forgot the company would hand it to B; A's trail is in the
    snapshot that must not change.
  - Pins `@adminigloo/feedback` 0.11.0. Upgrading a 0.26 project: `pnpm
    db:generate` and `pnpm db:migrate` (additions only — four ticket columns, the
    trail table and the board-set-up table), and delete `src/components/FeedbackSettings.tsx` once the
    settings pages import `FeedbackSettingsPanel`.
  
  Not included: epics (the feedback board's next release), saved views per
  person, custom fields.

## 0.26.0

### Minor Changes

- 727041d: Tenancy 2b-2a: a feedback board per company.
  
  With `--feedback` in a companies project (`--tenant-noun Company`):
  
  - **Each company's board** at `/app/feedback` (in the company's nav, on
    `feedback.view`), over `/api/app/{company id}/feedback/…` through the same
    company check every feature uses (membership, suspension, plan). Its columns,
    categories, feedback page address and website keys at
    `/app/feedback/settings` (changes on `feedback.settings.manage`, owners and
    admins). The board is `@adminigloo/feedback`'s `FeedbackWorkspace`.
  - **A public feedback page** at `/t/{web address}/feedback`, branded with the
    company (the gate every /t page uses), where its customers send feedback with
    their name and email and follow their ticket under "My reports". It's on the
    company's public home too. A suspended company, or one whose plan ended,
    takes no new feedback and still lets customers read and answer theirs.
  - **Reporter emails** (with `--comms`): the team's reply and a ticket moving
    are emailed to the reporter in the company's name with its reply-to, logged
    in its Messages and editable there. **Alerts** (with `--notifications`): a
    new ticket and a reporter's answer, to everyone who can see the board.
  - **This site's own board** stays at `/admin/feedback` for the site's staff,
    fed by the feedback button the template mounts on every page
    (`pnpm feedback:issue-key` now issues that button's key, with no company).
  - `feedbackPermissions` joins the company roles (owner and admin all; member
    sees and answers; viewer sees; crew none). Each company's first-time setup
    gives its board its columns and categories (and its two reporter emails).
  - The project's isolation proof drives every feedback route — the company's
    board, its public page and the keyed intake — as another company.
  
  In both modes:
  
  - The feedback tRPC router is retired: the board runs on the package's own
    handlers (`src/server/feedback.ts`, generated), on staff keys of its own
    (`staff.feedback.view`, `.manage`, `.settings`) instead of the shell's
    `staff.dashboard.view`. `/admin/feedback` is the board (the old queue page
    and `/admin/feedback/board` lead there), and `/admin/feedback/settings`
    holds the columns, categories and website keys (the old `/statuses` and
    `/categories` pages lead there).
  - A single-business project (`--tenant-noun none`) keeps its one board, the
    site's own, working as before.
  
  Upgrading a project: run feedback's `sql/upgrade-0.9-to-0.10.sql` (or let
  `pnpm db:generate` and `pnpm db:migrate` add the column), then re-run the
  permission seed so staff get the new feedback keys.
  
  After review:
  
  - **Upgrading keeps the site's own board**: DEPLOYMENT.md and `upgrade` say to
    replace the generated migration's feedback statements with feedback's
    upgrade SQL, which moves every old ticket and the site's key onto the site's
    own board.
  - **A company's screenshots are private** with `--storage` (on their ticket, in
    the private store, opened by the company's people who can see its board);
    the site's own board, and a project without storage, use the public store
    under unguessable addresses. DEPLOYMENT.md says where they go. A company's
    feedback page takes no screenshots, and `/api/cron/feedback` deletes the
    ones no report used within a day.
  - The intake is held to feedback's counts on the shared limiter (per visitor,
    across every company, and a feedback page's day).
  - A reply's sender is the person's display name or the business's name, never
    their sign-in address.
  - This site's own feedback button isn't shown on a company's public `/t`
    pages.

## 0.25.0

### Minor Changes

- e3d0371: A SaaS that charges each company a plan. In a companies project that sells subscriptions, `src/server/plan-gate.ts` is asked at every checkpoint (the tRPC company rung and page gates, every feature route, every public page): a new company gets a free trial (BILLING_TRIAL_DAYS, 14 by default; PLANS_ENFORCED_FROM for a project that ran before), and a company whose trial or plan has ended can see everything but do no new work until it picks a plan. Plans now sell the real things: team members (checked on invite), GB of photos and files (checked on upload) and online estimate requests a month (checked on the estimate page and widget). "Change plan" changes the existing subscription with a price preview instead of opening a second checkout (the double charge), a returning company reuses its Stripe customer, and a new "Company plans" admin page lists each company's standing with Give free months. A banner above every page says where the company stands. Projects that don't sell plans get an open stand-in, unchanged in behaviour.

## 0.24.0

### Minor Changes

- 786a643: Alerts and files (Tenancy 2b-1): with `--notifications` and `--storage`, every
  company — and in a single-business project, the one business — hears about its
  work in the app and by email, and keeps photos and files against its visits,
  estimates and invoices, privately.
  
  **What each company gets (companies mode)**
  
  - **A bell in the header** with the company's unread alerts, on a phone too,
    and an alerts page at `/app/alerts`: a customer asking for a visit, moving or
    cancelling one, a request about to lapse, a new estimate request, a quote
    accepted, declined or lapsed, an invoice opened, paid or overdue, a
    customer's email that didn't go, a teammate joining or leaving, and storage
    almost full. Each alert opens the right record, through the switch route,
    so an alert about one company opens in that company.
  - **Alert settings** at `/app/alerts/settings`: each person chooses, kind by
    kind, "In the app" or "In the app and by email"; the owner chooses who hears
    about new work (visit requests, leads, invoices) — "The owner" (their copy
    at the business email in company settings) or named people plus up to five
    extra addresses. The office emails of scheduling and the estimator now go to
    exactly those people, one email per lead, and an office email that fails is
    sent again by the alerts cron. A crew member hears when a customer moves or
    cancels their own visit, with a link to their day or the visit's photos.
  - **Alert emails go out as the company** (through Messages, as the "Team
    alert" message the owner can reword or switch off), and count in the
    company's own TEAM sending allowance (60 an hour, 300 a day), never in the
    allowance its customers' quotes and invoices use.
  - **Photos and files** on each visit (`/app/schedule/visits/{id}/files`, from
    the calendar and the crew's day), each estimate ("Other files") and each
    invoice (your team sees these; they aren't sent to the customer), and a
    Files screen at `/app/files` with the company's usage against its allowance
    (`FILES_ALLOWANCE_MB`, 5 GB by default). Who may see a record's files is
    decided by that record's own permissions. Files are private: a person opens
    them through the site's own routes, and a copied link lasts at most an hour
    and stops working when its maker leaves the company, loses access to that
    file (demoted, or a crew member whose visit moved to another crew), or the
    company is suspended. Customers' estimate photos are kept the same way,
    attached to their estimate; staff's own estimate photos are kept apart, so
    strangers filling the customers' share never stop the business adding its
    own. A full company is told where to write for more room (`SUPPORT_EMAIL`).
  - **The company logo** is kept as the company's one public file, under an
    address nobody can guess; replacing it deletes the old one, a 2a logo
    included.
  - **Proofs in the project's own `pnpm test`**: the isolation test covers the
    alerts and files routes (including the routes where the record decides,
    a correctly signed link for another company, and the public file routes),
    and two new tests walk each company's alerts and files end to end —
    including one person in two companies, and a copied link that stops when its
    maker loses access.
  - **Who hears about new work is in the audit log**: each saved list, and an
    outside address added to one (marked sensitive).
  
  **Single-business mode**: the same alerts and files in the admin shell
  (`/admin/alerts`, `/admin/alerts/settings`, `/admin/files`, a visit's
  `/admin/schedule/visits/{id}/files`), on new staff keys (`staff.alerts.view` /
  `.manage`, `staff.files.view` / `.manage`). Without a shell, the staff get the
  bell and the office emails keep 2a's lists. Its own `pnpm test` proves a
  copied link stops when its maker loses access to the file (moved to a role
  that can't see it, removed from the staff, or a crew member whose visit moved
  to another crew).
  
  **Setting it up**
  
  - Files need two Vercel Blob stores: a PUBLIC one for logos
    (`BLOB_READ_WRITE_TOKEN`) and a PRIVATE one for photos and files
    (`BLOB_PRIVATE_READ_WRITE_TOKEN`, refused when it equals the public one);
    DEPLOYMENT.md gives both steps. While developing with neither token, files
    are kept in `.data/files` (git-ignored). `/setup` says which is missing, and
    checks the private store is private (at most once an hour, so a reload
    doesn't spend the store's uploads).
  - On Vercel Hobby, Blob is 1 GB and 2,000 uploads a month for the whole site;
    the 5 GB default allowance assumes Pro, and DEPLOYMENT.md says what to set
    on Hobby.
  - `FILES_LINK_SECRET` (optional; else derived from the Clerk secret key) signs
    copied links.
  - Two new daily crons: `/api/cron/alerts` (the clock's alerts, email retries,
    clean-up) and `/api/cron/files` (removed files, an older version's public
    files moved to the private store in batches until none are left, a check of
    the private store).
  
  **Upgrading a Tenancy 2a project**: `create-adminigloo-app upgrade`. It fetches
  the create-app that made the project to see which files you changed, raises
  every package, writes the new files, rewrites the ones you never changed,
  removes the retired ones you never changed, and writes `<file>.new` beside each
  file you did change — those are the only hand edits, and it lists them. On an
  unedited project the result is exactly a fresh 0.24 generation. `add` now
  refuses a project an older create-app made (and says to run `upgrade`) — an
  earlier build of the same version too, told apart by the package ranges it
  recorded — and raises any package range left behind in an edited
  `package.json`. On Windows, `upgrade` starts `npm pack` without Node 24's
  DEP0190 warning in your terminal. The README
  and DEPLOYMENT.md (§9) have the steps 2b-1 asks of a person: the second Blob
  store, and the old Files page's uploads.
  
  **Removed**: the `notifications` and `files` tRPC routers, `notifyStaff`
  (`src/server/notify.ts`), `src/server/blob-store.ts` and 0.1's
  `/api/files` upload route — replaced by the packages' own handlers and
  `src/server/alerts.ts`, `src/server/files.ts`.
  
  **Moved**: `/admin/inbox` → `/admin/alerts` (the old address redirects).
  
  **Windows**: the generated `.npmrc` sets `virtual-store-dir-max-length=40`,
  so every package sits 20 characters shallower in `node_modules/.pnpm` — a
  project in a long folder no longer fails `next build` with "Module not found:
  Can't resolve '@adminigloo/…-widget/admin'" (Windows' 260-character path
  limit). DEPLOYMENT.md's troubleshooting and the README say what to do if a
  folder is still too long.
  
  **Companies mode's next steps** name each company's own pages
  (`/app/schedule/settings`, `/app/estimates/settings`, `/app/estimates`,
  `/t/{web address}/book-visit`), never the single business's `/admin` ones.
  
  New pins: notifications 0.2, notifications-widget 0.1, storage 0.2,
  storage-widget 0.1, tenancy 0.6, tenancy-widget 0.2.1, scheduling 0.6,
  scheduling-widget 0.3, estimator 0.5, estimator-widget 0.4, invoicing 0.4,
  invoicing-widget 0.1.1, comms 0.4, comms-widget 0.1.1.

## 0.23.0

### Minor Changes

- 2df95e8: Company features (Tenancy 2a): in a project made with a `--tenant-noun`, the
  estimator, scheduling, invoicing and messages now belong to EACH COMPANY, not
  to the platform. A single-business project (`--tenant-noun none`) keeps them
  on its one business, at today's paths.
  
  **What each company gets (companies mode)**
  
  - **Its own area at `/app`**: the schedule (`/app/schedule`, today's route at
    `/app/schedule/today`, schedule settings), estimates (`/app/estimates`, one
    estimate's page, estimate settings with the website embed key), the price
    book (`/app/price-book`), invoices (`/app/invoices` and one invoice's page)
    and messages (`/app/messages`). Each page shows the company the person has
    switched to and checks their role in it; each talks to routes that name the
    company in their path (`/api/app/{company id}/…`), so a tab still showing one
    company never acts on another.
  - **Its own public pages at `/t/{web address}`**: the instant estimate, the
    booking page, and the quote, manage-your-visit and invoice pages behind its
    emails — headed by the company's name, logo and colour, in its time zone. A
    suspended company's pages say plainly it isn't taking requests online, and
    its routes refuse. The company's home page lists them.
  - **Its own emails**: every customer email carries the company's name (on the
    site's one verified sending address) and its reply-to, links only to its own
    pages, and its office notices go to its own addresses — never to the platform
    owner. Links in office emails go through `/app/switch/{web address}`, which
    opens the right company first.
  - **Its own roles**: owners and admins manage everything; members work
    estimates, the schedule and invoices; a new **Crew** role (from scheduling)
    opens only today's route; viewers read. The features' permission keys are
    company keys, and the header and dashboard show each person only what their
    role opens. The price book, estimate settings and schedule settings are
    read-only for a role that can't change them, rather than offering Save
    buttons the server would refuse — and so, for a viewer, are the schedule
    (no Accept, dragging or New visit), the estimates and each estimate (no New
    estimate, no Send quote or edits) and the invoices (no New invoice).
  - **Its own setup**: a new company gets its first schedule settings (online
    booking off), its estimate settings' zone and every email template, the
    moment it is created; its setup checklist gains each feature's steps
    (services and booking, crews and hours, prices, estimate settings, how
    customers pay, the website embed). Business name, time zone, contact, logo
    and colour are set once in company settings and read by every feature.
  - **Crons that serve every company**: the scheduling and estimator crons run
    for every active company (a suspended one is skipped, one company's failure
    doesn't stop the rest), and the comms drain sends only active companies'
    messages.
  - **Proofs in the project's own `pnpm test`**: every feature route —
    private and public — refuses another company's ids (driven from the
    packages' route tables, with a negative control), the crons serve every
    active company, and each company's email goes out under its own name.
  
  **Both modes**
  
  - Invoicing and messages run on their packages' own handlers and the new
    `@adminigloo/invoicing-widget` and `@adminigloo/comms-widget` screens.
    REMOVED: the `invoicing` and `comms` tRPC routers and the copied
    `/admin/invoices`, `/invoice/[token]` and `/admin/comms` pages (replaced by
    thin pages over the widgets). A single business's ledger and Messages now
    have their own staff keys (`staff.invoices.view` / `.manage`,
    `staff.comms.view` / `.manage`) instead of the admin shell's; someone with
    only the `.view` key isn't offered "New invoice" or Edit.
  - MOVED: in a companies project, the feature screens moved from `/admin` to
    `/app`, and the public pages from `/estimate`, `/book-visit`, `/quote`,
    `/visit` and `/invoice` to `/t/{web address}/…`. The platform's own header,
    sitemap and llms.txt no longer list a booking or estimate page; `/admin` is
    the operator console.
  - New pins: tenancy 0.5, tenancy-widget 0.2, scheduling 0.5,
    scheduling-widget 0.2, estimator 0.4, estimator-widget 0.3, invoicing 0.3,
    invoicing-widget 0.1, comms 0.3, comms-widget 0.1, email 0.3.
  
  **Upgrading a companies project made before 2a**: its feature rows were
  written under the fixed `primary` business; the generated README gives the SQL
  that moves them into one company.
  
  **After review**
  
  - A company's public pages live outside the site's header and footer (their
    own route group), and their tab titles and link previews are the company's.
  - The comms drain lets companies take turns, has room for more, and reports
    a run that stops early; DEPLOYMENT.md says plainly that once a day is not
    enough for many companies, and how to run it every 15 minutes.
  - Each company's email is held to a sending allowance (100 an hour, 500 a
    day; 20 and 100 in its first week), reported to /admin/errors.
  - "Turn into an invoice" asks the invoice permission in both modes; photo
    reading has a site-wide daily ceiling; the crons start at a different
    company every run and report companies they didn't reach; scheduling's
    cron takes at most 25 expiries per company a run.
  - Estimate settings offers a button and a page frame for the company's own
    website; notices are shown once; a company reads no environment variable
    names; a crew member joining a company with one free crew is put on it;
    invoices fall back to the same starting zone as the rest; a single
    business's invoices carry the details saved in its Schedule or Estimate
    settings; the invitation names the site.
  - The isolation proof now plants rows every list route can leak, mixes one
    company's rows with another's, and checks each role is refused what it
    doesn't hold; the cron proof shows companies taking turns; the email proof
    shows the allowance.

## 0.22.0

### Minor Changes

- cc16902: Companies (Tenancy 1): every generated project can sign a business owner up,
  let them name their company and run their team, and lets the platform owner see
  and steer every company. Single-business projects (`--tenant-noun none`) keep
  working as they did, now race-free.
  
  **What a generated project gets**
  
  - **Sign-up that works on a deployed site.** The first page request and the
    Clerk webhook both set a new person up (`tenancy.provisionUser`); whichever
    arrives first does it, and 0.21 accounts the webhook race left with nothing
    are repaired on their next visit. Only VERIFIED email addresses are mirrored.
    The webhook claims each event in a ledger first (a retry never runs twice),
    and a deleted Clerk account loses its staff roles and memberships
    (`deprovisionUser`).
  - **The company screens**, from `@adminigloo/tenancy-widget`: onboarding
    ("What's your company called?"), the header switcher, the dashboard with its
    setup checklist, the team page (`/settings/team`, both modes), company
    settings, the invitation accept page with a preview of what the link is for,
    and the suspended screen. The pages are thin wrappers; `<CompanyGate>` is the
    one place a company page decides sign-in, onboarding, suspended and
    permission.
  - **The operator console** (any admin shell): `/admin/companies` (search,
    detail with activity in plain words, suspend and reactivate, a new owner for
    a company whose owner closed their account, release old web addresses) and
    `/admin/people`, where an administrator gives staff roles — including making
    another administrator.
  - **First run that heals itself.** The permission catalog is seeded on every
    deploy, right after the migrations (`pnpm db:seed:deploy`, a new step in
    deploy.yml). `BOOTSTRAP_ADMIN_EMAIL` becomes the administrator whenever none
    exists — /admin retries it — and `pnpm admin:grant <email>` (or the new
    "Admin grant" workflow for production) is the way back in.
  - **Proofs in every project's own `pnpm test`**, on an in-process Postgres
    (PGlite, a new devDependency): a two-company isolation test over every tenant
    procedure and every company route, a procedure-scope audit, provisioning in
    both orders, and the per-person permission rules.
  - `README.md` for the generated project: quick start, first run and recovery,
    what the mode does and the "Not included" list.
  
  **Fixes a buyer would have hit**
  
  - Generated workflows fail no more at the pnpm step: package.json names
    `packageManager`. `ci.yml` installs the private packages with
    `PACKAGES_READ_TOKEN`, like deploy.yml.
  - `NEXT_PUBLIC_APP_URL` falls back to the production domain on production,
    never a per-deployment `*.vercel.app` address.
  - Clerk's sign-in and sign-up links stay on the site and land on
    `AFTER_AUTH_PATH`.
  - Per-person permission changes follow the rank rules (`admin.setOverride`):
    not on yourself, only below you, only access you hold; `staff.roles.manage`
    is sealed. `staff.tenants.suspend` and `staff.tenants.transfer` are new staff
    keys.
  - The header draws Admin only for staff and folds into a "Menu" on a phone;
    /setup is hidden on production except for staff.
  - The CLI's next steps no longer tell you to copy `.env.example` over the
    ready-made `.env.local`, split "a deployment refuses to start without" from
    "switches a feature on", always include `pnpm db:seed`, and `add` prints it
    too. SCAFFOLD.md lists every answer.
  
  **Review round 2**
  
  - The emitted isolation test has a "by-id" kind for procedures that take a
    company's row id, and a "tenant-only" procedure must take nothing else a
    company owns (its input is checked, mutations included): a procedure keyed
    by a member's id can no longer pass it while leaking.
  - The Clerk webhook records a deletion for someone it has no row for yet, so a
    create Clerk retries afterwards can't bring the account back (or make it the
    first administrator). `admin:grant` takes `--id` when two accounts share an
    address. A failed seed or grant says what happened instead of
    "[object Object]".
  - `admin.setOverride` decides a company member's access under the company lock
    and only for someone still on the team.
  - DEPLOYMENT.md lists what Vercel needs in both scopes or the build refuses to
    start (generated per project), how to get read access to the private
    packages (a classic token), and the Deployment Protection exception by name.
    README.md's quick start runs in the order it's written; single-business
    projects aren't told about company pages; a companies project with scheduling
    or the estimator says up front that those run for the platform owner until
    Tenancy 2. `add` splits its variables the way a fresh project does.
  - Plainer screens: the invitation page, the admin home (its companies tile
    opens /admin/companies), a note on a member's dashboard, the site's name as a
    name ("Igloo Back Office", not "igloo-back-office"), and the first-run
    sentence as it really happens on a laptop.
  
  **Review round 3**
  
  - The isolation test reads every input a "tenant-only" procedure declares —
    optional, nested and in arrays, through `inputFieldsOf` — and refuses any
    other id-like one; a query is also asked with each of A's ids in every text
    input it may be given. A procedure that reads any company's member by an
    OPTIONAL id no longer passes.
  - A new emitted test accepts an invitation by its link through the project's
    own route and Clerk wiring: a second verified address is accepted, an
    unverified or unknown one refused. Dropping the verified addresses from
    `src/server/tenancy-handlers.ts` now fails `pnpm test`.
  - `admin:grant` against a database it can't reach says "Could not reach the
    database at <host>/<database>…", as `db:seed:deploy` does, instead of
    drizzle's failed query and a stack; a test runs the script to prove it.
  
  **Review round 4**
  
  - A project that can't send mail (no email package, or no `RESEND_API_KEY`)
    doesn't hand the team page's handlers a mailer
    (`invitationEmailsConfigured`), so no invitation is ever held for an email
    that was never going to go. A new emitted test proves through the project's
    own handlers that a skipped, failed or thrown delivery is never followed by
    "We emailed …".
  - A "tenant-only" procedure in the isolation test takes nothing beyond the
    company's id and its globals — an optional `email` or `who` is refused like
    an optional `userId`, mutations included — unless its case's `allow` says why
    (the template's own: a number of days, a page size, a simulated state).
    Queries are also asked with company A's addresses, names and web address,
    not only its ids.
  - A failed seed or grant says "Could not reach the database" only when a
    network error's code says so; a database that answered and refused a query
    says that, without the query or the address it asked about.
  
  **Removed:** the invitations tRPC router (`src/server/routers/invitations.ts`,
  `src/server/invitations.ts`) and the template's invitation components — the
  package handlers serve invitations now — and `src/server/bootstrap.ts`
  (`@adminigloo/permissions/server`'s `ensureBootstrapAdmin`).
  **Moved:** People into admin-minimal; `/admin/tenants` and `/members` redirect
  to `/admin/companies` and `/settings/team`.
  
  Not included (Tenancy 2 and later): feature screens on the active company,
  public company pages beyond the reserved contact card, plans and billing,
  viewing as a customer, custom roles, custom domains, company deletion.

## 0.21.0

### Minor Changes

- 7226d06: A generated `--estimator` project is now an estimating business a ramp company
  (or any measured trade) can run, built from `@adminigloo/estimator` 0.3 and
  `@adminigloo/estimator-widget` 0.2 with no code of its own beyond wiring.
  
  **What a business gets**
  
  - `/estimate`: the instant estimate (`<EstimateTool>`), in the public nav, the
    sitemap and llms.txt. Customers answer what they know — how many steps go up
    to the door, the height of one step if they measured it — and see a live
    price from the business's own price book with the working in plain words.
    Never "length of run": the code works that out. An optional photo is shown
    back, kept with the estimate, and (with `--ai`) read for the step count only.
  - `/quote/[token]`: the quote a customer accepts or declines online
    (`<QuoteView>`). Never indexed, no Referer, kept out of robots.txt.
  - `/admin/estimates`: leads and quotes (`<EstimatesQueue>`), with search,
    filters and archive; `/admin/estimates/[id]`: one estimate (`<EstimateEditor>`)
    — the photo, what the AI saw beside what the customer settled on, the lines to
    edit (re-priced from the price book), "Send quote".
  - `/admin/estimator`: the price book (`<PriceBook>`): products priced from the
    business's own supplies, labor, waste and markup or margin, with a live test
    quote and exactly what a customer is asked. "Load a sample catalog" only on
    purpose — nothing seeds itself from a public page.
  - `/admin/estimator/settings`: business details, tax, quote validity and
    follow-up, lead alerts, photo reading and its daily budget
    (`<EstimatorSettings>`), and website embed keys (`<EmbedKeys>`).
  - `/api/estimator` (the page and the keyed embed; `/api/estimator/embed` keeps
    0.2 embeds working) and `/api/admin/estimator`, behind this project's sign-in
    and five new staff keys: `staff.estimates.view`, `.manage`, `.costs`,
    `.pricebook`, `.settings` — seeing costs and margins is its own key.
  - `/api/cron/estimator`, scheduled in `vercel.json`: marks quotes past their
    date expired (and tells the customer and the office) and deletes photos
    nobody sent.
  
  **Glue, by what else is installed** (generated `src/server/estimator-notify.ts`
  and `src/server/estimator-services.ts`):
  
  - `--comms` (+ `--email`): the new-lead email to the office, the customer's
    copy, the quote with its link, the follow-up when nobody answers (withdrawn
    the moment they do, re-checked by the comms cron at send time), the
    thank-you, the expiry note and the office's notices.
  - `--storage`: the customer's photo kept with the estimate.
  - `--ai`: the photo read by Claude Haiku 4.5 (`ESTIMATOR_TAKEOFF_MODEL` to
    change it) — observations only, one small call, every call's tokens and cost
    in `ai_usage`. `MODEL_RATES` gains the Haiku 4.5 row. Without `--ai` the
    customer counts the steps and the admin says reading is off.
  - `--scheduling`: an accepted quote's "Book the visit" opens `/book-visit`
    tied to the estimate, and the visits booked from it are listed on it;
    `/admin/schedule?date=YYYY-MM-DD` opens that day.
  - `--invoicing`: "Create invoice" turns an accepted quote into an invoice in
    one transaction, once.
  
  **Breaking (0.x minor)**
  
  - The tRPC `estimator` router, `src/components/estimate/EstimateTool.tsx`,
    `src/server/estimator-seed.ts` (the demo catalog seeded on first read),
    `src/server/estimator-takeoff.ts` and `/api/estimator/takeoff` are gone. The
    widgets speak HTTP to the package's handlers.
  - `--estimator --admin none` is refused, in plain words: nobody could build the
    price book or answer a lead. `--estimator` brings `--comms`, `--storage` and
    `--email` unless declined.
  - Pins `@adminigloo/estimator` `^0.3.0` and adds `@adminigloo/estimator-widget`
    `^0.2.0`.
  - `CRON_SECRET` is declared for the estimator; `ESTIMATOR_TIME_ZONE` and (with
    `--ai`) `ESTIMATOR_TAKEOFF_MODEL` are new optional variables.
  - `recordAiUsage` takes `userId: null` for a call nobody signed in made.
  
  New capabilities: `estimator.quotes`, `estimator.photos`,
  `estimator.photo-reading`, `estimator.followups`, `estimator.book-visit` and
  `estimator.invoicing`.
- 7226d06: The `--estimator` wiring, after the estimator 0.3 review (2026-10-12):
  
  - The staff screens say WHY photo reading is off, in words that name the fix:
    generated without `--ai` ("isn't part of this site", with
    `pnpm dlx @adminigloo/create-app add ai`), no `ANTHROPIC_API_KEY`, or a
    model with no price (`estimatorPhotoReadingOff`, passed as
    `photoReadingOff`).
  - `/api/cron/estimator` runs each job to a 20-second budget instead of 100
    rows: a backlog of unsent photos is cleared in one run, and every quote
    expiry is announced (a run cut off part-way leaves the rest for the next).
  - The photo reading gives up after 12 seconds with no retry, inside the
    route's 30.
  - The next steps put Settings first: `/estimate` is closed, and no quote can
    be sent, until the business's name and tax rate are saved. A new product and
    the sample stay off `/estimate` until the owner turns each one on.
  - The nightly generator matrix builds two estimator projects: the full
    field-service one (`--estimator --scheduling --invoicing --comms --email
    --storage --ai --admin full`) and the smallest (`--estimator --admin minimal
    --no-comms --no-storage`).

## 0.20.0

### Minor Changes

- fd0f460: A generated `--scheduling` project is now a field-service booking system a
  business can run, built from `@adminigloo/scheduling` 0.4 and
  `@adminigloo/scheduling-widget` 0.1 with no code of its own beyond wiring.
  
  **What a business gets**
  
  - `/book-visit`: the booking page (`<VisitPicker>`), in the public nav and the
    sitemap. Customers pick a service, a day and a time in the business's own
    time zone, and leave their details. `?service=` and `?estimate=` work for
    links from elsewhere.
  - `/visit/[token]`: the page behind the link in every customer email
    (`<ManageVisit>`): their visit in plain words, with reschedule and cancel up
    to the business's cutoff. Never indexed, no Referer, kept out of robots.txt.
  - `/admin/schedule`: the day/week calendar per crew (`<ScheduleCalendar>`), with
    the request inbox, drag to move or reassign, and new visits by phone.
  - `/admin/schedule/today`: today's route for a crew on a phone (`<CrewDay>`).
  - `/admin/schedule/settings`: the time zone, services, notice, auto-confirm,
    request expiry, reminders, crews and hours (`<SchedulingSettings>`).
  - With `--comms`: the acknowledgement, confirmation, reminder, moved,
    reassigned, declined, cancelled and expired emails, each with the customer's
    manage link, and notices to the office (`BOOTSTRAP_ADMIN_EMAIL` until the
    owner names addresses in Schedule settings).
  - `/api/cron/scheduling`, scheduled in `vercel.json`: releases requests nobody
    answered in time and tells the customer.
  - `GOOGLE_MAPS_API_KEY` (optional): Google geocoding and drive times, cached in
    the database; straight-line estimates without it. `SCHEDULING_TIME_ZONE`
    (optional) picks the zone the business starts in (America/Denver otherwise).
  
  **Email actually sends with `--comms --email` (MN-04).** `src/server/comms-senders.ts`
  is now generated: with `--email` it wires `createEmailSender` (Resend), and it
  exports `commsEmailConfigured` so the booking page only promises an email a
  deployment can send. Before, every `--comms --email` project shipped
  `commsSenders = {}` and logged every message as skipped.
  
  **The comms cron consults the features that queue messages.** The generated
  `src/server/comms-hooks.ts` gives `runDueMessages` a `beforeSend` (scheduling
  re-checks each reminder and puts a fresh manage link in it) and scrubs those
  links from the delivery log after the run. The console's "send due now" uses
  the same hooks.
  
  **Breaking (0.x minor)**
  
  - The tRPC `scheduling` router, `src/server/scheduling-policy.ts`,
    `src/server/scheduling-seed.ts` and the old `/admin/schedule` list page are
    gone. The widgets speak HTTP to the package's handlers at `/api/schedule`
    and `/api/admin/schedule`.
  - Pins `@adminigloo/scheduling` `^0.4.0` and adds
    `@adminigloo/scheduling-widget` `^0.1.0`.
  - `CRON_SECRET` is declared for scheduling as well as comms.
  - The admin shell puts its sidebar below the page under the `md` breakpoint,
    so a phone shows the page first.
  
  New capabilities: `scheduling.route` and `scheduling.reminders`.
  
  **After the owner review:**
  
  - `--scheduling --admin none` is refused, in plain words: nobody could answer a
    request. `--scheduling` brings `--comms` and `--email` unless declined.
  - Reminders arrive the day before on Vercel Hobby's once-a-day cron:
    `vercel.json` and the listener's `reminderRuns` come from one constant. The
    next steps and DEPLOYMENT.md say when reminders really go out, and how to
    make them exact.
  - One staff key per job (`staff.schedule.route`, `.view`, `.manage`,
    `.settings`) and a crew-only role. The owner picks a crew member by name in
    Schedule settings and they get today's route and nothing else, written to
    the audit log; no developer, no database.
  - The staff screens are told whether email really goes out (sender, cron
    secret, failures this week, reminders overdue).
  - Online booking starts off and nameless until the owner sets it up; the
    geocoder is biased to the US; the nine visit emails are in Messages from
    first boot; the comms cron scrubs sent links in a `finally`.

## 0.19.0

### Minor Changes

- 737fb77: Generated `--scheduling` projects pin `@adminigloo/scheduling` 0.3.0 and use its
  public-safe API.
  
  - The public `scheduling.slots` route returns `PublicSlot`s from
    `findPublicSlots`: a slot id, date, start and end. Before, it returned the
    staff slots, including the previous customer's street address and the crew's
    name. It takes no address any more, so the list is the same for every
    visitor.
  - `scheduling.requestBooking` takes a slot id, a visit length and the
    customer's details. The server works out the times and the crew, geocodes
    the address itself, and re-checks the slot under the crew's lock. The visit
    lands `pending` for staff to accept. Before, the client chose start, end and
    coordinates, and the visit was written `confirmed`.
  - One caller can't flood the calendar: `requestBooking` is limited to 5 an hour
    per IP, and the package refuses a caller who already has 3 requests waiting
    (counted in the database, so it holds across serverless instances).
  - The rules are one `PUBLIC_POLICY` in the new `src/server/scheduling-policy.ts`
    (a day's notice, a 30-day horizon, a 30-minute grid, 30–240 minute visits, a
    30-minute travel buffer), and both public inputs are derived from it, so a
    picker built from their types can't offer a length the server refuses. The
    module's test ships with the project.
  - Every staff call passes the tenant to the package's by-id functions.
    Refusals come back as 409 only when another visit is in the way, 429 for too
    many requests, and 400 with their reason otherwise — not as 500, and not as a
    409 a form would retry for ever.
  - `/admin/schedule` has these changes:
    - It lists today's visits all day. It used to start at the current moment,
      so a visit dropped off the board on the day it happened.
    - Requests show as "Requested", with Accept and Decline buttons. Other
      statuses read as words ("In progress", "No-show"), and the status menu
      offers only the moves the package allows. Un-cancelling a visit whose time
      was taken shows why it can't come back.
    - Each crew has a "Pause online booking" switch.
    - A crew's row says when it works: "Works 3 days a week", "Off every day",
      or its default Mon–Fri hours.
    - The hours editor starts from the crew's own hours and waits for them to
      load before it can be edited. Saving with no days ticked turns the crew off
      and keeps it off. Saving keeps the crew's dated time off.
    - Crew actions that fail say so instead of failing silently.
    - The copy no longer promises drive-time clustering, an add-visit form or a
      maps key the project doesn't have.
  - The demo crew is seeded only for a tenant that has never had a crew. Removing
    every crew no longer brings a "Field crew" back on the next cold start.
  - The router header, the comms cron header and DEPLOYMENT.md describe the comms
    wiring for a pending request: send an acknowledgement on request, then the
    confirmation and reminder when staff accept.
  - The `scheduling.booking` capability is proven by the router calling
    `findPublicSlots` and `requestPublicBooking` and not the staff finder; before,
    any router that mentioned `requestBooking` passed, the 0.2 one included.

### Patch Changes

- 9d6d3c1: Generated projects pin `@adminigloo/feedback` 0.9.1: the board's fixes (server
  wins over optimistic moves, a styled fixed bulk bar, WCAG AA, keyboard moves, a
  real modal panel). The overlay pages need no changes.

## 0.18.0

### Minor Changes

- 88a9fe0: Add the `create-adminigloo-app add <feature>` subcommand: turn a feature on in a
  project that was already generated. It reads the project's `adminigloo.json`,
  plans the feature exactly as generating with it would have — mounting its router,
  registering its schema, adding its env and admin nav — and never overwrites a
  file you have edited (those land as `<file>.new` to merge). The invariant, which
  the tests assert for every feature: `add` on an untouched project produces
  byte-for-byte what generating fresh with that feature would have.
  
  Also bumps the `@adminigloo/feedback` (0.8.0) and `@adminigloo/assistant` (0.8.0)
  pins to the license-aware releases. Both are no-ops for a generated project until
  license enforcement is turned on.
- f6f6f5f: Wire the port-sweep releases (swept against an earlier app) into generated projects:
  
  - Pins move to estimator 0.2.0, invoicing 0.2.0 and comms 0.2.0 (the emitted
    routers and pages call their new tenant-scoped and public-safe APIs).
  - `vercel.json` is now generated: a project with `--comms` gets the queue drain
    (`/api/cron/comms`) in `crons`, daily — the one schedule Vercel's Hobby plan
    accepts; DEPLOYMENT.md says how to tighten it on Pro. Until now every comms
    project queued reminders that nothing ever sent. The `comms.messaging`
    capability now requires the schedule as evidence, not just the route.
  - The scheduling overlay's guidance: SEND a booking confirmation in the request
    (`sendNow`) and QUEUE only the reminder, tagged with `refType`/`refId` so a
    cancelled or moved booking can `cancelScheduled` it.
- 9a94dea: Add field-service overlays and flags: `--estimator`, `--scheduling`, `--invoicing`,
  `--comms`, `--aeo` (each also promptable and `add`-able). A project generated with
  them gets the quote → book → bill spine plus comms and answer-engine citation
  tracking:
  
  - estimator: a pricing/takeoff engine, a public instant-estimate page, a
    cross-origin embed handler (client-key authenticated) for a widget on the
    customer's own site, and a staff price-book builder + estimates list.
  - scheduling: a public drive-time-aware slots/request-a-booking flow and a staff
    calendar, resources and availability.
  - invoicing: invoices with a public pay-by-token page and a staff ledger.
  - comms: templated messages with a CRON_SECRET-guarded cron drain and a staff
    console; senders are injected.
  - aeo: answer-engine citation tracking with a staff dashboard.
  
  Each overlay is standalone and composable. Where the testbed cross-wires them (a
  booking confirmation through comms; a photo takeoff or citation check through a
  model), the overlay ships that glue as a degrading, wire-it-yourself stub — a
  static overlay cannot conditionally depend on a sibling overlay, and the
  generated project builds credential-free and degrades to a notice, never a 500.

## 0.17.0

### Minor Changes

- Generated projects can grow a brain. A new `--assistant` flag installs
  @adminigloo/assistant, registers its staff router, and — with an admin shell —
  emits the personality editor the site runs on: versioned sections with
  rollback, per-tenant overlays, a glossary, and the change log. Independent of
  `--ai` on purpose: the editable, revertible personality is config a project
  wants whether or not it streams, and the app's own AI route calls the
  package's `assemblePrompt` to build its system prompt from it. Verified by
  generating a maximal project with the flag from packed tarballs and serving
  it, editor and all.

## 0.16.0

### Minor Changes

- Generated projects get the serious board. The feedback router grows the
  0.7.0 procedures — bulk move, archive, the terminal sweep, and category
  administration — and the admin pages are the ones proven on
  adminigloo.com: the board with selection, the archive controls and the
  eye toggle; the columns editor with terminal, WIP and aging settings on
  a quiet second line; and a new categories page where showToCustomer
  keeps a staff-only category out of the widget without a deploy.

## 0.15.0

### Minor Changes

- The template gets its winter coat: the glacier design system, ported
  from the site that has worn it in production since 0.13. The token
  vocabulary grows the ok family, ink-faint, line-strong, surface-raised,
  accent-strong, the control and pill radii, and glacier-tinted shadows —
  gray shade reads as dirt on a light page, tinted shade reads as light —
  and all eight UI primitives are the versions adminigloo.com actually
  runs. The marketing-only kit (display serif, aurora washes, grain)
  deliberately stays behind: those are the front door's dinner jacket,
  and a generated project should get the workshop's good lighting without
  someone else's landing-page wardrobe. The three newest admin pages go
  back to speaking the full vocabulary the template finally has.

## 0.14.0

### Minor Changes

- The suite catches up with the site that proved it. Three new answers —
  `--seo-reports`, `--notifications`, `--storage` — each split on the
  feedback shape: the server half (router, helpers, upload route) needs
  only its answer, the `-admin` half rides the shell, and every overlay
  file is the one running on adminigloo.com, placeholdered. Every project
  now also serves `/llms.txt`, generated from the answers the way the
  sitemap is, with the one-sentence summary left loudly to its owner —
  and the three SEO emissions (metadataBase, robots' sitemap line, the
  sitemap itself) learned to sit out a build that has no base URL instead
  of failing it from inside /_not-found.

## 0.13.1

### Patch Changes

- The in-app inbox, and the first events that ring it. `@adminigloo/
  notifications` first release: durable per-recipient rows in the app's own
  database — `notify` fans out at write time (read-time fan-out re-answers an
  authorization question on every poll), reads are recipient-scoped in the
  where clause so a guessed id settles nothing, and `unreadCount` is its own
  query because the badge renders on every shell. Feedback 0.6.0 grows the
  producer side: an optional `onEvent` hook on `createFeedbackHandlers`,
  fired on `ticket.created` and `reporter.replied` — awaited so serverless
  cannot truncate the listener's write, caught so a broken listener can never
  fail the submit it announces. create-app rides along for the pin.

## 0.13.0

### Minor Changes

- The support console half-step: the board's columns become editable and the
  reporter's replies become visible without opening every ticket. Platform:
  `createStatus`/`updateStatus`/`deleteStatus`/`reorderStatuses` (a key is
  permanent — tickets reference it as text; deletion refuses while a column
  holds tickets and says how many), `markTicketRead`, and `listBoardData` now
  computes `hasUnreadReporterReply` per ticket in one grouped query — the
  board card wears a "reply" pill until the workspace is opened. One
  migration: `feedback_tickets.last_staff_read_at`. create-app: the feedback
  overlay's router grows the five procedures, the board page clears the pill
  by looking, the feedback-admin overlay gains `/admin/feedback/statuses`
  (the column editor) and the sidebar's Feedback group gains its entry.

## 0.12.0

### Minor Changes

- 431e1ee: `--feedback`: the feedback feature becomes a generation answer. A project
  generated with it installs `@adminigloo/feedback` and
  `@adminigloo/feedback-widget`, mounts the widget from the root layout behind a
  runtime key check, emits the key-authenticated intake route at
  `/api/igloo/[...path]` with Vercel Blob screenshot storage injected, mounts a
  staff `feedback` router, and — when an admin shell was selected — copies in the
  triage queue and Kanban board under `/admin/feedback` with sidebar entries.
  `pnpm feedback:issue-key <tenant-slug>` issues the client key and prints it
  once. Two new capability keys, `feedback.intake` and `feedback.triage`, with
  evidence rows; two new optional env vars, `ADMINIGLOO_FEEDBACK_KEY` and
  `BLOB_READ_WRITE_TOKEN`, both degrade-not-disable. `app/layout.tsx` moves from
  the template to a generated file, because the widget mount is the first answer
  that changes what wraps every page and overlays cannot touch base files.

### Patch Changes

- aa66798: A generated project now builds with credentials, as well as booting without them.
  
  `create-adminigloo-app --email` produced a project that could not run `next build`
  at all once Clerk keys were in `.env.local`:
  
  ```
  Error occurred prerendering page "/setup/email"
  Error: Clerk: auth() was called but Clerk can't detect usage of clerkMiddleware()
  ```
  
  `/setup/email` declared `dynamic = "force-static"` and was the only prerendered
  page in the app. A prerender happens at BUILD time, where `proxy.ts` has not run
  and there is no request — and the page sits under `app/(site)/layout.tsx`, whose
  header reads the Clerk session. Nothing about the page was wrong; it was the only
  route in a position to expose the layout above it.
  
  **Why five configurations were reported green.** `AuthHeader` returns before it
  reads a session when Clerk is unconfigured, so the prerender succeeded — and every
  check in this repository generated a project with no credentials. 0.5.2 made the
  scaffold boot with nothing configured and that promise has been checked ever since;
  the other half of it never was. The asymmetry was the defect. The crash was a
  symptom of it.
  
  Three changes, in the three places the class can be closed:
  
  - **`AuthHeader` survives a prerender.** A new `viewerId` helper reads
    `headers()` first and answers `null` when the set is empty, which is how Next
    renders a forced-static route — so the header degrades to the signed-out nav
    instead of throwing. It is deliberately not a `try`/`catch` around `auth()`:
    that would also swallow a deployment whose proxy has stopped matching a route,
    where every signed-in visitor would silently be handed the wrong header. The
    public links still render, as they do in all three states.
  - **The email preview renders per request.** It is a developer surface — the
    sibling of `/setup`, in the same footer group, deleted with it at launch — and
    its value is showing what this deployment renders now. `force-static` also made
    it the one route whose output depended on which credentials were present.
  - **The generator refuses to emit the shape.**
    `assertNoPrerenderedAuthRoutes` runs inside `planEmit`, walks the import graph
    of every emitted layout to find the ones that reach a session read, and rejects
    any page beneath one that declares `dynamic = "force-static"` or
    `dynamic = "error"`. It names the page, the layout and the module doing the
    read, which is three more facts than Clerk's message carries. It reads the plan
    rather than a build, so credentials are not part of the question. The walk
    ignores `import type` edges and stops at `"use client"` modules, which is what
    keeps it a rule about two layouts rather than a ban on static rendering: the
    root layout reaches `@/server/auth` through both, and through neither at
    render.
  
  `scripts/verify-generated.mjs` now ends with a second `next build` against a
  synthetic-but-well-formed Clerk key pair, so the configured path is exercised
  locally rather than only on somebody's deployment.

## 0.11.0

### Minor Changes

- A project that sells something now ships a plan catalogue and a seed that puts it
  in the database.
  
  `@adminigloo/billing` gained a typed plan record; this wires it into the generated
  project.
  
  **`src/plans.ts` is emitted** for any `--model` other than `none`: a
  `definePlans` call with five tiers, each of which demonstrates something the shape
  has to survive — a free tier priced at zero rather than absent, two paid tiers
  whose quotas differ so an upgrade has something to reconcile, an Enterprise tier
  with no prices at all ("talk to us" is a real tier, not a missing one), and a
  retired tier that is still in the record because subscriptions reference it. Two
  currencies and two intervals, because a price matrix that has never held two of
  anything is a matrix nobody has tested.
  
  Generated rather than copied from `template/`, for the reason `src/db/schema.ts`
  is: it imports `@scope/billing`, which a `--model none` project never installs.
  Not in an overlay either, and that half is the design — the pricing page beside it
  next phase is copied source, and a runtime package cannot import from copied
  source, so a record living there would be invisible to the enforcement that has to
  honour what the page advertises.
  
  **`scripts/seed-plans.ts`** (stripe overlay) writes the record's projection into
  `plans`, upserting on `key`, and reports every row the record does not account
  for without deleting any of them. It is chained into `pnpm db:seed:demo` ahead of
  the shop seed and is separately runnable as `pnpm db:seed:plans`.
  
  Unlike the other two seeds it has no localhost gate, deliberately: it writes no
  fictional people and books no orders, only the projection of a record every
  environment already ships in its own source. Running it against production is the
  intended way to publish a price change — the alternative is editing amounts by
  hand in a table, which is the thing the record exists to stop.
- The marketing half: a landing page, a pricing page generated from the plan
  record, legal routes with an accurate subprocessor list, and SEO in every
  project.
  
  The scaffold generated an application and no public face for it. There was no
  landing page worth showing a client, no pricing page, no privacy policy, no
  terms, no `metadataBase`, no sitemap and no `robots.txt` — so every generated
  project shared as a link rendered a grey box, and every staging deployment was
  crawlable.
  
  **A new answer, `--marketing` / `--no-marketing`, defaulting to off.** It selects
  copied source and nothing else, exactly as `--admin` does. It is its own
  question because nothing already asked answers it: a project that sells is not
  necessarily one anybody markets, and a project that sells nothing still has a
  landing page. It defaults to off because every string on a landing page is a
  claim only the client can make, and placeholder claims at `/` of an internal
  tool are worse than no landing page.
  
  **Three overlays, three conditions.**
  
  - `marketing` — the landing page and its five section components. Selected by
    `--marketing`.
  - `marketing-pricing` — the public pricing page. Needs BOTH `--marketing` and a
    business model, exactly as `catalog-admin` needs both an admin shell and
    something to sell: the page imports `src/plans.ts`, which a `--model none`
    project never gets.
  - `legal` — `/privacy` and `/terms`. Selected by `--marketing` **or** a business
    model, because Stripe will not activate an account without a public privacy
    policy and terms of service whether or not there is a marketing site in front
    of them.
  
  **`app/(site)/page.tsx` moves.** With `--marketing`, the landing page owns `/`
  and the developer's orientation page — the health check and the file map — is
  written to `/setup/start` instead, beside the other developer surface and linked
  from `FOOTER_LINKS`. Without it, nothing changes.
  
  **The pricing page reads the plan record and nothing else.** Names,
  descriptions, prices, the monthly/annual toggle, the currency switch, every
  bullet and every comparison cell come out of the same `definePlans` object
  `grantsForPlan` turns into entitlement rows — so a tier cannot advertise
  something the enforcement will not grant. The toggle is a set of links rather
  than a client component, so the state is in the URL, the page stays a server
  component, and it works with no JavaScript. Retired tiers are filtered out;
  unpriced tiers render a contact action; a tier not sold on the selected cadence
  says so rather than rendering blank. On a project whose `plans` table has not
  been seeded the prices are still correct — they are source — and the page says
  plainly that nothing can be subscribed to yet.
  
  **The legal pages are accurate about the software.** `src/legal.ts` is
  generated: the subprocessor list names Stripe only in a project that takes
  money, Resend only in one that sends mail, Anthropic only in one with `--ai`,
  and marks Sentry and Upstash as active only once their credential is set. The
  data categories and the extra terms clauses are generated arrays, so a service
  with no subscriptions has no renewal clause rather than one hedged with "if
  applicable". Both pages carry a rendered notice saying they are a starting point
  for a lawyer, and the company's own facts are obvious placeholders in
  `src/legal-publisher.ts`.
  
  **SEO is unconditional.** `src/seo.ts`, `app/robots.ts` and `app/sitemap.ts` are
  written for every project, including `--no-marketing` ones, because the two
  failures they prevent are harms rather than features: without `metadataBase`
  every relative Open Graph URL resolves against localhost and a shared link
  renders as a grey box, and a crawled preview deployment outranks the client's
  real site for their own brand terms. Indexing is allowed only where
  `resolveAppEnv()` is `production` — not `isDeployed()`, because an unlabelled
  production artefact resolves to `staging` and reports itself as not deployed,
  which is exactly the environment that must not be crawled. The decision is one
  constant, imported by both the metadata and `/robots.txt`, so they cannot
  disagree. The root layout now takes its metadata from `src/seo.ts` and sets no
  canonical, since a canonical in the root is inherited by every page beneath it.
  
  `SITE_LINKS` gains `/pricing`, `FOOTER_LINKS` gains `/privacy`, `/terms` and
  `/setup/start`, each only in the configurations that emit the route.
  `capabilitiesFor` gains `seo.metadata` (every project), `marketing.landing`,
  `marketing.pricing` and `legal.policies`, each with a row in
  `CAPABILITY_EVIDENCE`. The exhaustive configuration sweep gained the marketing
  axis, so every claim above is checked in both states.
- Subscriptions now do something. A subscription product took money and granted
  nothing; this closes that.
  
  Four things were missing and each made the next one pointless: no webhook
  mirrored `customer.subscription.*` into the local table, so nothing applied a
  plan's grants, so `/account/billing` rendered an empty state, and none of it
  could be exercised at all without Stripe keys.
  
  **One writer, five callers.** `src/server/subscription.ts` holds
  `applySubscription`, and nothing else may write `subscriptions`. The webhook
  calls it, the simulated path calls it, cancel and resume call it, and the staff
  re-sync calls it — the same shared-call-site design `fulfilPurchase` is built
  on, and for the same reason: a deployment with no Stripe keys exercises the real
  mirroring path every day, so the first real webhook runs code that has already
  worked a hundred times. It never imports Stripe; `subscriptionSnapshot` is the
  adapter and lives on the other side of the line.
  
  **The mirror.** `customer.subscription.created`, `.updated`, `.deleted`,
  `invoice.paid` and `invoice.payment_failed`, through the existing leased-claim
  ledger rather than a second idempotency mechanism. The invoice handlers re-read
  the subscription and go through the same writer rather than writing the period
  themselves — an invoice knows its own period and nothing else, so a handler
  writing from it would be a second writer with a partial view. `event.created` is
  carried as the watermark and a stale delivery is a no-op that answers 200.
  `payment_intent.succeeded` gained one guard: an intent carrying NONE of our
  metadata is a renewal Stripe collected, and is recorded and skipped rather than
  throwing — every renewal of every subscription would otherwise fail that handler
  for three days and take the endpoint down.
  
  **The grants.** Every mirror write reconciles the tenant's entitlements through
  `planGrantDiff`, so an upgrade UPDATEs the rows the tenant already holds and
  `used_value` survives — 400 of 500 exports spent is still 400 spent on the tier
  above — and only `plan`-sourced rows are ever removed, so a seat pack bought as
  a product survives a downgrade. A separate sweep writes the expiry window, which
  is what lets a past-due tenant be suspended without their usage counters being
  thrown away.
  
  **The screen.** `/account/billing` gets one state banner and ONE primary action,
  both chosen on the server by pure functions with their own tests —
  `describeSubscription` for the sentence, the new `primaryActionFor` for the
  button. Cancel schedules for the period end and never cuts access immediately;
  resume undoes it; both go through the one writer. Invoices are read live from
  Stripe and answer with an empty list on every path where there is nothing to
  show. A plan chooser renders the record's own tiers, so the page works with no
  marketing site behind it.
  
  **The simulated path covers subscriptions.** `billing.simulateSubscription`
  respects `checkoutMode()` — the same single predicate, called first — and writes
  through the same `applySubscription` a real webhook does, differing only in the
  reference and the audit action. It can put a subscription into any of the six
  states, so all five banners and both actions can be seen on a laptop with no
  Stripe account.
  
  **A staff re-sync.** `/admin/billing` (catalog-admin) shows the plan record
  against the `plans` table against Stripe, and offers two buttons: publish the
  record's prices to Stripe, and re-pull every subscription through the same
  writer. This matters more here than it would in another kit precisely because
  the firm owns the billing tables — a missed webhook leaves them authoritative
  and wrong with nothing to reconcile against. Gated on a new
  `staff.billing.resync` key and audited as sensitive.
  
  **Real subscriptions can now be started at all.** `billing.subscribeToPlan`
  opens a hosted Stripe Checkout session in subscription mode, publishing the
  plan's Price on demand. Hosted rather than a Payment Element because a
  subscription needs tax, VAT numbers, coupons and a saved payment method — every
  one of which is a form this firm would otherwise restyle per client — and
  because `withTenantMetadata` then stamps the tenant onto the Subscription, which
  is the only reason a later `customer.subscription.updated` can be attributed to
  anybody.
  
  `PACKAGE_VERSIONS.stripe` moves to `0.2.0`: the emitted webhook imports
  `subscriptionSnapshot`, `subscriptionIdFromInvoice` and
  `SUBSCRIPTION_EVENT_TYPES`, and the billing router imports `ensurePlanPrice`.

## 0.10.0

### Minor Changes

- A customer could buy something and had nowhere to see it. New `account` overlay.
  
  **Every surface in the scaffold was an operator surface.** `fulfilPurchase`
  writes `orders`, `order_items`, `order_shipments` and `entitlements`, and mints
  a Crockford-base32 licence key inside the transaction that books the order — and
  the only reader in the entire project was `readOrderByReference`, called by one
  page, keyed on a reference in a URL the buyer is about to navigate away from. A
  customer who closed the tab after `/checkout/success` had permanently lost a key
  no page, no admin screen and no support tool could retrieve. `checkEntitlement`,
  `resolveEntitlements` and `createBillingPortalSession` had zero callers between
  them. The machine was built; there was no dial.
  
  **Four routes, in a new strictly-additive overlay selected on exactly the
  condition the stripe overlay is.** `/account` is what you hold — licence keys
  first, then allowances, then deliveries, then recent orders, because somebody
  arriving here wants the key rather than the receipt. `/account/orders` is the
  full history, with a refunded total struck through. `/account/orders/
  [orderNumber]` is one order with the money ladder the `orders` table has always
  stored as five separate columns and never rendered — subtotal, discount,
  shipping, tax, total — plus its licence keys, what it granted, and where the
  parcel is. `/account/billing` is the subscription state and one button into
  Stripe's hosted portal. `app/(site)/account/**` is a path the base template owns
  nothing under, so `assertOverlaysAreAdditive` passes by construction.
  
  **The scoping decision, which had to be settled before any of it could be
  written.** A storefront order is booked with `orders.tenant_id =
  STOREFRONT_TENANT_ID`, which is `FIRM_WIDE`, and `orders.user_id` = the buyer.
  Every customer of the shop therefore shares one tenant id. Reading an order list
  by tenant hands each buyer the whole shop's history; reading it by the buyer's
  own organisation returns nothing, because their order was never booked there.
  So `listOrdersForUser` and `readOrderForUser` filter on `user_id`, with the
  tenant as a narrowing second predicate, and the ownership predicate is in the
  WHERE clause rather than in an `if` after the read — the early return that
  compares `order.userId` is exactly the line a later refactor deletes as
  redundant.
  
  The same argument applies harder to entitlements, which `applyGrant` also writes
  at `FIRM_WIDE`: that table is not a per-customer bucket and must never be read
  as one. The account area reaches a grant only THROUGH the order that paid for
  it, joining on the `source_ref` provenance column that already existed —
  `split_part(source_ref, ':', 1)`, never a LIKE pattern, because `_` is a
  single-character wildcard and a Stripe reference is `pi_3ABC…`, so the pattern
  form would silently match other customers' grants. Subscriptions are the one
  thing that genuinely is per tenant, so `/account/billing` resolves the viewer's
  own organisation and checks the tenant permission ladder against it.
  
  **Permissions: two existing TENANT keys, and no new ones.** `subscriptions.view`
  from `@adminigloo/billing` gates the billing state and `billing.portal.open`
  from `@adminigloo/stripe` gates the portal — both already spread into the tenant
  catalog, both checked with `requireTenant`. `/account` and `/account/orders`
  check no key at all, deliberately: the buyer is not a member of the tenant their
  own order lives in, so `requireTenant("orders.view")` there would deny every
  customer their own receipt and error nowhere, which is the exact failure the
  scope rules exist to prevent. Ownership is the authorisation on those pages, and
  a permission on them would be theatre. Where a key IS missing the control is
  rendered disabled with the reason beside it rather than hidden; a pure
  disclosure with nothing to act on is hidden instead.
  
  **The billing portal degrades honestly rather than throwing.** The button
  renders only when `STRIPE_SECRET_KEY` is present — the same condition
  `SimulatePurchase` keys off, which flips by itself the moment the keys are
  pasted in — and `account.billingPortal` enforces the same condition server-side,
  returning a three-way discriminated union so "this deployment cannot reach
  Stripe" and "you have never been charged" get different sentences and neither
  gets an error boundary. `ensureCustomer` in the checkout router is split so the
  portal can look a Stripe customer up without creating one: a session opened
  against a Customer created seconds earlier shows no invoices and no cards, which
  reads as lost billing history. Opening the portal writes one audit row, marked
  sensitive, because the act itself then happens at Stripe where this application
  sees nothing — so without it "who cancelled our subscription" has no answer.
  
  **Three new readers beside `readOrderByReference`**, in `fulfilment.ts` so one
  module still knows how an order is read: `listOrdersForUser`,
  `readOrderForUser` and `referenceOfKey`, sharing one column list and one
  line-loading query. `FulfilledOrderView` gains the four money columns and the
  fulfilment reference. `/account` appears in `APP_LINKS` for any project that
  sells something, and the account tab strip is now read by the reachability
  guard, so `/account/orders` and `/account/billing` are proved linked rather than
  excused.
  
  The overlay's decisions — what a subscription's five nullable columns mean, how
  an unlimited allowance reads, when a shipment row is a parcel — live in
  `src/account.ts` with no `@/db` import, and run as a third vitest project
  against workspace source. The queries live in `src/server/account.ts` and are
  deliberately not unit-tested: a mocked database would assert the mock's opinion
  of a WHERE clause, which is the one thing about them that matters and the one
  thing a mock cannot check.
- One predicate decides which checkout is live, it is stated positively, and a
  tenant owner is given their role at creation.
  
  **The page and the procedure disagreed, in the dangerous direction.**
  `app/(site)/checkout/page.tsx` carried a comment promising that "the page and
  the procedure cannot disagree about which checkout is live". They did. The page
  branched on `!stripe`, the storefront notice on `stripe === null`, the Simulate
  button on nothing at all, and only `checkout.simulate` also asked what
  environment it was on. Grepping `resolveAppEnv` across `checkout/page.tsx`,
  `products/page.tsx` and `SimulatePurchase.tsx` returned nothing: none of the
  three customer-facing surfaces knew where it was running, so a production
  deployment with no Stripe key rendered "payments are not configured, so buying
  is simulated" to every visitor and drew a button the server then refused.
  
  **`src/server/checkout-mode.ts` is now the one predicate.** `checkoutMode()`
  returns `{ kind: "stripe" | "simulated" | "unavailable", reason }`. The checkout
  page calls it, the storefront notice calls it, `checkout.simulate` calls it, and
  `SimulatePurchase` is handed its result as a prop with a type-only import — so
  the browser renders the server's decision instead of forming a fourth opinion.
  `reason` is written once and is what the page prints, what the notice prints and
  what the mutation refuses with, so the customer-facing sentence and the API
  error cannot drift apart either.
  
  **The gate is positive now.** It used to be
  `!stripe && resolveAppEnv() !== "production"` — a negative gate, which grants a
  dangerous capability unless it can name a reason not to. Every negative gate
  fails the same way: something the author did not enumerate arrives, matches no
  exclusion, and is allowed. That is exactly what happened. `resolveAppEnv()` read
  `VERCEL_ENV` and nothing else, a self-hosted production shop was therefore not
  `"production"` by that reading, and a verifier minted licence key
  `SSHFF-281V7-CJQMQ-1A4KJ` against a £29 product for free on a real host.
  
  `simulated` is now granted by two named cases and nothing else:
  
  - a **positively identified local environment** — a dev server, a test run, or
    `APP_ENV=local`. No opt-in, because that is the whole promise: a shop you can
    buy from twenty minutes after generating it, with no Stripe account. Note that
    `local` is now an affirmative identification rather than the fall-through
    default it used to be, which is what makes it usable as proof at all.
  - **staging with `ALLOW_SIMULATED_CHECKOUT=true`.** A preview deployment is
    where this gets demoed, and "somebody is going to demo this" is a fact only a
    person knows — so a person says it, once, in the deployment's own
    configuration. New variable, declared in the generated `src/env.ts` as
    `z.enum(["true", "false"]).default("false")`: unset means off, and a value
    that is neither fails at boot rather than being read as one of them.
  
  Everything else — production, and any environment nobody labelled, and any
  `AppEnv` value added in future — falls through to `unavailable` without anyone
  having had to think of it. `/checkout` renders that state explicitly instead of
  falling through to a card form with no publishable key behind it.
  
  **A tenant owner is given a role row when the workspace is created.**
  `ensurePersonalWorkspace` wrote the `tenants` row and the `tenant_members` row
  and stopped, which left every customer holding zero permissions in the only
  tenant they belonged to — see `@adminigloo/tenancy` for the whole story. It now
  calls `grantTenantOwnerRole` after the membership, and `scripts/seed-roles.ts`
  calls `backfillTenantOwnerRoles` after seeding the templates, which is what
  repairs the accounts that already exist: the creation path only ever runs on a
  user's first sign-in.
  
  **`scripts/migrate.ts` reads `VERCEL_ENV` directly** where it used to call
  `isDeployed()`. The two used to be the same thing; `isDeployed()` is now also
  true when `APP_ENV` names a deployment, which is exactly what a self-hosted
  release pipeline sets — so the guard would have refused to run the migration it
  exists to run, and blamed Vercel while doing it.
  
  `.env.local` and `.env.example` now document `APP_ENV` and
  `ALLOW_SIMULATED_CHECKOUT`. `APP_ENV` is deliberately *not* written into
  `.env.local`: a value there would follow a `next start` run to check the
  production build, and the security property worth keeping is that nothing on
  disk can make a server look like a laptop.
- The product builder could never publish anything. Fixed, with the rules that
  made it reachable moved into the validator.
  
  **No product could be published, so the storefront could never have anything on
  it, so checkout could never be exercised.** `handleSave` awaited
  `catalog.upsertVariant`, used the returned id for the `setGrant` call on the
  very next line, and then dropped it. `setRows` was never called after a save, so
  `row.id` stayed `null` for the lifetime of the component — and `row.id` is what
  the Publish button, the "has not been written yet" line under it, the
  `· unsaved` marker on the row header and the Stripe plan's "not in this plan"
  note all read. The variant WAS in `product_variants`. Nothing threw. The form
  simply went on insisting the row did not exist, and saving again re-upserted and
  changed nothing, so the only way out was a page reload that nothing on screen
  suggested.
  
  The save chain now adopts every id the server hands back, on the row that
  produced the write, before the next call. That is a stronger fix than re-seeding
  the form from a refetch: `rows` is `useState` seeded from props, and an effect
  syncing it from props would overwrite whatever the admin was typing on any
  `router.refresh()`. Adopting ids as they arrive is also what makes a
  half-finished save recoverable — on the next press the product has an id so it
  is updated rather than created a second time, and each written row has an id so
  it is updated rather than duplicated.
  
  **`validateProduct` gains the rules the write procedures already enforced.** A
  blank variant name validated clean, so the form offered Save, created the
  product, and only then had `upsertVariant` refuse it — leaving a draft product
  with no variants and a stringified list of zod issues on the page. `path:
  ["name"]` does not say whether it means the product or one of six variant rows.
  Four new problem codes close it: `product-name-missing`,
  `product-name-too-long`, `variant-name-missing` and `variant-name-too-long`,
  capped at the 200 characters the columns and the procedures already used. A
  blank variant name is now `variants[0].name` before anything is written, and the
  form refuses to start the chain rather than half-writing the product.
  
  `validateProduct` also stops treating a blank name as a name. `variant.name ??
  variant.sku` reported every OTHER problem on a nameless row as
  `"" has no billing interval` — a message identifying nothing on a form holding
  six of them. It falls through to the SKU and then to the row's position, as it
  always meant to.
  
  **A refusal that does get through is now a sentence.** Anything a zod schema
  rejects is mapped back to the field label printed above the input — "“Name” on
  variant 2 (“Deluxe”) cannot be empty." — rendered under that input, with the
  cursor moved to it. Messages the server wrote for a human, such as a taken slug
  or the publish validator's list, pass through untouched. A dropped connection
  says so instead of "Failed to fetch". And "1 change were already saved" is now
  "1 change was already written before this failed", with advice to press the
  button again rather than to reload a create page that has nothing to reload.
  
  The chain, the draft review and the error mapping moved out of `ProductForm.tsx`
  into plain `.ts` modules, because `jsx: "preserve"` keeps vitest out of a `.tsx`
  entirely — every one of these defects was invisible reading the code and obvious
  the first time the sequence could be run by a test. Those tests now execute:
  `packages/create-app` gained a second vitest project that runs the
  `catalog-admin` overlay's suite against workspace source, with `__SCOPE__` and
  `@/` aliased the way the generator renders them. They previously ran nowhere at
  all, which is why the whole monorepo suite was green while this shipped.
  
  `PACKAGE_VERSIONS.catalog` moves to `0.2.0` with it. A generated project
  resolving `^0.1.x` would get a validator with no opinion about a blank variant
  name, which is precisely the hole the form used to fall through.
- The simulated purchase is reachable, the admin dashboard counts something, and
  `Company` pluralises.
  
  **The simulated checkout was not missing, the road to it was.** `fulfilPurchase`
  books an order, applies every grant and mints a licence key with no Stripe
  account, `checkout.simulate` calls it, and both are tested — but
  `scripts/seed-demo.ts` seeded people, a tenant, roles, an audit trail and an
  error queue, and no catalogue. With an empty `products` table `/products` is an
  empty page, `/products/[slug]` has no slug to resolve, `/checkout` has nothing
  to price, and the button therefore could not be clicked by anybody. A new
  `scripts/seed-shop.ts` in the stripe overlay seeds one active product per grant
  kind — `entitlement`, `license_key`, `ship`, `none` — plus a draft, an archived
  product, a zero-inventory variant and a null-inventory one, so
  `assertPurchasable`'s `not_for_sale` and `sold_out` refusals have something to
  refuse. Every seeded order goes through `fulfilPurchase({ source: "simulated" })`
  under a fixed `sim_` reference; there is no second writer, and re-running
  restores the fixture instead of multiplying it. `pnpm db:seed:demo` chains it,
  `pnpm db:seed:shop` re-runs it alone, and the seed prints the storefront URL of
  each product, the two refusal URLs, and the audit filter that lists the lot.
  
  **A second gate on the simulated path, and one fewer excuse for not reaching
  it.** `checkout.simulate` still refuses the moment `STRIPE_SECRET_KEY` is set,
  and now also refuses outright when `resolveAppEnv()` is `production` — the hole
  the Stripe check alone leaves is a production deployment whose keys have not
  been pasted in yet, which is a real shop with a real catalogue giving everything
  away. `VERCEL_ENV` is set by the platform and cannot be forged from a dashboard,
  so there is no variable that turns this back on. Against that, the procedure
  moved from `protectedProcedure` to `publicProcedure` with the attribution rule
  written out in its handler: a deployment with no Clerk keys has no sessions at
  all, so the old rung refused everybody on exactly the configuration the feature
  exists for. Sign-in is now required wherever anybody CAN sign in, and the order
  is booked as a guest purchase — `orders.user_id` is nullable by design — where
  nobody can. `/checkout/success` reads a guest order back on the same condition
  and stops the day Clerk is configured. The audit row is unchanged:
  `commerce.order.simulated`, still flagged sensitive.
  
  **The admin dashboard was a debug view.** "Signed in as", and eighteen
  permission chips, as the first screen every client sees. `app/admin/page.tsx` is
  now generated — like `AdminNav.tsx`, because a panel that counts orders cannot
  exist in a project with no orders table — and carries counts of rows this
  scaffold actually writes: unresolved `error_log` rows, `order_shipments` with a
  null `shipped_at`, open invitations, orders paid in the last 30 days with
  simulated ones excluded, simulated orders all-time as a number that should go to
  zero at launch, takings summed per currency (never across them), customer
  tenants, people, and active products. Numbers with somewhere to go are links.
  Zero everywhere says so in words and names the command that fixes it. A viewer
  missing a key sees the key printed where the number would be, and the query does
  not run. No MRR, no churn, no invented trend percentages. The permission chips
  moved to `/admin/access` with a sidebar entry, because they answer a real
  support question and a page nothing links to is a page nobody finds.
  
  **`Companys`.** The plural was `${tenantLabel(answers)}s`, which was on screen in
  the admin sidebar, the `/admin/tenants` heading, its empty state and two
  permission categories. It is a `Record<TenantNoun, string>` lookup now, so a
  sixth noun is a type error rather than a guess, with a
  `__TENANT_LABEL_PLURAL_LOWER__` token so no template file has to spell one
  itself, and a test over all five nouns.
  
  **`pnpm dev` no longer forwards Stripe events into the void.** The old script
  wrote the port down twice — `next dev` with no `--port` moves to 3001 when 3000
  is taken while the listener keeps forwarding to 3000, so Stripe reports every
  delivery as delivered and no order is ever written — and `concurrently -k` took
  the dev server down with it on any machine without the Stripe CLI installed.
  `scripts/dev.ts` resolves the port once from `NEXT_PUBLIC_APP_URL`, passes it to
  both halves, and treats the listener as the optional half it is. `concurrently`
  is no longer a dependency.
- Two integration tests that contradicted the shipped code, the pipeline that let
  them, and a receipt that now names the account area.
  
  **Both tests were wrong, and both had been since the commit that introduced
  them.** They lived in `template/` and `overlays/`, which `pnpm -r test` skips as
  data, and they needed a `DATABASE_URL` that no pipeline set — so they had never
  executed anywhere, in any run, ever.
  
  `ledger.integration.test.ts` asserted that `decideClaim`, handed the strings a
  raw `db.execute` returns for a timestamptz, throws `TypeError: getTime is not a
  function`. It used to. `@adminigloo/stripe` 0.1.2 widened `ClaimInput` to
  `Date | string | null` and normalises through `asDate`, and the throw it pinned
  was the bug — inside a webhook, on the retry path, which is the least observed
  code in the system. Nothing depended on it: the generated webhook route reads
  through Drizzle's `select()` and never saw a string, and the only other mention
  of `decideClaim` outside the package is a comment in `@adminigloo/commerce`. The
  test is now the half the package's own unit suite cannot do — the string comes
  from Postgres rather than from a literal somebody typed, and the two paths are
  asserted to AGREE rather than merely not to throw. A lease boundary measured
  against the Date the ORM produced for the same column is what would catch a
  normalisation that mis-parsed the real `+00` offset, which turns a five-minute
  lease into a five-hour one and says nothing.
  
  `permissions.integration.test.ts` asserted that a staff row filed under a real
  tenant id instead of the `'*'` sentinel resolves to an EMPTY SET rather than
  NULL. NULL is right. Every caller reads a non-null return as ADMISSION —
  `staffProcedure` throws `notStaff()` on null and otherwise runs the handler,
  `app/admin/layout.tsx` renders the shell on anything else — so the old behaviour
  bought entry to the staff surface on the strength of a row from which
  `resolveFor`, pinned to `FIRM_WIDE`, can never resolve a single permission. It
  also disagreed with the rest of the app: `admin.people` joins
  `principal_role` on `scope = 'staff' AND tenant_id = FIRM_WIDE`, so the same
  principal was listed as holding no staff role on the very page an operator would
  open to find out why their panel was empty. Pinning the gate makes both queries
  ask one question and gives the empty set back its meaning — a firm-wide role
  that grants nothing yet, which is what every newly created role looks like, and
  which the misfiled row was previously indistinguishable from. Both states now
  have a test.
  
  **Every test file this package ships now runs somewhere, and a new one that
  would not is a failing test.** `emitted-tests.test.ts` reads the include globs
  out of `vitest.config.ts` and `template/vitest.config.ts` — never a copy of them
  — and insists each of the seventeen `.test.ts` files under `template/` and
  `overlays/` is both emitted into a generated project and matched by a glob that
  collects it. It fails in the other direction too, on a vitest project whose
  include matches nothing. The stripe overlay's `storefront.ts` gets a workspace
  project of its own beside `catalog-admin` and `account`; its server suites
  cannot run there, because they import a `_app.ts` the generator renders and no
  alias can invent, and they run in a generated project instead.
  
  **CI runs that project's suite.** The `generate` job typechecked and built and
  never tested; it now runs the unit project before the build and the integration
  project after it, against a `postgres:17` service container. `REQUIRE_DATABASE=1`
  is what makes that real: `describeIntegration` refuses to skip under it and each
  suite becomes one failing test naming itself, so a run whose database failed to
  appear cannot report success. Without the variable — on a laptop — the skip
  prints a line per suite saying what did not run, because "12 skipped" beside a
  green tick is how this survived.
  
  `DATABASE_WS_PROXY` is what lets any of that reach a database that is not Neon.
  The driver carries the wire protocol over a WebSocket, which is the only
  transport on which a serverless function can hold an interactive transaction,
  and it therefore cannot dial a plain listener at all. Set the variable and
  `src/db/index.ts` points the driver at a bridge; `.github/scripts/ws-proxy.mjs`
  is thirty lines of one, and DEPLOYMENT.md has the two commands. Unset — every
  deployment, and every laptop pointed at Neon — it does nothing.
  
  `bootstrap.integration.test.ts` stopped depending on rows it did not write. One
  test read whatever staff assignments the shared staging branch happened to be
  seeded with and asserted there was at least one, which passes on a developer's
  database and fails on a fresh one. It seeds its own incumbent now, deliberately
  on a non-admin template, since the guard is `WHERE NOT EXISTS (… scope =
  'staff')` and a fixture built on `staff:admin` could not tell that from a guard
  that only looks for admins.
  
  **`/checkout/success` points at the account area.** Its only way out was "Browse
  products". It is a return URL: nothing links to it, its address carries a client
  secret or a fulfilment reference that stops resolving, and the customer closes
  the tab a minute after arriving — so a licence key rendered there and named
  nowhere else is a key lost by closing a tab. Both paths now end in a block
  linking the order in the buyer's account, their order history and their account
  overview, with `accountOrderHref` imported from the overlay that owns the rule
  rather than rebuilt. The Stripe path has no order number yet when the webhook
  has not landed, which is the common case and not an error, so it links the list.
  Where nobody can sign in the block does not render at all, because `/account`
  could only answer "sign in to see what you have".
  
  **The generator can produce every configuration, and CI asserts it on every
  commit.** A verifier found a twenty-five minute window in which no project with
  an admin panel could be generated at all — `CAPABILITY_EVIDENCE` named a file
  that was mid-move — and although `capabilities.test.ts` would have been red
  throughout, its sweep is a hand-written array that fixes `tenantNoun` at two of
  its five values. The option sets moved into `answers.ts` as tuples the types are
  derived from, `cli.ts` validates against those same tuples, and
  `every-configuration.test.ts` takes the cartesian product: all 240 are planned,
  all 240 are checked to be reachable through the flags with nothing left to a
  prompt, and the two corners are written to disk. A new option value is swept the
  day it exists rather than the day somebody remembers. The nightly matrix keeps
  the questions that genuinely need a package manager, and now runs each
  combination's unit suite as well.
  
  **A generated project with a real DATABASE_URL could not build at all, and
  that is what pointing one at a database found.** `src/db/index.ts` handed
  `createDb` the `src/db/schema.ts` module namespace. Under Turbopack a module
  whose exports are all re-exports compiles to a namespace backed by a Proxy over
  a non-extensible target, and `Object.keys` on one of those throws — which is
  precisely what drizzle does, in `extractTablesRelationalConfig`, the moment a
  connection string means it builds the relational query API instead of the
  unconfigured stand-in. So the failure was invisible without a database and total
  with one: `next build` exits on page-data collection with `TypeError: 'ownKeys'
  on proxy: trap returned extra keys but proxy target is non-extensible`, thrown
  from inside a driver and naming nothing. `src/db/schema.ts` now also exports the
  tables as one plain object, spread from each package's own namespace, and the
  handle is built from that. The `export *` lines stay exactly as they were, since
  they are what drizzle-kit reads. Every configuration in the sweep asserts both
  halves.
  
  `PACKAGE_VERSIONS` moves `env` and `tenancy` to `0.3.0` for the pending minors,
  under the existing effective-version rule.

## 0.9.0

### Minor Changes

- Five things the generator emitted were wrong in ways nothing in this repository
  could see, because no workspace package typechecks the template.
  
  - **The admin sidebar shipped live 404s, and stranded two pages doing it.**
    `AdminNav.tsx` was a hand-written list inside the `admin-minimal` overlay, so
    it could see neither the `admin-full` pages layered on top of it nor the
    `catalog-admin` pages beside it. It argued that permission gating made a
    hardcoded list safe — true of `catalog.products.view`, which exists only once
    the catalog package is installed, and false of `staff.people.view` and
    `staff.roles.view`, which every project declares and `seed-roles.ts` grants to
    `admin` and `cs_lead`. A seeded administrator on an `--admin minimal` project
    saw People and Roles & permissions and got a 404 from both. Avoiding that trap
    is why `/admin/errors` and `/admin/support` had no entry at all: real pages, in
    every `--admin full` project, reachable only by typing the URL. The sidebar is
    now generated from `answers`, like `src/nav.ts`. Which items exist is settled
    at generation; who sees them is still settled at runtime by the permission
    filter, which is doing different work and is not a substitute.
  - **The dangling-link test had a hole the shape of the pattern it recommends.**
    It scanned `href="/…"` in every emitted file and `href: "…"` only inside
    `src/nav.ts`, so a const array of link objects in any other file fell between
    the two — which is exactly what `AdminNav.tsx` was. The `href:` scan now covers
    every emitted `.ts` and `.tsx`, and fails four configurations against the old
    sidebar.
  - **Commerce and billing permissions were spread into the wrong catalog.** Both
    fragments are written for the tenant ladder — every `defaultFor` in them names
    `owner`, `admin`, `member` or `viewer` — and both were pushed into the staff
    catalog, which has none of those but `admin`. So twelve keys quietly granted to
    the admin of the wrong ladder, and `plans.manage` and `subscriptions.manage`,
    being owner-only, reached no role at all. Which catalog a fragment goes into is
    now a column in one table, `renderPermissionsCatalog` groups by it, and
    `assertPermissionScopes` re-reads the emitted file on every generation to check
    each spread landed in its declared scope. A new test opens each package on disk
    and requires its defaults to name the ladder its row claims.
  - **`/products` returned a 500 on a project with no credentials.** It is linked
    from the header and the footer of every page, so on a fresh clone it was the
    first thing anyone clicked. It did try to handle a missing database — it caught
    the read and matched the error's name against `DatabaseNotConfiguredError` —
    but the read goes through `api()`, and a tRPC caller wraps whatever a procedure
    throws in a `TRPCError` and hangs the original off `.cause`. The name never
    arrived, the rethrow fired. `/products/[slug]` and `/checkout` had the same
    hole; the admin product pages had the same dead check behind a real guard.
    Every page now asks `isDbConfigured(db)` before it reads, which is what the
    other admin pages already did.
  - **`pino` was an undeclared peer.** It belongs to `@adminigloo/observability`,
    which every project installs, and `createLogger` imports it at the top of the
    module. It resolved only because pnpm and npm auto-install peers by default;
    with `auto-install-peers=false` a generated project did not build. A new test
    walks every package a project can install, in every configuration, and requires
    each of their peers to be named in the generated manifest.
  - **`src/versions.ts` pinned versions that predate the exports the template
    uses.** The drift test compared each pin against the version currently in the
    workspace manifest — which under changesets is the version already published,
    and therefore always one release behind the code the template is written
    against. `@adminigloo/observability` sat pinned at `^0.1.1` with a pending
    minor for `createErrorReporter`, an export every generated project imports, so
    a project generated against the registry resolved a release without it and did
    not compile. The pin is now checked against the version each package will carry
    once the pending changesets are applied, and it is a range check rather than an
    equality check: a patch needs no edit because a caret already admits it, and a
    minor below 1.0.0 forces one because a caret does not. A second assertion
    requires create-app to be released alongside any package whose minor it now
    depends on. `@adminigloo/testing` was the one range written out inline, where
    no drift test looked; it goes through the same table now.
- The nav existed on one page, and the one link it hardcoded was a 404.
  
  - **`AuthHeader` linked to `/admin` unconditionally.** A project generated with
    `--admin none` emits no `app/admin` route at all, so every signed-in user in
    that configuration saw a link to a 404 — the exact bug `SITE_LINKS` was
    introduced to kill, in the file that introduced it. `src/nav.ts` now also
    emits `APP_LINKS`, which carries the admin entry only in projects that have
    one and is empty otherwise. No flag, no null, no `if` in an emitted file.
  - **The header was mounted inside `app/page.tsx` and nowhere else.** The
    storefront, product pages, the checkout, `/setup` and the Clerk pages all
    rendered with no navigation — arrive at a product from a link and there was no
    route to the rest of the site. New `app/(site)/layout.tsx` carries a real
    header and footer for every public page; a route group, so no URL changes.
    `app/admin` stays outside it, because the admin shell is already a full-height
    sidebar layout and a second header would push it off screen.
  - **`FOOTER_LINKS` is generated the same way.** The primary nav stays short;
    `/setup` is a diagnostics page rather than somewhere a customer goes, but it
    is the page you need after something else has broken, so it has to be
    reachable from everywhere. Every entry is justified in a comment in the
    generated file.
  - **The storefront built product URLs by hand** while `src/storefront.ts`
    documented itself as the single place that knows the route. Now routed through
    `productHref`, so a slug needing an escape cannot resolve in the admin and 404
    in the shop.
  
  A new test walks every href in a generated `nav.ts` and every literal `href` in
  every emitted page, and fails unless the route is in the same `planEmit` plan —
  the general form of all three, so it catches the next one.
- A generated project could not add a second person to a tenant. Now it can, and
  the two packages that existed to make that possible have a caller.
  
  - **An invitations router, on the right rungs.** `send`, `list`, `resend` and
    `revoke` are `requireTenant("members.invite")` — inviting somebody into an
    organisation is that organisation's business, not the firm's, and the key was
    already declared in `@adminigloo/tenancy`'s tenant fragment, so nothing new
    was added to the catalog. `accept` is one rung LOWER, on `protectedProcedure`,
    because an invitee is by definition not a member yet: built from
    `requireTenant` it would deny every invitee who ever followed a link, and the
    message would be "Not a member of tenant …". The token is the authorisation
    there, and that is stated at the procedure rather than implied.
  - **`accept` returns a discriminated union, and never throws.** Six outcomes —
    accepted, expired, revoked, already-a-member, wrong-email, unknown — each with
    its own screen and its own next step. A thrown error collapses all of them
    into one red box offering the same non-advice to somebody who has expired,
    somebody who is already in, and somebody signed in as the wrong person. The
    union is re-mapped at the router rather than returned raw: the invited
    address, the inviter and the invitation id all stay server-side, because
    whoever holds the link may not be who it was sent to.
  - **`/invite/[token]` resolves nothing before sign-in.** A GET carrying a bearer
    token is fetched by prefetchers, mail scanners and preview bots. Looking the
    token up on render would tell any of them that an invitation exists and who it
    is from; accepting on render would let a corporate mail scanner join the
    organisation on the invitee's behalf. So the signed-out screen says only that
    an invitation exists at this URL, which the visitor already knew, and an
    unknown token is indistinguishable from a real one until somebody presses a
    button. Sign-up and sign-in now honour `?redirect_url=`, through a
    `safeReturnPath` guard that refuses anything that could leave the site —
    without it a new account lands on the home page and the only copy of the token
    is gone, because only its hash was ever stored.
  - **Resend mints a NEW link, and the UI says why.** There is no old one: the
    database holds a SHA-256 and the plaintext exists only in the mail that was
    sent. Re-issuing rotates the hash and pushes the expiry out on the same row,
    which is what the schema's partial unique index was designed for.
  - **The invitation URL comes back to the inviter only when nothing was posted.**
    With no Resend key the send is recorded as `skipped` and the members page
    offers the link to copy, so the whole feature works on a laptop with no
    credentials. Once a provider accepts the message the link is withheld — the
    invitee has it, and there is no reason to put a bearer credential for somebody
    else's account in the inviter's browser history.
  - **A rank guard on who may be invited as what.** `members.invite` says you may
    invite; it does not say you may invite your equal or your superior. An admin
    who could issue an owner invitation would mail it to an address they control
    and collect `tenant.transfer`, which the catalog seals precisely so it cannot
    be handed to one person quietly. `canManageTemplateKey` is strictly greater,
    so admin-invites-admin fails too, and an actor with no role template at all
    fails closed.
  - **`revoke(id)` is bound to the tenant before it runs.** The service signature
    takes no tenant, so an id alone would cancel a stranger's invitation from
    inside your own organisation — an IDOR the procedure ladder cannot catch,
    because the caller really does hold `members.invite`, just somewhere else.
    Every id is resolved through `listForTenant(ctx.tenantId)` first.
  - **`src/server/audit.ts` is now generated, and there is one registry.** The
    admin router declared its own and the catalog router declared another; two
    registries cannot detect a collision between them, and `admin.recentAudit`
    could only label the keys it held — so catalog actions rendered in the audit
    viewer as raw strings. The fragments are composed with `contributedBy`, which
    throws at boot on a duplicate. `invitation.accepted` is the only one of the
    three new keys marked sensitive: sending grants nothing, accepting is the
    instant the data becomes readable to a stranger.
  - **`src/server/invitation-mail.ts` is generated in two variants with one
    signature**, so no emitted file holds an `if` asking whether `@adminigloo/email`
    was installed. With `--email` it renders the template, sends through
    `createEmailSender` and writes the row to `email_events` — including the
    skipped ones, which are exactly the rows somebody debugging "why did they not
    get the email" needs and the ones a provider dashboard by definition lacks.
    Without it, every send is a real `skipped` outcome and the link is handed
    back. `EMAIL_FROM` is deferred until deployment and `createEmailSender` throws
    at construction on a From it cannot parse, so the fallback is an RFC 2606
    reserved address rather than a module-scope crash on every laptop.
  - **A new `email` overlay** carries the invitation template and `/setup/email`,
    a preview rendered from sample data that reads no database, no session and no
    query parameters. An email template is the one piece of UI with no way to look
    at it; without a preview the loop is edit, deploy, invite somebody, wait, and
    the copy stays as first written. Linked from the footer exactly in the
    projects that have the page.
  - **`app/(site)/members/page.tsx`**, the surface all of this hangs off, with the
    roster, the invite form and the pending list. `src/server/tenant.ts` decides
    which tenant a page is looking at — the seam to replace with a subdomain, a
    slug segment or a switcher, and deliberately the dullest implementation that
    works, because the alternative was every page inventing its own answer.
  
  A new test walks the other way round the nav: every emitted page route must be
  reachable from a generated nav array or the admin sidebar, or be listed with the
  reason it is reached another way. That list is short and it is checked for stale
  entries. `/invite/[token]` is on it — the URL is a one-time secret, so there is
  nothing to put in a header — which is the whole point of writing the reason
  down rather than leaving the page quietly stranded.
- Three things were true only because somebody remembered them. Now they are
  mechanical.
  
  - **`adminigloo.json`, written into every generated project.** The answers, the
    installed packages with their ranges, the overlays applied, the capabilities
    the project expects to have, and which environment variables block boot as
    against which merely change documented behaviour. Until now "what is enabled
    here?" was answerable only by reading `package.json` and walking the directory
    tree, so every tool that needed to know re-derived it and they drifted — the
    hardcoded `/admin` link in a `--admin none` project was that drift reaching a
    customer. The manifest is the prerequisite for the generator matrix, for a
    `doctor` command, and for the component registry when it lands.
  
    It says in its own `//` key that nobody maintains it by hand, because JSON has
    no comments and people open this file. Every field is DERIVED, and that is the
    load-bearing property rather than a simplification: a manifest that is purely
    a function of the answers can be rebuilt and compared against the copy on
    disk, which is the only way drift becomes something a tool can find. One
    hand-written field anywhere would end that for the whole file. It is therefore
    also why there is nowhere in the manifest to record a forked module — forking
    is real, no tool can infer it, and it belongs somewhere that says plainly
    which part a person owns.
  
  - **`SCAFFOLD.md` is now generated FROM the manifest, not alongside it.** Both
    files state the same facts. Deriving each separately from `answers` is two
    implementations of one truth, and the day somebody adds a question and updates
    one renderer, the human-readable copy is the one people believe.
    `renderScaffoldRecord` takes a `ProjectManifest` rather than `Answers`, which
    is a breaking change for anyone calling it directly. It gained an overlay list
    and a capability list, and the fork section is now explicitly marked as the
    one section a person maintains.
  
  - **A nightly generator matrix.** `OverlayCollisionError` proves no two overlays
    write the same path, which is a far weaker statement than it sounds: it says
    the file sets are disjoint and says nothing about whether a combination
    typechecks or builds. Six combinations now go through
    `pnpm install && typecheck && build` against the real registry, chosen to
    cover six DISTINCT overlay sets rather than six plausible-looking products —
    including the degenerate corners nobody generates by hand, which is exactly
    where an additive-overlay system fails. Each run asserts the overlay set it
    actually produced against the one the matrix claims, so a combination cannot
    quietly stop covering what its comment says it covers.
  
  - **`capabilitiesFor` and `overlayNamesFor`** are exported from `answers.js`.
    Overlay selection used to live inside the emitter, where the manifest could
    not see it; it is an answers-derived structural decision like `packagesFor`
    and now sits beside it.
  
  - **A missing overlay directory is an error rather than a silent skip.** It was
    survivable while the only record of what a project had was the project. It is
    not now that `adminigloo.json` states it: a skipped overlay would make the
    manifest claim a capability nothing on disk provides.
  
  - **`@trpc/client`, `@trpc/react-query` and `@trpc/server` are pinned to
    `^11.18.0`** in a generated project rather than to `@adminigloo/trpc`'s peer
    floor of `^11.0.0`. The floor says what still works; the pin says what was
    actually tested. A new test binds these and every other shared dependency to
    the workspace catalog, because the generated project is not a workspace member
    and nothing else would notice it falling behind.
  
  - **The governing rules are in `README.md`**, with the failure each one prevents
    attached — including the restatement that earned its own heading, that
    conditionals are allowed in the generator and forbidden in the artifact, and
    the explicit prohibition on Clerk's `has()`, Clerk Plans and Clerk Billing.
- The observability work had shipped as two parallel implementations of the same
  thing, and the manifest claimed a capability no generated file provided.
  
  **Rate limiting: the package's implementation survives, the template's is
  deleted.** `src/server/rate-limit.ts` held its own Upstash REST adapter — the
  same two commands, the same `PEXPIRE … NX` reasoning, the same fallback to an
  in-process Map — written out beside the one already published in
  `createRateLimiter`. Two copies of a limiter is the arrangement where a fix to
  the timeout, the pipeline body or the malformed-reply guard lands in one of them
  and the endpoint protected by the other keeps the bug. The file is now two
  `createRateLimiter` calls and nothing else: `limiter`, which fails open, and
  `failClosedLimiter`, which does not. The "dependency-free" argument for the
  local copy did not apply — it imported `@adminigloo/observability` and `@/env`
  already, so it could never have run on the edge.
  
  **The ladder is actually limited now.** `createProcedures(t, loaders)` was
  called with two arguments, so the `rateLimit` option, `RATE_LIMIT_POLICIES` and
  `enforceRateLimit` were shipped, tested and installed on nothing. Every
  procedure in every generated project was unmeasured. It takes the third
  argument now; the 61st anonymous call to `health` is refused, which is the
  documented budget of 60.
  
  **Both webhook routes and the error-report endpoint are bounded.** Webhooks are
  keyed by provider — Stripe and Clerk deliver from a pool of addresses, so a
  per-address limit bounds nothing — and the check runs **after** signature
  verification, because limiting first would let anyone on the internet spend the
  budget and have genuine payment events refused. The error-report endpoint moves
  from `checkRateLimit` plus a hand-written try/catch to `failClosedLimiter`,
  which carries the fail-closed decision as a construction argument. One
  behavioural narrowing, stated plainly: an unreachable store now answers 429
  rather than 503, because nothing the client could do differs between "you are
  over budget" and "we cannot tell", and the distinction is in the warning the
  limiter logs.
  
  **Request id: the package's implementation survives here too, and
  `src/request-id.ts` is deleted.** That copy existed because the barrel drags
  `pino` into an edge bundle; the answer is the new
  `@adminigloo/observability/request` subpath, which imports nothing, rather than
  a second implementation. The local copy never validated the inbound header — a
  newline in `x-request-id` went straight into every log line for that request.
  
  **The loop closes.** `createScaffoldContext` was called with no headers, so
  `ctx.requestId` was a fresh UUID per request rather than the one the proxy
  stamped, `ctx.ipAddress` was always null (which also left every anonymous
  procedure unlimited, since the key is the address), and no emitted file read
  either. `createContext` now takes the request's headers — from `req.headers` in
  the fetch handler and from `headers()` in the RSC caller — and the tRPC
  `onError` reads `ctx.requestId` for both the log line and the `error_log` row.
  A new `src/server/logger.ts` gives the project the `createLogger` it never had,
  with `requestLog(id)` as the child that puts the id on every line. Verified
  live: one id in the response header, in `procedure failed`, and in the reporter.
  
  **`ai.streaming` is now true.** `--ai` contributed `aiServer()` to the
  environment, `aiPermissions` to the catalog and `ai_usage` to the schema, and
  nothing that ever called a model, while `adminigloo.json` told the matrix CI the
  project could stream. A new `ai` overlay ships `app/api/ai/chat/route.ts`, built
  on `createStreamRoute` so authorization cannot drift below the first flushed
  byte, metered through `meterStream` so a cancelled request still costs what it
  cost, and rate-limited per minute **and** per day against `failClosedLimiter` —
  an unthrottled model route is the one omission that produces a same-day invoice.
  With no key it answers 503 with the empty provider list. The `ai_usage` rows it
  writes are readable through `ai.spend`, priced in integer micros from a rate
  table the app owns.
  
  **And the manifest is self-checking.** `CAPABILITY_EVIDENCE` names, for every
  key `capabilitiesFor` can emit, the file in the generated project that provides
  it; `assertCapabilitiesAreProvable` runs at the end of every `planEmit` against
  the files actually written, and refuses to produce a project whose manifest
  claims something absent. Reading the output rather than the answers is the
  load-bearing half — a predicate over `answers` would restate `capabilitiesFor`
  and pass for ever. Two honest findings are recorded rather than papered over in
  `UNDISTINGUISHED_CAPABILITIES`: `--tenant none` and `--tenant Workspace` emit
  identical bytes, and so do all three money-taking models — so a `--model
  one-time` project ships every line of the subscription path and merely declines
  to claim it.
- Generated projects had no error boundaries and nothing that recorded a failure.
  
  - **No `error.tsx`, `global-error.tsx`, `not-found.tsx` or `loading.tsx`
    anywhere.** An unhandled render error reached a client's customer as
    "Application error: a client-side exception has occurred" on a blank page with
    no way back, and a throw in the root layout was caught by nothing at all. The
    boundaries are now placed by what fails and how it recovers, rather than one
    of each at the root: `app/global-error.tsx` renders its own `<html>` and
    `<body>` because it replaces the root layout; `app/error.tsx` catches a
    segment LAYOUT throwing, which no boundary beside that layout can;
    `app/(site)/error.tsx` sits inside the route group so the header and footer
    stay on screen; `app/admin/*` gets its own set so the sidebar survives; and
    the storefront gets two, because `/checkout/success` is reached only after
    Stripe has taken the money and must never inherit "nothing was charged".
  - **Every boundary offers a route that exists.** The way back is `/`, `/setup`,
    or a route from the overlay that owns the boundary — never a link a
    configuration may not have installed. The 404 reads its map from the generated
    `src/nav.ts` rather than writing one out.
  - **Nothing reported.** `createErrorReporter` is now wired at every producer:
    both webhook routes, the tRPC handler's `onError` (internal faults only — a
    FORBIDDEN is the permission ladder working), and the React boundaries through
    a new rate-limited `POST /api/error-report`, since a client component cannot
    reach the database. The request id is attached everywhere; `proxy.ts` mints
    one so a page, its tRPC call and the error either produces share a value.
    Next's `digest` is carried from the boundary and kept out of the normalised
    message, so digest-bearing reports do not all collapse into one row.
  - **`observabilityServer()` was never spread into the generated `src/env.ts`.**
    It was the one installed package whose fragment was missing, so `SENTRY_DSN`,
    `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` existed in no
    project's contract: `/setup` could not report on them and the rate limiter had
    no way to be pointed at a shared store. Now spread unconditionally, surfaced
    on `/setup` from `OBSERVABILITY_ENV_GROUPS`, and listed in `.env.example`
    under a new optional section — a variable absent from that file is one nobody
    discovers exists.
  - **A new `src/server/rate-limit.ts`** picks Upstash when both variables are
    set and an in-process store when they are not, so the app still boots with no
    credentials. `DEPLOYMENT.md` says plainly that the fallback multiplies the
    limit by the instance count.
  
  Requires the `@adminigloo/observability` release that adds `createErrorReporter`
  — bump `PACKAGE_VERSIONS` in `emit.ts` when it lands, which
  `versions.test.ts` will insist on anyway.
- `next.config.ts` is generated, and a `--email` project keeps its email renderer
  out of the React Server Component graph on purpose rather than by luck.
  
  **The setting.** `@adminigloo/email/emails` renders the message bodies with
  React Email, so it imports `react-dom/server` — and React ships a `react-server`
  export condition for that module whose entire body is
  `throw new Error("react-dom/server is not supported in React Server
  Components")`. Everything a bundler pulls into the RSC graph resolves under that
  condition, route handlers included, so the renderer cannot be in the graph. In a
  `--email` project it is reached from `src/emails/invitation.ts` through
  `src/server/invitation-mail.ts`, the invitations router and `_app.ts` into
  `src/trpc/server.ts`, which every server component that calls `api()` imports:
  one template, and the trace covers the application. Naming the package in
  `serverExternalPackages` moves the module out of the bundle and into a runtime
  `require`, where node conditions apply and `react-dom/server` is the real
  renderer. Nothing about where the render happens changes — composing an email is
  server work, it stays on the server, and it stays synchronous.
  
  **Why the config file is now emitted rather than copied.** The list depends on
  which packages were installed, and a static `template/next.config.ts` could only
  carry that as an `if`. Conditionals belong in the generator; the artifact states
  its answer as a literal array, with the reasoning above written above it.
  
  **What was actually happening, measured rather than assumed.** Without the
  setting, a `--email` project installed normally still builds: Turbopack does not
  apply its `react-dom/server` rule to files under `node_modules`, bundles the
  real Node build of the renderer into the RSC chunks, and everything works. That
  is a heuristic about a path, not a contract, and it is the definition of passing
  because the bundler declined to look. With the setting, `renderToStaticMarkup`
  is absent from `.next/server` entirely and the module is loaded by Node at
  request time — the same behaviour, obtained on purpose.
  
  The one topology it cannot rescue is a package **linked** rather than installed.
  Next matches an external on a resolved path containing `node_modules/<name>/`,
  so a `link:` dependency pointing at a checkout is bundled regardless, is treated
  as project source, and fails the build with "You're importing a component that
  imports react-dom/server". `transpilePackages` does not help either, because
  transpiling is bundling. That is the topology a local `link:`-based harness
  produces and no configuration fixes it; `scripts/verify-generated.mjs` now packs
  and installs instead, which is what both CI jobs already did.
  
  **A test that tested nothing, and the guard for the class.** The email overlay's
  `expect(source).toContain("escapeHtml")` was meant to prove the invitation body
  escapes what it interpolates. The only `escapeHtml` left in that file is inside
  the comment recording that the helper was deleted, so the assertion passed on
  its subject's obituary and would have gone on passing had the body been replaced
  with raw string concatenation. It is now three assertions about the emitted
  code: the three composition calls that make the file a seam, the absence of any
  markup or entity to escape, and the synchronous signature the mailer depends on.
  The Clerk header's `toContain("<SignedIn>")` was the same shape — satisfied by
  the warning telling you never to use one — and now reads the comment through
  `commentsIn` while asserting the code does not contain it.
  
  Because this is a suite whose whole method is grepping generated source, the
  failure is systemic: a new describe block reads the suite's own text and fails
  if any `toContain` literal is satisfied only by comments in the emitted project,
  with a two-row allowlist for the assertions whose subject genuinely is prose.
  
  **And the check that would have caught a project that cannot serve a page.**
  `.github/scripts/route-sweep.sh` boots a generated project and requests every
  page the build emitted, reading the route list off `app/**/page.tsx` so an
  overlay's pages are covered the day they are added. A 3xx passes — with no
  credentials every `/admin` route redirects to sign-in — and a 4xx or 5xx does
  not. The nightly generator matrix sweeps `next start`; the per-PR `generate` job
  sweeps `next start` and `next dev`, which compile by different paths. `tsc
  --noEmit` and `vitest run` were both green on a configuration where every route
  but `/` answered 500, because neither one crosses Next's RSC boundary.

## 0.8.0

### Minor Changes

- Tailwind, the product builder, in-app checkout — and three bugs that made the
  whole thing unusable.
  
  - **commerce could never create its tables.** `minSubtotalMinor.default(0n)`
    crashed drizzle-kit with "Do not know how to serialize a BigInt" during
    `generate` — while still leaving a journal behind, so the next `migrate`
    reported "applied successfully" having applied nothing. Now `sql\`0\``.
  - **The generated schema barrel omitted commerce and billing.** Orders, plans,
    subscriptions and entitlements were absent from every migration.
  - **catalog's permissions were tenant-scoped but gated with `requireStaff`.**
    Defining what is for sale is an operator activity; declared under "tenant"
    those keys could never match, so the whole Products section was invisible with
    no error anywhere. Now staff-scoped with staff defaults, and a test asserts no
    key names a non-staff template.
  
  Also: Tailwind v4 with a token set both themes share, a real admin shell, the
  product builder with a Stripe sync plan shown before you publish, embedded
  Payment Element checkout, and `src/permissions/catalog.ts` is now generated so
  package fragments land in the scope their callers actually read.

## 0.7.0

### Minor Changes

- A product catalog both commerce and billing can sell from.
  
  There was nowhere to define a product. `commerce` stores `orderItems.productRef`
  as a bare string, and `billing.plans` models recurring subscriptions only — so a
  project selling a physical thing had no catalog at all.
  
  - `products` / `product_variants` / `product_grants`. The grant is the seam that
    lets one checkout serve a deck of cards and a SaaS seat without either knowing
    about the other.
  - `planStripeSync()` is a PLANNER, not a caller, because Stripe prices are
    immutable: you cannot change an amount, currency or interval on an existing
    Price. A sync that tries to patch one silently no-ops and the customer is
    charged the old amount forever. Currency comparison is case-normalised —
    case-sensitive, a hand-typed `USD` reads as a change and archives-and-recreates
    the price on every run, orphaning subscriptions across a trail of prices.
  - `formatMinor()` never converts through `number`. JPY has no minor unit, so
    dividing by 100 is wrong, and a large bigint loses its last digit.
  - Archived is not deleted: an archived product must still render on the order
    that bought it.

## 0.6.0

### Minor Changes

- Sign-in actually exists now.
  
  - Adds `/sign-in` and `/sign-up` as Clerk catch-all routes. The `[[...sign-in]]`
    segment is required, not decorative: Clerk routes verification, second factor
    and reset as sub-paths, so a plain `sign-in/page.tsx` renders the first screen
    and 404s the moment anyone needs a second step. Previously there was no
    sign-in page at all — `/sign-in` was a 404.
  - Adds a header with sign-in / user button / admin link, written as a SERVER
    component reading `auth()`. Clerk Core 3 removed `<SignedIn>` / `<SignedOut>`,
    and they throw at render rather than at build — the code looks correct until
    the page 500s.
  - `drizzle.config.ts` loads `.env.local` itself. drizzle-kit is a standalone
    binary and does not read it the way Next does, so `pnpm db:migrate` failed
    with "url: ''" while the app connected fine — which reads as a broken config
    rather than an unloaded file. `db:seed` gets `--env-file` for the same reason.

## 0.5.2

### Patch Changes

- A generated project now boots with no credentials at all.
  
  Three separate places threw before anything could render, each of them before
  the setup page that would explain what was missing:
  
  - `proxy.ts` called `clerkMiddleware()` unconditionally. It runs on the EDGE,
    before layout and before any page, so a project with no Clerk account 500s on
    every request — the first thing you see after generating is a stack trace.
  - The Clerk webhook route assumed a signing secret. It now answers 503, not 200:
    a 200 would make Clerk record the delivery as successful and never retry it
    once the secret is set.
  - The setup page reported "Everything is configured" while nothing was, because
    `report.ok` means "valid for the environment you are in" and locally these are
    deferred. It now counts what is still outstanding for a deployment.
  
  Verified with an empty `.env.local`: home 200, /setup 200, and tRPC returns
  `{"ok":true}` through the full client-server chain.

## 0.5.1

### Patch Changes

- Generated projects install the CURRENT package versions.
  
  Every dependency was pinned at `^0.1.0`. A caret range on a 0.x version means
  `>=0.1.0 <0.2.0`, so the moment `@adminigloo/env` shipped 0.2.0 a freshly
  generated project quietly installed the old one — everything resolved,
  everything built, and the feature the release added simply was not there.
  
  Versions are now explicit and a test reads the workspace manifests, so the build
  fails if the list drifts.

## 0.5.0

### Minor Changes

- A generated project now runs before its credentials exist.
  
  Requiring Neon, Clerk and Stripe accounts before `pnpm dev` works once is
  backwards for a scaffold whose point is starting fast. Strictness now scales
  with environment instead.
  
  - `defineEnv({ optionalUntilDeployed })` relaxes a variable ONLY when it is
    absent and only on a laptop. A value that is present but malformed still fails
    at boot everywhere — a mistyped connection string is not a deferred
    credential. Deployments relax nothing.
  - The relaxed keys widen to `| undefined` in the type, so a consumer cannot read
    one as a definite string and get undefined at runtime.
  - `describeEnv()` returns a serialisable report of what is configured, what is
    missing, and which feature each gap disables. It never returns a value — a
    setup page that echoes a secret is worse than no setup page.
  - `createDb()` accepts an absent connection string and returns a handle that
    throws a typed error naming `DATABASE_URL` and `.env.local` on first query,
    rather than crashing at import with "cannot read property select of null".
  - The generator writes a ready-to-run `.env.local`, mounts ClerkProvider only
    when Clerk is configured, and ships a `/setup` page reading the same schemas
    boot validation uses — so it cannot drift the first time a package is added.
  
  The key-mode assertion is untouched. A live key still refuses to run outside
  production, in every environment, and neither `SKIP_ENV_VALIDATION` nor listing
  that key as deferrable can switch it off.

## 0.4.0

### Minor Changes

- A signed-in user now always has a local row, so local development works.
  
  The `users` row is created by the Clerk webhook, and a webhook needs a public
  URL — which localhost is not. On a laptop you signed in successfully, no row was
  ever written, every `currentPrincipal()` returned null, and the app treated you
  as a stranger while Clerk's UI showed you as signed in. There was no error to
  search for.
  
  `currentPrincipal` now mirrors the user from the session it already holds, and
  mints their personal workspace. Deliberately NOT gated on NODE_ENV: webhook
  delivery is best-effort everywhere, and a dropped delivery in production leaves
  a paying customer permanently locked out of a product they can see. The webhook
  still keeps the row fresh; this only guarantees it exists. The unique index on
  (identity_provider, external_id) makes the two safe to race, and a soft-deleted
  row is never resurrected.

## 0.3.1

### Patch Changes

- A clean first build.
  
  - `middleware.ts` becomes `proxy.ts`, Next 16's rename. The old name still works
    and warns on every single build, which is exactly the kind of noise you learn
    to scroll past — and then miss the warning that matters.
  - Pins `turbopack.root` to the generated project. Next walks up looking for a
    lockfile, so a project created below another one infers the wrong workspace
    root and warns forever.

## 0.3.0

### Minor Changes

- The generated app can now actually call its own API.
  
  - Adds `src/trpc/client.tsx` (typed React client + provider, wired into the root
    layout) and `src/trpc/server.ts` (RSC caller). Without these the server route
    existed and no component could reach it — `@trpc/react-query` was a dependency
    with nothing importing it.
  - Both clients are created inside `useState` initialisers. A module-level
    QueryClient is shared across every request the server handles, so one user's
    cached data can render for the next.
  - Authorization failures are never retried: the answer will not change, and
    retrying turns one 403 into four in the log.
  - Adds `tsx` (the seed script is run, not built) and `server-only`, plus a
    `db:seed` script — `scripts/seed-roles.ts` told you to run `pnpm tsx` with tsx
    absent from devDependencies.

## 0.2.0

### Minor Changes

- The generator now wires the whole base.
  
  - Re-exports a schema for EVERY installed package that owns a table. It omitted
    `ai`, `email` and `observability`; `drizzle.config` points at that one file, so
    their tables were absent from every migration — the app compiled, booted, and
    failed on the first insert against a table nobody created.
  - Composes an env fragment per installed package, and asks only for variables
    those packages declare. It listed `RESEND_FROM_EMAIL`, which nothing reads,
    while `EMAIL_FROM`, which is required, went unmentioned and the app refused to
    boot.
  - Admin shell as copied source, layered additively. Overlays collide loudly
    rather than overwriting a base file. The permission checklist has three states
    per row — inherit / allow / deny — because a checkbox cannot distinguish
    "inherited from the template" from "set for this person", and sealed rows say
    so instead of silently refusing to stick.
  - Stripe webhook route implementing the full claim protocol, including
    release-on-failure — the step whose absence wedges an event forever.
  - `--model`, `--admin`, `--tenant-noun`, `--ai`, `--email` make it scriptable,
    and reject an unknown value rather than silently defaulting.
  - Seeds role templates idempotently, and never rewrites a template someone has
    customised.

## 0.1.0

### Minor Changes

- The generator. `npx create-adminigloo-app <name>` emits a Next.js project with
  auth, tenancy, permissions, tRPC and the environment contract already wired.
  
  - Answers resolve at generation time into a different set of files and
    dependencies. Nothing becomes a conditional in the emitted app.
  - Plans every file before writing any, so a failure leaves an empty directory
    rather than a half-generated project that looks complete.
  - Non-interactive whenever stdin is not a TTY, so it cannot hang inside CI
    waiting on a prompt nobody can answer.
  - Only depends on packages that are actually published — a generated project
    whose first `pnpm install` 404s is worse than one missing a feature.
  - Writes `SCAFFOLD.md` recording every answer and the packages installed, so a
    later fork can be diffed against the version that produced it.
