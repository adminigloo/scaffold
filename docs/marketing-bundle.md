# The marketing-pro bundle: what "add marketing pro" means

> **A sibling of the SEO & AEO bundle, not a replacement for it.** [docs/seo-bundle.md](seo-bundle.md) covers search and AI-assistant visibility; this doc covers paid advertising — the browser pixels, their server-side backup copy, the daily spend import, and the feed that lets Meta/Instagram and Google list your products. Installing the client pixels alone (the `ads` feature) and calling it "ads are live" is how two reviews in a row (the event app and the card shop, December 2026) spent their first pages on a tracker that waited for a banner click — 7 of Traildek's 21 paid orders had no recorded source, because there was no server-side backup send to catch what the browser missed.
>
> **A former gap in this repo, now closed:** `docs/seo-bundle.md` is linked from several package READMEs (`@adminigloo/analytics`, `@adminigloo/seo`, `@adminigloo/seo-reports`, `@adminigloo/audience`, `@adminigloo/aeo`, `@adminigloo/search-console`) — the file itself, `docs/seo-playbook.md`, and `scripts/seo-doctor` have now been ported into this repo from the `millatix/kit` repo, this repo's predecessor, with every `@millatix`/`millatix` name translated to `@adminigloo`/`adminigloo`. Every one of those READMEs' links now resolves.

Everything below is one bundle. Treat it as one install, the same way the SEO bundle is.

## The bundle

| Piece | Package / subpath | What it gives | Status |
| --- | --- | --- | --- |
| Browser ad pixels | `@adminigloo/analytics/ads` | Meta, Google, TikTok and Pinterest tags that load nothing until an ID is set; US visitors on unless they opt out, everyone else asked first, Global Privacy Control honoured; `<PrivacyChoicesLink>` for the footer; `<AdConversion>` sends each sale/sign-up/lead once, by event ID | Published (the `ads` feature, create-app 0.49) |
| Server-side conversions | `@adminigloo/analytics/server-conversions` | The SAME event, sent a second time from the server (Meta CAPI, TikTok Events API, GA4 Measurement Protocol) with the SAME event ID the browser used, so an ad blocker, Safari's ITP or a dropped request on the visitor's side doesn't erase the sale. Idempotent, consent-gated, never throws; `getServerConversionStatus()` + `<ServerConversionsPanel>` show what's configured and what's actually sent, without ever printing a token | New, this bundle |
| Ad tag IDs, admin-editable | `@adminigloo/analytics/ads` (`AD_TAG_FIELD_RULES`, `toPublicAdIds`) + `server-conversions` (`getAdTagIds`/`saveAdTagIds`) | Per-field format validation, a master on/off switch, and a non-production guard that keeps test traffic out — stored per tenant, so a companies app can give each company its own pixel IDs instead of one shared env var | New, this bundle |
| Ad spend import + ROAS | `@adminigloo/analytics/ad-spend` | A daily, read-only (`ads_read`) pull of Meta's own campaign/ad spend into `analytics_ad_spend_daily`, plus manual entry for TikTok/Google/Pinterest (no API import yet for those); `getPaidCampaigns()` + `<PaidCampaigns>` join it to the kit's own visit/conversion attribution by UTM name, with a first/last-touch toggle and CSV export | New, this bundle |
| Readiness checklist | `@adminigloo/analytics` (`getMarketReadiness`, `<MarketReadiness>`) | The gate: nothing above is trusted for a real ad spend decision until this shows no FAIL. Already built (analytics 0.7); this bundle is the first thing to actually wire it into an overlay — see "A fixed gap" below | Wired by this bundle |
| Catalog feed | `@adminigloo/seo/catalog-feed` | `toCatalogRow()`/`toCatalogCsv()`, pure and generic — your own product query maps into a `CatalogFeedItem`, this formats the CSV Meta/Instagram Shop and Google Merchant Center both read from ONE feed URL | New, this bundle |
| Domain verification | `@adminigloo/seo` (`SiteVerificationInput.facebookDomain` / `.pinterest`) | The two extra `<meta>` tags Meta Business and Pinterest check before they'll trust a catalog feed or an ad on this domain, sitting beside the existing Google/Bing/Yandex tags | New, this bundle |

One `create-app` flag turns all of it on at once:

```bash
pnpm dlx @adminigloo/create-app my-shop --marketing-pro --store
create-app add marketing-pro   # on an existing project
```

