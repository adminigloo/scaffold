# SEO doctor

> **Part of the SEO walkthrough.** [docs/seo-playbook.md](../../docs/seo-playbook.md) is the order to work in; [docs/seo-bundle.md](../../docs/seo-bundle.md) is the package list. The doctor checks the playbook's steps that a machine can check, and lists the rest.

Point it at a live site, and optionally at the project's folder. It prints the playbook as a checklist, phase by phase: **PASS**, **FAIL** with the exact next step and the playbook anchor, or **MANUAL** for what only a person can confirm (Business Profile verified, sitemap submitted, owners invited), with who does it.

```bash
node scripts/seo-doctor/seo-doctor.mjs --url https://www.example.com --project .
```

With this repo checked out at, say, `C:/path/to/adminigloo-scaffold`, from any project folder:

```bash
node C:/path/to/adminigloo-scaffold/scripts/seo-doctor/seo-doctor.mjs --url https://www.example.com --project .
```

**Before any ad, outreach push or marketing report** (playbook phase 10, "Ready to market"), add `--speed` and name the pages the campaign sends people to:

```bash
node C:/path/to/adminigloo-scaffold/scripts/seo-doctor/seo-doctor.mjs --url https://www.example.com --project . --speed --page /pricing --page /products/field-guide
```

