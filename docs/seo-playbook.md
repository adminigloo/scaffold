# The SEO playbook: adding search to a project, step by step

This is the one walkthrough for putting a project on Google, Bing and the AI assistants. It is the order to work in, and the proof each step needs before it counts as done. [docs/seo-bundle.md](seo-bundle.md) is the package list and the admin report's sections; this page is how to get all of it live.

Most steps come from something that went wrong, or nearly did, on the glass shop (2026-11-29 to 12-03), the card shop or the event app. The short story is in each step's "Why".

**Three tools work together:**

- **This page.** Phases 0 to 10, in order. Phase 0 comes before any code changes; phase 10 comes before any ad, outreach push or marketing report.
- **The SEO doctor** ([scripts/seo-doctor](../scripts/seo-doctor/README.md)). Point it at the live site and the project folder. It checks what a machine can check (GET requests only, no keys, about a dozen requests) and lists the rest as MANUAL, with the step number from this page:
  ```bash
  node scripts/seo-doctor/seo-doctor.mjs --url https://www.example.com --project .
  ```
  Point it at a project that doesn't use the kit (the event app, the card shop) too: it prints which mode ran near the top of the output, looks for each kit-only step's own working equivalent, and reports MANUAL rather than FAIL for one it can't find, never FAIL for "not using the kit" alone.
- **The `add-seo` skill** ([.claude/skills/add-seo/SKILL.md](../.claude/skills/add-seo/SKILL.md)). Say "add SEO" or "get the site on Google" in a Claude Code session and it walks this page with you: the doctor first, then phase by phase, stopping where only the owner can act.

**Starting a brand-new project?** `pnpm dlx @adminigloo/create-app <name> --seo --seo-reports --analytics ...` writes phase 2's wiring at generation time (`site.ts`, robots, sitemap, the reports). Phases 0, 1 and 3 to 9 still apply. `create-app add seo` and `add analytics` work only in a project create-app generated (it reads `adminigloo.json`); a hand-built project like the glass shop's follows phase 2 by hand.

## How to read a step

```
- [ ] 3.1  What to do.              Who: Developer.   Doctor: checks it.
  - Why:    what went wrong without it, in a line or two.
  - How:    exactly what to do.
  - Verify: the evidence that makes it done.
```

**Who does it:**

| Label | Who | What only they can do |
| --- | --- | --- |
| Developer | Whoever is building: you, or Claude Code | Code, tests, checks |
| **Owner only** | The person who owns the project's accounts and money | Hosting settings and secrets, Search Console, Google Cloud, tokens, anything that costs money, publishing a claim about the business |
| **Business owner only** | The business the site is for | The Google Business Profile video at the business, the sign on the building or truck, reviews, directory listings, the facts about the business |
| Either | Developer or owner | Clicks in Search Console that need no secret |

A Claude Code session stops at an **Owner only** or **Business owner only** step, says exactly what to click, and waits.

**Done means the Verify line is met and written down, with a date.** "The code is merged" is not done. The glass shop's apex redirect was fixed in code while the live host still answered 307; only `curl -I` showed it. Tick a step only when its own Verify line has been run and passed, live — a neighboring step passing is not evidence for this one.

**Where the records go.** Keep them in the project, in `docs/seo/`:

- `docs/seo/baseline-YYYY-MM-DD.md`: the first rank check, Lighthouse scores and doctor output (template at the end).
- `docs/seo/rank-check-YYYY-MM-DD.md`: each later rank check, same query list.
- `docs/seo/indexing-log.md`: which address was sent to Google's "Request indexing" on which day.
- `docs/seo/citations.md`: the directory listings and their state.

---

## 0. Baseline: before you change anything

You cannot show that SEO got better without a dated "before". Do this phase first, even when the fixes look obvious.

- [ ] **0.1 Run the SEO doctor and keep its output.** <a id="step-0-1"></a> Who: Developer. Doctor: this is it.
  - Why: it lists what is already broken on the live site and what is missing in the project, in this page's order, before anyone touches anything.
  - How: `node scripts/seo-doctor/seo-doctor.mjs --url https://<live domain> --project <project folder>`. Paste the output into the baseline file (0.3).
  - Verify: the dated output is in `docs/seo/baseline-YYYY-MM-DD.md`.

- [ ] **0.2 Check that nothing on the live site tells search engines to stay away.** <a id="step-0-2"></a> Who: Developer. Doctor: checks it.
  - Why: Google never indexed the glass shop before December 2026. Search Console showed its crawls on 2026-10-28 and 2026-11-19 getting an `X-Robots-Tag: noindex` header that no app code set. Reading the code would never have found it; only the live response and URL Inspection did.
  - How: on the real production domain (never localhost), `curl -sI https://<domain>/` and two inner pages. Look for `X-Robots-Tag` containing `noindex` or `none`, a `<meta name="robots" content="noindex">` in the page source, and a robots.txt that disallows `/` for `*` or Googlebot. A local `next start` answers exactly like production unless `VERCEL_ENV=preview` is set, so don't measure or screenshot a local server and call it the production check; where a guard like this decides whether to count a visit, let it fail open (skip rather than block) if it's ever unsure, but where it decides whether to send a real person an email, let it fail closed.
  - Verify: the doctor's 0.2 lines are PASS, and the `curl -I` output is pasted in the baseline. Once Search Console exists, its live test says "Page can be indexed" (5.2).