`--marketing-pro` **implies `--ads`** (`adsOn()` in `answers.ts`) — you cannot have the server-side copy of an event the browser never fires. Every secret it needs is optional; with none of them set, every send and every import is skipped, said so on the `/admin/marketing` page, and never throws. The catalog feed only generates (`app/feeds/catalog.csv/route.ts`) when the project also has a catalog — `--store`, or a `--model one-time`/`both` business model (`hasCatalog()`); a project that only sells plans has nothing for a product feed to describe, so it's left out, not stubbed.

## The admin report that proves it

One page, **`/admin/marketing`** (`staff.marketing_pro.view` to see it, `staff.marketing_pro.manage` to change ad tag IDs or add manual spend), in this order:

0. **Market Readiness** (`<MarketReadiness>`) at the top — the same checklist `/admin/analytics` shows at its own top (section 0 of the SEO & AEO report). It's shown in both places on purpose: `/admin/analytics` is where it belongs in the SEO playbook's phase order, and `/admin/marketing` is where someone deciding whether to spend more money actually is. Only rendered when `--analytics` is also installed — without it there's no visit/conversion data to check readiness against, and the page says so plainly instead of a blank space.
1. **Ad tag IDs** (`<AdTagSettingsForm>`, inside `MarketingProAdminForms`) — Meta pixel, GA4 measurement ID, Google Ads ID + its purchase/sign-up/lead conversion labels (one per `AdConversionKind` the browser tag and server-side send both fire), TikTok pixel, Pinterest tag, each validated against `AD_TAG_FIELD_RULES`'s regex before it saves, with each Google Ads label's own rule: it's rejected on its own, without the Ads tag ID beside it.
2. **Ad spend** (`<AdSpendPanel>`, same forms component) — Meta's import status (configured / last ran / imported through which date), and a manual-entry form for TikTok/Google/Pinterest spend (no API import for those yet — see "What's still manual" below).
3. **Server-side conversions** (`<ServerConversionsPanel>`) — per platform: token set / not set (never the value), pixel ID set / not set, and the last N conversion attempts with status and skip reason (`no-consent`, `no-public-id`, `no-secret`, `internal-or-test`, `too-old`) — so "why didn't this sale show up in Meta" has an answer on this page, not a guess.
4. **Paid Campaigns / ROAS** (`<PaidCampaigns>`, only with `--analytics`) — platform → campaign → ad, spend joined to visits and (optionally) your own recorded conversions by UTM name, first/last-touch toggle, CSV export.

Every section that has nothing yet says so in plain words — none of it is invented, and a FAIL anywhere in Market Readiness means don't trust the numbers below it yet.

### A fixed gap, while we're here