- **No dependencies, no build.** Plain Node (24, as the kit's CI uses), so a fresh checkout runs it as is.
- **GET only, and polite.** One request at a time, a 15-second timeout each, at most 30 per run (a normal run is about a dozen; `--all-titles` lifts this to the sitemap's size, on purpose), redirects followed by hand so every status code is seen. Plus one or two DNS lookups.
- **No keys, no accounts, no paid API.** It reads what any visitor can read. It never calls Search Console, Google Cloud, an AI provider or a search-scraping service. `--speed` adds Google's free PageSpeed Insights (no key, no account): one request per page, at most three. Its keyless quota is one daily pool shared by everyone and is often spent (every request got 429 on 2026-12-22), so a page it can't answer is measured in this computer's Chrome instead: headless, a throwaway profile, DevTools on 127.0.0.1 only, closed when done. No package is installed for it.
- **Nothing printed that is secret.** A file holding a token or a key is named, never shown.
- **Exit code:** 1 when any check FAILs, 2 on a usage error, 0 otherwise. Usable in CI.

## Options

| Flag | What it does |
| --- | --- |
| `--url <address>` | The live production site. `https://` is added if missing. Start at the bare domain or www: both are checked. |
| `--project <folder>` | The project's root folder (with package.json), to check the code. |
| `--preview <address>` | A preview deployment, to check it is closed to search (step 3.8). Needs `--url`. |
| `--sample <n>` | Sitemap pages to read besides the home page, 1 to 10. Default 5, spread across the sitemap. |
| `--page <path>` | A page to read first, whatever the sample: an ad's landing page, a product page (step 10.11). Up to 3 times. Needs `--url`. |
| `--speed` | How fast the home page and the next two pages (named first) load on a phone (step 10.1): PageSpeed Insights' real Chrome users where Google has them, else its lab run, else a lab run in this computer's Chrome (Google Chrome or Edge; `CHROME_PATH` to point at another). Needs `--url`. PageSpeed Insights makes its own request, so this still runs even when the home page itself never settled (a Clerk handshake loop, below). |
| `--all-titles` | Check every sitemap page's title, not just the sample (step 3.9): present, under 60 characters, unique. Lifts the request budget to the sitemap's size — say how many pages before running it against a large site. Needs `--url`. |
| `--timeout <ms>` | Per request. Default 15000. |
| `--json` | The results as JSON, with the playbook's path. |

At least one of `--url` and `--project`.

## What it checks

**On the live site** (`--url`):

| Step | Check |
| --- | --- |
| 0.2 | No `X-Robots-Tag: noindex` header on the home page (SG's October to November 2026 incident); the robots meta tag allows indexing; robots.txt lets Googlebot and Bingbot read `/` (a robots.txt answering 5xx counts as blocked). A home page that never settles because of a Clerk development-key handshake loop (`*.clerk.accounts.dev`, `__clerk_handshake=`) is named as that, not a generic DNS or hosting failure — run against the deployed site or a preview with Clerk's production keys instead |
| 1.3 | A `google-site-verification=` TXT record on the bare domain (Node's `dns`) |
| 1.4 | The `google-site-verification` meta tag on the home page |
| 2.3 | Each sampled page's canonical is itself, on the main host |
| 3.1 | The other host (www or bare) answers 301 or 308 to the main host; a 302 or 307 fails |
| 3.2 | robots.txt names GPTBot, ClaudeBot, PerplexityBot and OAI-SearchBot and has a `Sitemap:` line |
| 3.4 | The sitemap answers, lists N addresses all on the main host (a sitemap index: its first file); its dates are not all "now"; each sampled page answers 200 without a redirect and is indexable |
| 3.5 | `/llms.txt` answers 200 with Markdown (a catch-all HTML page fails) |
| 3.6 | The home page's JSON-LD parses and has a business node with name, url, address and telephone (an Organization or online store with no address is MANUAL) |
| 3.7 | The business node has `alternateName` (MANUAL when missing: never invent one) |
| 3.8 | With `--preview`: noindex (or 401/403), a closed robots.txt, an empty sitemap and no llms.txt |
| 3.9 | Titles present, at most 60 characters, unique; descriptions present and unique; exactly one `<h1>` per sampled page. With `--all-titles`, a second line checks every sitemap page's title (present, under 60 characters, unique), not just the sample |
| 3.11 | No `<img>` without `alt`; `alt=""` listed as MANUAL to judge |
| 3.14 | The home page answers 200, with no redirect, to a request carrying Googlebot's own User-Agent and no cookies (the doctor never sends any). A redirect here — even a 307 or 308 — usually means auth or session middleware (Clerk, NextAuth…) whose matcher runs on every route, not only the private ones (found on an earlier app) |
| 3.15 | No two of the sampled pages share a `<title>`, `<h1>` or meta description once whitespace and case are normalized — the symptom of one template answering under two routes (one shop's `/areas/{slug}` duplicating `/services/{slug}`). Uses the pages 3.9 already read; no extra requests |
| 4.6 | The privacy page mentions the analytics |
| 10.1 | With `--speed`: each page's largest content shows in 2.5 s or less for real Chrome users (75th percentile, 28 days), or, where Google has too few of them, in 4.0 s or less in a lab run on a mid-range phone over slow 4G (Lighthouse's settings: CPU slowed 4x, 562 ms latency, 1.4 Mbps down). When PageSpeed Insights refuses, the lab run happens in local Chrome with the same settings. Neither: MANUAL, never FAIL. Without `--speed`: MANUAL |
| 10.6 | When the site has ad tags (in the code, or served): the home page has a "Your privacy choices" or cookie-settings control, and the privacy page mentions the ad tags. The kit's own `<PrivacyChoicesLink>` button is recognized by name (strong evidence); any other control is a weaker text match, said so in the detail. A privacy page that only denies running ad tags ("we do not use advertising cookies") fails instead of passing, when the site itself loads one |
| 10.9 | An email field on the home page or a page read |
| 10.10 | Proof on the home page: Review or AggregateRating markup, a `<blockquote>`, or a testimonials or reviews section |
| 10.11 | Each Product read (name one with `--page`) has a name, an image, offers with price, currency and availability, and a GTIN, MPN or SKU. A subscription-shaped offer or a SoftwareApplication nearby is asked for a sku instead — no GTIN, no Google Merchant Center, unless the site already uses a GTIN-shaped field elsewhere. No product pages read: SKIP |

**In the project folder** (`--project`): a project with no `@adminigloo/*` package in its `package.json` (an app that predates the kit) runs in a non-kit mode, printed near the top of the output — steps 1.1, 2.1, 2.3, 2.5-2.7, 2.9, 3.2, 3.4 and 3.5 then look for the project's own working equivalent of the kit function named below and PASS when they find one, or report MANUAL (never FAIL just for not using the kit) when they can't tell.

| Step | Check |
| --- | --- |
| 0.3 | `docs/seo/baseline-YYYY-MM-DD.md` exists |
| 1.1 | `.npmrc` has the `@adminigloo` registry line and `_authToken=${GITHUB_TOKEN}`, never a literal token |
| 1.5 | No service-account JSON key and no `GSC_PRIVATE_KEY` value in a `.env` file |
| 2.1 | The four bundle packages are in package.json; no app file defines a kit function itself (a copied kit, like SG's first `src/lib/seo/kit`) |
| 2.3 | Every public page (or the layout beside it) exports its own metadata, and something calls `pageMetadata` from `@adminigloo/seo`. Private segments (admin, api, account, sign-in…), token pages, redirect-only pages, and a page under an ancestor layout that sets `robots: { index: false }` anywhere above it (public, but deliberately not indexable, like one app's event builder) are skipped |
| 2.5 | `<AnalyticsBeacon>` (directly, or through a wrapper component) is mounted in public layouts or pages only, never the root layout or a private one |
| 2.6, 2.7 | App code calls `recordCrawlerHit` and `recordConversion` |
| 2.8 | App code reads `GSC_SERVICE_ACCOUNT_EMAIL`, `GSC_PRIVATE_KEY` and `GSC_PROPERTY` |
| 2.9 | vercel.json has a daily (or more often) cron with a route file; app code calls `runMaintenance` |
| 3.2, 3.4, 3.5 | `app/robots.ts`, `app/sitemap.ts` and `app/llms.txt/route.ts` (+ `llms-full.txt`) exist and use `robotsPolicy`, `sitemapEntries` and `llmsTxt`; no fixed `public/` copies; the sitemap has no `revalidate` export and no `new Date()` |
| 4.6 | Without `--url`: the privacy page's source mentions the analytics |
| 5.4 | App code calls `submitUrls` or `indexNowKeyFile` — or, for a project that predates the kit, a live key file at `public/<32 lowercase hex>.txt` plus a script or route that `POST`s straight to `api.indexnow.org` (said in the detail as wired outside the kit) |
| 7.5 | `@adminigloo/aeo` is not installed (installed: MANUAL, the owner's written yes, model, cost and cap) |
| 10.2 | The kit's `<AnalyticsBeacon>` is never rendered behind a consent answer; an app's own tracker (a file named for analytics, tracking or a beacon) never stops when there is no consent, like one store's did. Consent that only changes how a visit is counted, with an anonymous count beside it (that store's fix): MANUAL, to confirm. A tracker with no wait found: MANUAL |
| 10.3 | With the kit's analytics, app code calls `recordConversion`. An app's own: MANUAL, naming where sales keep their source |
| 10.4 | `<AdTags>` from `@adminigloo/analytics/ads` in a public layout or component (only on admin pages fails), or the app's own Meta, Google, TikTok or Pinterest tag. None: FAIL |
| 10.5 | With ad tags: a conversion goes to the platforms (`<AdConversion>`, `trackAdConversion`, or a platform's own purchase, lead or sign-up call), each with an event ID |
| 10.6 | Without `--url`: `<PrivacyChoicesLink>` or a choices control in the code, and a privacy page file that mentions the ad tags (not just denies them, when ad tags are already in the code) |
| 10.9 | An email sign-up file (a server action, a mutation, or a `FormData` submit, with an email field) carries a honeypot-shaped field — a blank extra field bots fill in, named in a comment or an identifier, as three earlier sites each did independently. None found: MANUAL, not FAIL, naming the file. No email sign-up code: SKIP |
| 10.13 | With the kit's analytics, the SEO & AEO page renders `<MarketReadiness>` (or calls `getMarketReadiness`). An app's own: MANUAL |

Comments are ignored when reading code, so a comment that mentions a function is not taken for a call. Tests, fixtures and `e2e/` never count as the app doing something. The one exception is 10.9's honeypot check: it reads a file's comments too, since all three projects it was modeled on name the trap ("the honeypot") only in a comment above an ordinary-looking field, never in an identifier a comment-stripped read would still see.

**Everything else** in the playbook is listed as MANUAL with its step number. A MANUAL line is done only when the playbook's Verify line for it is met and written down.

## Limits

- It reads served HTML with regular expressions, like `@adminigloo/seo-reports`' audit. It is not a browser: it runs no JavaScript, so it sees what a crawler's first fetch sees.
- A sample is a sample: five pages, spread across the sitemap. `@adminigloo/seo-reports` in the app's admin reads every page. `--all-titles` is the one exception: it reads every sitemap page's `<title>`, since that is what the playbook's "Done when" asks for.
- The project checks read Next.js App Router projects (`app/` or `src/app/`). Anything else is SKIP.
- It can't see Search Console, the Business Profile, the hosting provider's settings or real search results. Those are MANUAL on purpose.
- Speed is Google's number for the page, not the app's own: the readiness panel in the admin (`<MarketReadiness>`, step 10.13) reads the app's real visitors per landing page and compares its sales with the app's own counts.

## Tests

```bash
pnpm test:scripts        # from the kit root: vitest, fake fetch and DNS, temporary project folders
pnpm typecheck:scripts   # tsc over the JSDoc types (checkJs)
```

CI runs both (`pnpm typecheck` includes the second). The suite also reads `docs/seo-playbook.md`: every step the doctor names must have an anchor there, so a playbook step renumbered without the doctor following fails the build.