- [ ] **0.3 Record a rank baseline, on Google and Bing, with the method written down.** <a id="step-0-3"></a> Who: Either. Doctor: checks the file exists.
  - Why: without a written "before", nobody can prove a change worked. The glass shop's own report once read the wrong day as "before" and showed its before and after backwards (fixed 2026-12-03).
  - How:
    1. Write one fixed query list in four buckets: **brand** (the business's name, its other spellings), **service + region** ("frameless shower doors <state>"), **town + service** ("glass company <town>") and **near me** ("shower door installation near me"). The glass shop's had 32 queries. Add one competitor's domain to watch.
    2. Run every query, by hand, in a real Chrome window, signed out, on Google (`google.com/search?q=…&hl=en&gl=us&pws=0`; `pws=0` turns off personalized results) and Bing (`bing.com/search?q=…&setlang=en-us&cc=US`), in a fresh tab, a few seconds apart. A signed-in browser flatters the brand's own ranks, so stay signed out. This step stays by hand on purpose: a headless or automated fetch gets Google's "unusual traffic" page instead of real results, so no script can safely run it.
    3. Record the site's positions in the top 10, the competitor's, the top 3 domains, and whether the business shows in a map pack. Bing wraps each result's link as `bing.com/ck/a?...&u=a1<base64url>`; decode the part after `a1` as base64url to read the real address, for the site's own result and the competitor's. Read the map pack by eye: the glass shop's automated detector fired on Google's "Maps" link on every page and had to be thrown out.
    4. Write the method down: date and time, engine parameters, signed in or out, browser, location. Note oddities (both engines read one small town's name as a big city's).
    5. Save it as `docs/seo/baseline-YYYY-MM-DD.md`. Never change the query list later without saying so in the next file.
  - Verify: the dated file exists, with its method, and its date is before the first SEO code change ships. Read it from a real browser; a search-scraping API is not a substitute and costs money.

- [ ] **0.4 Record a Lighthouse baseline.** <a id="step-0-4"></a> Who: Developer. Doctor: MANUAL.
  - Why: the glass shop started at mobile performance 84 to 88 (an auth library's JavaScript loading on pages with no sign-in on them) and SEO 91. The 95 bar (3.13) only means something against a number taken before.
  - How: for `/`, the services page and the estimate or contact page, run Lighthouse (free, local) for mobile and desktop: `npx lighthouse https://<domain>/ --only-categories=performance,accessibility,best-practices,seo --quiet --chrome-flags="--headless"`, and again with `--preset=desktop`.
  - Verify: the four scores per page and size are in the baseline file.

## 1. Access and accounts

**Start 6.1 and 6.2 today as well.** The Business Profile needs a sign on the building or truck and a live video at the business; it takes the longest of anything here.

- [ ] **1.1 Commit the registry line for the kit packages.** <a id="step-1-1"></a> Who: Developer. Doctor: checks it.
  - Why: every `@adminigloo` package is private, on GitHub Packages. The build cannot install them without this file.
  - How: commit `.npmrc` with exactly:
    ```
    @adminigloo:registry=https://npm.pkg.github.com
    //npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
    ```
    The second line names a variable; it holds no secret. Never commit a token itself.
  - Verify: the doctor's 1.1 line is PASS.

- [ ] **1.2 [Owner only] Put `GITHUB_TOKEN` in the hosting provider, Production and Preview, before anything imports the packages.** <a id="step-1-2"></a> Who: **Owner only**. Doctor: MANUAL.
  - Why: without it, the build cannot install the packages, so anything that imports them fails to deploy. On the glass shop (2026-12-03) an agent was correctly refused when it tried to add the token itself; it is the owner's step.
  - How: Vercel, the project, Settings, Environment Variables. Add `GITHUB_TOKEN`: a classic GitHub token with `read:packages`, ticked for **Production** and **Preview**. Save. The token never goes in the repo or on the developer's disk.
  - Verify: `vercel env ls` lists `GITHUB_TOKEN` for Production and Preview (names only, never values), and the next preview build log shows the `@adminigloo` packages installing.

- [ ] **1.3 [Owner only] Verify a Search Console Domain property by DNS.** <a id="step-1-3"></a> Who: **Owner only**. Doctor: checks the DNS record.
  - Why: a Domain property covers http, https, www and the bare domain together, which is what the report and the Search Console pull expect (`sc-domain:example.com`).
  - How: Search Console, Add property, **Domain**, type the bare domain. Copy the `google-site-verification=…` TXT value. At the registrar (the glass shop's is Namecheap), add a TXT record on host `@` with that value. Leave any older verification TXT in place. Back in Search Console, Verify. Then submit the sitemap (5.1) the same day.
  - Verify: Search Console says "Ownership verified", and the doctor's 1.3 line (a DNS lookup of the TXT record) is PASS.

- [ ] **1.4 Add the HTML-tag verification too, as a backup.** <a id="step-1-4"></a> Who: Developer. Doctor: checks it.
  - Why: if the TXT record is ever deleted at the registrar, the site stays verified instead of quietly losing Search Console (the glass shop, 2026-12-02).
  - How: `defineSite({ …, verification: { google: process.env.GOOGLE_SITE_VERIFICATION } })` (`@adminigloo/seo` 0.4). `siteMetadata` writes it on every page; a pasted `google-site-verification=…` value works too. Never hand-add it to one page.
  - Verify: the doctor's 1.4 line is PASS (the meta tag is in the live home page).

- [ ] **1.5 [Owner only] Create the Search Console service account the safe way, then delete the key file.** <a id="step-1-5"></a> Who: **Owner only**. Doctor: checks for key files and env names in the project.
  - Why: the nightly pull needs read access to Search Console. A key that can only read, and that exists only in the hosting provider, cannot be used to change anything if a laptop or repo leaks.
  - How:
    1. Google Cloud console: in the project, enable the **Google Search Console API**.
    2. IAM, Service accounts, Create. Give it **no project roles**.
    3. Search Console, Settings, Users and permissions, Add user: the service account's email, permission **Restricted**.
    4. The service account, Keys, Add key, JSON. In Vercel (Production and Preview) set `GSC_SERVICE_ACCOUNT_EMAIL`, `GSC_PRIVATE_KEY` (the key on one line with `\n` for each line break) and `GSC_PROPERTY` (`sc-domain:example.com`).
    5. **Delete the downloaded JSON file.** Empty the recycle bin.
  - Verify: the admin report shows Search Console as connected; the doctor finds no key file in the project; no `.json` key is left in Downloads. A brand-new service account can take a minute or two before Search Console accepts it ("email not found"): wait and retry.

- [ ] **1.6 [Owner only] Decide who else gets access, and at what level.** <a id="step-1-6"></a> Who: **Owner only**. Doctor: MANUAL.
  - Why: once more than one person needs in, "Owner" gets handed out by default and is hard to notice later.
  - How: Search Console: staff are **Full** users, not Owner, unless they must manage other users. Business Profile: invite real co-owners as Owner only if they should manage the listing directly (6.4).
  - Verify: each tool's users list matches what was decided.

## 2. Install and wire the bundle

The packages are designed as one install. Read [seo-bundle.md](seo-bundle.md) before this phase.

- [ ] **2.1 Install the packages from the registry. Never copy their source.** <a id="step-2-1"></a> Who: Developer. Doctor: checks package.json and looks for copied kit code.
  - Why: the glass shop copied the kit by hand into `src/lib/seo/kit` first. A copy stops getting fixes and drifts from the real package; it took two commits on 2026-12-03 to undo.
  - How: `npm install @adminigloo/seo @adminigloo/seo-reports @adminigloo/analytics @adminigloo/audience`, pinned to the versions in `packages/create-app/src/versions.ts` (the set the generator tests together). Delete any hand-copied folder and its ported tests once the package is in.
  - Verify: package.json lists all four; the doctor finds no copied kit functions in the project.

- [ ] **2.2 One `site.ts` and one path list, indexable on production only.** <a id="step-2-2"></a> Who: Developer. Doctor: checks the routes that read it.
  - Why: before this, the glass shop's pages, robots.txt, sitemap and structured data were each written by hand and had drifted: the structured data still said "emergency glass repair", a claim the owner had asked to drop.
  - How: `src/seo/site.ts` (or `src/lib/seo/site.ts`) with `definePaths({ public, private, noindex })` and `defineSite({ url, name, image, paths, indexable: isIndexable({ env: process.env.VERCEL_ENV, host, productionHosts: ["www.example.com"] }) })`, as in the [@adminigloo/seo README](../packages/seo/README.md#1-the-site-once). Private: admin, account area, api. Noindex but crawlable: sign-in, sign-up, token pages. Never decide indexability from `NODE_ENV`: it is "production" on previews too.
  - Verify: a unit test asserts `indexable` is false for a preview environment and true for production.

- [ ] **2.3 Every page's metadata goes through `pageMetadata`.** <a id="step-2-3"></a> Who: Developer. Doctor: checks every public page sets its own.
  - Why: hand-built metadata let the glass shop pages forget `og:url`, and privacy and terms had no metadata at all, so they showed the home page's generic title.
  - How: the root layout exports `siteMetadata(site, …)`; each page exports `pageMetadata(site, { path, title, description })` (or one helper of yours that calls it). `path` is required, so a canonical can't be forgotten. A `"use client"` page puts it in a `layout.tsx` beside it.
  - Verify: the doctor's 2.3 line is PASS, and privacy and terms show their own title and canonical in view-source.

- [ ] **2.4 Create the tables on the preview database, then production, before the code that reads them.** <a id="step-2-4"></a> Who: Developer. Doctor: MANUAL.
  - Why: a deploy that reads a table that isn't there crashes the report.
  - How: idempotent, additive SQL for the seo-reports, analytics (`sql/` in the package, plus its CHANGELOG), audience and search-console tables (`sql/` in `@adminigloo/search-console` too — `gsc_daily`, `gsc_url_status` by default), plus `seo_rank_checks` for the report's section 10. Run it on the preview branch, click through the feature on the preview deployment, then run the identical SQL on production, then merge.
  - Verify: both databases list the tables, and the deployed page loads with no database error.

- [ ] **2.5 The analytics beacon on public pages only, and nothing recorded from previews.** <a id="step-2-5"></a> Who: Developer. Doctor: checks where the beacon is mounted.
  - Why: staff, admin and preview visits pollute every number, and a script near sign-in pages can slow or break them.
  - How: `<AnalyticsBeacon>` from `@adminigloo/analytics/client` in the public pages' layout only (for example `app/(marketing)/layout.tsx`), never in the root layout, admin, account or sign-in. Pass `disabled` when `VERCEL_ENV` is not `production`. Leave staff out with `@adminigloo/audience` (`isInternal`, and `nonProduction: isNonProductionEnv()` at intake), as in the [analytics README](../packages/analytics/README.md#3-the-beacon-endpoint-with-the-audience-at-intake).
  - Verify: browse signed out on production and a visit row appears; no beacon request on admin or account pages; a preview deployment records nothing; Lighthouse is still 95+ (3.13).

- [ ] **2.6 Log crawler visits without database work inside the proxy, and never your own.** <a id="step-2-6"></a> Who: Developer. Doctor: checks a crawler log is wired.
  - Why: without it, the report's "AI crawler hits" can never fill. The card shop's AI-crawler panel stayed empty for exactly this reason. Without the second half, your own page tests (which often ask as a crawler to prove a route is reachable) and local requests fill the log instead: one sibling project's test run wrote 286,123 rows before this was caught.
  - How: in the proxy (`middleware.ts`), `classifyCrawler(userAgent)` from `@adminigloo/analytics/crawlers`; on a match where `!isOwnTraffic(req)` (also `@adminigloo/analytics/crawlers`), `analytics.recordCrawlerHit({ tenantId, userAgent, path, ip, country })` inside `after()`, so the request itself does no database work. Send `x-test-traffic` from your own page tests so `isOwnTraffic` always catches them, even from a public address.
  - Verify: a day after deploy, `getCrawlers()` returns at least one known search bot, and running the project's own test suite adds no rows.

- [ ] **2.7 Record a conversion wherever a lead happens.** <a id="step-2-7"></a> Who: Developer. Doctor: checks something records conversions.
  - Why: "results by source" (leads by search, AI assistant, social) is the report's point; without conversions it shows visits only.
  - How: `analytics.recordConversion({ tenantId, ip, userAgent, name, headers })` where the estimate request, contact message and booking are saved. Pass `headers` so opted-out visitors stay uncounted.
  - Verify: submit a test lead on production signed out; it shows under its source the next day.

- [ ] **2.8 Install `@adminigloo/search-console` and wire it to your db and config.** <a id="step-2-8"></a> Who: Developer. Doctor: checks the three env names are read.
  - Why: clicks, impressions, positions and "N of M pages on Google" come only from Search Console. `@adminigloo/search-console` packages the working code the glass shop and the card shop each ported by hand (`gscIngest.ts`, `gscUrlInspection.ts`); install it instead of porting a fourth copy and repeating bugs already fixed.
  - How: `npm install @adminigloo/search-console`. Add its tables (`@adminigloo/search-console/schema`'s `gscDaily`/`gscUrlStatus`, or `sql/search-console-0.1.0.sql` for a host without drizzle-kit — 2.4). `const searchConsole = createSearchConsole({ db })`, which reads `GSC_SERVICE_ACCOUNT_EMAIL`, `GSC_PRIVATE_KEY` and `GSC_PROPERTY` off `process.env`. Show which are missing with `@adminigloo/search-console/env`'s `GSC_ENV_VARS`/`missingEnv()` — already import-free (7.4).
  - Verify: the package's own tests pass (it ships its own, mocked-fetch, never calling Google); two or three days after 1.5, the report's search panel shows real numbers.

- [ ] **2.9 One isolated daily cron step each for analytics upkeep and the Search Console pull.** <a id="step-2-9"></a> Who: Developer. Doctor: checks for a daily cron and the upkeep call.
  - Why: the glass shop already had one daily cron for messages. A Google hiccup must not stop text and email processing (2026-12-03).
  - How: in the existing daily cron route, add `await analytics.runMaintenance({ timeZone })`, `await audience.maintain()` and `await searchConsole.runCronStep({ urls, skip, onError })` (or the free function `runSearchConsoleCronStep`), each in its own try/catch (the search-console step already isolates its own two sub-steps and never throws) that writes to the app's Error Log. Skip the Google call on previews (`skip: isPreviewDeployment()`). Raise the function's max duration if needed.
  - Verify: a test forces the Search Console step to throw and asserts the rest of the cron still runs and the failure lands in the Error Log.

## 3. Technical SEO

- [ ] **3.1 One main host, and a permanent redirect to it.** <a id="step-3-1"></a> Who: Developer (the hosting setting may need the owner). Doctor: checks it.
  - Why: the glass shop's bare domain answered `307 Temporary Redirect` to www. It works, but tells crawlers the move isn't permanent. The code-side fix was "done" while the live host still said 307.
  - How: pick www or the bare domain. In the hosting provider's domain settings (Vercel: Domains), set the other one to redirect with **308** (or 301), not the default 307.
  - Verify: `curl -sI https://<other host>/` shows `308` and a `location` on the main host. The doctor's 3.1 line is PASS.

- [ ] **3.2 robots.txt from `robotsPolicy`, naming the AI crawlers.** <a id="step-3-2"></a> Who: Developer. Doctor: checks the live file and the route.
  - Why: a hand-written robots.txt either hides the site from AI answer engines or fails to block admin; a bare `Disallow: /e` also blocks every page that merely starts with "e".
  - How: `app/robots.ts` returns `robotsPolicy(site, { crawlers: [...KNOWN_CRAWLERS, ...ROBOTS_CONTROL_TOKENS] })`, the list from `@adminigloo/analytics/crawlers`, so the bots allowed in and the bots counted are one list. Private segments become `$`, `/` and `?` rules; the sitemap is linked at the end.
  - Verify: live `/robots.txt` answers 200, names GPTBot, ClaudeBot, PerplexityBot and OAI-SearchBot, blocks admin and api, and allows the rest.

- [ ] **3.3 Send `X-Robots-Tag` from the same path list.** <a id="step-3-3"></a> Who: Developer. Doctor: MANUAL.
  - Why: robots.txt blocking a path does not stop Google listing it when someone links to it; only a noindex does.
  - How: in the proxy, `const tag = robotsHeader(site, pathname, { extra: ["noarchive"] }); if (tag) response.headers.set("X-Robots-Tag", tag);`.
  - Verify: `curl -sI https://<domain>/admin` (or the sign-in page it redirects to) shows `X-Robots-Tag: noindex`; the home page shows none.

- [ ] **3.4 A sitemap that is always current, with real dates.** <a id="step-3-4"></a> Who: Developer. Doctor: checks the live sitemap and the route.
  - Why: the glass shop's sitemap wrote `new Date()` as every static page's date, so every page looked edited "now" on every fetch. Later, a `revalidate`d sitemap served a stale copy after a CMS save (fixed 2026-12-02).
  - How: `app/sitemap.ts` returns `toNextSitemap(sitemapEntries(site, [...pathEntries(site), ...pages.map(p => ({ url, lastModified: p.updatedAt }))], { onInvalid }))`. No `export const revalidate`; make it dynamic (`noStore()` or `dynamic = "force-dynamic"`). Static pages get a fixed real date or `null`, never "now".
  - Verify: fetch `/sitemap.xml` twice a minute apart: dates are content dates, not the fetch time; a newly published page appears at once. Every sampled URL answers 200 (the doctor checks).

- [ ] **3.5 llms.txt and llms-full.txt from the same content as the sitemap.** <a id="step-3-5"></a> Who: Developer. Doctor: checks the live file and the routes.
  - Why: a hand-kept llms.txt drifts: the glass shop's `/areas` index was in the sitemap and robots.txt but missing from llms.txt until 2026-12-02.
  - How: an `LlmsRegistry` built from the lists the pages render; `app/llms.txt/route.ts` and `app/llms-full.txt/route.ts` return `llmsResponse(llmsTxt(site, registry))` and `llmsResponse(llmsFullTxt(site, registry))`. When a new index page is added, list it next to its siblings.
  - Verify: live `/llms.txt` answers 200 with Markdown; every index page in the sitemap is in llms.txt too.

- [ ] **3.6 One linked JSON-LD `@graph` per page.** <a id="step-3-6"></a> Who: Developer. Doctor: checks the business node.
  - Why: the glass shop's pages each carried up to five separate, unlinked JSON-LD blocks, written with plain `JSON.stringify`, so a `</script>` inside any review or caption could break the page.
  - How: `@adminigloo/seo` builders through `graph(...)` and `<JsonLd>` (escaped): the business with a specific type (`HomeAndConstructionBusiness`, not just `LocalBusiness`), `webSite`, `breadcrumbList` matching the visible trail, a Service node whose URL is that page's own (an area page is not the services page), and the FAQ wherever FAQs are shown. The layout's block and the page's block together, linked by `@id`.
  - Verify: Google's Rich Results Test on a live page shows one connected graph with no errors; a test asserts `unresolvedRefs(layoutGraph, pageGraph)` is `[]`.

- [ ] **3.7 Tell search engines the business's other names, and look at who else uses them.** <a id="step-3-7"></a> Who: Developer; the business owner confirms the names. Doctor: checks for `alternateName`.
  - Why: on 2026-12-02 an unrelated glass company with a near-identical name, in another state, held Google's top results for the glass shop's own name, and its initials reversed belong to another company again.
  - How: put the names the business is really known by in the business node's `alternateName` (never invent one). Search the exact name and its near variants signed out; note in the baseline file who holds each, and let that shape titles and town wording.
  - Verify: the live structured data carries `alternateName`; the baseline file has the name-landscape note.

- [ ] **3.8 Every non-production deployment is closed to search.** <a id="step-3-8"></a> Who: Developer. Doctor: checks it with `--preview`.
  - Why: a crawlable preview risks duplicate content and half-finished pages being indexed.
  - How: with `indexable` from 2.2 this is automatic: noindex on every page, `Disallow: /` robots.txt, an empty sitemap, a 404 llms.txt.
  - Verify: `seo-doctor --url <production> --preview <a preview URL>` shows the 3.8 line PASS.

- [ ] **3.9 Short, unique titles and descriptions, and one main heading per page.** <a id="step-3-9"></a> Who: Developer. Doctor: checks the home page and a sample from the sitemap.
  - Why: results cut titles at about 60 characters; the glass shop's home title was 69 with the brand and got cut (fixed 2026-12-02).
  - How: titles under about 60 characters with the brand once (shorten the words, not the brand); a unique description of about 50 to 160 characters; exactly one `<h1>`. Save the rank baseline first (0.3) — real page loads in Chrome, signed out, never a scraping API — so a rank change after a title edit can be shown, not just felt. Checking every sitemap page's title, not just the sample: `--all-titles`.
  - Verify: the doctor's 3.9 lines are PASS on every sampled page.

- [ ] **3.10 Link every real page from its hub and the footer, not only the sitemap.** <a id="step-3-10"></a> Who: Developer. Doctor: MANUAL.
  - Why: two of the glass shop's live, sitemapped service pages were linked from nowhere but the footer: invisible to a visitor, weak for search.
  - How: each published service or area page is linked from its hub grid, from the home page where it fits, and from a footer column ("Areas We Serve", shown once at least one such page exists). Add the matching breadcrumb once the index page exists.
  - Verify: starting at the home page, every published page is reachable by clicking.

- [ ] **3.11 Real alt text on every image that shows something.** <a id="step-3-11"></a> Who: Developer. Doctor: counts images with no alt; lists empty alt for review.
  - Why: the glass shop's service-card illustrations, the only picture of what each service looks like, were marked decorative (`alt=""`).
  - How: describe what the image shows. Only truly decorative images keep `alt=""`.
  - Verify: no `<img>` without `alt` on the sampled pages, and each `alt=""` has been looked at.

- [ ] **3.12 Keep pages that are noindex on purpose out of the audit's score.** <a id="step-3-12"></a> Who: Developer. Doctor: MANUAL.
  - Why: the glass shop's audit failed `/sign-in` for having no heading, no structured data and a noindex tag: the three things a sign-in page should have (fixed 2026-12-02).
  - How: before a report is scored and stored, drop any page the path list marks noindex or private. The page keeps serving its noindex.
  - Verify: the admin report docks nothing for sign-in, sign-up or private pages, and those pages still send noindex.

- [ ] **3.13 Lighthouse 95 or better on every public page: four categories, mobile and desktop.** <a id="step-3-13"></a> Who: Developer. Doctor: MANUAL (prints the command).
  - Why: the glass shop went from mobile performance 84 to 88 (auth JavaScript on public pages) and SEO 91 to all 13 public pages at 95 or better (2026-11-30). It only holds if re-checked after anything that adds weight.
  - How: run the 0.4 command on every public route after removing unneeded client code from public pages, after adding the beacon (2.5), and after each new content page.
  - Verify: a dated run shows every public page at 95 or better in all four categories at both sizes.

- [ ] **3.14 Auth or session middleware (Clerk, NextAuth…) never runs on the public pages.** <a id="step-3-14"></a> Who: Developer. Doctor: checks it.
  - Why: a middleware `matcher` written to cover "every route except a few file extensions" runs on the public pages too. On a sibling project (the glass shop), Clerk's development keys in production sent every request with no dev-browser cookie through Clerk's sign-in handshake and back, in a loop: Googlebot and Bingbot got redirected repeatedly and never reached a page, and a real visitor paid about 2 seconds of redirects on their first visit. A crawler never carries a session cookie, so this hits it every time, not once in a while.
  - How: scope the middleware's `matcher` to the private areas only, e.g. `matcher: ["/admin(.*)", "/my-account(.*)", "/sign-in(.*)", "/sign-up(.*)", "/(api|trpc)(.*)"]`, never a catch-all. The public pages read no session on the server; a component that wants to know who's signed in for a nicety (not a gate) fails safe to signed-out when there is none. Testing this locally: Next 16's dev server with Clerk middleware often can't serve on `-H 127.0.0.1`; bind `-H localhost` instead (or a dedicated host like `<app>.localhost`, so one Clerk dev-browser cookie doesn't leak between sibling local projects). A live Clerk handshake loop also shows up as the doctor's 0.2 FAIL naming it directly.
  - Verify: `curl -sI -A "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" https://<domain>/` (no cookies, a fresh shell) answers `200` with no `location` header, on the home page and a couple of inner pages. The doctor's 3.14 line does the same check on the home page automatically.

- [ ] **3.15 No two different pages share a title, h1 or description.** <a id="step-3-15"></a> Who: Developer. Doctor: checks the sampled pages.
  - Why: a shared template can serve the same content under two different routes without anyone writing duplicate text by hand. The glass shop's `/areas/{slug}` pages reused service slugs and answered live at `/areas/frameless-shower-doors` with the exact same title, h1 and description as `/services/frameless-shower-doors` (f152f2e, 2026-11-30): two indexable URLs for one piece of content, which search engines then have to pick between instead of ranking either with confidence.
  - How: give each route its own content, or make the one that is not the real page answer 404 or noindex (as the area page now does for a slug that is really a service's). Never let a dynamic route's `generateMetadata` fall through to another page's values.
  - Verify: no two sampled pages' title, h1 or meta description are the same once whitespace and case are normalized. The doctor's 3.15 line checks this on the pages it already samples, at no extra request cost, and names the pairs.

## 4. Content

- [ ] **4.1 [Owner only] Approve every price and claim before it is published.** <a id="step-4-1"></a> Who: **Owner only**, with the business owner. The developer runs the check. Doctor: MANUAL.
  - Why: the glass shop had to strip claims nobody had approved (emergency repair, "Licensed & Insured", guarantees, a list of cities) on 2026-11-30. Publishing base, per-square-foot or labour rates is a pricing decision the owner never made; a typical total range is what was approved.
  - How: show the owner every price and claim on the page, and publish only what they approve in writing. Keep a list of removed phrases and search the content store and the rendered pages for them before each publish.
  - Verify: the removed-phrase search returns nothing; each published price traces to a written approval.

- [ ] **4.2 Answer first: service pages open with the answer, and carry real FAQs.** <a id="step-4-2"></a> Who: Developer drafts; the business owner checks the facts. Doctor: MANUAL.
  - Why: the card shop's research found answer-first copy its best free AEO lever: the first sentence must stand on its own as the answer, and the first 40 to 60 words should carry the facts. It needs no paid tool.
  - How: the first sentence says plainly what the service is and who it is for, with no warm-up. Four to six (the glass shop used seven) real questions customers ask, answered from the business's own facts, marked up with the page's FAQ node; `howTo` for step-by-step services.
  - Verify: read each service page's first paragraph aloud: does the first sentence answer the question on its own?

- [ ] **4.3 Town pages: one real town each, sourced facts, little overlap.** <a id="step-4-3"></a> Who: Developer; the owner approves the town list. Doctor: MANUAL.
  - Why: thin or near-copy location pages are worth little. The glass shop's seven were checked against city and encyclopedia sources, invented claims removed, and measured for overlap (largest pair 9.4%) before going live on 2026-12-02.
  - How: only towns the owner approves. Facts from a real source, cited in your notes. Before publishing, compare every pair of town pages' text and keep each pair under about 10% overlap.
  - Verify: the overlap result is saved with the content, dated.

- [ ] **4.4 One button wording per kind of next step.** <a id="step-4-4"></a> Who: Developer. Doctor: MANUAL.
  - Why: mixing "consultation", "measurement" and "estimate" left customers unsure what happens next (the glass shop, 2026-12-03).
  - How: services with an online price share one button phrase; services that need someone to see the job share another. A staff-only word never appears on a customer's button.
  - Verify: search the button text across service cards and pages for the banned word.

- [ ] **4.5 No Product or rating markup until there is real data behind it.** <a id="step-4-5"></a> Who: Developer. Doctor: MANUAL.
  - Why: Google ignores, and may act on, ratings a business publishes about itself; a Product node needs a real offer or real ratings to be valid.
  - How: `product(...)` only with a real published price. A rating only with `aggregateRatingFrom(ratings, { min: 3 })` from real reviews, and never on the business's own `localBusiness` node (the builder refuses it). Google's Rich Results Test's warnings for a Product or Review (a missing review snippet, a missing merchant return policy) clear only once there are real reviews and a real refund policy behind the markup — `shippingDetails` and `hasMerchantReturnPolicy` need a real policy too; nothing in the code fixes a warning that is correctly describing missing real-world data, and a fake one to quiet it is worse than the warning.
  - Verify: the live HTML has no `aggregateRating` until the data exists.

- [ ] **4.6 Say on the privacy page exactly what the analytics does.** <a id="step-4-6"></a> Who: Developer; the owner approves the wording. Doctor: checks the page mentions it.
  - Why: a privacy claim that doesn't match the code is worse than none.
  - How: check the code first (no cookies; Global Privacy Control and Do Not Track dropped at the beacon). Then add the analytics README's suggested paragraph: "We count visits without cookies. Your IP address and browser are combined into a code that changes every day and cannot be traced back to you; we keep the page you visited, the site that sent you, and your country and device type." Add the signed-in sentence only if `actor_key` is set. If the page also covers an email list (10.9): an opt-out submitted through a public unsubscribe form never switches an address back on — anyone can type any email, so a public form can't prove the real owner wants mail again; reactivating needs a signed link or an account.
  - Verify: each sentence has been checked against the implementation, and it is live on `/privacy`.

## 5. Google and Bing

- [ ] **5.1 Submit the sitemap the day the property is verified.** <a id="step-5-1"></a> Who: Either. Doctor: MANUAL.
  - Why: there is no reason to wait.
  - How: Search Console, Sitemaps, enter `sitemap.xml`, Submit.
  - Verify: the Sitemaps page says "Success" with a discovered-URL count.

- [ ] **5.2 Day one: URL Inspection must say "Indexing allowed? Yes".** <a id="step-5-2"></a> Who: Either. Doctor: MANUAL.
  - Why: this is the check that found the glass shop's noindex header. Re-check it the day the property is verified and again after any change to headers or the proxy.
  - How: Search Console, URL Inspection: the home page and two service pages. Then Test live URL.
  - Verify: a dated screenshot or note: "Indexing allowed? Yes", "Page fetch: Successful", "Page can be indexed".

- [ ] **5.3 Request indexing deliberately, inside the daily quota, and log it.** <a id="step-5-3"></a> Who: Either. Doctor: MANUAL.
  - Why: "Request indexing" has a daily cap (about 10; the glass shop hit it on 2026-12-02). Asking again for the same address doesn't speed it up.
  - How: most important first: home, main service pages, contact, then the rest. Each day, request only addresses not yet requested, and write them in `docs/seo/indexing-log.md` with the date.
  - Verify: the log shows each address once, with its date, until it is "URL is on Google".

- [ ] **5.4 IndexNow, so Bing hears about changes the moment they happen.** <a id="step-5-4"></a> Who: Developer; the owner adds the key in the hosting provider. Doctor: checks it is wired.
  - Why: Bing (and the assistants that read Bing) otherwise waits for a crawl. On 2026-12-02 Bing already showed the glass shop in the top 5 for 9 of 10 checked queries while Google showed it for none.
  - How: `INDEXNOW_KEY` (`openssl rand -hex 16`) in the hosting provider; serve `indexNowKeyFile(key)` from the proxy; call `submitUrls(site, [path], { key })` where a page is published. Start with a button for a trusted role rather than firing on every save, and test with an injected fake `fetch`, never the real endpoint.
  - Verify: the key file answers at its address; one deliberate real submit returns 200 or 202.

## 6. Local and reputation

- [ ] **6.1 [Business owner only] Read the Business Profile's real status.** <a id="step-6-1"></a> Who: **Business owner only** (signed in to the profile). Doctor: MANUAL.
  - Why: the glass shop's profile already existed, fully filled in (categories, description, address, services), but said "Verification required" and was not public. That, not the site, was why the glass shop never showed on Maps; no code review could find it.
  - How: business.google.com, open the profile, read the status line. Then search the business name on Google Maps in a signed-out window.
  - Verify: the status is verified or published, and the business appears in the signed-out Maps search.

- [ ] **6.2 [Business owner only] Put the business name on permanent signage or a vehicle before booking the video.** <a id="step-6-2"></a> Who: **Business owner only**. Doctor: MANUAL.
  - Why: Google's video check needs the name visible at the business. Check it is there before booking the call, or the call fails.
  - How: the exact business name on a permanent sign at the location or on a work vehicle there.
  - Verify: a photo of the sign or vehicle, taken before the call is booked.

- [ ] **6.3 [Business owner only] Do the live video verification at the business.** <a id="step-6-3"></a> Who: **Business owner only** (the profile's primary owner). Doctor: MANUAL.
  - Why: for the glass shop the only method offered was one continuous live phone video from the location. Pre-recorded uploads are refused.
  - How: at the business, from the profile's Verify button on the phone: show the street and neighbours, the sign or vehicle with the name, and the work or staff area, as the prompts ask. One take, no cuts.
  - Verify: the profile's status changes to verified.

- [ ] **6.4 [Business owner only] Invite the real co-owners and managers; they accept themselves.** <a id="step-6-4"></a> Who: **Business owner only**. Doctor: MANUAL.
  - Why: only the primary owner can usually verify; the others need an accepted invitation to manage the listing.
  - How: the profile's user settings (Business users), Add: each person's email and role. Each person accepts from their own inbox; nobody can accept for them.
  - Verify: the list shows them as accepted, not pending.

- [ ] **6.5 Turn on Google review links only after the profile is verified.** <a id="step-6-5"></a> Who: Developer, after 6.3; the business owner sends the place id or review link from the verified profile. Doctor: MANUAL.
  - Why: a review link to an unverified profile sends a happy customer to a dead end.
  - How: leave the Google place id unset until 6.3 is done (the glass shop: `GOOGLE_PLACE_ID` in `src/lib/business-info.ts`; reviews keep using the app's own flow). Once verified, the business owner copies the profile's review link (or place id) and sends it; neither is a secret. Then set it, restore the review wording that mentions Google, and add the Google review link on the review page beside the in-app form.
  - Verify: review messages link to Google only when the place id is set and the profile shows verified; the link opens Google's review box for the right location.

- [ ] **6.6 The business node says exactly what the business is, nothing more.** <a id="step-6-6"></a> Who: Developer; the business owner supplies the facts. Doctor: checks name, address, phone and url.
  - Why: search engines trust one identity seen the same way everywhere.
  - How: `localBusiness(site, { … })` with the exact legal name, address and phone used on the site, the profile and every listing (6.7). Hours only if the business keeps fixed hours (the glass shop's are by appointment, so none are listed). `sameAs` only for the business's real profiles; leave it out rather than empty or invented.
  - Verify: the Rich Results Test shows no business warnings; name, address and phone match the profile character for character.

- [ ] **6.7 [Business owner only] A short, consistent set of directory listings.** <a id="step-6-7"></a> Who: **Business owner only** (each listing has its own claim step). Doctor: MANUAL.
  - Why: the glass shop's baseline showed directories (Yelp, BBB, others) ranking in the top 3 for the local searches the glass shop wanted. Those are the listings worth claiming. This step was not done on the glass shop; it was found missing while writing this page.
  - How: from the baseline file, list the directories that appear for the target searches. Claim or create each with the same name, address and phone as 6.6. Keep `docs/seo/citations.md`: directory, link, state (live / claimed / to do), checked date.
  - Verify: the list exists, and each live listing's name, address and phone have been compared with the site.

- [ ] **6.8 [Owner only] Set honest expectations, and decide about paid ads.** <a id="step-6-8"></a> Who: **Owner only**. Doctor: MANUAL.
  - Why: once indexed (2026-12-03), the glass shop was #1 for every brand search checked, and still not in Google's top 30 for "shower doors <state>" or "<state> glass installers". A new site can't outrank established ones on general searches quickly.
  - How: tell the business separately: brand searches can look good within days of indexing; general service-and-region searches take months of content, links and reviews. If they need those searches sooner, paid search or local service ads are the fast route, and that is a spending decision for the owner.
  - Verify: every "ranking well" sentence sent to the business names its query bucket and comes from a dated rank check (7.6).

## 7. Measurement and proof

- [ ] **7.1 Build the one "SEO & AEO" admin page, all ten sections in order.** <a id="step-7-1"></a> Who: Developer. Doctor: MANUAL.
  - Why: the glass shop first built half a report (plumbing and audit, no traffic, no AI referrals, no crawler log, no Core Web Vitals). The owner compared it with the card shop's on 2026-12-03 and it fell short.
  - How: the ten sections and controls listed in [seo-bundle.md](seo-bundle.md#the-admin-report-that-proves-it-card-shop-parity): range picker, "Copy report" (plain text, no AI call), real data from analytics, Search Console and the audit. Every empty section says in plain words when its numbers start.
  - Verify: each of the ten sections on the live page shows real, traceable numbers or says when they start. Nothing is invented.

- [ ] **7.2 Say that Search Console numbers lag, instead of drawing an empty chart.** <a id="step-7-2"></a> Who: Developer. Doctor: MANUAL.
  - Why: search data arrives two to three days late. An empty chart the day after setup looks broken. URL Inspection, by contrast, is immediate.
  - How: when the range is too recent to have data, the section says so in a sentence, naming the lag.
  - Verify: read the component: the empty state renders the sentence, not just an empty chart.

- [ ] **7.3 Check headline counts against a hand count.** <a id="step-7-3"></a> Who: Developer. Doctor: MANUAL.
  - Why: the glass shop's "#1 count" read 0 of 10 when the real number was 9 of 10: Neon's HTTP driver returns an `integer[]` column as strings, so `includes(1)` never matched (fixed 2026-12-03).
  - How: convert driver values with `Number()` before any comparison; test each headline number against a count done by hand from the same rows.
  - Verify: the test exists and passes.

- [ ] **7.4 Nothing a browser component imports reaches server code.** <a id="step-7-4"></a> Who: Developer. Doctor: MANUAL.
  - Why: the glass shop's "not connected" panel imported the Search Console env-var names from the ingest service, which pulled the database client into the browser and crashed the whole admin page on load (2026-12-03).
  - How: constants a client component needs live in their own file with no imports. `@adminigloo/search-console/env` ships this already fixed (import `./env`, never the package root, from a client component); add a test asserting your own report components import nothing from `server/`.
  - Verify: the test exists and passes; the page loads with no console error.

- [ ] **7.5 [Owner only] AI-citation checks that call a paid AI only with the owner's yes, model, cost and cap.** <a id="step-7-5"></a> Who: **Owner only**. Doctor: checks `@adminigloo/aeo` is not installed.
  - Why: the owner's standing rule since 2026-11-10, when test scripts spent about $256 of API credit in two hours. The glass shop's owner said no AEO and no AI keys in that project, ever.
  - How: use the free AEO signals the bundle already gives (AI-assistant referrals, AI crawler reads, llms.txt, the audit's AEO score). Do not install `@adminigloo/aeo` or any checker that calls a paid AI until the owner has said yes in writing to a named model, a cost in cents per check and a hard monthly cap.
  - Verify: `@adminigloo/aeo` is not in package.json, and no AI-provider key is in the project's env files or hosting settings, unless that written yes exists.

- [ ] **7.6 [Owner only] Every ranking or traffic claim is "untested" until a dated before and after have both been read.** <a id="step-7-6"></a> Who: **Owner only** (anyone writing to the business). Doctor: MANUAL.
  - Why: the owner's rule since 2026-11-12: no claim counts without proof. "SEO improved" is a claim.
  - How: compare two dated rank checks (0.3 and 9.1) or two report ranges, opened and read, not remembered. Until then, call it untested, in client updates and marketing too.
  - Verify: each claim names the two dated files or ranges it came from.

## 8. Launch checks: every SEO change, before calling it shipped

- [ ] **8.1 The full gate, then a real preview click-through.** <a id="step-8-1"></a> Who: Developer. Doctor: MANUAL.
  - Why: SEO code touches shared plumbing (metadata, sitemap, proxy) that can break unrelated pages. Every good the glass shop ship ran this first.
  - How: typecheck clean, lint with zero errors, the whole test suite green, a production build; then click through the preview deployment (not localhost) at phone width on the pages the change touched.
  - Verify: the commands and their results are written in the ship note.

- [ ] **8.2 The preview is closed to search.** <a id="step-8-2"></a> Who: Developer. Doctor: checks it with `--preview`.
  - Why: see 3.8.
  - How: `seo-doctor --url <production> --preview <the preview URL>`.
  - Verify: the 3.8 line is PASS.

- [ ] **8.3 After the deploy, check the exact live thing the change claims.** <a id="step-8-3"></a> Who: Developer. Doctor: MANUAL.
  - Why: a diff is not evidence (the 307 in 3.1).
  - How: `curl -sI` for redirects and headers; Lighthouse for speed (0.4's command); URL Inspection for indexing; a real signed-out search for ranking; fetch `/robots.txt`, `/sitemap.xml` and `/llms.txt` by hand.
  - Verify: the output or screenshot is attached to the note that calls it done.

- [ ] **8.4 Run the doctor again and keep the output.** <a id="step-8-4"></a> Who: Developer. Doctor: this is it.
  - Why: it closes the loop opened in 0.1.
  - How: the same command as 0.1.
  - Verify: no FAIL lines; the dated output sits next to the baseline in `docs/seo/`.

## 9. Ongoing

- [ ] **9.1 Monthly (first: about a week after indexing): the same rank check, the same way.** <a id="step-9-1"></a> Who: Either. Doctor: MANUAL.
  - Why: one baseline proves nothing; only a repeated check with the same queries and method shows a trend rather than noise.
  - How: the 0.3 query list and method, unchanged (or the change written down), saved as `docs/seo/rank-check-YYYY-MM-DD.md`.
  - Verify: a new dated file beside the earlier ones.

- [ ] **9.2 Daily until every page is on Google: request indexing for a few more.** <a id="step-9-2"></a> Who: Either. Doctor: MANUAL.
  - Why: the quota resets daily; new pages need their own requests.
  - How: from `docs/seo/indexing-log.md`, three lists: requested and waiting, confirmed on Google, not yet requested. Each day request a few from the last list and move pages as URL Inspection confirms them.
  - Verify: URL Inspection says "URL is on Google" for every public page, and the log matches.

- [ ] **9.3 Weekly: read the Error Log, and check the cron really ran.** <a id="step-9-3"></a> Who: Owner. Doctor: MANUAL.
  - Why: the glass shop's cron and webhook failures went only to Vercel's own logs, which nobody was checking (fixed 2026-12-02). The event app's scheduled SEO jobs all answered 503 in production because `CRON_SECRET` was never set.
  - How: open the admin Error Log; look for new entries around the daily cron. Check the cron's last successful run date rather than assuming it. Confirm `CRON_SECRET` is set in the hosting provider.
  - Verify: the last success is from the last day, and each new error has been read.

- [ ] **9.4 Monthly, and after adding pages: the doctor and Lighthouse again.** <a id="step-9-4"></a> Who: Developer. Doctor: this is it.
  - Why: new pages, scripts and packages drift; the checks catch it early.
  - How: 0.1's and 0.4's commands.
  - Verify: no FAIL lines, all public pages 95 or better; outputs dated in `docs/seo/`.

- [ ] **9.5 Each new public page, the day it goes live.** <a id="step-9-5"></a> Who: Developer, with the owner for 4.1. Doctor: MANUAL.
  - Why: every step above applies to page 30 as much as page 1, and new pages are where things get missed.
  - How: facts and prices approved (4.1); linked from its hub and the footer (3.10); in the sitemap and llms.txt (3.4, 3.5); title, description, one h1, alt text (3.9, 3.11); sent through IndexNow (5.4) and requested in Search Console (5.3).
  - Verify: the doctor and Lighthouse are clean, and the page is in the indexing log.

## 10. Ready to market: before any ad, outreach push or marketing report

Everything here was found by hand in two marketing reviews (the event app and the card shop, December 2026) that should have started from a working site: a homepage that took 6.6 seconds, no ad tags, a tracker that waited for a banner click, a third of paid orders with no source, no proof on the page, nowhere to leave an email. The code half of this phase ships in the kit (`@adminigloo/analytics/ads`, `getMarketReadiness` and `<MarketReadiness>`), so a project gets each new check by updating its packages, not by repeating the review.

- [ ] **10.1 Pages load fast enough on a phone.** <a id="step-10-1"></a> Who: Developer. Doctor: checks it with `--speed`; the readiness panel (10.13) reads real visitors.
  - Why: the event app's homepage showed its main content after 6.6 seconds for the slowest quarter of real visitors (December 2026) while its blog loaded in 2.3; a paid click that waits that long is gone.
  - How: the home page and every page an ad, post or email sends people to: largest content under 2.5 s for real visitors (the panel's speed line), and PageSpeed Insights' mobile lab run under 4.0 s (`--speed --page <landing page>`). Usual causes: render-blocking scripts, a hero image that is lazy-loaded or has no size, a slow first answer from auth middleware on public pages (3.14). Measure on the deployed site, not only locally: a local lab run can show a page getting faster while the identical change makes production slower. Before adding any preload, find the page's actual largest-contentful-paint element in PageSpeed Insights' diagnostics — it is often not the obvious hero photo (one project's home page LCP element turned out to be a side-card's paragraph, bigger on screen than the "lead" card everyone assumed was it). A CSS `mask-image` reveal is only recorded as the LCP at its next restyle, which can be a late script's doing, not the image's own load. `experimental.inlineCss` is a big win for a static page or a page whose LCP is text, but can hurt a dynamic page whose LCP waits on a client script to render — measure both ways before turning it on everywhere.
  - Verify: the doctor's 10.1 lines are PASS with `--speed` (Google's numbers when PageSpeed Insights answers, a lab run in this computer's Chrome when its free quota is spent), and the panel's speed line is PASS (or waiting for enough visits) for those pages.

- [ ] **10.2 Every visitor is counted, banner or not.** <a id="step-10-2"></a> Who: Developer. Doctor: checks the code.
  - Why: the card shop's own tracker counted only visitors who clicked Accept; 7 of its 21 paid orders had no source, so nobody could say what sold them.
  - How: the kit's beacon sets no cookie, so it needs no banner. Never wrap `<AnalyticsBeacon>` in a consent check; it drops Global Privacy Control and Do Not Track visits by itself. A project with its own tracker counts every visit as an anonymous page view and keeps consent for anything that identifies a person.
  - Verify: the doctor's 10.2 line is PASS, and a private-window visit that ignores the banner shows up in today's visits.

- [ ] **10.3 Every sale, sign-up and lead is recorded as a conversion.** <a id="step-10-3"></a> Who: Developer. Doctor: checks the code; the readiness panel compares the counts.
  - Why: a sale only has a source when it is recorded against the visit it came from. The event app's funnel and the card shop's orders could be traced only where that happened.
  - How: `analytics.recordConversion` where each one is saved, server side, with the request's IP, user agent and headers, and a `once` key (the order number, the user's id). Pass the app's own counts for the same days to `getMarketReadiness({ expected })`, so the panel shows how many have a source.
  - Verify: the panel's "sales and sign-ups with a source" line is PASS (80% or more) for the last 30 days.

- [ ] **10.4 Ad tags are wired, and wait for their IDs.** <a id="step-10-4"></a> Who: Developer; the IDs: **Owner only**. Doctor: checks the code.
  - Why: neither the event app nor the card shop had a Meta, Google, TikTok or Pinterest tag (December 2026), so any ad would have been judged on clicks, not sales.
  - How: `<AdTags>` from `@adminigloo/analytics/ads` in the public layout, never on admin or account pages, with IDs from `NEXT_PUBLIC_META_PIXEL_ID`, `NEXT_PUBLIC_GOOGLE_TAG_ID`, `NEXT_PUBLIC_TIKTOK_PIXEL_ID` and `NEXT_PUBLIC_PINTEREST_TAG_ID`. With no ID it loads nothing. US visitors: on unless they click Reject or send Global Privacy Control. EU, UK and Swiss visitors: only after they allow it. Owner: open the ad accounts and set the IDs about a month before the first ad, so the platforms have visitors to learn from.
  - Verify: the doctor's 10.4 line is PASS; with an ID set, the platform's test tool (Meta Events Manager → Test events) shows a page view from the live site.

- [ ] **10.5 A sale or sign-up reaches the ad platforms, once.** <a id="step-10-5"></a> Who: Developer. Doctor: checks the code.
  - Why: ad platforms learn which ads work only from the sales they are told about, and a confirmation page refreshed without an event ID counts the sale twice.
  - How: on the confirmation page, `<AdConversion kind="purchase" value={total} currency="USD" eventId={orderNumber} />` (or `trackAdConversion`); `"sign_up"` and `"lead"` the same way. Never for free, sample or test orders.
  - Verify: the doctor's 10.5 line is PASS; a test purchase shows one Purchase with its value in the platform's test tool, and a refresh adds none.

- [ ] **10.6 People can change their ad choice from every page, and the privacy page says what the ad tags do.** <a id="step-10-6"></a> Who: Developer. Doctor: checks the live site (or the code, without `--url`).
  - Why: once ad tags load by default for US visitors, Reject has to stay one click away, and a privacy page that only describes the cookieless count is no longer the whole truth.
  - How: `<PrivacyChoicesLink>` in the footer; a paragraph naming the platforms, what they receive (the pages visited, a sale's value) and how to turn them off. Not legal advice: whoever owns the privacy policy reads it.
  - Verify: both 10.6 lines are PASS.

- [ ] **10.7 Search Console is connected, and current.** <a id="step-10-7"></a> Who: **Owner only**. Doctor: MANUAL (the readiness panel shows it).
  - Why: the event app's and the card shop's reports both said "Search Console is not connected" in December 2026, so neither could see which searches showed the site.
  - How: 1.3 to 1.5 and 2.8: the three variables in the hosting provider, then the nightly pull.
  - Verify: the panel's Search Console line shows it connected, with a last pull from the last three days.

- [ ] **10.8 Every link you control carries campaign tags.** <a id="step-10-8"></a> Who: Either. Doctor: MANUAL (the panel shows the campaigns seen).
  - Why: the event app's report showed no campaigns at all, and the card shop's printed QR codes carried no tag, so 0 scans could mean nobody scanned or nothing was counted.
  - How: `utm_source`, `utm_medium` and `utm_campaign` on every post, outreach email, QR code and ad, from one list of names (lowercase, hyphens). `fbclid` alone is not proof of a paid click: Facebook and Instagram add it to organic shares too. Only `utm_medium=paid_social` (or another paid signal) makes a Meta visit count as paid.
  - Verify: the panel's campaign line names the campaigns running this month.

- [ ] **10.9 A visitor can leave an email address.** <a id="step-10-9"></a> Who: Developer. Doctor: checks the live site.
  - Why: the card shop had 5 subscribers after 21 orders: no reason to join, and nowhere obvious to do it.
  - How: a sign-up with a reason to join (a guide, a checklist, first news of what's next) on the home page and landing pages, with a honeypot-shaped field bots fill in and people never see, checked before anything else happens, and a welcome email that goes out on its own. Give the same answer whatever the address's state (new, already on the list, unsubscribed, or a bot's) — the form must never let anyone learn whether an address is on the list. Send the welcome email, and record the sign-up, after the response goes out, not before: a slow mail provider must not make the visitor wait, and an already-sent-today or unsubscribed address should skip the round trip with no change to the answer. If a failure needs logging, log the email's domain only, never the full address.
  - Verify: the doctor's 10.9 line is PASS, and a test sign-up gets the welcome email.

- [ ] **10.10 The home page shows proof.** <a id="step-10-10"></a> Who: **Business owner only** for the quotes; Developer for the page. Doctor: checks the live home page.
  - Why: neither site showed a review, a customer quote or a logo in December 2026, and someone arriving from an ad decides in seconds.
  - How: two or three real customer quotes, with permission, on the home page and the pages ads send people to, in a `<blockquote>` or a section named for testimonials or reviews. Rating markup only for real reviews (4.5).
  - Verify: the doctor's 10.10 line is PASS.

- [ ] **10.11 Stores: product pages carry price, availability and a product ID.** <a id="step-10-11"></a> Who: Developer. Doctor: checks the live pages (name one with `--page /products/<slug>`).
  - Why: Google's free Shopping listings and product results read Product markup; without availability or a GTIN the product is left out.
  - How: Product JSON-LD with the name, an image, offers (price, priceCurrency, availability) and the GTIN from the box; then the store in Google Merchant Center's free listings.
  - Verify: the doctor's 10.11 line is PASS with the product page named.

- [ ] **10.12 AI answers can tell you apart.** <a id="step-10-12"></a> Who: **Owner only**. Doctor: MANUAL (3.7 checks `alternateName`).
  - Why: asked about the event app, ChatGPT cited a different App Store game with a similar name; the card shop's most-cited link was an unrelated product with a similar name. Both AI-citation reports still used a placeholder competitor list.
  - How: one full name everywhere (title, JSON-LD description, llms.txt's first line), such as "Acme Hunts, the puzzle hunt maker". Confirm the real competitors in the AI citations settings.
  - Verify: the citation report lists the confirmed competitors, and its top cited links are the site's own pages.

- [ ] **10.13 Before any ad, outreach push or marketing report, the readiness checklist shows no FAIL.** <a id="step-10-13"></a> Who: Developer. Doctor: checks that the panel is on the page; this step is the gate.
  - Why: a marketing review should start from a working site, not spend its first pages on a slow homepage and missing tags.
  - How: `<MarketReadiness>` from `@adminigloo/analytics/dashboard` at the top of the SEO & AEO page, fed by `analytics.getMarketReadiness` and the app's own lines (Search Console, the AI competitor list, the ad IDs). The doctor with `--speed --page <landing page>` covers the live side.
  - Verify: the panel shows no FAIL, and the dated doctor output, with no FAIL lines, is saved in `docs/seo/`.

---

## Template: `docs/seo/baseline-YYYY-MM-DD.md`

```markdown
# Search baseline, YYYY-MM-DD

Measured before any SEO change shipped.

## Method
- Engines: Google (google.com/search?q=…&hl=en&gl=us&pws=0), Bing (bing.com/search?q=…&setlang=en-us&cc=US)
- Signed out, fresh tab, a few seconds between queries, by hand in a real Chrome window (a headless or automated fetch gets Google's "unusual traffic" page, not results). Browser: … Location: …
- "Site" = any top-10 organic result on <domain>. Competitor watched: <domain>. Bing's result links are wrapped (bing.com/ck/a?...&u=a1<base64url>); decode the part after "a1" as base64url for the real address.
- Map pack: read by eye.

## Queries and results
| Bucket | Query | Google site | Google competitor | Google top 3 | Map pack (business in it?) | Bing site | Bing competitor | Bing top 3 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| brand | … | | | | | | | |
| service + region | … | | | | | | | |
| town + service | … | | | | | | | |
| near me | … | | | | | | | |

## Who else holds the name (3.7)
…

## Lighthouse (0.4)
| Page | Mobile perf / a11y / best practices / SEO | Desktop |
| --- | --- | --- |

## SEO doctor output (0.1)
(paste)
```

## Template: `docs/seo/indexing-log.md`

```markdown
| Date requested | Address | Confirmed on Google (date) |
| --- | --- | --- |
```

## Template: `docs/seo/citations.md`

```markdown
| Directory | Listing link | State (live / claimed / to do) | Name, address, phone checked (date) |
| --- | --- | --- | --- |
```