`getMarketReadiness`/`<MarketReadiness>` have existed in `@adminigloo/analytics` since 0.7 and are documented in the SEO bundle (its own section 0) and `.claude/skills/add-seo/SKILL.md` (phase 10) — but until this bundle, **no overlay anywhere rendered them** (confirmed by grepping every overlay for `MarketReadiness` with zero hits before this change). `overlays/analytics-admin/app/admin/analytics/page.tsx` now calls it; `app/admin/marketing/page.tsx` (this bundle) calls it again with the same 30-day window. Both leave `expected` (the app's own paid-order/sign-up counts) unset — the kit has no orders table of its own, so that line degrades to "manual" exactly as `readiness.ts` already handles, rather than inventing a fake per-app number. Wire your own counts in once you have commerce/signups: `analytics.getMarketReadiness({ ...query, expected: { purchase: <paid orders this range>, sign_up: <new accounts> } })`.

## Setup checklist

1. **Install.**
   ```bash
   create-app add marketing-pro
   # or at generation time:
   pnpm dlx @adminigloo/create-app my-shop --marketing-pro --store
   ```
   Re-running `add` on a project that already has it behaves like any other feature: `FeatureAlreadyPresentError` if nothing changed, `ProjectBehindError` if the pinned version moved on. (A single `ADDABLE_FEATURES` entry — `marketing-pro` → `includeMarketingPro` — not a special multi-feature wrapper; see "What's still manual" below for why that's the honest description.)
2. **Database, on preview before production.** `add` doesn't run migrations for you. `@adminigloo/analytics`'s `sql/` folder has the full schema and the `upgrade-X-to-Y.sql` step for whichever version this bundle pins (`analytics_ad_conversions`, `analytics_ad_tags`, `analytics_ad_spend_daily` — all tenant-scoped, none of them new tables you need to design). Run it against the **preview** database first, then production, **before** the code that reads them deploys — the same order rule the SEO bundle's own database step already states, because a deploy that reads a table that doesn't exist yet is the one way to turn "add a package" into a 500.
3. **Secrets, in the hosting provider only — never on this computer, never in a file, never in the shell.** Nine optional env vars, none of them required to deploy:

   | Env var | What it's for |
   | --- | --- |
   | `META_CAPI_ACCESS_TOKEN` | Meta's Conversions API access token — the server-side copy of a sale/lead/sign-up. |
   | `META_CAPI_TEST_EVENT_CODE` | Meta's test-event code, **only while testing**. Never left set once real ads run (diverts every real sale to Meta's Test Events tool instead of counting it). |
   | `TIKTOK_EVENTS_ACCESS_TOKEN` | TikTok's Events API access token, same job. |
   | `TIKTOK_EVENTS_TEST_EVENT_CODE` | Same caution as Meta's. |
   | `GA4_API_SECRET` | GA4 Measurement Protocol's server-side secret, keyed to the `NEXT_PUBLIC_GOOGLE_TAG_ID` (`G-…`) already set for the browser tag. |
   | `META_AD_ACCOUNT_ID` | Meta's ad account id (with or without `act_`), for the daily ad-spend import. Read-only (`ads_read`) — can't spend anything. |
   | `META_MARKETING_ACCESS_TOKEN` | The `ads_read` system-user token for that same import. |
   | `NEXT_PUBLIC_FACEBOOK_DOMAIN_VERIFICATION` | Meta Business's domain-verification tag value — checked before Meta lets ads or a catalog feed link to this domain. |
   | `NEXT_PUBLIC_PINTEREST_DOMAIN_VERIFICATION` | Pinterest's domain-verification tag value — checked before Pinterest trusts a saved Pin's rich metadata from this domain. |

   Plus the four browser-pixel env names the `ads` feature already added (`NEXT_PUBLIC_META_PIXEL_ID`, `NEXT_PUBLIC_GOOGLE_TAG_ID`, `NEXT_PUBLIC_TIKTOK_PIXEL_ID`, `NEXT_PUBLIC_PINTEREST_TAG_ID`) — those can instead live in `/admin/marketing`'s ad tag form (step 4) once a project is multi-tenant, since an env var can't differ per company.
4. **Update the privacy policy BEFORE turning on ad tags or email matching — never after.** The policy text has to be correct on the day the first pixel or hashed-email send fires, not eventually (see "Privacy" below). Concretely, before step 5's save: add each platform you're about to turn on to the subprocessor disclosure, and, if you intend to turn on "Send hashed email for matching" in the same sitting, say so in the same place the policy already describes the server-side copy. `scripts/marketing-doctor` (below) checks this mechanically once the code is wired, but it can't write the policy text for you.
5. **Ad tag IDs, in admin.** Open `/admin/marketing`, paste the pixel/tag IDs your platform accounts gave you (step-by-step below), save. Each field is validated on save; a Google Ads purchase label, sign-up label or lead label with no Ads ID beside it is rejected, not silently dropped. **"Send hashed email for matching" is a separate, off-by-default switch on the same page** — leave it off until the privacy-policy step above is actually done; turning it on sends a SHA-256 of the customer's email, plus their IP address and browser, to Meta and TikTok's server-side conversion sends.
6. **Verify.** `/admin/marketing` itself is the check: Server-side conversions shows each platform's token as set, Ad spend shows "Meta import: on" after its first scheduled run, and Market Readiness shows no FAIL before you call any of this "live". "Should be sending" is not evidence; a conversion attempt row with status `sent` is. If you turned hashed-email matching on, confirm a sent row's platform receipt — never the stored policy text alone — before trusting match-quality numbers in Meta/TikTok's own dashboards.

## Platform runbooks

Every step below is an owner-only click unless marked **[code]** — there is no account, token or payment detail Claude Code can create or type on your behalf. Every gotcha here was actually hit building or running this bundle on a real app (Traildek, December 2026) or designing it (the review that found the event app's contradiction below); none of it is theoretical.

### Meta (Business Manager, ad account, pixel, Conversions API, ad spend, catalog, Instagram Shop)

1. **Business portfolio.** Create it, or use the one you have. **No `|` in the name** — Meta rejects it outright (a portfolio named `traildek | Hike Cards` had to be renamed to `traildek`). Add a **business contact email** to the portfolio early: Meta requires one on file before it will let you generate a Conversions API access token at all, and this is easy to miss until the token step fails for no obvious reason.
2. **Ad account.** Create one under the portfolio. Its **currency and time zone can never be changed later** — pick them right the first time (a US business usually wants USD and its own time zone, not UTC). Connect it to your Page and Instagram account.
3. **Pixel / dataset.** Create one under Events Manager, named for the site. This is the ID that goes in `NEXT_PUBLIC_META_PIXEL_ID` (browser) — the SAME pixel ID the server-side `META_CAPI_ACCESS_TOKEN` sends to, which is why `AdTagSettingsForm` only asks for the ID once.
4. **Domain verification.** Add the domain under Business Settings → Brand Safety → Domains. Meta gives you a `facebook-domain-verification` meta-tag value — that's `NEXT_PUBLIC_FACEBOOK_DOMAIN_VERIFICATION`. Verification can take a little while to go from "pending" to "verified" after the tag is live; don't assume failure in the first few minutes.
5. **The Conversions API access token — three gotchas, in order:**
   - You need that business contact email on the portfolio (step 1) before Events Manager will let you generate a token at all.
   - When generating it, Events Manager offers an option to enable it **"with Dataset Quality API"** or **"without Dataset Quality API"**. **Choose without.** The Quality API option is **irreversible** once accepted — there is no way back to the simpler token later.
   - Events Manager will also offer, separately, its own **"Conversions API with Meta"** one-click auto-connect, which would have Meta pull conversions from your site itself (reading your pixel events, or in some setups your e-commerce platform's own data). **Decline it.** This bundle sends its own consent-aware server events through `sendServerConversion()`, already gated on the same visitor choice the browser pixel honours; Meta's own auto-connect bypasses that consent gate entirely and would send the same event twice — once from your server, once from Meta's own side-channel.
   Put the generated token in `META_CAPI_ACCESS_TOKEN` in the hosting provider. **Never leave `META_CAPI_TEST_EVENT_CODE` set once real ads are running** — it is meant for the short window where you're checking Events Manager's Test Events tool shows your sends; leaving it set after that silently removes every real purchase from Meta's real event count while still showing them in Test Events, which looks like everything is fine right up until you check the real numbers.
6. **The spend-import token — a different, narrower token for a different job.** Ad spend import is a read, not a conversion send, and needs its own system-user token, built this way:
   - Create a Meta app under the portfolio, with the **Marketing API** use case.
   - Create a system user, give it the ad account with **"View performance"** access only (not "Manage campaigns" or anything broader — this token can never be used to spend money, by design).
   - Assign the app to that system user with the **"Test app"** role (not a live/production app role).
   - Generate the system-user token with **only the `ads_read` permission**, and set it to **never expire** — this code has no refresh-token flow, so an expiring token means a silent future outage of the spend import with no retry.
   - Put it in `META_MARKETING_ACCESS_TOKEN`, and the ad account id (with or without `act_` — `resolveMetaAdSpendConfig` accepts either) in `META_AD_ACCOUNT_ID`.
7. **The non-discrimination policy.** Meta requires accepting its housing/employment/credit non-discrimination advertising policy once per ad account before it will run most ad types. One-time, owner's click.
8. **Catalog (Commerce Manager).** Once `/feeds/catalog.csv` is deployed and reachable, create a catalog in Commerce Manager from that feed URL. Meta re-reads it on its own schedule (hourly, in practice) — you don't push to it, it pulls.
9. **Instagram Shop** rides the SAME catalog — no separate feed or code. In Commerce Manager: accept the **Seller Agreement** (this has to be the business owner's own click; it's a legal agreement Claude Code should never accept on anyone's behalf), then finish the Shop checklist: a **shipping profile** and a **checkout URL** (where IG sends a buyer who taps "Shop now"). Submission goes to Meta's review queue; approval isn't instant.
10. **Billing — four things that aren't obvious until they happen:**
    - Funds prepaid into one ad account **cannot be moved to another** ad account under the same portfolio. If you fund the wrong account, that money is stuck there until spent or refunded.
    - **Requesting a refund of unused prepaid funds closes the ad account.** Don't request one on an account you intend to keep using.
    - Meta's own **AI billing-support assistant can claim a restriction that Account Quality doesn't show at all** (a real case: it claimed "Card Verification Required" with no such option anywhere in the card menu, and Account Quality showing no issues). If that happens, ask explicitly for **escalation to a human reviewer** — don't accept the bot's explanation as the final word, and don't spend time hunting for a setting the bot named that doesn't exist in the UI.
    - A refund case, once escalated, can take **1–2 business days** for a human review before it's actioned. Plan around that, not around an instant turnaround.

#### Building the first ad

1. Campaign objective: **Advantage+ sales** (or your platform's current name for automated-placement conversion campaigns), optimizing for **Purchase** (or whichever event this bundle is actually sending).
2. **Location is a hard control, not a suggestion.** Set it to exactly where you want to spend (a state, a metro, a country) and explicitly **untick "reach people interested in your locations"** — left ticked, Meta will also show your ad to people merely interested in that place, not physically there, which is rarely what a real-world or shipping-limited business wants.
3. **Interests are suggestions, not a target list you build from your own product's keyword list.** Meta's interest catalog won't have hyper-specific entries (a specific trail, a specific park's own named interest) — pick the closest broad interests it actually offers and accept that it's approximate.
4. **Turn OFF every "creative enhancement" toggle**: text improvements, "enhance call-to-action", video touch-ups, "add video effects". They rewrite your ad copy and video automatically; leave them on and the ad you approved is not the ad that runs.
5. **Never apply Meta's AI-generated image suggestions on a product ad.** They invent product content that doesn't exist (a real case: AI-generated "companion images" showed made-up trail cards with trail names that aren't in the actual product) — this is a direct liability for any business whose ad must depict the real product.
6. **Switching "Ad setup" between "use an existing post" and "create ad" wipes the destination URL, URL tags, and the "optimize website destination" setting.** If you switch after setting those, re-enter all three — don't assume they survived the switch.
7. Paste your **URL tags** (the UTM string — see "UTM rules" below) into the ad's URL Parameters field as one string, exactly as built; don't split it into Meta's individual "campaign/content/term" sub-fields, which use Meta's own macro names, not yours.
8. Under ad enhancements, leave only **"Add details to ad layout"** and **"Relevant comments"** on; everything else (including the creative-enhancement toggles from #4) off.
9. **Test budgets prove tracking works, not that the ad is profitable.** A small, short, geographically narrow first campaign's job is to confirm pixel events, server-side conversions, and ROAS attribution all actually fire and join correctly — not to judge return on spend. Don't scale a campaign because a tiny test budget "worked"; scale it once Market Readiness and a few days of real Paid Campaigns data say so.
10. **Never leave a `*_TEST_EVENT_CODE` env var set while real ads run** — repeated here because it's the single easiest way to lose a day of real conversion data without an error ever appearing anywhere.

### Google (GA4, Google Ads, Merchant Center, Search Console)

1. **GA4 property + Measurement Protocol API secret.** Create (or use) a GA4 property and web data stream; its Measurement ID (`G-…`) is `NEXT_PUBLIC_GOOGLE_TAG_ID` for the browser tag. Under the stream's Measurement Protocol API secrets, create one — that's `GA4_API_SECRET`, used by the server-side send keyed to the same `G-…` id.
2. **Google Ads conversion action(s).** Create one per event this bundle actually fires — Purchase, Sign-up and/or Lead — each giving you a conversion ID (`AW-…`, the same one every time) and its own label. All four values go in the ad tag form (`googleAdsId`, `googleAdsPurchaseLabel`, `googleAdsSignUpLabel`, `googleAdsLeadLabel`) — any label is rejected by `AD_TAG_FIELD_RULES` if entered without the matching Ads ID, since a label means nothing without its conversion action. **Server-side Google Ads enhanced conversions / offline conversion import are NOT part of this bundle** — `sendServerConversion`'s backup send covers Meta CAPI, TikTok Events and GA4 Measurement Protocol only; a Google Ads conversion runs from the browser tag alone (via `toGoogleAdsConversions`/`<AdTags googleConversions>`), with the same ad-blocker/ITP exposure the server-side sends exist to patch for the other three platforms. A future pass that wants Google Ads' own server-side matching needs its Enhanced Conversions or offline-import API wired separately; nothing here attempts it.
3. **Google Merchant Center — reuses the SAME feed as Meta's catalog, no second file.** Create a Merchant Center account, add the same `/feeds/catalog.csv` URL as a scheduled fetch. Merchant Center additionally requires a **`google-site-verification` meta tag** on the site before it will trust the feed's domain — **a client-side Google Analytics/Ads tag does NOT satisfy this**; it's a separate verification step through Search Console or Merchant Center's own site-ownership flow, and skipping it is a common, confusing reason a correctly-formatted feed still gets rejected.
4. **Search Console** (if `@adminigloo/search-console` is also installed): verify the domain, submit the sitemap. Not required for ads to run, but required for the "Pages on Google" section of the SEO & AEO report, and worth doing in the same sitting since you're already verifying domain ownership for Merchant Center.

### TikTok

1. Create a TikTok Pixel under TikTok Ads Manager's Events tool; its ID goes in the ad tag form (`tiktokPixelId`) — this drives both the browser tag and, once set, the server-side TikTok Events API send (same pixel ID, same pattern as Meta).
2. Generate an **Events API access token** under the same pixel's settings; put it in `TIKTOK_EVENTS_ACCESS_TOKEN`.
3. A test event code works the same way as Meta's: `TIKTOK_EVENTS_TEST_EVENT_CODE`, **only while testing**, never while real ads run.
4. **The event name this bundle sends for a purchase, `CompletePayment`, has not yet been independently verified against TikTok's own event catalog on a live account.** It matches TikTok's documented standard-event name as of this writing, but confirm it actually shows up correctly in TikTok's Events Manager debugging view the first time you wire a real pixel — don't assume it's right just because the code compiles.

### Pinterest

1. Create a Pinterest **Tag** under Ads Manager; its ID goes in the ad tag form (`pinterestTagId`).
2. Domain verification: Pinterest gives you a `p:domain_verify` meta-tag value — that's `NEXT_PUBLIC_PINTEREST_DOMAIN_VERIFICATION`. Required before Pinterest will trust rich metadata (price, availability) on a Pin that links to this domain.
3. Pinterest has no server-side Conversions-API-equivalent in this bundle yet and no ad-spend import — both are manual-entry only (the Ad Spend panel's manual form) until a future pass adds them.

## Privacy

**The privacy policy must name every ad partner you've turned on, and disclose the server-side purchase/lead/sign-up record, BEFORE that platform's pixel or server-side send goes live — never after.** This is not a theoretical rule: a real app's shipped Privacy Policy said, in writing, "we do not share it with advertisers" and "we do not use advertising cookies" while its team was actively planning to turn on exactly that. Wiring the code first and fixing the policy text "later" is backwards — the policy has to be correct on the day the first pixel fires, not eventually.

Concretely, before enabling any platform above:
- The privacy page names each platform you've turned on (Meta, Google Ads, TikTok, Pinterest) and what it gets — the pages visited, and the conversion record once marketing-pro's server-side copy is on.
- **Hashed email, IP and user agent are their OWN, separate disclosure — not implied by "server-side copy."** `analytics_ad_tags.send_hashed_email` (`AdTagSettingsForm`'s "Send hashed email for matching" switch, `/admin/marketing`) is off by default; the server-side copy of the event itself runs without it. Only once that switch is turned on does a send include a one-way hashed email plus the IP address/browser that ride with it — and only then does the policy need to say so. Turning the switch on before the policy says so recreates exactly the gap this section opened with.
- The subprocessor disclosure grows with the platform, not duplicates it: one entity ("Meta"), two channels (browser pixel + server-side copy) named together, not a second row that just repeats "ad tags."
- `scripts/marketing-doctor` (below) checks this mechanically for any platform whose pixel env name is wired in code, and for `send_hashed_email`/the switch being on while the policy text still reads like nothing is shared — it is not a substitute for a lawyer reading the actual policy text, only a safety net against shipping code and forgetting the words.

**The consent model this bundle assumes** (the one actually shipped and tuned against a real undercounting bug — a baseline of 160 banner interactions produced only 101 counted visits before the fix):
- **US visitors:** analytics and ad pixels run from the first page, unless the visitor clicks Reject or their browser sends Global Privacy Control (GPC) — an opt-out model.
- **Reject or GPC:** recorded only as anonymous page views — no cookie, no ID, never tied to a session, an order, or a conversion send. The server-side conversion sender's own consent gate (`adRequestFacts`) reads the same signal from request headers/cookies, so a GPC visitor who happens to buy anyway still never gets a server-side conversion sent for them, matching the browser pixel's own silence.
- **EU/UK visitors:** an explicit opt-in model — nothing beyond strictly necessary functionality runs until they choose, and only Accept turns on pixels and tracking.
- **Do not change this model (US opt-out / EU opt-in / GPC-and-Reject-is-anonymous-only) without the business owner's explicit, written say-so.** It was chosen deliberately, after measuring the cost of the stricter alternative.

## Ready to market gate

Reuse the SEO playbook's own phase-10 gate — don't invent a second one:

- `<MarketReadiness>` shows no FAIL, on both `/admin/analytics` and `/admin/marketing`.
- Every ad tag you've turned on has its matching domain-verification tag live (Meta, Pinterest) or its own verification step done (Google's `google-site-verification`, separate from any ad tag).
- The privacy page already names every platform turned on (see above) — checked, not assumed.
- `scripts/marketing-doctor --project .` shows no FAIL (below).
- At least one real server-side conversion has a `sent` status in `/admin/marketing`'s Server-side conversions panel for every platform you're about to spend real money on — "configured" is not the same claim as "proven to actually reach the platform."

## UTM rules

- **`utm_medium=paid_social` for every paid social ad** (Meta, TikTok, Pinterest). Leaving it off, or using a platform's own default click-tag format instead, makes the visit classify as organic `social` instead of `paid` — the Paid Campaigns report's whole join depends on `source_bucket='paid'`, and a mis-tagged link simply never shows up there, with no error anywhere to say so.
- **ROAS joins by NAME, not by platform ID — so campaign and ad NAMES must match, letter for letter, between your ad platform and your UTM tags.** `getPaidCampaigns()` matches a visit's `utm_campaign`/`utm_content` against the spend row's campaign/ad name through a normalized (case/space-insensitive) key, not the platform's own numeric campaign/ad IDs. If the ad platform's campaign is named `"UT - Hikers - Advantage+"` and the UTM string says `utm_campaign={{campaign.name}}`, Meta's own macro substitution keeps them identical automatically — but a hand-typed UTM campaign name that drifts from the ad's real name (a rename on one side, not the other) makes spend silently fail to join to visits, understating ROAS with nothing to flag it. Prefer the platform's own name-macro substitution (`{{campaign.name}}`, `{{adset.name}}`, `{{ad.name}}`) over hand-typed UTM values wherever the platform supports it, specifically because it can't drift.
- Full tag example (Meta): `utm_source=facebook&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_term={{adset.name}}&utm_content={{ad.name}}`.
- Catalog-feed and Merchant Center fields that describe your OWN business terms — shipping cost, handling time, return window, return policy text — are parameters your own product query passes into `CatalogFeedShipping`/`CatalogFeedOptions`, never hardcoded into a route file for one deployment. The same rule the rest of this kit already follows for prices and thresholds applies here: those numbers come from the host app's own settings, because they're true until the business changes its shipping or return policy, at which point a hardcoded value in a feed route is a second place that policy has to be remembered and changed.
- A catalog feed should only ever carry fields a project is comfortable making fully public — availability, price, a public product page link, public images. If a project's own catalog data includes anything proprietary (unlisted products, internal cost fields, anything not meant for a competitor to read), map only the public-safe subset into `CatalogFeedItem` in your own product query; `toCatalogRow()`/`toCatalogCsv()` format whatever you hand them; they can't tell proprietary from public for you.

## Pitfalls already hit (don't repeat them)

- **Marketing before the site was ready.** Two separate reviews (the event app and the card shop, December 2026) spent their first pages on a home page real visitors waited 6.6 seconds for, no ad tags at all, a tracker that waited for a banner click to fire (costing Traildek 7 of 21 paid orders' source data), no tagged links, no proof on the page, and nowhere to leave an email. The readiness checklist and the SEO playbook's phase 10 catch all of this first, before a single dollar is spent.
- **Meta's own "Conversions API with Meta" auto-connect, left enabled.** It double-sends (once from this bundle's consent-aware server event, once from Meta's own side-channel) and bypasses the consent gate entirely. Decline it every time, for every new Meta setup — see the Meta runbook above.
- **A `*_TEST_EVENT_CODE` left set after testing.** Diverts every real sale into that platform's Test Events tool while production numbers quietly show nothing, or show a steady number, is made of no real sales. Checked by `scripts/marketing-doctor`, but the real fix is never typing it into a production-targeted env scope to begin with.
- **ROAS's name-matching fragility** (see "UTM rules" above) — a silent, unflagged zero rather than an error when a campaign/ad name drifts between the platform and the UTM tags.
- **Token redaction in every error path.** `ad-spend.ts`'s `redactToken()` strips the access token out of any URL or error string before it's ever logged — every new log line touching a spend-import error needs to go through it, or a stack trace becomes the one place a token actually leaks.
- **The non-production guard.** `toPublicAdIds`'s `nonProduction` flag exists specifically to stop a preview deployment from sending real conversions or spending a real ad account's quota during a routine PR preview build. A project that wires ad tags without wiring this check through correctly will send test traffic as if it were real.
- **A missing domain-verification tag blocking a catalog or ad feature with no clear error.** Meta and Pinterest both fail this quietly from the project's side — the rejection shows up in their own dashboard, not as an error in this code. Add the tag before submitting anything to either platform's catalog/commerce tools, not after a confusing rejection.
- **Google Merchant Center rejecting a feed over site verification, not feed format.** A client-side GA/Ads tag does not verify a domain for Merchant Center; it needs its own, separate `google-site-verification` step (see the Google runbook above).
- **Guest review requests stay deferred — not part of this bundle, and not re-opened here.** `packages/reviews/README.md`'s "Not in 0.2" section already made this call on purpose (a ~1,300-line production reference subsystem, too risky to generalize untested); this doc's job is to not contradict it, only to point at it so a reader of the marketing bundle doesn't rediscover the gap as a surprise.

## What's still manual, and why

- **The CLI is one feature, not a wrapper around several.** An earlier design for this bundle assumed `--marketing-pro` would need a sequential wrapper that calls several existing single-feature `add()`s in a row (by analogy with how `--marketing` cascades several Answers defaults at generation time). That analogy didn't hold: `--marketing` is a generation-time default-setting flag, not an example of `add`, which is strictly one feature → one boolean, verified byte-for-byte against a fresh plan. `marketing-pro` ships as exactly that: one new `ADDABLE_FEATURES` entry (`"marketing-pro"` → `includeMarketingPro`), same as every other feature — no new wrapper command, because the existing model already does the job without widening a tested invariant.
- **Ad spend import exists only for Meta.** TikTok, Google Ads and Pinterest spend is manual entry (the Ad Spend panel's form) until each platform's own API is wired — a real, future piece of work, not a design gap; the `analytics_ad_spend_daily` table's `level: "manual"` row type already supports it today.
- **Catalog feed and domain verification are code-complete but not yet exercised by an automated check against a live platform's real feed-ingestion behavior** — both were built and tested against the formats Meta/Google/Pinterest document, and against one live app's working feed, but each platform's own crawler/review queue is the real final check, and it is not fast (hours to a day, in practice).
- **GA4 Measurement Protocol has one fewer independent proof than Meta/TikTok.** Both Meta and TikTok's server-side sends have now been built and run on two independent apps; GA4's pattern has one. It still ships — the payload builder is fully unit-tested and inert until `GA4_API_SECRET` is set — but treat a first GA4 rollout with a little more scrutiny on the first live send than Meta or TikTok's.
- **TikTok's `CompletePayment` event name is unverified against a live account** — see the TikTok runbook above. Confirm it in TikTok's own Events Manager debugging view on the first real send, not from this doc alone.
- **Google Ads has no server-side send at all, for any of the three events (purchase, sign-up, lead).** `sendServerConversion` covers Meta CAPI, TikTok Events and GA4 Measurement Protocol — Google Ads conversions run from the browser tag only (`toGoogleAdsConversions`/`<AdTags googleConversions>`), with the same ad-blocker/ITP exposure the other platforms' server-side copy exists to patch. Google Ads' own **Enhanced Conversions** (hashed first-party data attached to the browser hit) and **offline conversion import** (a batch upload keyed to the GCLID) are both real fixes for that gap and both out of this bundle's v1 — a future pass, not a design oversight.
- **No "one command turns everything on" naming beyond `marketing-pro` itself.** The name `marketing` was already taken (the landing/pricing-site overlay feature) and `ads` was already taken (the client-pixel-only feature) before this bundle existed, which is exactly why this bundle is `marketing-pro` and not either of those — if you're searching this repo's history for an earlier draft under `ad-ops`, `conversions`, `growth` or `performance-marketing`, those were candidate names considered and dropped before `marketing-pro` shipped.

## Checking it: `scripts/marketing-doctor`

```bash
node scripts/marketing-doctor/marketing-doctor.mjs --project .
```

A static, no-network, no-key check of a project's own files for the five marketing-pro mistakes most likely to actually happen (see `scripts/marketing-doctor/README.md` for the full detail on each):

1. An ad tag is wired (Meta or Pinterest) with no matching domain-verification env name.
2. An ad tag is wired for a platform the privacy content never names.
3. An ad tag, or marketing-pro's hashed-email-matching switch, is present in the project's own code while the privacy content flatly denies sharing data with advertisers or using advertising cookies.
4. A `*_TEST_EVENT_CODE` carries a real value in a file the project would actually ship (`vercel.json`, a committed `.env`/`.env.production`).
5. marketing-pro's ad-spend cron route exists but `vercel.json` never schedules it.

Exit code 1 on any FAIL — wire it into CI the same way `pnpm check:names` already is, or run it by hand before calling marketing-pro "set up."

It is NOT `scripts/seo-doctor` (the SEO & AEO bundle's own doctor, a live-site checker — see `docs/seo-bundle.md`) and it makes no live HTTP request to the deployed site — every one of its checks is a config/wiring mistake a build can't catch, not something a live page fetch would reveal.
