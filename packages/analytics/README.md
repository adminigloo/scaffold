# @adminigloo/analytics

> **Part of the SEO & AEO bundle.** "Add SEO from the igloo" means all of `@adminigloo/seo`, `@adminigloo/seo-reports`, `@adminigloo/analytics` with `@adminigloo/audience`, the Search Console pull (not packaged yet) and the "SEO & AEO" admin report. See [docs/seo-bundle.md](../../docs/seo-bundle.md) before installing any one of them.

First-party, cookieless traffic analytics for an app's own site, kept in the app's own Postgres. It answers four questions:

- **Where visitors came from:** search, AI assistants by name, social, email, campaigns.
- **What they read and clicked.**
- **How fast the pages loaded:** Core Web Vitals.
- **Which crawlers read the site:** AI assistants, AI search and AI training crawlers, search engines.

With [`@adminigloo/audience`](../audience/README.md), staff, testers, automation and named people are left out of every report. Numbers they already polluted are cleaned without rewriting a row.

**0.3: every company's websites, one deployment.** A platform with many businesses counts each one's visits apart: its pages on the platform, and its own website through a site key and a one-line snippet. Each company reads its own numbers through company-scoped handlers and a drop-in screen, with its own team left out. See [Every company's websites](#every-companys-websites-03).

**0.7: ready to market.** The ad tags an app needs before its first ad (`./ads`: Meta, Google, TikTok, Pinterest, with the visitor's choice and each sale sent once), and the readiness checklist for the SEO & AEO page (`getMarketReadiness` and `<MarketReadiness>`): speed per landing page, visits counted, sales with a source, campaigns, ad IDs, Search Console. See [Ready to market](#7-ready-to-market-07) and [Ad tags](#8-ad-tags-07).

**0.8: a bare `fbclid` is social, not paid, and printed QR codes get a short link.** Facebook and Instagram add `fbclid` to every outbound link, ads or not, so a visit carrying only that click id is now social (or follows the referrer) instead of always reading as paid — see [Ad click ids and printed QR codes](#ad-click-ids-and-printed-qr-codes-08). The ad opt-out cookie now lasts 400 days, Chrome's cap on any cookie, instead of 365. A new `./qr` entry turns a printed `/q/<slug>` code into a tagged, same-site link.

It ships seven entry points:

| Entry | What it is | Runs |
| --- | --- | --- |
| `@adminigloo/analytics` | `createAnalytics` (the beacon endpoint, conversions, the crawler log, maintenance and every report), the source and AI-engine classifiers, `reclassifySources`, and the 0.1 free functions (deprecated) | Server |
| `@adminigloo/analytics/schema` | `defineAnalyticsTables({ prefix })` and the default tables (`analyticsSessions`, …) to add to your Drizzle schema | Server |
| `@adminigloo/analytics/crawlers` | `classifyCrawler(userAgent)`, dependency-free, so a request proxy can test a user agent without loading the database layer; `KNOWN_CRAWLERS` and `ROBOTS_CONTROL_TOKENS`, the same list with each bot's robots.txt tokens (what @adminigloo/seo builds robots.txt from); `isPrivateAddress(ip)` and `isOwnTraffic(request)`, so your own tests and local requests never land in the crawler log as a bot's real read | Server or edge |
| `@adminigloo/analytics/client` | `<AnalyticsBeacon>`, the opt-out switch, `useAnalyticsVisit`, `describeThisVisit` | Browser (`"use client"`) |
| `@adminigloo/analytics/dashboard` | Report components (KPI cards, trend chart, tables with CSV export, crawler panel, vitals, heatmap, health strip, 0.7's readiness checklist `<MarketReadiness>`), and 0.3's drop-in screens: `<WebsiteTraffic>`, `<WebsitesSettings>` and their transport (`createAnalyticsTransport`) | Browser (`"use client"`) |
| `@adminigloo/analytics/ads` | 0.7: `<AdTags>`, `<AdConversion>` and `trackAdConversion`, `<PrivacyChoicesLink>`, `<AdChoiceBanner>`, and the choice itself (`adsAllowed`, `setAdChoice`, `adRuleFor`) | Browser (`"use client"`) |
| `@adminigloo/analytics/qr` | 0.8: `createQrShortLink`, a pure, generic short-link for a printed `/q/<slug>` code | Server or edge |

## What each install gets you

| You install / import | You get | You wire yourself |
| --- | --- | --- |
| `@adminigloo/analytics` + `./schema` + `./client` | Visits, page views, clicks, conversions (client and server side), Web Vitals, sources and campaigns, AI traffic by engine, every report, the public snapshot, the crawler log, retention | The tables in your schema and a generated migration (you run it). A `POST` route that calls `handler.handle(req)`, and `<AnalyticsBeacon>` in your layout. `recordCrawlerHit` in your proxy or middleware, or from `after()` in a route if your proxy does no database work. A daily `runMaintenance()`. A page that calls the reports. |
| `+ @adminigloo/audience` | Staff, testers, automation and named people left out of every report, with `includeInternal` per call. History cleaned by rule and restored exactly when a rule is removed. "Excluded: N (staff X, automation Y)". `markVisitorInternal` for a device's signed-out visits of about the last 48 hours | The audience's four tables and its rules UI (its README). `onSession` on the handler, which calls `audience.observe(...)`. `audience` on `createAnalytics`. A "These are my visits" button that calls `markVisitorInternal`. |
| `+ ./dashboard` | The report components | The page, and its data from the reports |
| The crawler half only (an app with its own visitor analytics) | Which AI and search crawlers read which pages, verified where the operator publishes its ranges. Reports: `getCrawlers`, `getRecentAiReads`, `getAiCoverage`, `getTrackingSince` (every other report reads the session tables and throws) | Two tables (`crawlerHits` and `sites`), exported by name under a prefix such as `aig_analytics_`, never `export *`. `recordCrawlerHit` with the request's IP and `crawlerVerifier: true`, from your proxy or from `after()`. `runMaintenance({ crawlersOnly: true })`. See [The crawler half alone](#the-crawler-half-alone-an-app-with-its-own-visitor-analytics). |
| `./crawlers` only | `classifyCrawler` in a proxy | Nothing |
| 0.3: `createAnalyticsAdminHandlers` + `createAnalyticsPublicHandlers` | Every company's own numbers and websites: the site register (`addWebsite`, `listWebsites`, `updateWebsite`, `removeWebsite`), a public site key per website and the snippet that carries it, the beacon that counts a website only from its own addresses (`siteResolver`), one report per company (`buildWebsiteReport`), "these are my visits", route tables (`ANALYTICS_ADMIN_ROUTES`, `ANALYTICS_PUBLIC_ROUTES`) and a permission fragment (`analytics.view`, `analytics.manage`) | The routes that mount the handlers, your `resolveTenant`, `authorize` and (optionally) `websiteLimit`, `timeZone`, `ownPages` seams, and the migration (`sql/upgrade-0.2-to-0.3.sql`) |
| `+ ./dashboard`'s `<WebsiteTraffic>` and `<WebsitesSettings>` | The whole website screen, drop-in: range, website filter, the left-out line and "count everyone", visits, sources (search and AI assistants by name), pages, other sites, AI crawlers; the websites with the line to paste; "these are my visits" | A page that renders them with `createAnalyticsTransport({ baseUrl })` — or your own transport over server actions or tRPC, fed by `buildWebsiteReport` |

### Not included

Say these out loud before anyone assumes otherwise:

- **No cookies and no cross-day identity, unless you opt in.** A visitor is one visitor within a day: the key is an HMAC of IP, user agent and tenant under a salt deleted the day after next. "Returning visitors", cohorts and lifetime value are not possible, by design. The one exception is yours to make: if your `onSession` returns an `actorKey`, a signed-in person's visits are linkable to each other for as long as sessions are kept (see [the three session columns](#leaving-your-own-people-out)).
- **No consent banner for the visit count.** No cookie is set, so none is needed for analytics in most places: never put the beacon behind a banner click, or the visitors who ignore the banner, and their sales, go uncounted (an earlier app, December 2026). Global Privacy Control and Do Not Track are honoured by dropping the request, at the beacon and in `recordConversion` when you pass the request's `headers`. The ad tags (0.7) are different and carry their own choice. Not legal advice.
- **No staff filter of its own, and no lasting mark for a signed-out device.** Who is internal is `@adminigloo/audience`'s job. With no audience configured nothing is filtered, and the reports give 0.1's numbers. On this package's cookieless key (the audience's `visitorIds: "rotating"`) a device's key changes every day, so:
  - a signed-in staff page view marks that device's key for that day, and its signed-out visits that day go too;
  - `markVisitorInternal` reaches back about 48 hours (today's and yesterday's keys) and covers the rest of today;
  - the audience's "Mark this browser" (`markVisitor`) and device links refuse rotating ids;
  - a device that never signs in (a tester's phone, a QA laptop with no account) can only be left out by a network or user-agent rule, or dropped in the browser by the beacon's local opt-out (`?analytics=off` on that device) or `disabled`;
  - the beacon sends no `internal` flag.
- **Crawler verification only where the operator publishes its ranges:** OpenAI (GPTBot, OAI-SearchBot, ChatGPT-User), Perplexity (PerplexityBot, Perplexity-User), Google (Googlebot, GoogleOther), Microsoft (Bingbot) and Apple (Applebot). Every other bot is always recorded unverified: ClaudeBot, Claude-User, Claude-SearchBot, Meta-ExternalFetcher, MistralAI-User, DuckAssistBot and the rest. Their counts are User-Agent claims.
- **No import of an existing crawler log.** An app that already logs crawlers in its own table keeps those rows where they are; a backfill into `crawlerHits` is a one-off script of your own. The package's kinds (`ai-assistant`, `ai-search`, `ai-training`, `search`, `social`, `seo-tool`, `other`) are its own, so map your tiers onto them, and your existing crawler queries and tests are yours to move.
- **The primitives carry no include-internal toggle or excluded line.** `<WebsiteTraffic>` (0.3) has both; beside the primitives, use `@adminigloo/audience/ui`'s `IncludeInternalToggle` and `ExcludedNote`.
- **No crawler counts for a company's own website.** Crawlers don't run the snippet, so they are counted only where this deployment serves the page (a company's pages here, through `recordCrawlerHit`). The screen says so when a website of its own is picked.
- **No Core Web Vitals from the snippet.** The measuring library is not loaded on someone else's website; the React beacon still measures this deployment's own pages.
- **No SEO reports or AI-citation tracking per company.** Auditing a company's pages and asking AI assistants whether they cite it are the next chunk (`@adminigloo/seo-reports`, `@adminigloo/aeo`). Book-a-call per company comes after.
- **No first- or last-touch attribution, funnels across sign-up, or sign-up sources.** The source is the visit's first touch. Analytics 0.3 adds the rest.
- **No Google Search Console, AEO citation tracking or SEO audit.** Those are separate packages (Search Console is not built yet). The audit's own crawler is recorded, and left out of the crawler reports by default.
- **No Google AI Overviews or AI Mode attribution.** Those visits arrive as `google.com` and count as Search; a referrer cannot tell them apart.
- **No routes and no cron.** You mount the handlers in your own routes and call `runMaintenance` from your own job. Migrations: generate them with drizzle-kit, or run the plain SQL this package ships (`sql/analytics-0.4.0.sql`, `sql/upgrade-0.3-to-0.4.sql`, `sql/upgrade-0.2-to-0.3.sql`).
- **No rollups.** Every report reads raw rows (13 months by default). That is why a newly excluded person disappears from history at once.
- **No crawler history kept forever by default.** Crawler rows are deleted after `limits.retentionDays` (395) like every other row. Raise it to keep them longer.
- **No MySQL.** Postgres only (Neon, any Postgres; the tests run on PGlite).

## Install

The package is private, published to GitHub Packages. Add the scope to your project's `.npmrc` (commit this line, it holds no secret):

```
@adminigloo:registry=https://npm.pkg.github.com
```

Your token goes in your **user-level** `~/.npmrc`, never in the repo:

```
//npm.pkg.github.com/:_authToken=<a GitHub token with read:packages>
```

```bash
npm install @adminigloo/analytics@0.3.0   # pin exactly
```

A vendored tarball works the same way (`"@adminigloo/analytics": "file:vendor/adminigloo-analytics-0.3.0.tgz"`). Build it with `pnpm pack` in `packages/analytics`; `pnpm` rewrites the workspace dependencies to real versions. Its dependencies are `@adminigloo/db`, `@adminigloo/license` and `web-vitals`, so the registry token is still needed for those two `@adminigloo` packages.

Peer dependencies are `drizzle-orm ^0.45` and `zod ^3.25 || ^4`; `./client` and `./dashboard` also need `react ^18 || ^19`. `@adminigloo/audience` is an **optional** peer (`^0.2` since analytics 0.3: a website filter on the excluded line needs its `IS NULL` row filter), never a dependency: pass its instance in, and analytics uses it by shape. That shape is checked strictly, so an audience release whose API no longer fits fails to compile instead of failing at runtime. CommonJS consumers get the `.d.cts` types, and ESM consumers the `.d.ts`.

## Past visits brought in from records (0.4)

A business moving here from another tool brings its visit history, so its
numbers don't start at zero. Server-side only — no route takes it; call it
from a staff-only import job:

```ts
const out = await analytics.importVisits({
  tenantId,
  visits: [
    { key: "ga-row-1", at: "2026-06-14T15:00:00Z", path: "/pricing", source: "https://www.google.com/", visitor: "ga-client-123" },
    { key: "ga-row-2", at: "2026-06-15T09:00:00Z", path: "/", source: { utmSource: "newsletter", utmMedium: "email" }, visitor: "ga-client-456", userId: "u_42" },
  ],
});
// { imported: 2, alreadyImported: 0, refused: [], trackingSince: 2026-06-14T15:00:00.000Z }
```

- **Once per key.** `key` is the importer's own id for the visit, unique per
  company: the same file imported twice brings each visit in once.
- **The audience still decides what counts.** The old tool's visitor id is
  hashed with the company before it is stored (never kept as given), so the
  same id is the same visitor, and every report leaves an imported visit out
  exactly as it would a live one. With `userId`, the audience's rules about
  people (the company's own team) are applied to it.
- **Tracking since** moves back to the earliest visit brought in, never
  forward.
- **Refused per visit, in words:** a date in the future, before 2000, or older
  than `limits.retentionDays` (the daily maintenance would delete it), a
  website that isn't the company's, a missing key, visitor or page. At most
  1000 visits a call.

Upgrading from 0.3: run `sql/upgrade-0.3-to-0.4.sql` (one nullable column and
its index; safe twice), or `pnpm db:generate` in a create-app project.

## Upgrading from 0.2

**Code: nothing has to change.** A handler built with `tenantId` and `allowedHosts` works as before; every report takes the same query, and a query without `siteId` reads every website of the tenant.

**Migration: one column, one table, run it yourself.** `sql/upgrade-0.2-to-0.3.sql` (or `drizzle-kit generate`, which produces the same):

```sql
ALTER TABLE "analytics_sessions" ADD COLUMN IF NOT EXISTS "site_id" text;
CREATE INDEX IF NOT EXISTS "analytics_sessions_tenant_site_idx" ON "analytics_sessions" ("tenant_id", "site_id", "started_at");
CREATE TABLE IF NOT EXISTS "analytics_websites" ( … );   -- the site register, see the file
```

Existing sessions keep `site_id` null, meaning "the tenant's own pages here" — exactly what 0.2 recorded — so every number is the same after the upgrade. Under another prefix, replace `analytics_` in the file. A fresh install without drizzle-kit runs `sql/analytics-0.4.0.sql`.

**What behaves differently:**

| Change | Why |
| --- | --- |
| A beacon with neither an `Origin` nor a `Referer` is dropped before anything is read | It has no page behind it; 0.2 dropped it a step later |
| A visit is matched to a live session within its website: the same person on a company's own site and on its pages here is two visits | Each website's numbers are its own |
| `recordConversion` asks the tenant's audience about the visit (`classifyActor`), with the new `userId` | A conversion by your own staff used to count as a customer's unless the app remembered to ask |
| The audience peer is `^0.2` | The website filter on the excluded line (`siteId: null`) needs audience 0.2's `IS NULL` row filter |
| The dashboard's words are plainer: "never" is "not yet", "first period" is "nothing to compare yet", "small sample" is "only a few so far", "claimed"/"verified" are "not confirmed"/"confirmed", and the health strip's lines say "Last page view", "Counting since" | An owner reads these screens, not an analyst |
| `addWebsite` runs in a transaction (count, duplicate check and insert under one lock) | Adds sent at once could all slip under a plan's limit |

## Upgrading from 0.1

**Code: nothing has to change.** Every 0.1 function (`createAnalyticsHandler(options)`, `recordConversion(db, …)`, `getOverview(db, query)`, …) still works. Each is a thin wrapper over a default instance per `db` object, with the 0.1 tables, the default limits, no audience and no license. They are deprecated and will be removed in 1.0. A test (`site-compat.integration.test.ts`) makes the founder site's 0.1 calls, in the same shapes, against 0.2.

**The 0.1 functions never see your instance.** Once you build `createAnalytics({ db, audience, license })`, `getOverview(db, q)` still counts staff and testers and is never license-gated, while `analytics.getOverview(q)` leaves them out and is gated. Move every call to the instance in the same change that wires the audience, or one page will show two different numbers.

**Migration: three columns.** Regenerate your migration (`drizzle-kit generate`) and run it yourself. From the 0.1 tables, drizzle-kit 0.31 produces exactly:

```sql
ALTER TABLE "analytics_sessions" ADD COLUMN "internal_reason" text;
ALTER TABLE "analytics_sessions" ADD COLUMN "actor_key" text;
ALTER TABLE "analytics_sessions" ADD COLUMN "classifier_version" integer;
```

The columns are nullable with no default, so no row is rewritten. Every other name is identical to 0.1's, and a snapshot test pins each table, column, default, key and index name against migration 0025. If you add the audience, its four `aig_audience_*` tables come in the same migration.

**What behaves differently for a 0.1 caller:**

| Change | Why |
| --- | --- |
| The site's own SEO audit (`AdminIgloo audit`) no longer appears in the crawler reports: bot list, kinds, top paths, AI reads and coverage | It inflated the `seo-tool` count and the top paths. The rows are still recorded; `includeInternal: true` shows them. |
| New sessions store `classifier_version = 2`. Microsoft 365 Copilot (`copilot.cloud.microsoft`), AI Studio, NotebookLM, Duck.ai, Qwen, Kimi and Pi, and the Claude, Perplexity, Gemini and Copilot Android apps, are now "AI assistants" (they were "Referral") | The classifier learned them. Run `reclassifySources` once to move history the same way. |
| `openai.com` and its subdomains other than `chat.openai.com` (the community forum, help centre and API platform), and `deepseek.com` other than `chat.deepseek.com`, are now "Referral" (0.1 called them "AI assistants") | Every subdomain of a listed host matches, so 0.1 counted developer forums and docs as ChatGPT and DeepSeek answers. `reclassifySources` moves history back out. |
| `AI_ASSISTANT_DOMAINS` and `AI_ASSISTANT_UTM_SOURCES` are readonly arrays (0.1: fixed tuples). Their element type is still the literal union, without `"openai.com"` and `"deepseek.com"` | They are derived from `AI_ENGINES` now. Code that used a tuple's length or position as a type breaks; `(typeof AI_ASSISTANT_DOMAINS)[number]` still works. |
| A failure the beacon swallows (it still always answers 204) goes to `onError`, which defaults to `console.warn`, at most once a minute for the same failure | 0.1 dropped it silently, so a broken database looked like no traffic |
| A beacon body is capped in **bytes** (`maxBodyBytes`, 4096). A declared `Content-Length` over the cap is never read. | 0.1 read the whole body, then compared its length in characters, so a non-ASCII body up to twice the cap got through |
| The salt and "tracking started" caches belong to the instance (per `db` object for the 0.1 functions), not to the process | Two table sets in one process no longer share them |

**Once, after upgrading:** `await analytics.reclassifySources({ tenantId })`. It is idempotent and safe to run on a large table.

## Wiring it into an app (the reference site's shape)

### 1. Tables

```ts
// src/db/schema.ts — spread into your Drizzle schema, then `drizzle-kit generate`
export * from "@adminigloo/analytics/schema";      // analytics_* (0.1 names)
export * from "@adminigloo/audience/schema";       // aig_audience_* (if you use the audience)
```

`defineAnalyticsTables({ prefix })` builds the set under another prefix (lower-case letters, digits, underscores, at most 32 characters). Every table, index and constraint name comes from it. Two sets can live in one database, so an app that already has an `analytics_sessions` of its own uses `aig_analytics_`. A foreign-key name Drizzle would derive past Postgres' 63-character limit gets a short form instead: `aig_analytics_page_views_session_fk`. The default prefix never does this.

Under a prefix, **export the prefixed tables by name** and never `export * from "@adminigloo/analytics/schema"`: that line also exports the default set (`analyticsSessions` → `analytics_sessions`), which collides with an app's own tables of those names. Pass the same `tables` to `createAnalytics` **and** to `audienceSessionsSource`:

```ts
// db/schema/aig-analytics.ts
import { defineAnalyticsTables } from "@adminigloo/analytics/schema";
export const aigAnalytics = defineAnalyticsTables({ prefix: "aig_analytics_" });
export const aigAnalyticsSessions = aigAnalytics.sessions; // …and each other table you migrate, by name
```

| Table (`analytics_…`) | Holds |
| --- | --- |
| `sessions` | One row per visit. It holds the daily visitor key, landing path, referrer host, UTM tags and which ad click id was present. It also holds the source bucket, country, device, browser, OS, the counters, and the three 0.2 columns. |
| `page_views`, `events` | Each page and each click, outbound link, conversion or Web Vital, by session |
| `crawler_hits` | Crawler requests per (bot, path, 10 minutes), with a hit counter and whether the claim was verified |
| `salts` | Today's and yesterday's random salt |
| `rate` | The ingest's hourly throttle counters |
| `sites` | When tracking began, per tenant |
| `annotations` | Dated notes for the trend chart |

### 2. The instance

```ts
// src/server/site-analytics.ts
import "server-only";
import { createAnalytics, audienceSessionsSource } from "@adminigloo/analytics";
import { createAudience, createDrizzleAudienceStore } from "@adminigloo/audience";
import { db } from "@/db";

export const ANALYTICS_TENANT = "site";

export const audience = createAudience({
  store: createDrizzleAudienceStore({ db }),
  secret: process.env.AUDIENCE_SECRET!,
  tenantId: ANALYTICS_TENANT,
  visitorIds: "rotating",                                        // the cookieless key changes daily
  sessions: audienceSessionsSource({ tenantId: ANALYTICS_TENANT }), // count exactly the rows the reports read
  // under a prefix: audienceSessionsSource({ tenantId, tables }) — without `tables` it names analytics_sessions
  isInternal: (user) => (user.isStaff ? "staff" : false),
  getUser: (id) => loadUser(id),
});

export const analytics = createAnalytics({
  db,
  audience,                                  // leave out to filter nothing (0.1's numbers)
  license: {
    key: process.env.ADMINIGLOO_LICENSE_KEY,
    publicKey: process.env.ADMINIGLOO_LICENSE_PUBLIC_KEY,
    mode: process.env.ADMINIGLOO_LICENSE_MODE as "off" | "warn" | "enforce" | undefined,
  },
  crawlerVerifier: true,                     // check crawler claims against published IP ranges, cached per instance
});
```

| `createAnalytics` option | Default | What it does |
| --- | --- | --- |
| `db` | required | Any Drizzle Postgres handle: Neon, node-postgres, PGlite, a transaction |
| `tables` | the 0.1 names | `defineAnalyticsTables({ prefix })` |
| `audience` | none: no filter | The `createAudience(...)` instance, or `(tenantId) => instance \| null` for one per tenant |
| `limits` | `DEFAULT_LIMITS` (0.1's) | See [Limits](#limits) |
| `license` | none: ungated | See [License gate](#license-gate) |
| `excludeBots` | `["AdminIgloo audit"]` | Bot names the crawler reports leave out unless `includeInternal`. `[]` shows every bot. |
| `crawlerVerifier` | none: rows recorded unverified | Your own `createCrawlerVerifier(...)`, or `true` for one this instance owns (range lists cached 24 hours) |
| `onError` | `console.warn`, at most once a minute per failure | Told about failures the ingest swallows, `(error, where)`. `where` is `beacon`, `onSession`, `onSession:write`, `onSession:reason`, `onSession:actorKey` or `license`. A reporter that throws is ignored. |

Each instance has its own caches: the salts, "tracking started", and the range lists of a verifier it owns. `invalidate()` drops the first two (after restoring a database, or between tests).

One audience instance carries one tenant: its `tenantId` must be the reports' `tenantId` (the founder's site uses `"site"` in production and `"site:local"` locally, so build the audience with the same `ANALYTICS_TENANT`). A report for any other tenant throws `AnalyticsError("invalid_config")`, because the audience's marks could never match it and staff would quietly count again. Give a function to `audience` if one deployment serves several tenants.

### 3. The beacon endpoint, with the audience at intake

```ts
// app/api/analytics/route.ts
import { auth } from "@clerk/nextjs/server";
import { isNonProductionEnv } from "@adminigloo/audience";
import { analytics, audience, ANALYTICS_TENANT } from "@/server/site-analytics";

const handler = analytics.createHandler({
  tenantId: ANALYTICS_TENANT,
  allowedHosts: ["adminigloo.com"],
  clientIp: (req) => req.headers.get("x-real-ip"),
  resolveCountry: (req) => req.headers.get("x-vercel-ip-country"),
  timeZone: "America/Denver",
  onSession: async (visit) =>
    audience.observe({
      visitorId: visit.visitorId,   // the visit's stored visitor key: what a device mark names
      sessionId: visit.sessionId,   // the visit's row id: what a visit-only mark (automation, a network) names
      userId: (await auth()).userId,
      host: visit.host,
      userAgent: visit.userAgent,
      headers: visit.headers,       // the smoke-test header, GPC/DNT for the link rule
      ip: visit.ip,                 // matched against network rules in memory, then dropped
      nonProduction: isNonProductionEnv(),
    }),
});

export const POST = (req: Request) => handler.handle(req);
```

**What the endpoint does, exactly:**

1. It answers **204 to everything**: a bad payload, a foreign origin, a bot, a privacy signal, a throttled network and a counted page view look the same, so there is nothing to probe. A non-`POST` gets 405.
2. It drops, before reading the body:
   - a request whose `Origin` (or `Referer`) host is not in `allowedHosts`
   - a request carrying `Sec-GPC: 1` or `DNT: 1` (`honorPrivacySignals`, default true)
   - an empty user agent
   - any user agent `classifyCrawler` recognises, including the site's own SEO audit
3. It drops a body larger than `limits.maxBodyBytes`, counted in **bytes**. A declared `Content-Length` over the cap is dropped without reading a byte, and a body that turns out longer stops being read as soon as it passes the cap. Then it drops a payload that fails the schema.
4. It throttles per network per hour: `maxHitsPerNetworkHour` requests and `maxSessionsPerNetworkHour` new visits.
5. A page view opens a visit, or continues one: same document first, else the same visitor key within 30 minutes. A visit takes at most `maxPageViewsPerSession` page views.
6. **After a page view is written, it calls `onSession(visit)` and waits up to `onSessionTimeoutMs` (default 3000) for it.**
   - The hook is never called for a dropped request, an event or a leave.
   - A hook that throws, or is still pending at the deadline, is passed to `onError`. The beacon still answers 204 with the page view recorded and no verdict. A hook is not cancelled at the deadline, and a later failure is reported too. A reporter that throws is ignored.
   - The hook may return the audience's reason (`"role"`, `"automation"`…) or `{ reason, actorKey }`. Each is checked before it is stored:
     - `reason` must be one word: `[A-Za-z0-9_.:-]`, at most 64 characters.
     - `actorKey` must look like a keyed digest: 40 to 128 characters of hex or base64url, such as the audience's `userKey(userId)` (43 characters) or an HMAC-SHA256 in hex (64). A Clerk id, a UUID, a numeric id or an email fails.
     - A value that fails is reported (`onSession:reason`, `onSession:actorKey`) without echoing it, and not stored. This is a sanity check, not a proof: a raw id that happens to be 40 or more such characters passes.
   - An `actorKey` is never stored for a request carrying GPC or DNT. That can only happen with `honorPrivacySignals: false`, and it matches the audience's rule of no link for an opted-out browser.
   - The first non-null answer wins. A session whose answer is already recorded is not written again.
   - A failed verdict write is reported as `onSession:write`. The page view stands.
7. Events (clicks, outbound links, vitals) and leaves never open a visit. A vital outside its plausible range is dropped.

`visit` carries `req`, `tenantId`, `sessionId`, `visitorId`, `isNewSession`, `path` (normalized as stored), `host`, `userAgent`, `headers` and `ip`. **The IP is in memory only:** analytics never stores it, and the audience matches it against network rules and drops it.

The beacon itself: `<AnalyticsBeacon />` from `./client` in your layout. It skips GPC, DNT, `navigator.webdriver` and a local opt-out (`?analytics=off`), and its `disabled` prop drops a visit in the browser.

With the audience, **signed-in** staff no longer need `disabled={staff}`: let their visits arrive and the audience marks them, which keeps an audit trail and an "include internal" view. On a cookieless site, know what such a mark covers:

- **That device's key for that day.** Everyone sharing the IP and user agent that day is left out with it: a household, an office behind one address, a mobile carrier's shared address with the same phone build. These are the people the cookieless model already counts as one visitor, and whose visits within 30 minutes already merge into one.
- **Not the device on other days.** Its signed-out visits on a day nobody signs in on it stay counted. See [Leaving your own people out](#leaving-your-own-people-out).

If your staff browse signed in from a network your customers also use (a co-working space, a shop's Wi-Fi), keep `disabled={staff}` as well.

### 4. Server-side conversions

```ts
const visit = await analytics.recordConversion({ tenantId, ip, userAgent, name: "call_booked", headers });
// → { sessionId, visitorId } for the visit it landed on, or null when there was none (a bot, a blocked beacon)
//   or the request opted out (Sec-GPC / DNT in `headers`, or `privacyOptOut: true`)
if (visit) after(() => audience.classifyActor({ ...visit, userId, headers }));
```

Pass the request's `headers`: an opted-out request then records nothing, as the beacon drops it. Without them, its conversion could land on another browser profile's visit that shares the IP and user agent. `honorPrivacySignals: false` counts it anyway, like the handler option of the same name.

### 5. The crawler log and the daily job

```ts
// proxy.ts — only once classifyCrawler (from ./crawlers) matched the user agent,
// and isOwnTraffic (also ./crawlers) says this isn't your own test or a local request.
// If your proxy does no database work, call it from after() in a route instead.
if (classifyCrawler(userAgent) && !isOwnTraffic(req)) {
  await analytics.recordCrawlerHit({ tenantId, userAgent, path, ip, country });
}

// the daily cron
await analytics.runMaintenance({ timeZone: "America/Denver" });
await audience.maintain();
```

`isOwnTraffic(request)` is true for: the explicit `x-test-traffic` header (send this from your own page tests, which often ask as a crawler to prove a route is reachable, and nothing else); an address `isPrivateAddress` recognizes — loopback, private-network or link-local, IPv4 or IPv6 — whether you pass it directly as `ip` or it is read from `x-real-ip` / `x-forwarded-for`; or, with no address known at all, a `localhost` or `*.localhost` Host header. `request` needs only `{ headers: { get(name) }, ip? }`, so it works with a Next `NextRequest`, a plain `Request`, or a small wrapper around Node's own `req.headers`. Skip this and a project's own tests will fill its crawler log: one sibling project's test run wrote 286,123 rows before this was caught.

`runMaintenance` does three things:

- It deletes salts older than yesterday, after which no stored key can ever be linked to anyone.
- It empties past throttle windows.
- It deletes sessions (with their page views and events) and crawler rows older than `limits.retentionDays`, in batches.

`{ crawlersOnly: true }` touches only the crawler rows, for an install without the session tables. Without it, such an install throws (the salts and sessions tables are missing).

### The crawler half alone (an app with its own visitor analytics)

An app with visitor analytics of its own can take just the crawler log, under its own prefix:

```ts
// db/schema/aig-analytics.ts — these two tables by name; NEVER `export * from "@adminigloo/analytics/schema"`,
// which would also export analyticsSessions → "analytics_sessions" and collide with the app's own.
import { defineAnalyticsTables } from "@adminigloo/analytics/schema";
const t = defineAnalyticsTables({ prefix: "aig_analytics_" });
export const aigAnalyticsCrawlerHits = t.crawlerHits;
export const aigAnalyticsSites = t.sites;

// lib/analytics/aig.ts
export const aig = createAnalytics({ db, tables: t, crawlerVerifier: true });

// where the app already captures crawlers — inside after(), so the proxy itself does no database work.
// Read the IP before after(): without it no claim can ever be verified.
const ip = (await headers()).get("x-real-ip");
after(() => aig.recordCrawlerHit({ tenantId: "acme", userAgent, path, ip, country }));

// an existing daily cron
await aig.runMaintenance({ crawlersOnly: true });
```

- **Two tables, not one.** Recording a hit also stamps "tracking since" in `sites`, a one-row table.
- **Reports that work:** `getCrawlers`, `getRecentAiReads`, `getAiCoverage` and `getTrackingSince`. Every other report (`getDailyTrend`, `getPublicSnapshot`, `getPipelineHealth`, `getAiAssistantTraffic`, `getOverview`…) reads the session tables and throws.
- **Retention:** crawler rows older than `limits.retentionDays` (395) are deleted. Pass `limits: { retentionDays }` to keep them longer.
- **Not migrated for you:** an existing crawler table's history (backfill it with your own script, or let it age out), your tier names (the package's kinds are `ai-assistant`, `ai-search`, `ai-training`…: OAI-SearchBot and PerplexityBot are `ai-search`), and the queries and end-to-end tests over your old table.

### 6. The admin page

```ts
const includeInternal = readIncludeInternal(searchParams);   // from @adminigloo/audience: the URL, never a stored setting
const query = { tenantId, ...lastDays(30, new Date(), zone), timeZone: zone, includeInternal };
const [overview, trend, ai, excluded] = await Promise.all([
  analytics.getOverview(query),
  analytics.getDailyTrend(query),
  analytics.getAiAssistantTraffic(query),
  analytics.getExcludedBreakdown(query),   // null without an audience
]);
```

### 7. Ready to market (0.7)

The checklist at the top of the SEO & AEO page, before any ad, outreach push or marketing report. It is the in-app half of the SEO playbook's phase 10 ([docs/seo-playbook.md](../../docs/seo-playbook.md#10-ready-to-market-before-any-ad-outreach-push-or-marketing-report)); the SEO doctor checks the code and the live pages.

```ts
const readiness = await analytics.getMarketReadiness({
  ...query,                                            // tenantId, the last 30 days, timeZone
  landingPages: ["/", "/pricing"],                     // where ads, posts and emails send people (default: the 3 busiest entry pages)
  expected: { purchase: paidOrders, sign_up: newAccounts },   // the app's own counts, same days, no free or test orders
  adTags: { meta: process.env.NEXT_PUBLIC_META_PIXEL_ID, google: process.env.NEXT_PUBLIC_GOOGLE_TAG_ID },
  searchConsole: { connected: gscConnected, lastPull },        // from @adminigloo/search-console
  extra: [{ step: "10.12", title: "AI answers can tell you apart", status: competitorsConfirmed ? "pass" : "manual", who: "owner", detail: "..." }],
});
```

```tsx
<AnalyticsScope>
  <MarketReadiness report={readiness} />
</AnalyticsScope>
```

| Line | Pass | Fail |
| --- | --- | --- |
| 10.1 each landing page's speed | Real visitors' largest content in 2.5 s or less for 3 in 4 loads (20 loads at least, `minSamples`), and no poor INP or CLS | Over 2.5 s, or a poor INP or CLS. Under 20 loads: waiting |
| 10.2 visits are being counted | A counted visit today or yesterday | Nothing counted, or nothing for over a week (2 to 7 days: waiting) |
| 10.3 each name in `expected` | 80% or more of the app's count came with a visit (visitors with Global Privacy Control are never traced) | Under 80%. Without `expected`: to do |
| 10.4 the ad IDs (only with `adTags`) | At least one ID set | No ID set: to do, owner only |
| 10.7 Search Console (only with `searchConsole`) | Connected, pulled in the last 3 days | Not connected, or a stopped pull |
| 10.8 campaigns | A tagged link brought a visit | None: to do |

Only counted reports are read, so the internal audience stays out of every line. `report.ready` is true with no FAIL line.

**In create-app projects (0.9, w7):** the `analytics-admin` overlay's `/admin/analytics` page now calls this and draws `<MarketReadiness>` at the top on its own, 30 days, `expected`/`adTags`/`searchConsole` left out (the kit has none of its own to offer generically — those lines read "to do" until a project wires them in, exactly as the table above says). Wire your own by passing them to the same `getMarketReadiness` call in `app/admin/analytics/page.tsx` once you have commerce/sign-ups, ad tags, or `@adminigloo/search-console` installed.

### 8. Ad tags (0.7; LinkedIn added 0.10)

The tags an app needs before its first ad, so a platform can tell which ads led to a visit or a sale. Ship them early: nothing loads until an ID is set.

```tsx
// The public layout (never admin or account pages): IDs from the environment.
import { AdTags } from "@adminigloo/analytics/ads";
<AdTags
  meta={process.env.NEXT_PUBLIC_META_PIXEL_ID}
  google={process.env.NEXT_PUBLIC_GOOGLE_TAG_ID}            // "G-..." and/or "AW-...", comma-separated
  tiktok={process.env.NEXT_PUBLIC_TIKTOK_PIXEL_ID}
  pinterest={process.env.NEXT_PUBLIC_PINTEREST_TAG_ID}
  linkedin={process.env.NEXT_PUBLIC_LINKEDIN_PARTNER_ID}
  googleConversions={{ purchase: "AW-123456789/AbCdEf", sign_up: "AW-123456789/GhIjKl", lead: "AW-123456789/MnOpQr" }}  // Google Ads conversion actions per AdConversionKind, when used — or build this from `./ads`' own `toGoogleAdsConversions(ids)` instead of typing it by hand
  linkedinConversions={{ purchase: "104012", sign_up: "104013", lead: "104014" }}  // LinkedIn's own per-kind CONVERSION RULE ids (not one shared pixel id — see below) — or `toLinkedInConversions(ids)` instead of typing them by hand
  privacyHref="/privacy"
  countsVisits                                              // ONLY when this site also runs ./client's visit count
/>

// The footer of every public page (the same countsVisits as <AdTags>):
import { PrivacyChoicesLink } from "@adminigloo/analytics/ads";
<PrivacyChoicesLink privacyHref="/privacy" countsVisits />

// The confirmation page, never for free, sample or test orders:
import { AdConversion } from "@adminigloo/analytics/ads";
<AdConversion kind="purchase" value={order.total} currency="USD" eventId={order.number} />
// or, from your own code: trackAdConversion("sign_up", { eventId: user.id })
```

Who gets them:

- **US visitors** (the `country` you pass, else the browser's time zone): on, unless they turn them off under "Your privacy choices".
- **Everyone else:** off until they press Allow on a small bar, which shows only there, only once an ID is set, and only until they answer. `banner={false}` leaves it out.
- **Never** with Global Privacy Control or Do Not Track, under automation (a test run is not a visitor), or with `disabled` (signed-in staff, a preview deployment).

**Meta's pixel sends only what the app sends (0.9.2).** It starts with `fbq("set", "autoConfig", false, id)` before `init`, so it adds no button clicks or page metadata of its own. Automatic advanced matching, where the pixel hashes what people type into forms, is a separate switch in Meta Events Manager (the pixel's Settings); turn it off there, since the privacy text never mentions form fields.

**`countsVisits`, on both `<AdTags>` and `<PrivacyChoicesLink>`:** pass it only when this site also runs the cookieless visit count (`./client` and its beacon). With it, the bar adds "Visits are counted without cookies either way." and the dialog opens with "This site counts visits without cookies, and that count never identifies you." Without it (the default), neither says anything about counting visits, so a site that installs `./ads` alone never claims a count it doesn't run.

The choice is one first-party cookie, `kit_ads`, for 400 days — Chrome's cap on any cookie, so "no thanks" doesn't quietly expire about five weeks early the way a plain year would. Turning the tags off tells each platform, clears their cookies and reloads the page. The cookieless visit count is separate: it never waits for this choice.

The tags load after the page has loaded and gone quiet, so they never hold back its own content (playbook 10.1). A conversion reported before then waits for them. Each conversion carries its event ID (`eventID` for Meta, `transaction_id` for Google, `event_id` for TikTok, Pinterest and LinkedIn), and the browser remembers the last 200 it sent, so a refreshed confirmation page sends nothing.

The events: purchase is Meta `Purchase`, Google `purchase`, TikTok `CompletePayment`, Pinterest `checkout`; sign_up is `CompleteRegistration`, `sign_up`, `CompleteRegistration`, `signup`; lead is `Lead`, `generate_lead`, `SubmitForm`, `lead`. **LinkedIn has no standard-event name of its own here** — each kind already has its own conversion rule (and therefore its own id), so `linkedinConversions[kind]` alone decides whether that kind fires on LinkedIn at all; leave a kind out and LinkedIn simply never tracks it, with no fallback the way GA4's standard event still fires beside a missing Google Ads label.

A suggested privacy-page paragraph (playbook 10.6), naming only the platforms you use: *"With your OK (in the US, unless you turn them off under Your privacy choices), ad tags from Meta and Google learn which of our ads led to a visit or a purchase: the pages you visit here and a purchase's value. They may use that to show you ads elsewhere. Turn them off at any time under Your privacy choices at the bottom of every page; if your browser sends Global Privacy Control, they never load."* Not legal advice: whoever owns the privacy policy reads it.

## Every company's websites (0.3)

One deployment, many businesses: each company's visits are counted under its own tenant id, from two places, and read through company-scoped handlers.

| Where the visit happens | How it is counted |
| --- | --- |
| The company's pages on your platform (`/t/{web address}`) | `<AnalyticsBeacon endpoint="/api/t/{web address}/website/v1/collect">`; the public handler's `resolveSite` names the company from the path and allows only your own host |
| The company's own website (greenacres.com, on Wix or WordPress) | The one line it pastes: `<script async src="https://app.example.com/api/w/v1/beacon.js" data-site="aws_…">`. The script posts to `collect?site=aws_…` beside itself; `analytics.siteResolver()` finds the website by its key and counts the visit only when the page is on one of the website's addresses |

### The site register

```ts
const website = await analytics.addWebsite({ tenantId: company.id, name: "Our website", domains: "greenacres.com, shop.greenacres.com", by: userId, limit: planWebsites });
// → { id, tenantId, name, domains: ["greenacres.com", "shop.greenacres.com"], siteKey: "aws_…", … }
websiteSnippet("https://app.example.com/api/w/v1/beacon.js", website.siteKey);
// → <script async src="…/api/w/v1/beacon.js" data-site="aws_…"></script>
await analytics.updateWebsite({ tenantId, id, name: "Green Acres" });   // the key never changes
await analytics.removeWebsite({ tenantId, id });                       // stops counting at once; history stays
```

- **Addresses** are normalised from what an owner types (`https://www.GreenAcres.com/contact` → `greenacres.com`); `www.` and the bare name both count. Up to 10 per website.
- **The key is public**: it is in the website's page source. It says *which* website, never *who may read*. A copied snippet on another site counts nothing, because that page is not on the website's addresses.
- **Every function is scoped to the tenant**: another tenant's website id is `null` (not found) for `findWebsite`, `updateWebsite` and `removeWebsite`. Only `websiteByKey` reads across tenants, because a key names its tenant; it is cached a minute per instance, misses included.
- **`limit`** (the company's plan's websites) refuses with `AnalyticsError("limit_reached")` and a sentence for the form (`websiteLimitSentence(limit)`). The count and the insert run in one transaction under a per-tenant advisory lock, so adds sent at the same moment can't all pass a limit of one.
- **No duplicates**: an address another of the tenant's active websites has is refused in words ("greenacres.com is already one of your websites (Main)."). Another tenant may register the same address; the beacon's address check keeps their counts apart.
- **`refuse`** (`{ hosts, local }`, on `addWebsite` and `updateWebsite`): addresses a website may not have — your app's own (its pages here are counted already) and, with `local: true`, a laptop's (`localhost`, `127.0.0.1`, `*.local`; `isLocalHost`). The handlers take it as `addressRules`; pass `local: true` on a deployed app.
- **`lastVisits(tenantId)`**: when each website last had a visit (its own pages under `null`), for a "Counting — last visit …" line.

### The company handlers

```ts
// app/api/app/[tenantId]/website/[...path]/route.ts
const { handle } = createAnalyticsAdminHandlers({
  analytics,
  resolveTenant: (req) => companyIdFromPath(req),                         // the id in the PATH, never the session's
  authorize: (req, permission, tenantId) => mayDo(req, permission, tenantId), // Response | false | { userId }
  timeZone: (tenantId) => companyZone(tenantId),                          // the company's days
  scriptUrl: "https://app.example.com/api/w/v1/beacon.js",
  websiteLimit: (tenantId) => planWebsites(tenantId),                     // optional
  ownPages: (tenantId) => ({ label: "Your pages on Lawnco", url: companyHomeUrl(tenantId) }),
  addressRules: { hosts: ["app.example.com"], local: true },              // optional: refused addresses
  clientIp: (req) => req.headers.get("x-real-ip"),                        // the same IP the beacon reads
});
export { handle as GET, handle as POST };

// app/api/t/[slug]/website/[...path]/route.ts and app/api/w/[...path]/route.ts
const { handle } = createAnalyticsPublicHandlers({
  analytics,
  resolveSite: analytics.siteResolver({ admit: (tenantId, req) => isTakingRequests(tenantId) }), // or by the path
  clientIp: (req) => req.headers.get("x-real-ip"),
  onSession: (visit) => audiences.for(visit.tenantId).observe({ … }),
});
```

| Route (`ANALYTICS_ADMIN_ROUTES`) | Permission | What |
| --- | --- | --- |
| `GET v1/report?days=7\|30\|90&site=all\|pages&includeInternal=1` | `analytics.view` | The report (`WebsiteReportWire`) |
| `GET v1/websites/{website}/report` | `analytics.view` | One website's report; another company's website is 404 |
| `GET v1/websites` | `analytics.view` | The websites with their snippets and last visit, whether this person may change them, and the plan's sentence once they are all used (`limitMessage`) |
| `POST v1/websites` | `analytics.manage` | Add one (`{ name, domains }`) |
| `POST v1/websites/{website}` | `analytics.manage` | Rename or change its addresses |
| `POST v1/websites/{website}/remove` | `analytics.manage` | Stop counting it |
| `POST v1/visits/mine`, `POST v1/visits/mine/undo` | `analytics.manage` | "These are my visits" for the device asking, and "count them again" |

`ANALYTICS_PUBLIC_ROUTES`: `POST v1/collect` (always 204) and `GET v1/beacon.js` (the snippet's script). A `resolveSite` answer may carry `pathPrefix` (`/t/green-acres`): then only pages at or under it count — for a site that is one part of your app's pages, so another company's page posting there counts nothing. With no `scriptUrl`, the websites list shows no line to paste and `onError` hears it once (a setup step, never a sentence on an owner's screen). `analyticsPermissions` is the fragment to spread into your company catalog: `analytics.view` (owner, admin, member, viewer) and `analytics.manage` (owner, admin). `analytics.view` ends in `.view`, so a closed plan keeps the numbers readable.

Errors are `{ error: { code, message } }` with a plain sentence: `forbidden` 403, `not_found` 404, `invalid` 400, `limit_reached` 409, `cross_site` 403 (a POST from another site), `unlicensed` 402.

### The report and the screens

`buildWebsiteReport(analytics, { tenantId, days, site, includeInternal, timeZone })` is everything the screen draws, as JSON: the headline numbers with their deltas, the trend, the eight sources, the search engines and the AI assistants by name, the pages read, other sites, the AI crawlers, the left-out line in words ("Left out: 12 visits (your team 10, automation 2).") and whether anything is arriving. A host with its own routes calls it directly.

```tsx
"use client";
import { createAnalyticsTransport, WebsitesSettings, WebsiteTraffic } from "@adminigloo/analytics/dashboard";
const transport = createAnalyticsTransport({ baseUrl: `/api/app/${company.id}/website` });
<WebsiteTraffic transport={transport} />      // a phone's width to a laptop's, light and dark
<WebsitesSettings transport={transport} />    // the websites, the line to paste, "leave this device out"
```

What the owner sees, in their words: each website says "No visits yet. Paste the line, then open your site once" until its first visit, then "Counting — last visit 5 min ago"; how to paste the line on WordPress, Wix, Squarespace or anything else ("or send it to whoever looks after your website"); "Stop counting" asks first and says that adding the site back means pasting a new line; a list that can't load says why with "Try again". "Leave out your own visits" gives a link per website that opens it with `?analytics=off`, so that phone or computer is left out from then on (the beacon's own first-party switch, kept on that device; `?analytics=on` undoes it), points an office to the internet-connection rule, and keeps "leave out today's visits from this device" for a device that already browsed. The numbers use plain labels: "Visits that stayed" (10 seconds or more, or 2 pages), "Took action" (shown once any conversion is recorded; `conversionsLabel` / `conversionsHint` rename it), "nothing to compare yet", "only a few so far", crawlers "confirmed" or "not confirmed"; a new company's trend starts the day it started counting.

Any object with a `report(request)` method is a transport, so the screen works over server actions or tRPC too.

### Per-company reports and the audience

Every report's query takes `siteId`: a website's id, `null` for the company's own pages here, or omitted for all of them. So does `recordConversion`: with `siteId` the conversion lands on the visit to that website, never on the same person's visit to another of the company's websites. Give `createAnalytics` one audience per company (`audience: (tenantId) => audiences.for(tenantId)`, `createAudiences` from `@adminigloo/audience` 0.2): each company's own team is left out of its own numbers only.

## Leaving your own people out

The audience decides who does not count and writes **marks**, which are never analytics rows. Analytics applies the marks at read time with the audience's `NOT EXISTS` predicate (`countedVisitorSql`). Nothing is rewritten, so:

- adding a rule (a person, a domain, a device) removes their visits from every report at once, history included;
- removing the rule restores the numbers exactly;
- `includeInternal: true` on a `ReportQuery` counts everyone, **for that one call**. Nothing stores it.

**Which reads apply the predicate.** The guard tests prove the list below covers every read of the visitor tables, down to each SQL statement each report sends ([The guard tests](#the-guard-tests)).

| Report | How |
| --- | --- |
| `getOverview`, `getDailyTrend` (visits), `getSources`, `getReferrers`, `getCampaigns`, `getBreakdown`, `getEngagementBySource`, `getActivity`, `getLandingPages`, `getAiAssistantTraffic` | On the session: its visitor key, its start time (a rule's "only from" date) and its id (a visit-only mark) |
| `getTopPages`, `getTopClicks`, `getEventVisits`, `getWebVitals` | Through the visit each page view or event belongs to |
| `getPublicSnapshot` | **Always**, whatever the caller passes. The founder checking the homepage must never be the homepage's numbers. |
| `getCrawlers`, `getRecentAiReads`, `getAiCoverage`, the trend's crawler line | Crawlers are not people. These leave out `excludeBots` (the SEO audit) unless `includeInternal` |
| `getPipelineHealth` | **Never.** It asks whether anything is arriving at all, and a staff page view proves that. |

**With no audience, nothing is filtered:** every report gives exactly what 0.1 gave. `getExcludedBreakdown` then returns `null`, so a dashboard shows no "Excluded" line rather than a misleading "0".

**`getExcludedBreakdown({ tenantId, from, to })`** returns the audience's `{ total, byReason, unit }` over this instance's sessions table and tenant. `total` is exactly the difference between `getOverview(q).visits.current` with and without `includeInternal`, and the parts add up to the total.

**How far back a rule reaches on a cookieless site.** The visitor key changes daily, so a mark on a device covers that device for that day. A person rule reaches the days the person was signed in (through the audience's links). Their anonymous visits on other days stay counted. Set `visitorIds: "rotating"` on the audience and its preview says so. Rules about one request (automation, a network, a non-production host) mark the session, and the session key is stable.

**A device mark is a mark on everyone behind that key that day.** The key is `HMAC(IP, user agent, tenant)` for one day, so a person reason that marks a device also leaves out anyone else with that IP and user agent that day: a household, an office behind one address, a mobile carrier's shared address with the same phone build. The cookieless model already counts them as one daily visitor. Keep `disabled={staff}` where staff share a network with customers.

### "These are my visits": a signed-out device, about 48 hours back

The founder browses the site signed out, from a laptop or a phone. No sign-in happens on it that day, so no rule can name it, and the audience's "Mark this browser" refuses rotating ids. `markVisitorInternal` marks that device's keys for **today and yesterday**:

```ts
// a server action behind a staff-only "These are my visits" button, pressed ON that device
const visit = await analytics.markVisitorInternal({
  tenantId: ANALYTICS_TENANT,
  ip: clientIp,                        // the same IP your handler's clientIp returns for this browser
  userAgent: headers.get("user-agent"),
  by: me.email,                        // for the audience's run history
  timeZone: "America/Denver",          // the handler's timeZone: the day the salts rotate on
});
// → { visitorIds: [today's key, yesterday's key], subjectsChanged: 2 }
```

- **What it covers:** the device's visits under those two keys, meaning yesterday's and today's so far, and the rest of today. They stop counting at once, history included, and `getExcludedBreakdown` counts them under `device`.
- **What it does not:** tomorrow, a different IP (a phone that moved from Wi-Fi to cellular has another key), or another browser on the device.
- **How it marks:** through the audience's `mark` (reason `device`), so each call writes audience run rows and is undone with `audience.unmark({ subjectKind: "visitor", subjectId })`. Call it from that button, not from the beacon. It is idempotent.
- **Who else it catches:** like any device mark, everyone sharing that IP and user agent on those two days.
- **Needs** an audience for the tenant (`invalid_config` otherwise). It never marks a crawler.

For a device that is never signed in to at all (a tester's phone), use a network rule if it has a fixed address, or the beacon's local opt-out (`?analytics=off` opened once on that device), which drops its visits in the browser and leaves no audit trail.

**The three session columns, exactly:**

| Column | Written when | Read by |
| --- | --- | --- |
| `internal_reason` | `onSession` returns a reason that is one word (`[A-Za-z0-9_.:-]`, at most 64). The first non-null answer of the visit wins | Nothing in the reports. It records what intake said, never a filter. If the audience later clears the mark (a customer restored), the session counts again while this column still says why it was once left out. |
| `actor_key` | `onSession` returns `{ actorKey }` that looks like a keyed digest (40 to 128 characters of hex or base64url), for example the audience's `userKey(userId)`, and the request carried no GPC/DNT. **Never derived by the package**, and anything else (a raw id, an email) is refused | Nothing in 0.2. Setting it makes a person's signed-in visits linkable for as long as sessions are kept, so leave it unset to stay fully cookieless. |
| `classifier_version` | Every new session: `SOURCE_CLASSIFIER_VERSION` (2) | `reclassifySources`. It is null for 0.1 rows. |

## AI assistant traffic

`aiEngineOf(input)` names the assistant a visit came from, or returns `null`:

```ts
aiEngineOf({ referrerHost: "chatgpt.com", utmSource: null });   // "chatgpt"
aiEngineOf("https://www.perplexity.ai/search/x");                // "perplexity" (a URL: only its host is read)
aiEngineOf("claude.ai");                                         // "claude" (a host)
aiEngineOf("chatgpt");                                           // "chatgpt" (a utm_source value works too)
aiEngineOf("https://www.bing.com/chat");                         // null: Bing, whatever the path says
```

It matches **hostnames only**: a registrable suffix, so `www.` and subdomains match and lookalikes never do. Because every subdomain matches, a host is listed only where the assistant **is** that host. `chatgpt.com` is listed and `openai.com` is not, since OpenAI's subdomains are its forum, help centre and API platform. `chat.deepseek.com` is listed, not `deepseek.com`. It also matches Android app packages (`android-app://com.anthropic.claude`) and exact, lower-cased `utm_source` values. A `utm_source` that names an engine wins over the host. It never reads a path.

| Engine | Hosts | `utm_source` | Android |
| --- | --- | --- | --- |
| `chatgpt` ChatGPT | chatgpt.com, chat.openai.com | chatgpt, chatgpt.com, chat.openai.com, openai | com.openai.chatgpt |
| `perplexity` Perplexity | perplexity.ai | perplexity, perplexity.ai | ai.perplexity.app.android |
| `claude` Claude | claude.ai | claude, claude.ai, anthropic | com.anthropic.claude |
| `gemini` Gemini | gemini.google.com, bard.google.com, aistudio.google.com, notebooklm.google.com | gemini, google_gemini, gemini.google.com, bard | com.google.android.apps.bard |
| `copilot` Microsoft Copilot | copilot.microsoft.com, copilot.cloud.microsoft | copilot, bing_copilot, copilot.microsoft.com | com.microsoft.copilot |
| `you`, `phind`, `poe`, `meta`, `mistral`, `deepseek`, `grok`, `duckai`, `qwen`, `kimi`, `pi` | you.com, phind.com, poe.com, meta.ai, chat.mistral.ai, chat.deepseek.com, grok.com, duck.ai, chat.qwen.ai, kimi.com, pi.ai | the host, and the bare name where unambiguous | none |

`m365.cloud.microsoft` is **not** an AI host. It is the whole Microsoft 365 app hub, where Copilot Chat is only a path (`/chat`), and the path is never read. Those visits stay "Referral" under that host. `copilot.cloud.microsoft`, AI Studio, NotebookLM, Duck.ai, Qwen, Kimi, Pi and the Android packages come from research and have not been checked against live traffic.

**What it cannot see:** Google AI Overviews and AI Mode, and Copilot answers inside Bing, arrive from `google.com` and `bing.com` and count as Search. Assistants that send no referrer and no UTM arrive as Direct.

`getAiAssistantTraffic(query, { landingPagesPerEngine = 5, pageLimit = 20 })` covers the visits in the `aiAssistant` bucket, filtered like every other report. It returns:

- `visits`: the total.
- `engines`: per engine, its visits, engaged rate, conversions and top landing pages, plus `assistantFetches`, the live fetches by that engine's own bot (ChatGPT-User, Claude-User, Perplexity-User, MistralAI-User, DuckAssistBot, Meta-ExternalFetcher) in the range.
  - Those are User-Agent **claims**: anyone can send `ChatGPT-User`. `assistantFetchesVerified` counts the ones whose IP was inside the operator's published ranges.
  - Only OpenAI and Perplexity publish ranges for their assistant bots, so for Claude, Mistral, Duck.ai and Meta this is always 0. It also needs a crawler verifier (`crawlerVerifier: true`).
- `pages`: each landing page with its visits by engine, beside the assistant fetches of that page (`assistantFetches`, `assistantFetchesVerified`, and `fetchesByBot` with `hits` and `verifiedHits` per bot). For example: "ChatGPT-User fetched /pricing 14 times (9 verified), and 6 visits came from ChatGPT".

### Reclassifying history

```ts
await analytics.reclassifySources({ tenantId }, { dryRun: true });
// { scanned: 1840, changed: 12, changes: [{ from: "referral", to: "aiAssistant", sessions: 12 }], version: 2, dryRun: true, complete: true }
await analytics.reclassifySources({ tenantId });
```

It re-runs the classifier over the stored referrer host, UTM source and medium and click-id kind of every session in the window (`from` and `to` optional) whose `classifier_version` is null or below the current one. With `force: true` it also re-reads the current version's sessions. It never touches a session a **newer** classifier stored (a newer package, mid rolling deploy), force or not: an older classifier would downgrade it.

- It rewrites `source_bucket` and `classifier_version` and nothing else, so it is fully retroactive.
- It works in batches by id (`batchSize`, default 1000). `maxBatches` stops it early with `complete: false`; run it again to finish.
- It is idempotent: a second run scans nothing.
- It ignores the audience, because it counts nobody.

## Ad click ids and printed QR codes (0.8)

**A bare `fbclid` is social, not paid.** Facebook and Instagram add `fbclid` to every outbound link they carry, organic posts included — it is proof someone came from Facebook or Instagram, not proof of an ad. `CLICK_ID_PARAMS` is split into two lists:

| | Params | On its own |
| --- | --- | --- |
| `PAID_CLICK_ID_PARAMS` | `gclid`, `gbraid`, `wbraid`, `dclid`, `msclkid`, `epik`, `ttclid`, `li_fat_id`, `twclid` | Paid |
| `SOCIAL_CLICK_ID_PARAMS` | `fbclid` | Social (or follows the referrer, exactly as if there were no click id at all) |

A visit still counts as paid with `fbclid` present if it ALSO carries a paid medium or source (`utm_medium=paid_social`, for one) — an ad clicked inside the Facebook or Instagram app, say. `isPaidClickIdKind(kind)` and `isSocialClickIdKind(kind)` test which list a kind is in; `clickIdKindOf(params)` still returns the first one present, paid ones checked first, so a link carrying both reads as paid.

**This changes historical attribution.** `SOURCE_CLASSIFIER_VERSION` moved from 2 to 3: any app already on the kit has sessions a version-2 classifier filed as "paid" that were really ordinary Facebook or Instagram traffic. **Once, after upgrading:** `await analytics.reclassifySources({ tenantId })` — it is idempotent and safe to run on a large table. Expect your "paid" share to drop and your "social" share to rise; tell whoever reads those numbers before they ask why paid traffic fell.

**Printed QR codes, two ways:**

- **A new code:** build it from `@adminigloo/analytics/qr`'s `createQrShortLink`, a pure, generic short link for `/q/<slug>`:

  ```ts
  // src/lib/qr.ts
  import { createQrShortLink } from "@adminigloo/analytics/qr";
  export const qrShortLinkTarget = createQrShortLink({
    resolve: (slug) => (isKnownProductSlug(slug) ? `/products/${slug}` : null),
    fallbackPath: "/",
  });

  // app/q/[slug]/route.ts
  import { NextResponse } from "next/server";
  import { qrShortLinkTarget } from "@/lib/qr";
  export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
    const { slug } = await params;
    // 307, not 308: a browser remembers a permanent redirect, and a code already printed must follow a change to resolve().
    return NextResponse.redirect(new URL(qrShortLinkTarget(slug), request.url), 307);
  }
  ```

  The slug is checked against a strict pattern (lower-case letters, digits and single hyphens by default) before `resolve` ever sees it, and whatever `resolve` hands back is checked again before it is used (`isSameSitePath`: one leading `/`, no backslash, no `..` segment, no tab, line feed or other control character — the URL parser deletes those before reading the address, so `"/\t/evil.com"` would land on evil.com — and it must resolve to this site's own origin) — neither a hostile slug nor a careless `resolve` can send a scan off this site. A slug that doesn't resolve gets `fallbackPath`, tagged the same way (`utm_source=qr&utm_medium=physical`) with no `utm_content`.
- **An already-printed, untagged code** (one that encodes a bare path with no query at all, from before this existed): pass `printedQrPaths` to `classifySource` (or to `createHandler`, which threads it through) — a landing on one of those paths with no referrer, no UTM and no click id counts as `offline` instead of `direct`. Default empty, so nothing changes unless you set it:

  ```ts
  analytics.createHandler({ ...config, printedQrPaths: ["/go"] });
  ```

  It is the weakest evidence the classifier has: a real referrer, any UTM tag or a click id all win over it. New codes should carry their own tag (`createQrShortLink`) instead of relying on this list.

## Server-side ad conversions and admin-editable ad tag IDs (0.9; LinkedIn added 0.10)

**Not the same as "### 4. Server-side conversions" above** — that `recordConversion` is the analytics' OWN event (for the trend chart and `getOverview`). This section is a NEW subpath, `@adminigloo/analytics/server-conversions`, for reporting a sale, sign-up or lead to Meta, TikTok, GA4's and LinkedIn's own server-to-server APIs, so ad blockers and Safari's tracking prevention — which drop a real share of the browser pixel's own call — never leave a sale uncounted. It is server-only: no React import anywhere in it, so a cron job or a webhook handler never pulls React into its bundle just to send a conversion.

```ts
// app/checkout/success/route.ts (or wherever the confirmation is served)
import { adRequestFacts, getAdTagIds, sendServerConversion } from "@adminigloo/analytics/server-conversions";
import { adEventId } from "@adminigloo/analytics/ads"; // the SAME helper the browser's <AdConversion> uses

const facts = adRequestFacts(request.headers, { googleTagId: process.env.NEXT_PUBLIC_GOOGLE_TAG_ID });
await sendServerConversion(db, {
  tenantId,
  conversionKey: order.number,                 // your own id — never assumed unique on its own; scoped by tenantId
  kind: "purchase",
  eventId: adEventId("purchase", order.number), // must match the browser tag's eventId exactly, or the platform counts it twice
  value: order.total, currency: "USD", email: order.email,
  sourceUrl: new URL("/checkout/success", request.url).toString(), // REQUIRED for Meta (0.9.3) — see below
  items: order.items.map((i) => ({ id: i.sku, quantity: i.quantity, price: i.unitPrice })),
  facts,
  ids: await getAdTagIds(db, tenantId),          // the public pixel/tag IDs — admin row first, env fallback, re-validated
});
// → [{ platform: "meta", status: "sent" }, { platform: "tiktok", status: "skipped", skipReason: "no-secret" }, { platform: "ga4", status: "sent" }, { platform: "linkedin", status: "sent" }]
```

Never throws. One outcome per platform: `"sent"`, `"failed"` (may be retried by a later call), or `"skipped"` — final, with one of `SkipReason`'s generalized reasons: `"no-consent"` (the visitor hasn't allowed ad tags — read from the SAME `kit_ads` cookie and Sec-GPC/DNT `./ads` honours, never from the database), `"no-public-id"` (no pixel/tag ID for this platform), `"no-secret"` (its access token or API secret isn't set in `process.env` — correctly, on the hosting provider only, never on this computer), `"internal-or-test"` (you marked it `internalOrTest: true` — staff, a sample, a test order), `"too-old"` (`conversionMaxAgeMs(platform)`: 7 days, Meta's own acceptance window, for Meta/TikTok/GA4; 90 days for LinkedIn, 0.10.1), `"no-identifier"` (0.10.1, LinkedIn only: nothing to match the visitor on — no `li_fat_id`, and email/IP matching off; before 0.10.1 this was a failed send that retried), `"no-source-url"` (0.9.3, Meta only — see below), `"ga4-double-count"` (0.9.3, GA4 only — see below). A platform the app doesn't use at all (no public id AND no secret) is returned as `"skipped"`/`"no-public-id"` but leaves no row (0.10.1), so the admin log isn't one skipped line per platform per conversion.

**Meta needs `sourceUrl` (0.9.3).** Meta's Conversions API rejects a "website" event with no `event_source_url`, so `sendServerConversion` never even tries without one — Meta is skipped with `"no-source-url"` rather than sent a request Meta itself would refuse. Pass the confirmation/landing page's own address (its path is enough; drop the query string if it carries a payment id) — never a `Referer` header, which a caller doesn't control.

**`client_user_agent` always goes to Meta; `client_ip_address` stays privacy-gated (0.9.3).** Meta expects a user agent string on every website event and scores a request with none far lower for match quality — and a user agent names a BROWSER, not a person, the same reasoning that already let `fbp`/`fbc` (Meta's own first-party cookies) ride along ungated. An IP address is different: it routinely narrows to one HOUSEHOLD, which is exactly why this bundle's privacy clause names "hashed email, IP, user agent" as one disclosure. So as of 0.9.3 only `client_ip_address` (with hashed `em`) stays behind `sendHashedEmail`; `client_user_agent` is sent unconditionally, the same way TikTok's own `ttp`/`ttclid` were never gated either.

**GA4 never double-counts a copy the browser also sends (0.9.3).** GA4 dedupes a Measurement Protocol event against the browser's own `gtag` event ONLY for a purchase, by `transaction_id` — it has no such key for `sign_up`/`generate_lead`, so sending both a browser copy and a server copy of the SAME lead or sign-up counts it TWICE in GA4's reports. `sendServerConversion` now skips GA4 (`"ga4-double-count"`) for `kind: "sign_up" | "lead"` unless you pass `webhookOnly: true` — meaning there genuinely is no browser copy of this one (a webhook, a cron job, an admin action). A `"purchase"` always reaches GA4 regardless, since `transaction_id` (always `eventId`) is its own dedupe key.

**Idempotent, with a lease.** One `analytics_ad_conversions` row per `(tenant_id, conversion_key, platform, event_name)` — tenant-scoped on purpose: a bare conversion key is your own string, and two tenants on one deployment could otherwise collide on the same one. The row is claimed (`INSERT … ON CONFLICT DO NOTHING`) before anything is sent, so a refreshed confirmation page, a retry or two requests racing each other send at most once; a failed row may be retried once `SEND_LEASE_MS` (30 s) has passed, up to `MAX_SEND_ATTEMPTS` (3) in all.

**The access token travels in the POST body, never a URL (0.9.3).** Meta's Conversions API now gets `access_token` in the JSON body it already sends, not `?access_token=…` on the request URL — a URL is far likelier to land in a log line, a proxy's access log or an error message than a JSON body ever is. (GA4's own Measurement Protocol gives `api_secret` no home but its URL; every platform's own secret is still stripped from any error message this package stores or returns, GA4's included.) Graph API version: `META_API_VERSION` is `v25.0`.

**Env vars (never a value this package returns or logs):** `META_CAPI_ACCESS_TOKEN`, `META_CAPI_TEST_EVENT_CODE`, `TIKTOK_EVENTS_ACCESS_TOKEN`, `TIKTOK_EVENTS_TEST_EVENT_CODE`, `GA4_API_SECRET`, `LINKEDIN_CAPI_ACCESS_TOKEN`. **Leaving a `*_TEST_EVENT_CODE` set while real ads are live diverts every real sale to that platform's Test Events tool instead of counting it** — `getServerConversionStatus`'s `testCodeSet` exists so an admin page can show a loud warning the instant one is live. For the same reason, **decline Meta's own "Conversions API with Meta" quick-connect** in Events Manager: it would send a second, non-consent-gated copy of every event behind this one. **LinkedIn has no test-event-code / sandbox concept at all** (confirmed against its own docs) — there is deliberately no `LINKEDIN_CAPI_TEST_EVENT_CODE`, and `testCodeSet` never fires true for it.

**The server's "no answer yet" case now follows the BROWSER's own decision, never a second guess (0.9.3).** `adRequestFacts` reads consent from the SAME `kit_ads` cookie `./ads` writes on an explicit "Allow"/"No thanks" — but before 0.9.3, with no explicit cookie, it asked `adRuleFor` for the SERVER's own guess from the request's country header. That guess can disagree with the browser's own (which decides by time zone when it hasn't been told a country) — a traveler, a VPN — and when it did, a server-side send could go out for a visitor whose own browser decided "not yet" and never loaded a single tag. Now `<AdTags>` records its own automatic allow in a companion cookie (`AD_AUTO_ALLOW_COOKIE`, `kit_ads_auto`) the moment it actually loads the tags under the opt-out default, and `adRequestFacts` treats ONLY an explicit `"granted"` or that recorded automatic allow as allowed — an explicit `"denied"` cookie still wins over everything, exactly as before.

```tsx
// An admin "Server conversions" page:
import { getServerConversionStatus } from "@adminigloo/analytics/server-conversions";
import { ServerConversionsPanel } from "@adminigloo/analytics/dashboard";
const status = await getServerConversionStatus(db, tenantId, { ids: await getAdTagIds(db, tenantId) });
<ServerConversionsPanel platforms={status.platforms} recent={status.recent} />
```

**Admin-editable ad tag IDs**, the alternative to env vars once a `businessModel: "companies"` app needs a pixel ID per company (env can't differ per company — recommended only there; a single-tenant app can ignore this entirely and keep using env alone):

**Server code imports the ad-tag helpers from `./server-conversions` (0.9.2), never from `./ads`.** `./ads` is a "use client" entry: in the app router a server module that imports a value from it gets a client reference, and `AD_TAG_FIELDS.map` or `toPublicAdIds(...)` throws at request time. `./server-conversions` exports the same pure helpers (`AD_TAG_FIELDS`, `AD_TAG_FIELD_RULES`, `adTagFieldErrors`, `toPublicAdIds`, `toGoogleAdsConversions`, `toAdPrivacySettings` and the rest); a "use client" form component may keep importing them from `./ads`.

```ts
import { getAdTagIds, saveAdTagIds } from "@adminigloo/analytics/server-conversions";
import { AD_TAG_FIELD_RULES, adTagFieldErrors, toPublicAdIds } from "@adminigloo/analytics/server-conversions"; // the same validators, in server code

const ids = await getAdTagIds(db, tenantId, { nonProduction: isLocalRun() }); // @adminigloo/env's isLocalRun(): never send test traffic from a preview
const result = await saveAdTagIds(
  db,
  tenantId,
  {
    metaPixelId: "123456789012", ga4MeasurementId: "", googleAdsId: "", googleAdsPurchaseLabel: "", googleAdsSignUpLabel: "", googleAdsLeadLabel: "", tiktokPixelId: "", pinterestTagId: "",
    linkedinPartnerId: "123456", linkedinPurchaseConversionId: "104012", linkedinSignUpConversionId: "104013", linkedinLeadConversionId: "104014",
  },
  { updatedBy: userId },
);
// result.ok === false when any field fails its format; result.errors has the plain-words reason per field, nothing is written
```

A saved field beats the environment; a blank field falls back to it (`NEXT_PUBLIC_META_PIXEL_ID`, the GA4/Ads halves of `NEXT_PUBLIC_GOOGLE_TAG_ID`, `NEXT_PUBLIC_TIKTOK_PIXEL_ID`, `NEXT_PUBLIC_PINTEREST_TAG_ID`, the kit-specific `NEXT_PUBLIC_GOOGLE_ADS_PURCHASE_LABEL`/`NEXT_PUBLIC_GOOGLE_ADS_SIGN_UP_LABEL`/`NEXT_PUBLIC_GOOGLE_ADS_LEAD_LABEL` — one env var per `AdConversionKind` this bundle actually fires — and, 0.10, `NEXT_PUBLIC_LINKEDIN_PARTNER_ID`/`NEXT_PUBLIC_LINKEDIN_PURCHASE_CONVERSION_ID`/`_SIGN_UP_CONVERSION_ID`/`_LEAD_CONVERSION_ID` plus the server-only `LINKEDIN_PURCHASE_CAPI_CONVERSION_ID`/`LINKEDIN_SIGN_UP_CAPI_CONVERSION_ID`/`LINKEDIN_LEAD_CAPI_CONVERSION_ID`) — **but ONLY for the platform's own site tenant (`ANALYTICS_PLATFORM_SITE`), automatically, or any tenant a caller explicitly opts into with `envFallback: true` (0.9.3).** Every OTHER tenant id — a customer company, under `businessModel: "companies"` — gets NO env fallback at all: before 0.9.3, a customer with no row yet silently inherited this DEPLOYMENT's own pixel IDs from env, which is never what a per-company pixel feature should do. Every value is RE-VALIDATED against `AD_TAG_FIELD_RULES` at read time regardless of where it came from — a row is never trusted just because it is in the database. None of these three label env names are wired into `create-app`'s own `.env.example`/env schema today (only the browser-pixel IDs and, 0.10, LinkedIn's are) — a project using them on env alone sets them by hand; a `marketing-pro` project's admin form (`AdTagSettingsForm`) is the normal path and needs no env var at all.

**For the site tenant specifically, a saved id only counts once its OWN env var is also set (0.9.3).** `./ads`' `<AdTags>` (the browser pixels) and a privacy page that lists which platforms are running both read directly from env — so without this, typing a Meta Pixel ID into the admin form with no `NEXT_PUBLIC_META_PIXEL_ID` set would turn on a real server-side send to Meta for a platform the browser pixel never loaded and the privacy page never named. `getAdTagIds` now nulls out a saved value for one of the five platform-ID fields (never the three Google Ads conversion LABELS, which have no env var or browser tag of their own to diverge from) when that SAME platform's env var is unset — and, 0.10, for any of LinkedIn's seven fields when `NEXT_PUBLIC_LINKEDIN_PARTNER_ID` is unset (the Insight Tag and the privacy row both key off the Partner ID, so a Conversions API id alone never turns on a server send to LinkedIn) — so a server send can never reach a platform whose tag and privacy row are both off. This applies only where env fallback applies at all (the site tenant, or an explicit `envFallback: true`); a customer tenant's row is trusted (and re-validated) entirely on its own.

`toGoogleAdsConversions(ids)` turns the resolved set into the one shape `./ads`' `<AdTags googleConversions>` takes — `{ purchase: "AW-.../label", sign_up: "AW-.../label", lead: "AW-.../label" }`, one entry per kind that actually has a label (a kind with none configured is left out, so that kind's Google Ads conversion simply doesn't fire — GA4's own event for it still does). **`toLinkedInConversions(ids)` (0.10) is the LinkedIn sibling**, simpler because there's no combining step — each kind's own conversion-rule id already is the whole value both `<AdTags linkedinConversions>` and `ServerConversionIds.linkedin` want:

```ts
import { toGoogleAdsConversions, toLinkedInConversions, toLinkedInCapiConversions } from "@adminigloo/analytics/server-conversions"; // in a server layout; ./ads is a client entry
const googleConversions = toGoogleAdsConversions(ids); // ids from getAdTagIds, or your own env read
const linkedinConversions = toLinkedInConversions(ids); // { purchase: "104012", sign_up: "104013", lead: "104014" } — a kind with no id of its own is left out
```

```tsx
// The same app's own settings page:
import { AdTagSettingsForm } from "@adminigloo/analytics/dashboard";
<AdTagSettingsForm values={values} onChange={(field, value) => setValues((v) => ({ ...v, [field]: value }))} onSave={(v) => saveAdTagIdsAction(v)} savedAt={lastSavedAt} />
```

## Ad spend and the Paid Campaigns / ROAS report (0.9, w2; LinkedIn's own import added 0.10)

Ported from TrailDek's already-correct Meta Marketing API import and its name-matched ROAS report, onto the kit's own attribution (`analytics_sessions`' `source_bucket: "paid"` + `utm_campaign`/`utm_content`) rather than a new one.

```ts
// app/api/cron/ad-spend/route.ts — a `create-app --marketing-pro` project
// generates this route and schedules it in vercel.json for you (w8); this
// is what it calls, for a project wiring it by hand instead.
import { runMetaAdSpendImport } from "@adminigloo/analytics/ad-spend";

const summary = await runMetaAdSpendImport(db, tenantId, {
  adAccountId: process.env.META_AD_ACCOUNT_ID,     // "act_123" or "123"
  accessToken: process.env.META_MARKETING_ACCESS_TOKEN, // an ads_read system-user token — hosting provider only
});
// → { status: "ok", since, until, rowsUpserted, staleRowsRemoved, spendCents, ... }
// or, either env var unset: { status: "skipped", reason: "not_configured", missing: [...] }
```

Re-reads the last 7 days (`days`) every run, the ad account's own time zone (`zone`, default UTC) — Meta's late corrections land; an ad that no longer has spend on a re-read day is removed, so a corrected-away day doesn't linger. The access token is redacted from every error message this raises; none is ever logged whole.

**LinkedIn's own import (0.10) works the same way**, campaign-and-creative level instead of ad level (LinkedIn's own equivalent), under `LINKEDIN_AD_ACCOUNT_ID`/`LINKEDIN_MARKETING_ACCESS_TOKEN`:

```ts
import { runLinkedInAdSpendImport } from "@adminigloo/analytics/ad-spend";

const summary = await runLinkedInAdSpendImport(db, tenantId, {
  adAccountId: process.env.LINKEDIN_AD_ACCOUNT_ID,
  accessToken: process.env.LINKEDIN_MARKETING_ACCESS_TOKEN, // an r_ads_reporting + r_ads token (r_ads reads campaign/creative names, 0.10.1)
});
// → { status: "ok", since, until, rowsUpserted, staleRowsRemoved, spendCents, ... }
// or, either env var unset: { status: "skipped", reason: "not_configured", missing: [...] }
```

**LinkedIn must approve the app for this reporting access before it works** — a review LinkedIn's own docs give no fixed timeline for, commonly described (by third-party integration guides, not LinkedIn itself) as slower than Meta's own app review. Use manual entry for LinkedIn until it's approved. Campaign/ad display NAMES aren't resolved — LinkedIn's analytics endpoint returns only their numeric ids; `campaignName`/`adName` are left `null` rather than guessed.

**Every other platform, and LinkedIn until its reporting access is approved, is manual-entry only:**

```ts
import { recordManualAdSpend } from "@adminigloo/analytics/ad-spend";
const result = await recordManualAdSpend(db, { tenantId, platform: "tiktok", date: "2026-12-01", spendCents: 1500 });
// result.ok === false with result.errors (a bad date or a negative amount) when it refuses; otherwise it REPLACES that day's row — enter the day again to fix a typo, don't add to it.
```

**The report**, on the main entry (no new subpath — `getPaidCampaigns` is gated and gets the internal-audience filter like every other report):

```ts
const report = await analytics.getPaidCampaigns({
  ...query, // tenantId, the last N days, timeZone
  // Optional, and the ONLY source of revenue/ROAS — the kit keeps no orders
  // table of its own. Group your paid orders by the SAME session's utm tags
  // (the session id each order's conversion landed on tells you which) and
  // pass the totals here. Left out: visits, spend and a free rough
  // conversion count (from `sessions.converted`) still show; revenue and
  // ROAS stay null — never invented from spend and visits alone.
  conversions: [{ utmSource: "facebook", utmCampaign: "Fall Sale", utmContent: "Carousel A", conversions: 41, revenueCents: 312_000 }],
});
```

```tsx
import { PaidCampaigns, AdSpendPanel } from "@adminigloo/analytics/dashboard";
<PaidCampaigns report={report} />
<AdSpendPanel metaStatus={metaStatus} linkedinStatus={linkedinStatus} manual={manual} onManualChange={...} onManualSave={(v) => recordManualAdSpendAction(v)} />
```

**The one thing that makes this work at all: a campaign's or ad's name must be spelled exactly the same in its ad platform and its tagged links** (`nameKey` ignores case and extra spaces, and reads a double-encoded tag as its name, nothing else). `@adminigloo/analytics/ad-platforms`' `AD_LINK_TAGS` gives the exact URL parameters to paste into an ad's tracking settings for Meta and TikTok (the two with a verified macro syntax — `{{campaign.name}}` and friends); tag Google Ads', Pinterest's and LinkedIn's links by hand, the same names (LinkedIn does have real dynamic macros, but only through a `PUT /adTrackingParameters` API call, not a pasteable Campaign Manager field — see `AD_LINK_TAGS`' own comment). A mismatch doesn't error — it shows as two separate rows (one spend-only, one visits-only) instead of one joined row, which `<AdSpendPanel>`'s help card and the integration tests both call out loudly rather than leaving it a silent trap.

**Double-encoded tags are cleaned as they come in (0.9.1).** Some phones' in-app browsers encode an ad link's tags twice, so Meta's `{{campaign.name}}` arrives as `Utah+Deck+-+IG+post+60+hikes+-+Sales` and `Advantage+` as `Advantage%2B`. `scrubUtm` now runs `cleanUtmValue` first, so the visit is stored as "Utah Deck - IG post 60 hikes - Sales" and "Advantage+". It decodes a second time only when the value has no spaces and still carries a `%XX` escape or two or more `+`, so a real "Advantage+" or "UT - Hikers - Advantage+" is left alone, and a malformed escape is kept as sent. Visits stored before 0.9.1 still join their spend, because `nameKey` reads them the same way. One loss can't be undone: before 0.9.1 the `%` was stripped, so an old "Advantage%2B" was stored as "Advantage2B". `cleanUtmValue` is exported for an app that reads tags itself.

**`create-app` wiring is included:** `--marketing-pro`/`create-app add marketing-pro` (0.5x, w8) generates `app/api/cron/ad-spend/route.ts`, schedules it in `vercel.json`, and wires the admin panels above into `/admin/marketing` — see `docs/marketing-bundle.md` for the full bundle and setup checklist. The package capability above is complete and fully tested on its own either way, for a project wiring it by hand instead.

## Limits

| `limits.…` | Default | What |
| --- | --- | --- |
| `maxHitsPerNetworkHour` | 600 | Requests per network (an HMAC of the IP) per hour |
| `maxSessionsPerNetworkHour` | 30 | New visits per network per hour: a household or an office, not a script. Raise it for venue Wi-Fi. |
| `maxPageViewsPerSession` | 500 | Past this a visit is a loop, and further page views are dropped |
| `maxDurationDeltaMs` | 1 800 000 | Foreground time one beacon may add |
| `maxBodyBytes` | 4096 | A beacon body larger than this many **bytes** is dropped. A declared `Content-Length` over it is never read, and a longer stream stops being read at the cap. |
| `maxUtmLength` | 100 | A stored UTM value is cut to this |
| `maxLabelLength` | 120 | A stored click label is cut to this |
| `crawlerBucketMs` | 600 000 | Crawler rows are counted per (bot, path, bucket) |
| `retentionDays` | 395 | What `runMaintenance` keeps |

These are 0.1's constants (`DEFAULT_LIMITS`; the old `MAX_*` exports are deprecated aliases). A limit that is not a positive whole number, or one the package does not know, throws `AnalyticsError` (`invalid_config`). The payload's field shapes (path ≤ 2000 characters, event name, label ≤ 200 before scrubbing) are fixed.

## The reports

Every method takes a `ReportQuery`: `{ tenantId, from, to, timeZone?, includeInternal? }`. The range is half-open, `[from, to)`. `timeZone` is an IANA zone for day buckets; an unknown zone falls back to UTC. `lastDays(n, now, zone)` gives exactly `n` local days.

| Method | Returns |
| --- | --- |
| `getOverview(q)` | Visits, daily visitors, page views, engaged visits and conversions, each with its prior-period delta. The delta is null when there is no honest comparison. Also engaged rate, engaged time and pages per visit. |
| `getDailyTrend(q)` | Per local day: visits, daily visitors, page views, engaged visits and AI crawler hits. Days before tracking began are null. |
| `getSources(q)` | All eight buckets with prior-period deltas |
| `getReferrers(q, limit = 20)`, `getCampaigns(q, limit = 20)` | Referrer hosts with their bucket; campaigns with source, medium, engaged rate and conversions |
| `getBreakdown(q, "country" \| "device" \| "browser" \| "os", limit = 15)` | Visits per value |
| `getEngagementBySource(q)`, `getActivity(q)` | Per bucket: engaged rate, time, pages and conversion rate. The hour-by-weekday heatmap. |
| `getTopPages(q, limit = 20, onlyPaths?)`, `getLandingPages(q, limit = 20)` | Views and visits per path; landings with engagement and conversions |
| `getTopClicks(q, limit = 20)`, `getEventVisits(q, names)` | Clicks, outbound links and conversions. Distinct visits per event name or conversion label, for a funnel. |
| `getConversionCounts(q, names)` | 0.7: conversions recorded per name (or label), every one counted, to compare with the app's own counts |
| `getMarketReadiness(q)` | 0.7: the readiness checklist. See [Ready to market](#7-ready-to-market-07) |
| `getWebVitals(q, pathLimit = 10)` | p75 of LCP, INP and CLS over page loads (one sample per load), overall and per entry page |
| `getAiAssistantTraffic(q, options?)` | See [AI assistant traffic](#ai-assistant-traffic) |
| `getCrawlers(q, limit = 25)` | Bots with hits, verified hits, pages and last seen; hits by kind; top paths with AI hits |
| `getRecentAiReads({ tenantId, since, paths?, limit?, includeInternal? })`, `getAiCoverage({ tenantId, paths, since, includeInternal? })` | The latest AI reads (assistants first); which pages each AI crawler has read |
| `getPublicSnapshot({ tenantId, days, publicPaths, funnel?, now?, timeZone? })` | Aggregates safe for a public page. Paths come only from `publicPaths`, applied in SQL. Sources are buckets only. A vital's p75 is withheld under 50 loads. The audience is always left out. License-gated like every report: **a public page must catch `isAnalyticsError`** and render without it. |
| `getPipelineHealth(tenantId)` | The last page view, event, vital, conversion, crawler hit and AI crawler hit, unfiltered and never license-gated |
| `getTrackingSince(tenantId)`, `getExcludedBreakdown({ tenantId, from, to })` | When tracking began; the excluded line |
| `reclassifySources(window, options?)` | See [Reclassifying history](#reclassifying-history) |
| `listAnnotations`, `addAnnotation`, `deleteAnnotation` | Dated notes for the trend chart (not license-gated) |

Aggregates come back as JavaScript numbers whatever the driver: they are cast in SQL, because `pg` returns `int8` as a string. Dates in the public snapshot are ISO strings, so it survives a JSON cache.

## Privacy: exactly what is stored

| Stored | Never stored |
| --- | --- |
| The daily visitor key, `HMAC(salt of the day, IP ‖ user agent ‖ tenant)`, unlinkable once the salt is deleted the day after next | An IP address (used only inside the HMAC, in memory) |
| The path, normalized: query and hash dropped, token-shaped segments replaced by `:token`, your `pathPatterns` applied | A user-agent string (only coarse device, browser and OS families) |
| The referrer **host** | A referrer path or query |
| UTM values, scrubbed (an email or token-shaped value is refused) | A query string |
| **Which** ad click id was present (`gclid`) | Its value |
| A click label, scrubbed (emails, phone numbers and tokens refused) | A cookie or device id |
| Country code, device, browser, OS | |
| `internal_reason`, the audience's verdict word (anything that is not one word is refused) | |
| `actor_key`, **only if your `onSession` returns one** that looks like a keyed digest (a pseudonymous HMAC you chose), and never for a request carrying GPC/DNT | The user id behind it (a raw id or an email returned as `actorKey` is refused) |

Crawler rows hold the bot's name, kind and operator, the path, the country and whether the claim was verified against the operator's published ranges. They never hold the IP that was checked.

A suggested privacy-page line: *"We count visits without cookies. Your IP address and browser are combined into a code that changes every day and cannot be traced back to you; we keep the page you visited, the site that sent you, and your country and device type."* If you set `actor_key`, add: *"When you are signed in, your visits are linked to your account under a pseudonymous key."* Not legal advice.

## License gate

`license: { key, publicKey, mode }` checks feature `"analytics"` with `@adminigloo/license`.

- **What it guards:** the reports, meaning every `get…` except `getPipelineHealth`, plus `reclassifySources`. A denial throws `AnalyticsError` with code `unlicensed` and status 402. That includes `getPublicSnapshot`, so a public page (a homepage live window) must catch `isAnalyticsError` and render without it.
- **What it never guards:** the ingest, the crawler log, conversions, maintenance, `markVisitorInternal`, annotations and the pipeline health. A lapsed license must not lose a single visit (renewing brings the full history back), retention must keep deleting what is no longer kept, and the health strip can still show that data is arriving.
- **Modes:** `"off"` (the default) never denies. `"warn"` never denies either, and tells `onError` once per instance (`where: "license"`) when the license is missing, invalid or expired. `"enforce"` denies.

The 0.1 free functions run ungated.

## The guard tests

Three layers keep "internal never counts" true as reports are added:

1. **Per file:** `src/__tests__/guard.test.ts` runs `@adminigloo/audience/testing`'s `assertCountedReads` over this package's own source. Every file that reads the sessions, page-views or events table must apply `countedVisitorSql` or carry a written exemption:

   | Exempt file | Reason |
   | --- | --- |
   | `ingest.ts` | The writer |
   | `health.ts` | Liveness |
   | `reclassify.ts` | Rewrites buckets and counts nobody |

2. **Per function:** the per-file check passes a whole file on one use, so a second check splits every non-exempt source file into functions. Every function that reads those tables must go through `sessionWindow`, `countedSessions` or `countedThroughSession`. That holds whether it reads them through `ctx.t`, a 0.1 named export (`analyticsSessions`) or a destructuring.
3. **Per statement:** a function that calls a helper once would still pass if a second query in it forgot. `src/__tests__/sql-guard.integration.test.ts` captures every SQL statement every report sends, under two table prefixes, and requires each one to apply the predicate. Every read of the sessions table needs the visitor marks, the session marks and the rule's "only from" date. Every read of page views or events needs a counted `EXISTS` on its session, scoped to the tenant. Only `getPipelineHealth` is exempt.

Negative controls prove each layer catches what it should. In your app, put the same `assertCountedReads` over any file that reads the analytics tables directly.

## Deprecated: the 0.1 API

| 0.1 | 0.2 |
| --- | --- |
| `createAnalyticsHandler({ db, …config })` | `createAnalytics({ db }).createHandler(config)` |
| `recordConversion(db, input)` → `boolean` | `analytics.recordConversion(input)` → `{ sessionId, visitorId } \| null` |
| `recordCrawlerHit(db, input)`, `runAnalyticsMaintenance(db, input)`, `resolveVisitorKeys(db, input)` | `analytics.recordCrawlerHit(input)`, `analytics.runMaintenance(input)`, `analytics.resolveVisitorKeys(input)` |
| `getOverview(db, query)` and every other `get…(db, …)`, `listAnnotations`, `addAnnotation`, `deleteAnnotation` | The same name on the instance, without `db` |
| `MAX_HITS_PER_NETWORK_HOUR`, `MAX_SESSIONS_PER_NETWORK_HOUR`, `MAX_PAGE_VIEWS_PER_SESSION`, `MAX_DURATION_DELTA_MS`, `CRAWLER_BUCKET_MS` | `DEFAULT_LIMITS.…`, and `createAnalytics({ limits })` to change them |

The wrappers run on `defaultAnalyticsFor(db)`: one instance per `db` object, with the 0.1 tables, default limits, no audience, no license and no verifier unless a call passes one. **They never see an instance you built**, so in an app with `createAnalytics({ db, audience })` the wrappers still count staff. They are removed in 1.0.
