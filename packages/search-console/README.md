# @adminigloo/search-console

> **Part of the SEO & AEO bundle.** "Add SEO from the igloo" means all of `@adminigloo/seo`, `@adminigloo/seo-reports`, `@adminigloo/analytics` with `@adminigloo/audience`, `@adminigloo/search-console` and the "SEO & AEO" admin report. See [docs/seo-bundle.md](../../docs/seo-bundle.md) before installing any one of them.

Google Search Console for an app's own site, kept in the app's own Postgres:

- **A nightly pull of Search Analytics:** clicks, impressions, CTR and position, by query and by page, one UTC day at a time.
- **URL Inspection:** "is this page actually on Google" — a verdict per URL, kept up to date against a list you provide (typically the app's own sitemap).
- **Date-window helpers** for a report's current-vs-previous-28-days comparison.

Ported from working production code in two earlier apps (the first app's `src/server/services/gscIngest.ts` and `gscUrlInspection.ts`, the second app's `src/server/services/gscIngest.ts`), packaged so a third app never has to port it by hand again.

**No `googleapis` SDK.** The only thing a service account needs for a server-to-server call is one RS256-signed JWT exchanged for an access token, and Node's built-in `crypto` signs RS256 natively — so that's all this uses. The only runtime dependency is `drizzle-orm` (a peer, for the two tables).

**Where it stands: published, 0.1.0 (2026-12-04).** This package closes the gap docs/seo-bundle.md has tracked since two apps each ported the same code by hand. The first app uses it; an app still running its own ported copy (the second app) should switch — see below for exactly what changes.

It ships three entry points:

| Entry | What it is | Runs |
| --- | --- | --- |
| `@adminigloo/search-console` | `createSearchConsole` (a client bound to your db/config), plus every function it wraps: `getGscConfig`/`resolveGscConfig`, `createGoogleJwt`/`getGscAccessToken`, `pullSearchAnalytics`, `inspectUrl`/`inspectUrls`, `runSearchConsoleCronStep`, `gscComparisonRanges`. Re-exports `./env` too. | Server |
| `@adminigloo/search-console/env` | `GSC_SERVICE_ACCOUNT_EMAIL`, `GSC_PRIVATE_KEY`, `GSC_PROPERTY`, `GSC_ENV_VARS` and `missingEnv()` — **zero imports**, so a client component can show "which env vars are missing" without pulling the rest of the package (or your database client) into the browser | Server or browser |
| `@adminigloo/search-console/schema` | `defineSearchConsoleTables({ prefix })` and the default tables (`gscDaily`, `gscUrlStatus`) to add to your Drizzle schema | Server |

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
npm install @adminigloo/search-console
```

## 1. The tables

Add the default tables to your own Drizzle schema:

```ts
// src/server/db/schema.ts
export { gscDaily, gscUrlStatus } from "@adminigloo/search-console/schema";
```

**Already running either app's ported `gscIngest.ts`?** The default table and column names are exactly the first app's (`gsc_daily`, `gsc_url_status`, same columns) — you need no migration, and can run `sql/search-console-0.1.0.sql` (idempotent, `CREATE TABLE IF NOT EXISTS`) safely even though the tables already exist.

Starting fresh, or your app already has its own `gsc_daily`? Give the package's tables a prefix:

```ts
import { defineSearchConsoleTables } from "@adminigloo/search-console/schema";
export const { gscDaily, gscUrlStatus } = defineSearchConsoleTables({ prefix: "aig_" });
```

Run the SQL on the preview database branch first, then production, before the code that reads these tables deploys — `sql/search-console-0.1.0.sql` for the default names, or generate your own migration with drizzle-kit (works for either prefix).

## 2. The client

```ts
import { createSearchConsole } from "@adminigloo/search-console";
import { db } from "@/server/db";

// Reads GSC_SERVICE_ACCOUNT_EMAIL / GSC_PRIVATE_KEY / GSC_PROPERTY from process.env.
export const searchConsole = createSearchConsole({ db });

// Or hand it explicit config (e.g. from your own validated env module):
export const searchConsole = createSearchConsole({
  db,
  config: { configured: true, email, privateKey, property },
});
```

`searchConsole.config` tells you up front whether it's configured (`{ configured: false, missing: [...] }` names exactly which env vars are unset — show that list with `@adminigloo/search-console/env`'s `GSC_ENV_VARS`, the way the first app's `GscNotConnected` component does).

### Pull one day of Search Analytics

```ts
const summary = await searchConsole.pull();            // yesterday, UTC
const summary = await searchConsole.pull("2026-11-01"); // backfill/repair a specific day
```

Idempotent: delete + insert per day, so re-running the same day twice never duplicates rows. GSC data finalizes about 2-3 days after the fact; the pull asks for provisional data (`dataState: "all"`) so "yesterday" still returns rows, and a later re-pull of the same day replaces them with final numbers.

### URL Inspection

```ts
import sitemap from "@/app/sitemap";

const entries = await sitemap();
const summary = await searchConsole.inspectUrls(entries.map((e) => e.url));
```

Capped at `URL_INSPECTION_CAP` (25) URLs per call, so a large sitemap can't blow a cron's time budget — the rest are picked up on the next run. One URL's failure is collected in `summary.errors`, never thrown.

### The cron step — both, isolated

```ts
// in your app's existing daily cron
const result = await searchConsole.runCronStep({
  urls: async () => (await sitemap()).map((e) => e.url),
  skip: isPreviewDeployment(),
  onError: async ({ step, message, severity }) => {
    await reportRouteError({ source: "cron", name: `daily:search-console-${step}`, message, severity });
  },
});
```

Never throws. A failure in either the pull or URL Inspection is caught, handed to `onError`, and returned as `{ error }` instead — so a Google-side hiccup can never break whatever else your cron does. Pass `skip` (your own "is this a preview deployment" check) to avoid calling Google at all from a preview.

### The report's comparison window

```ts
import { gscComparisonRanges } from "@adminigloo/search-console";

const { currentFrom, currentTo, previousFrom, previousTo } = gscComparisonRanges();
```

The last 28 days up to yesterday (Google has nothing for today yet), and the 28 days before that, in UTC days — so a "search performance" panel and a "Copy report" button ask for exactly the same range.

## Setting up Google (owner-only steps)

1. **Search Console: verify a Domain property by DNS**, so one property covers http, https, www and the bare domain (`sc-domain:example.com`, what `GSC_PROPERTY` expects). Submit the sitemap the same day.
2. **Google Cloud console:** in the project, enable the **Google Search Console API**.
3. **IAM, Service accounts, Create.** Give it **no project roles.** It never needs to change anything — only read.
4. **Search Console, Settings, Users and permissions, Add user:** the service account's email, permission **Restricted**.
5. **The service account, Keys, Add key, JSON.** Put the three values straight into the hosting provider (Vercel: Production and Preview, or your host's equivalent) — never in a repo or a local `.env` file:
   - `GSC_SERVICE_ACCOUNT_EMAIL` — the service account's email.
   - `GSC_PRIVATE_KEY` — the key, on **one line with `\n`** for each line break (most hosts' env var UI does this for you when you paste a multi-line value; `normalizePrivateKey` turns it back into real newlines before signing).
   - `GSC_PROPERTY` — `sc-domain:example.com`.
6. **Delete the downloaded JSON key file.** Empty the recycle bin. The key now exists only in the hosting provider.

A brand-new service account can take a minute or two before Search Console accepts it ("email not found") — wait and retry.

## Pitfalls already hit (don't repeat them)

- **The private key arrives as one line with literal `\n`.** Most hosts flatten a pasted multi-line value this way. `normalizePrivateKey` (used inside `resolveGscConfig`/`getGscConfig`) turns `\n` back into real newlines before the key is used to sign anything; a key already pasted with real newlines passes through untouched.
- **A client component must never import the server API.** The first app's admin page imported the env-var names from its ingest service, which also imports the database client — that pulled the database client into the browser and crashed the page on load. That's why `@adminigloo/search-console/env` is its own file with zero imports: import it (not `@adminigloo/search-console`) from anything that renders in the browser. (`env.test.ts` in this package parses `env.ts`'s own source and fails if an `import` is ever added to it — add the same kind of test, or an import-boundary lint rule, in your app for the components that use it.)
- **Search Console data lags 2-3 days.** The pull asks for provisional data (`dataState: "all"`) specifically so "yesterday" still returns rows; say so in your UI (the first app's panels show "Search Console data can lag a few days") instead of drawing an empty chart.
- **Neon's HTTP driver (and some other drivers) return `integer[]` columns as strings.** Not used by this package's own tables, but if you join these numbers against another table that has one, convert with `Number()` before comparing — `includes(1)` on a string array never matches.
- **A brand-new service account can take a minute or two** before Search Console accepts it.

## Not included

- **No `googleapis` SDK, no OAuth refresh tokens, no user-consent flow.** Service-account auth only — the one flow a server cron needs.
- **No routes and no cron of its own.** You call `pull()`/`inspectUrls()`/`runCronStep()` from your own route or cron job.
- **No admin UI.** `@adminigloo/search-console/env`'s `GSC_ENV_VARS`/`missingEnv()` are enough to build a "not connected, here's what to set" panel like the first app's `GscNotConnected`; the chart and table components are yours (or your report package's).
- **No multi-tenant/table-per-company scoping.** One Search Console property per app deployment, matching the reference code this package was ported from. `defineSearchConsoleTables({ prefix })` gives you a second, independent table set in the same database — it is not per-tenant scoping.
- **No rank tracking** (where a query places in Google's results pages). That's a separate, hand-checked record (see `docs/seo-playbook.md`'s baseline/rank-check steps) — Search Console reports clicks, impressions, CTR and average position from Google's own logs, not scraped rankings.
